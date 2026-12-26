import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type {
  Adapter,
  AdapterFile,
  CoreMessage,
  Diagnostic,
  EntryContext,
  FileResult,
  HelloMessage,
  Instance,
  ResolveMessage,
  Resolver,
  ScanContext,
} from 'ds-scanner-contract';
import { AdapterRefusedError, checkContractVersion, CONTRACT_VERSION, contractSchemas, type VersionCheck } from './version.js';
import { describeProblems } from './validate.js';

/** How long the core waits for each reply, unless told otherwise. */
export const REPLY_TIMEOUT_MS = 60_000;

/** The messages an adapter sends. */
const FROM_ADAPTER = ['hello', 'collected', 'scanned', 'resolve', 'error'];

/** The most of an adapter's stderr kept for an error message. */
const STDERR_KEPT = 4000;

export interface ProcessAdapterOptions {
  /** The program and its arguments. */
  command: readonly string[];
  /** The folder it runs in: the repo root. */
  cwd: string;
  /** Names the adapter in messages until its `hello` names it, such as the entry's adapter. */
  label: string;
  /** How long to wait for each reply. */
  timeoutMs?: number;
}

/** An adapter running in a separate process, ready for `runAdapter`. */
export interface OpenedProcessAdapter {
  adapter: Adapter;
  hello: HelloMessage;
  /** The version check, with its warning when the adapter is on a newer minor version. */
  check: VersionCheck;
  /** Sends `done` and waits for the process to exit. Safe to call more than once. */
  close(): Promise<void>;
}

type Pending = { expect: 'hello' | 'collected' | 'scanned'; id?: number; file?: string; resolve: (message: Record<string, unknown>) => void; reject: (error: Error) => void };

/**
 * Starts an adapter in a separate process and waits for its `hello`. Refuses an adapter whose
 * contract version the core can't run, with an `AdapterRefusedError`, before it is given any file.
 * The returned adapter sends the same calls an in-process adapter gets, over the protocol, and
 * checks every reply against the contract's schemas.
 */
