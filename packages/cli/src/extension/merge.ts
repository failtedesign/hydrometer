import { isDeepStrictEqual } from 'node:util';
import { UsageError } from '../errors.js';

/** An extension that tried to change one of the CLI's own values. */
export class ExtensionChangedError extends UsageError {
  override name = 'ExtensionChangedError';
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Whether `added` is `free` with only fields added: every field of `free` is in `added` with the same
 * value, or, for an object or a list of them, a value that in turn only adds fields.
 */
export function onlyAdds(free: unknown, added: unknown): boolean {
  if (isObject(free)) return isObject(added) && Object.entries(free).every(([k, v]) => k in added && onlyAdds(v, added[k]));
  if (Array.isArray(free)) return Array.isArray(added) && added.length === free.length && free.every((v, i) => onlyAdds(v, added[i]));
  return isDeepStrictEqual(free, added);
}

/**
 * The CLI's object with an extension's fields added. A field the CLI has may only gain fields; one
 * that changes a value is refused, so an extension never changes the free numbers.
 */
export function addFields<T extends Record<string, unknown>>(free: T, fields: Record<string, unknown> | undefined, what: string, by: string): T {
  if (!fields) return free;
  for (const [key, value] of Object.entries(fields)) {
    if (key in free && !onlyAdds(free[key], value)) {
      throw new ExtensionChangedError(`${by} tried to change ${key} in ${what}, which the CLI gives itself. An extension may only add to it.`);
    }
  }
  return { ...free, ...fields };
}

/** An extension's instances, checked to be the CLI's own in the same order, each with only fields added. */
export function addToInstances<T>(free: readonly T[], added: readonly T[] | undefined, by: string): readonly T[] {
  if (!added) return free;
  if (added.length !== free.length || !free.every((f, i) => onlyAdds(f, added[i]))) {
    throw new ExtensionChangedError(`${by} gave instances that aren't the CLI's own with fields added. An extension may only add fields to instances.`);
  }
  return added;
}
