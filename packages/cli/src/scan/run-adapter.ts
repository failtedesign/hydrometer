import type { Adapter, AdapterFile, CollectedFact, Diagnostic, EntryContext, FileResult, Instance, JsonValue, Resolver } from 'ds-scanner-contract';

/**
 * Runs an in-process adapter over an entry's files, as the contract describes: `collect` on every
 * file, then `scanFile` on each with every file's facts. Facts and results are sorted by file, so
 * the order files come in never changes the outcome. This is what lets a later version spread
 * files across worker threads without changing any adapter.
 */
export async function runAdapter(
  adapter: Adapter,
  files: readonly AdapterFile[],
  context: EntryContext,
  resolver: Resolver,
  observer?: RunObserver,
): Promise<FileResult> {
  const facts: CollectedFact[] = [];
  if (adapter.collect) {
    for (const file of files) {
      const collected = await adapter.collect(file, context);
      observer?.collected(file.path, collected);
      for (const fact of collected) facts.push({ file: file.path, fact });
    }
  }
  // A stable sort: one file's facts keep the order its collect gave them in.
  facts.sort((a, b) => compareText(a.file, b.file));

  const scanContext = { ...context, facts, resolver };
  const instances: Instance[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const file of files) {
    const result = await adapter.scanFile(file, scanContext);
    observer?.scanned(file.path, result);
    instances.push(...result.instances);
    diagnostics.push(...result.diagnostics);
  }
  instances.sort(byPosition);
  diagnostics.sort(byPosition);
  return { instances, diagnostics };
}

/** Sees what each call gave, file by file, as the conformance tests compare it. */
export interface RunObserver {
  collected(file: string, facts: readonly JsonValue[]): void;
  scanned(file: string, result: FileResult): void;
}

interface Position {
  file?: string;
  line?: number;
  column?: number;
}

/** By file, then line, then column. Diagnostics without a file come first, in the order they were given. */
function byPosition(a: Position, b: Position): number {
  return compareText(a.file ?? '', b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);
}

/** Compares by code point, so the order doesn't depend on the machine's locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
