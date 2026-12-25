import type { Adapter } from 'ds-scanner-contract';
import { openProcessAdapter } from '../contract/process-adapter.js';
import { AdapterRefusedError, checkContractVersion } from '../contract/version.js';
import type { Platform } from '../platforms.js';

/** An adapter ready to scan one entry. */
export interface OpenedAdapter {
  adapter: Adapter;
  /** The platform its instances belong to. */
  platform: string;
  /** Warnings for diagnostics.jsonl, such as an adapter written for a newer minor version of the contract. */
  warnings: string[];
  /** Ends the adapter's process, when it has one. */
  close(): Promise<void>;
}

/**
 * Gets the adapter for an entry, after checking its contract version. An adapter the core can't run
 * throws `AdapterRefusedError`, which stops the scan.
 */
export type OpenAdapter = (name: Platform, entry: { root: string; entry: string }) => Promise<OpenedAdapter | undefined>;

/**
 * Opens the built-in adapters, in process. They're released with the core, so their check passes,
 * but it runs all the same.
 */
export function builtInAdapters(adapters: Partial<Record<Platform, Adapter>>): OpenAdapter {
  return async (name) => {
    const adapter = adapters[name];
    if (!adapter) return undefined;
    const check = checkContractVersion(adapter.name, adapter.contractVersion);
    if (!check.accepted) throw new AdapterRefusedError(check.message!);
    return { adapter, platform: name, warnings: check.message ? [check.message] : [], close: async () => {} };
  };
}

/**
 * Opens each adapter in a separate process: `command` followed by the adapter's name, such as
 * `node dist/cli.js adapter-host` with `react`. The core talks to it over the protocol, with the
 * same calls an in-process adapter gets.
 */
export function processAdapters(command: readonly string[], timeoutMs?: number): OpenAdapter {
  return async (name, { root }) => {
    const opened = await openProcessAdapter({ command: [...command, name], cwd: root, label: name, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });
    return { adapter: opened.adapter, platform: opened.hello.platform, warnings: opened.check.message ? [opened.check.message] : [], close: opened.close };
  };
}
