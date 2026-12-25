import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type {
  Adapter,
  AdapterMessage,
  CollectedFact,
  CoreMessage,
  EntryContext,
  ResolvedExport,
  ResolvedImport,
  Resolver,
} from 'ds-scanner-contract';

export interface HostInfo {
  /** The adapter's own version, for `hello`. */
  version: string;
  /** The platform its instances belong to, for `hello`. */
  platform: string;
}

/**
 * Serves an in-process adapter over the out-of-process protocol: messages from the core come in on
 * `input`, and replies go out on `output`, one JSON object per line. Resolves to the exit code: 0
 * after `done`, 1 when the core goes away first or sends something it shouldn't.
 */
export function serveAdapter(adapter: Adapter, info: HostInfo, input: Readable, output: Writable, log: Writable): Promise<number> {
  const send = (message: AdapterMessage) => output.write(`${JSON.stringify(message)}\n`);
  let context: EntryContext | undefined;
  let facts: CollectedFact[] = [];
  let nextId = 1;
  const resolving = new Map<number, (result: ResolvedImport | ResolvedExport | undefined) => void>();

  const ask = <T extends ResolvedImport | ResolvedExport>(question: { call: 'import'; fromFile: string; specifier: string } | { call: 'export'; file: string; name: string }) =>
    new Promise<T | undefined>((resolve) => {
      const id = nextId++;
      resolving.set(id, resolve as (result: ResolvedImport | ResolvedExport | undefined) => void);
      send({ type: 'resolve', id, ...question });
    });
  const resolver: Resolver = {
    resolveImport: (fromFile, specifier) => ask<ResolvedImport>({ call: 'import', fromFile, specifier }),
    resolveExport: (file, name) => ask<ResolvedExport>({ call: 'export', file, name }),
  };

  send({
    type: 'hello',
    name: adapter.name,
    version: info.version,
    contractVersion: adapter.contractVersion,
    platform: info.platform,
    extensions: [...adapter.extensions],
    collect: adapter.collect !== undefined,
  });

  return new Promise<number>((resolve) => {
    let finished = false;
    const finish = (code: number, why?: string) => {
      if (finished) return;
      finished = true;
      if (why) log.write(`${why}\n`);
      lines.close();
      resolve(code);
    };

    /** Runs one call, replying with its result or, when the adapter throws, an error. */
    const handle = async (id: number, run: () => Promise<AdapterMessage>) => {
      try {
        send(await run());
      } catch (error) {
        send({ type: 'error', id, message: (error as Error).message || String(error) });
      }
    };

    const lines = createInterface({ input, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (line.trim() === '') return;
      let message: CoreMessage;
      try {
        message = JSON.parse(line) as CoreMessage;
      } catch {
        finish(1, `The core sent a line that isn't JSON: ${line.slice(0, 200)}`);
        return;
      }
      switch (message.type) {
        case 'request':
          context = message.context;
          break;
        case 'collect': {
          const { id, file } = message;
          void handle(id, async () => ({ type: 'collected', id, facts: (await adapter.collect?.(file, current())) ?? [] }));
          break;
        }
        case 'facts':
          facts = message.facts;
          break;
        case 'scanFile': {
          const { id, file } = message;
          void handle(id, async () => {
            const result = await adapter.scanFile(file, { ...current(), facts, resolver });
            // A round trip through JSON drops fields that are undefined, as the line will.
            return JSON.parse(JSON.stringify({ type: 'scanned', id, instances: result.instances, diagnostics: result.diagnostics })) as AdapterMessage;
          });
          break;
        }
        case 'resolved': {
          const answer = resolving.get(message.id);
          resolving.delete(message.id);
          answer?.(message.result ?? undefined);
          break;
        }
        case 'done':
          finish(0);
          break;
        default:
          finish(1, `The core sent a message this adapter doesn't know: ${line.slice(0, 200)}`);
      }
    });
    lines.on('close', () => finish(1, 'The core closed stdin without sending done.'));
  });

  function current(): EntryContext {
    if (!context) throw new Error('The core sent a call before request.');
    return context;
  }
}