export async function openProcessAdapter(options: ProcessAdapterOptions): Promise<OpenedProcessAdapter> {
  const [program, ...args] = options.command;
  if (program === undefined) throw new AdapterRefusedError(`The ${options.label} adapter has no command to run.`);
  const timeoutMs = options.timeoutMs ?? REPLY_TIMEOUT_MS;
  const schemas = contractSchemas();
  let label = options.label;
  let lenient = false;
  let stderr = '';
  let pending: Pending | undefined;
  let fatal: Error | undefined;
  let closing = false;
  let exited = false;
  let resolver: Resolver | undefined;
  let nextId = 1;

  const child: ChildProcessWithoutNullStreams = spawn(program, args, { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  // 'close' comes after the process exits and its output has all been read, stderr included.
  const exit = new Promise<void>((resolve) => child.once('close', () => resolve()));
  child.stdin.on('error', () => {
    // A closed pipe shows up as the process exiting, which is reported there.
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_KEPT);
  });

  const withStderr = (message: string) => {
    const tail = stderr.trim();
    return tail ? `${message} Its stderr:\n${tail}` : message;
  };

  /** Ends the conversation: rejects the call in progress, and every later one. */
  const fail = (error: Error) => {
    if (fatal) return;
    fatal = error;
    if (!exited) child.kill();
    const p = pending;
    pending = undefined;
    p?.reject(error);
  };

  child.once('error', (error: NodeJS.ErrnoException) => {
    exited = true;
    fail(new Error(error.code === 'ENOENT' ? `Couldn't start the ${label} adapter: ${program} wasn't found.` : `Couldn't start the ${label} adapter: ${error.message}`));
  });
  child.once('close', (code, signal) => {
    exited = true;
    if (closing && !pending) return;
    const how = signal ? `was stopped by ${signal}` : `exited with code ${code}`;
    fail(new Error(withStderr(`The ${label} adapter ${how} before it finished.`)));
  });

  const send = (message: CoreMessage) => {
    if (fatal) throw fatal;
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };

  /** Checks a message against its schema; a message that breaks the protocol ends the conversation. */
  const invalid = (schema: string, message: unknown): string | undefined => {
    const problems = schemas.validate(schema, message, { allowUnknownProperties: lenient });
    return problems.length > 0 ? describeProblems(problems) : undefined;
  };

  const answerResolve = async (message: ResolveMessage) => {
    if (!resolver) {
      fail(new Error(`The ${label} adapter sent resolve while it wasn't handling scanFile. The resolver answers only during scanFile.`));
      return;
    }
    try {
      const result = message.call === 'import' ? await resolver.resolveImport(message.fromFile, message.specifier) : await resolver.resolveExport(message.file, message.name);
      if (!fatal) send({ type: 'resolved', id: message.id, result: result ?? null });
    } catch (error) {
      fail(error as Error);
    }
  };

  const onLine = (line: string) => {
    if (fatal || line.trim() === '') return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      fail(new Error(withStderr(`The ${label} adapter wrote a line that isn't JSON to stdout: ${line.slice(0, 200)}. Only protocol messages may go to stdout; logs belong on stderr.`)));
      return;
    }
    const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
    if (typeof type !== 'string' || !FROM_ADAPTER.includes(type)) {
      fail(new Error(`The ${label} adapter sent a message the core doesn't expect from an adapter: ${line.slice(0, 200)}.`));
      return;
    }
    // A scanned message's instances and diagnostics are checked one by one, so one bad instance doesn't lose the file.
    const envelope = type === 'scanned' ? { ...(message as object), instances: [], diagnostics: [] } : message;
    // hello is checked once it has arrived, after the version, so a refused adapter is told why.
    const problem = type === 'hello' ? undefined : invalid(`message-${type}.json`, envelope);
    if (problem) {
      fail(new Error(`The ${label} adapter sent an invalid ${type} message: ${problem}.`));
      return;
    }
    const m = message as Record<string, unknown>;
    if (type === 'resolve') {
      void answerResolve(m as unknown as ResolveMessage);
      return;
    }
    if (type === 'error') {
      const where = pending?.file && m.id !== undefined ? ` on ${pending.file}` : '';
      fail(new Error(withStderr(`The ${label} adapter failed${where}: ${m.message as string}`)));
      return;
    }
    if (!pending || pending.expect !== type || (pending.id !== undefined && pending.id !== m.id)) {
      fail(new Error(`The ${label} adapter sent ${type}${m.id !== undefined ? ` for call ${m.id as number}` : ''} when the core wasn't waiting for it.`));
      return;
    }
    const p = pending;
    pending = undefined;
    p.resolve(m);
  };
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', onLine);

  /** Waits for one reply, failing after the timeout. */
  const wait = (expect: Pending['expect'], what: string, id?: number, file?: string) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (fatal) {
        reject(fatal);
        return;
      }
      const timer = setTimeout(() => fail(new Error(withStderr(`The ${label} adapter didn't answer ${what} within ${seconds(timeoutMs)}.`))), timeoutMs);
      pending = {
        expect,
        ...(id !== undefined ? { id } : {}),
        ...(file !== undefined ? { file } : {}),
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
    });

  const hello = (await wait('hello', 'with hello')) as unknown as HelloMessage;
  const name = typeof hello.name === 'string' && hello.name !== '' ? hello.name : label;
  const check = checkContractVersion(name, hello.contractVersion);
  // A hello from a newer minor version may have fields this core doesn't know.
  const helloProblems = schemas.validate('message-hello.json', hello, { allowUnknownProperties: true });
  const refusal = !check.accepted ? check.message! : helloProblems.length > 0 ? `The ${name} adapter sent an invalid hello, so it can't be run: ${describeProblems(helloProblems)}.` : undefined;
  if (refusal) {
    closing = true;
    child.kill();
    await exit;
    throw new AdapterRefusedError(refusal);
  }
  label = hello.name;
  lenient = check.newerMinor;

  let requested = false;
  let factsSent = false;
  const request = (context: EntryContext) => {
    if (requested) return;
    requested = true;
    send({ type: 'request', contractVersion: CONTRACT_VERSION, context: entryContext(context) });
  };

  const call = async (type: 'collect' | 'scanFile', file: AdapterFile) => {
    const id = nextId++;
    const reply = wait(type === 'collect' ? 'collected' : 'scanned', `${type} for ${file.path}`, id, file.path);
    send({ type, id, file: { path: file.path, absolutePath: file.absolutePath } });
    return reply;
  };

  const adapter: Adapter = {
    name: hello.name,
    contractVersion: hello.contractVersion,
    extensions: hello.extensions,
    ...(hello.collect
      ? {
          collect: async (file: AdapterFile, context: EntryContext) => {
            request(context);
            return (await call('collect', file)).facts as never;
          },
        }
      : {}),
    scanFile: async (file: AdapterFile, context: ScanContext): Promise<FileResult> => {
      request(context);
      if (!factsSent) {
        factsSent = true;
        send({ type: 'facts', facts: [...context.facts] });
      }
      resolver = context.resolver;
      try {
        const reply = await call('scanFile', file);
        return checkResults(reply, file.path, context);
      } finally {
        resolver = undefined;
      }
    },
  };

  /** Keeps the valid instances and diagnostics, and turns each invalid one into an error diagnostic. */
  const checkResults = (reply: Record<string, unknown>, file: string, context: EntryContext): FileResult => {
    const instances: Instance[] = [];
    const diagnostics: Diagnostic[] = [];
    const reject = (kind: string, problem: string) =>
      diagnostics.push({
        level: 'error',
        message: `${file}: the ${label} adapter sent an invalid ${kind}, which isn't counted: ${problem}.`,
        file,
        entry: context.entry,
        adapter: context.adapter,
      });
    for (const instance of reply.instances as unknown[]) {
      const problem = invalid('instance.json', instance);
      if (problem) reject('instance', problem);
      else instances.push(instance as Instance);
    }
    for (const diagnostic of reply.diagnostics as unknown[]) {
      const problem = invalid('diagnostic.json', diagnostic);
      if (problem) reject('diagnostic', problem);
      else diagnostics.push(diagnostic as Diagnostic);
    }
    return { instances, diagnostics };
  };

  const close = async () => {
    if (closing) return exit;
    closing = true;
    if (!fatal && !exited) {
      child.stdin.write(`${JSON.stringify({ type: 'done' } satisfies CoreMessage)}\n`);
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), timeoutMs);
      await exit;
      clearTimeout(timer);
    } else {
      await exit;
    }
  };

  return { adapter, hello, check, close };
}

/** The context as the protocol sends it: the entry context, without the facts and resolver a scan context adds. */
function entryContext(context: EntryContext): EntryContext {
  return {
    root: context.root,
    entry: context.entry,
    adapter: context.adapter,
    platform: context.platform,
    packages: [...context.packages],
    options: context.options,
    ...(context.catalogNames ? { catalogNames: [...context.catalogNames] } : {}),
    ...(context.catalogComponents ? { catalogComponents: context.catalogComponents.map((c) => ({ ...c })) } : {}),
    ...(context.customElements ? { customElements: [...context.customElements] } : {}),
  };
}

function seconds(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000} second${ms === 1000 ? '' : 's'}` : `${ms} ms`;
}
