import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import type { Reporter, SerializedError, TestCase, TestModule, TestSuite } from 'vitest/node';

/** Where the report is written, relative to the folder the tests run from. */
const REPORT = 'test-results/report.html';

type State = 'passed' | 'failed' | 'skipped' | 'pending';

interface ErrorLike {
  message?: string;
  stack?: string;
  diff?: string;
}

/**
 * Writes a self-contained HTML page after each test run: every test, grouped by file and
 * suite, whether it passed, how long it took, and the error for each failure.
 */
export default class HtmlReporter implements Reporter {
  private started = Date.now();

  onTestRunStart(): void {
    this.started = Date.now();
  }

  onTestRunEnd(modules: ReadonlyArray<TestModule>, unhandled: ReadonlyArray<SerializedError>): void {
    const tests = modules.flatMap((m) => [...m.children.allTests()]);
    const count = (state: State) => tests.filter((t) => t.result().state === state).length;
    const moduleErrors = modules.flatMap((m) => m.errors().map((e) => ({ file: m.relativeModuleId, error: e })));
    const totals = {
      total: tests.length,
      passed: count('passed'),
      failed: count('failed'),
      skipped: count('skipped') + count('pending'),
      errors: moduleErrors.length + unhandled.length,
    };
    const ok = totals.failed === 0 && totals.errors === 0;

    const html = page({
      ok,
      totals,
      duration: Date.now() - this.started,
      when: new Date(),
      // Files with failures first, so they're on screen when the page opens.
      files: [...modules]
        .sort((a, b) => Number(hasFailures(b)) - Number(hasFailures(a)) || a.relativeModuleId.localeCompare(b.relativeModuleId))
        .map(renderModule)
        .join(''),
      errors: [
        ...moduleErrors.map(({ file, error }) => renderError(`Could not run ${file}`, error)),
        ...unhandled.map((error) => renderError('Error outside any test', error)),
      ].join(''),
    });

    const path = resolve(REPORT);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, html);
    process.stdout.write(`\n HTML report: ${relative(process.cwd(), path)}\n`);
  }
}

function hasFailures(module: TestModule): boolean {
  return [...module.children.allTests('failed')].length > 0 || module.errors().length > 0;
}

function renderModule(module: TestModule): string {
  const tests = [...module.children.allTests()];
  const failed = tests.filter((t) => t.result().state === 'failed').length;
  const duration = module.diagnostic().duration;
  const summary = failed > 0 ? `${failed} of ${tests.length} failed` : `${tests.length} passed`;
  return `
<details class="file" open data-failed="${failed > 0}">
  <summary><span class="dot ${failed > 0 ? 'failed' : 'passed'}"></span><strong>${esc(module.relativeModuleId)}</strong>
    <span class="muted">${summary} · ${ms(duration)}</span></summary>
  ${renderChildren([...module.children])}
</details>`;
}

function renderChildren(children: (TestCase | TestSuite)[]): string {
  return children
    .map((child) =>
      child.type === 'suite'
        ? `<div class="suite"><div class="suite-name">${esc(child.name)}</div>${renderChildren([...child.children])}</div>`
        : renderTest(child),
    )
    .join('');
}

function renderTest(test: TestCase): string {
  const result = test.result();
  const state: State = result.state === 'pending' ? 'skipped' : result.state;
  const duration = test.diagnostic()?.duration;
  const errors = result.state === 'failed' ? result.errors.map((e) => renderErrorBody(e)).join('') : '';
  const note = result.state === 'skipped' && result.note ? ` <span class="muted">(${esc(result.note)})</span>` : '';
  return `
<div class="test" data-state="${state}">
  <span class="badge ${state}">${state}</span>
  <span class="name">${esc(test.name)}${note}</span>
  <span class="time">${duration === undefined ? '' : ms(duration)}</span>
  ${errors}
</div>`;
}

function renderError(title: string, error: ErrorLike): string {
  return `<div class="error-box"><div class="error-title">${esc(title)}</div>${renderErrorBody(error)}</div>`;
}

function renderErrorBody(error: ErrorLike): string {
  const message = clean(error.message ?? 'Unknown error');
  const diff = error.diff ? `<pre class="diff">${esc(clean(error.diff))}</pre>` : '';
  // The stack's first line repeats the message; show only where it happened.
  const stack = error.stack ? clean(error.stack).split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 8).join('\n') : '';
  return `<div class="error"><pre class="message">${esc(message)}</pre>${diff}${stack ? `<pre class="stack">${esc(stack)}</pre>` : ''}</div>`;
}

/** Removes terminal color codes from Vitest's messages and diffs. */
function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function ms(duration: number): string {
  return duration >= 1000 ? `${(duration / 1000).toFixed(2)} s` : `${Math.round(duration)} ms`;
}

