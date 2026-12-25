/** A version's numbers. Prerelease and build parts are kept out of drift. */
export interface Version {
  major: number;
  minor: number;
  patch: number;
}

const PLAIN = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.+-]*)?$/;

/** `4.2.0`, `v4.2.0` or `4.2.0-beta.1`; undefined for anything else, such as a git URL or a tag. */
export function parseVersion(text: string): Version | undefined {
  const match = PLAIN.exec(text.trim());
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : undefined;
}

/**
 * The lowest version a `package.json` range allows: `^4.2.0` and `~4.2.0` → `4.2.0`, `>=4.2.0 <5` →
 * `4.2.0`, `4.x` → `4.0.0`, `^3.0.0 || ^4.0.0` → `3.0.0`. Undefined for `*`, `latest`, URLs and
 * protocols such as `workspace:`.
 */
export function lowestInRange(range: string): string | undefined {
  let lowest: Version | undefined;
  for (const alternative of range.split('||')) {
    const match = /^\s*(?:\^|~|>=|=)?\s*v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?=\s|$|-)/.exec(alternative);
    if (!match) return undefined;
    const number = (part: string | undefined) => (part === undefined || /[xX*]/.test(part) ? 0 : Number(part));
    const version = { major: Number(match[1]), minor: number(match[2]), patch: number(match[3]) };
    if (!lowest || compare(version, lowest) < 0) lowest = version;
  }
  return lowest ? `${lowest.major}.${lowest.minor}.${lowest.patch}` : undefined;
}

export function compare(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}
