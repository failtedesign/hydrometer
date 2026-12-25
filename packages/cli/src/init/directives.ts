import type { DraftDirective } from '../catalog/draft.js';
import type { CatalogNames } from '../catalog/load.js';
import type { ScanConfig } from '../config/config.js';
import type { Io } from '../io.js';
import { readAnswer } from './answers.js';
import { countInstances } from '../scan/count.js';
import { DEFAULT_IGNORE, assignFiles, listFiles } from '../scan/files.js';

/** A directive with how many times the repo uses it. */
export interface CountedDirective extends DraftDirective {
  uses: number;
}

/**
 * Counts each directive's uses in the repo, by scanning the entries the directives are in as if
 * the catalog listed them. Most used first, then by name, so the ones that matter are on top.
 */
export async function countDirectiveUses(
  root: string,
  config: ScanConfig,
  catalogNames: CatalogNames,
  directives: readonly DraftDirective[],
): Promise<CountedDirective[]> {
  if (directives.length === 0) return [];
  const entries = new Set(directives.map((d) => d.entry));
  const names: CatalogNames = {};
  for (const entry of entries) names[entry] = [...(catalogNames[entry] ?? []), ...directives.filter((d) => d.entry === entry).map((d) => d.selector)];
  const platforms = Object.fromEntries(Object.entries(config.platforms).filter(([entry]) => entries.has(entry)));
  const scoped = { ...config, platforms } as ScanConfig;
  const listed = await listFiles(root, { ignore: [...DEFAULT_IGNORE, ...(config.scan?.ignore ?? [])] });
  const counted = await countInstances(root, scoped, assignFiles(listed.files, scoped), listed.files, names);
  const uses = new Map<string, number>();
  for (const instance of counted.instances) {
    if (instance.source !== 'ds') continue;
    const key = `${instance.entry}\0${instance.component}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }
  return directives
    .map((d) => ({ ...d, uses: uses.get(`${d.entry}\0${d.name}`) ?? 0 }))
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
}

/** The directives listed by package, numbered, with their uses. */
export function formatDirectives(directives: readonly CountedDirective[]): string {
  const width = String(directives.length).length;
  const nameWidth = Math.max(...directives.map((d) => d.name.length));
  const lines: string[] = [];
  let shown: string | undefined;
  directives
    .map((d, i) => ({ d, i }))
    .sort((a, b) => a.d.package.localeCompare(b.d.package) || a.i - b.i)
    .forEach(({ d, i }) => {
      if (d.package !== shown) lines.push(`Directives in ${(shown = d.package)}:`);
      const uses = d.uses === 1 ? '1 use' : `${d.uses} uses`;
      lines.push(`  ${String(i + 1).padStart(width)}. ${d.name.padEnd(nameWidth)}  ${uses}  (${d.className})`);
    });
  return lines.join('\n');
}

/**
 * Asks which directives to count as design system components. Accepts numbers from the
 * list or directive names, separated by commas or spaces; an empty answer counts none. Every
 * directive not chosen is ignored, so the question isn't asked again.
 */
export async function askForDirectives(io: Io, directives: readonly CountedDirective[]): Promise<{ counted: CountedDirective[]; ignored: CountedDirective[] }> {
  io.stdout.write(`\n${formatDirectives(directives)}\n\n`);
  for (;;) {
      io.stdout.write('Which directives should count as design system components? Numbers or names, separated by commas [none]: ');
      const line = await readAnswer(io);
      if (line === undefined) throw new Error('No answer given.');
      const answer = line.trim();
      const chosen = new Set<CountedDirective>();
      const problems: string[] = [];
      for (const token of answer.split(/[\s,]+/).filter(Boolean)) {
        const byNumber = /^\d+$/.test(token) ? directives[Number(token) - 1] : undefined;
        const byName = directives.filter((d) => d.name === token || d.selector === token || d.className === token);
        if (byNumber) chosen.add(byNumber);
        else if (byName.length > 0) byName.forEach((d) => chosen.add(d));
        else problems.push(`${token} is not in the list`);
      }
      if (problems.length === 0) {
        return { counted: directives.filter((d) => chosen.has(d)), ignored: directives.filter((d) => !chosen.has(d)) };
      }
      io.stdout.write(`${problems.join('; ')}. Try again.\n`);
  }
}

/**
 * Adds chosen directives to the catalog's components. A directive joins the component with its
 * canonical name when that component has no name for its entry, as [ftngTooltip] joins a web
 * component Tooltip; otherwise it gets its own, such as TooltipDirective.
 */
export function addDirectiveComponents(components: { canonical: string; platforms: Record<string, string> }[], counted: readonly DraftDirective[]): void {
  const byName = new Map(components.map((c) => [c.canonical, c]));
  for (const d of counted) {
    const same = byName.get(d.canonical);
    if (same && same.platforms[d.entry] === undefined) {
      same.platforms[d.entry] = d.selector;
      continue;
    }
    let canonical = same ? `${d.canonical}Directive` : d.canonical;
    for (let n = 2; byName.has(canonical); n++) canonical = `${d.canonical}Directive${n}`;
    const added = { canonical, platforms: { [d.entry]: d.selector } };
    components.push(added);
    byName.set(canonical, added);
  }
}

/** The catalog's ignored directives: each entry's selectors, in list order. */
export function ignoredSelectors(ignored: readonly DraftDirective[], existing: Record<string, string[]> = {}): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(existing).map(([k, v]) => [k, [...v]]));
  for (const d of ignored) {
    const list = (out[d.entry] ??= []);
    if (!list.includes(d.selector)) list.push(d.selector);
  }
  return out;
}