function page(data: {
  ok: boolean;
  totals: { total: number; passed: number; failed: number; skipped: number; errors: number };
  duration: number;
  when: Date;
  files: string;
  errors: string;
}): string {
  const { totals } = data;
  const headline = data.ok ? 'All tests passed' : totals.failed > 0 ? `${totals.failed} failed` : 'Errors outside tests';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Test report: ${data.ok ? 'passed' : 'failed'}</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #1f2328; --muted: #656d76; --line: #d0d7de; --panel: #f6f8fa;
    --pass: #1a7f37; --pass-bg: #dafbe1; --fail: #cf222e; --fail-bg: #ffebe9; --skip: #9a6700; --skip-bg: #fff8c5; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --fg: #e6edf3; --muted: #8d96a0; --line: #30363d; --panel: #161b22;
    --pass: #3fb950; --pass-bg: #12261e; --fail: #f85149; --fail-bg: #2d1416; --skip: #d29922; --skip-bg: #2b2111; } }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; background: var(--bg); color: var(--fg); }
  main { max-width: 1100px; margin: 0 auto; padding: 24px; }
  header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 12px 24px; margin-bottom: 16px; }
  h1 { margin: 0; font-size: 22px; color: ${data.ok ? 'var(--pass)' : 'var(--fail)'}; }
  .muted { color: var(--muted); font-weight: normal; }
  .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .stat, .filter { border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; background: var(--panel); color: var(--fg); font: inherit; }
  .filter { cursor: pointer; }
  .filter[aria-pressed="true"] { border-color: var(--fg); font-weight: 600; }
  .stat b { font-size: 16px; margin-right: 4px; }
  .file { border: 1px solid var(--line); border-radius: 8px; margin-bottom: 12px; overflow: hidden; }
  .file > summary { padding: 10px 14px; background: var(--panel); cursor: pointer; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  .dot.passed { background: var(--pass); } .dot.failed { background: var(--fail); }
  .suite { margin-left: 14px; border-left: 2px solid var(--line); }
  .suite-name { padding: 6px 12px 2px; font-weight: 600; }
  .test { display: grid; grid-template-columns: 72px 1fr auto; gap: 4px 12px; align-items: start; padding: 5px 12px; border-top: 1px solid var(--line); }
  .suite .test { border-top: none; }
  .badge { font-size: 11px; font-weight: 600; text-transform: uppercase; text-align: center; border-radius: 10px; padding: 1px 6px; }
  .badge.passed { color: var(--pass); background: var(--pass-bg); }
  .badge.failed { color: var(--fail); background: var(--fail-bg); }
  .badge.skipped { color: var(--skip); background: var(--skip-bg); }
  .time { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .error { grid-column: 1 / -1; }
  pre { margin: 6px 0 0; padding: 8px 10px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .message { background: var(--fail-bg); color: var(--fail); }
  .diff, .stack { background: var(--panel); color: var(--fg); }
  .stack { color: var(--muted); }
  .error-box { border: 1px solid var(--fail); border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; }
  .error-title { font-weight: 600; color: var(--fail); }
  body[data-filter="failed"] .test:not([data-state="failed"]),
  body[data-filter="passed"] .test:not([data-state="passed"]),
  body[data-filter="skipped"] .test:not([data-state="skipped"]) { display: none; }
  body[data-filter="failed"] .file[data-failed="false"] { display: none; }
</style>
</head>
<body data-filter="all">
<main>
  <header>
    <h1>${headline}</h1>
    <span class="muted">${totals.total} tests in ${ms(data.duration)} · ${esc(data.when.toLocaleString())}</span>
  </header>
  <div class="stats">
    <span class="stat"><b style="color: var(--pass)">${totals.passed}</b> passed</span>
    <span class="stat"><b style="color: var(--fail)">${totals.failed}</b> failed</span>
    <span class="stat"><b style="color: var(--skip)">${totals.skipped}</b> skipped</span>
    ${totals.errors > 0 ? `<span class="stat"><b style="color: var(--fail)">${totals.errors}</b> errors outside tests</span>` : ''}
  </div>
  <div class="stats" role="group" aria-label="Show">
    <button class="filter" data-show="all" aria-pressed="true">All</button>
    <button class="filter" data-show="failed" aria-pressed="false">Failed</button>
    <button class="filter" data-show="passed" aria-pressed="false">Passed</button>
    <button class="filter" data-show="skipped" aria-pressed="false">Skipped</button>
  </div>
  ${data.errors}
  ${data.files}
</main>
<script>
  for (const button of document.querySelectorAll('.filter')) {
    button.addEventListener('click', () => {
      document.body.dataset.filter = button.dataset.show;
      for (const b of document.querySelectorAll('.filter')) b.setAttribute('aria-pressed', String(b === button));
    });
  }
</script>
</body>
</html>
`;
}
