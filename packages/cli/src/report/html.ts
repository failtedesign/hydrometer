/** Small helpers for writing the report's HTML as strings. */

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A table cell: text, a number, or HTML with the value it sorts by. */
export type Cell = string | number | null | { html: string; sort: string | number };

export interface TableOptions {
  /** What to show instead of an empty table. */
  empty?: string;
  /** Columns holding numbers, aligned right. */
  numeric?: number[];
  caption?: string;
}

/** A table sortable by any column: the inline script sorts it by each cell's `data-v`. */
export function table(head: string[], rows: Cell[][], options: TableOptions = {}): string {
  if (rows.length === 0) return `<p class="empty">${esc(options.empty ?? 'None.')}</p>`;
  const numeric = new Set(options.numeric ?? []);
  const cls = (i: number) => (numeric.has(i) ? ' class="num"' : '');
  const th = head.map((h, i) => `<th scope="col"${cls(i)}><button type="button">${esc(h)}</button></th>`).join('');
  const body = rows
    .map((row) => `<tr>${row.map((cell, i) => {
      if (cell !== null && typeof cell === 'object') return `<td${cls(i)} data-v="${esc(cell.sort)}">${cell.html}</td>`;
      return `<td${cls(i)} data-v="${esc(cell ?? '')}">${esc(cell ?? '')}</td>`;
    }).join('')}</tr>`)
    .join('\n');
  const caption = options.caption ? `<caption>${esc(options.caption)}</caption>` : '';
  return `<div class="table"><table class="sortable">${caption}<thead><tr>${th}</tr></thead><tbody>\n${body}\n</tbody></table></div>`;
}

export function section(id: string, title: string, body: string, level = 2): string {
  return `<section id="${esc(id)}"><h${level}>${esc(title)}</h${level}>\n${body}\n</section>`;
}

/**
 * A section of detail, collapsed until opened, with its count in its heading so the report reads short
 * but keeps everything. It opens without JavaScript; with it, a link into it opens it too.
 */
export function detailSection(id: string, title: string, count: number | undefined, body: string, level = 2): string {
  const counted = count === undefined ? '' : ` <span class="count">(${count})</span>`;
  return `<details class="detail" id="${esc(id)}"><summary><h${level}>${esc(title)}${counted}</h${level}></summary>\n${body}\n</details>`;
}

/** A note saying why a number is missing or what to do. */
export function note(text: string): string {
  return `<p class="note">${esc(text)}</p>`;
}

export function link(href: string | undefined, text: string): string {
  return href ? `<a href="${esc(href)}">${esc(text)}</a>` : esc(text);
}

/** `87.5%`, or `–` when nothing was counted. */
export function pct(share: number | null | undefined): string {
  return share === null || share === undefined ? '–' : `${(Math.round(share * 1000) / 10).toFixed(1)}%`;
}

/** `15 Dec 2026, 21:34 UTC` from an ISO time. */
export function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** JSON that is safe inside a `<script>` element. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.5 var(--font-sans); color: var(--ink); background: var(--bg); }
h1, h2, h3 { font-family: var(--font-display); font-weight: 700; letter-spacing: -0.25px; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
.brand { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 16px; }
.logo { display: block; width: auto; height: 40px; max-width: 240px; }
.logo-dark { display: none; }
:root[data-theme="dark"] .logo-light { display: none; }
:root[data-theme="dark"] .logo-dark { display: block; }
:root[data-theme="dark"] .logo.plate { background: #fff; padding: 6px 10px; border-radius: 8px; height: 52px; }
@media screen and (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .logo-light { display: none; }
  :root:not([data-theme="light"]) .logo-dark { display: block; }
  :root:not([data-theme="light"]) .logo.plate { background: #fff; padding: 6px 10px; border-radius: 8px; height: 52px; }
}
.prepared { color: var(--muted); margin: 0; font-weight: 600; }
.made-with { margin-top: 8px; }
main { max-width: 1100px; margin: 0 auto; padding: 32px 24px 64px; }
header.top { border-bottom: 1px solid var(--line); margin-bottom: 24px; padding-bottom: 16px; }
h1 { font-size: 28px; margin: 0 0 4px; }
h2 { font-size: 21px; margin: 40px 0 12px; padding-top: 8px; border-top: 1px solid var(--line); }
h3 { font-size: 17px; margin: 24px 0 8px; }
.meta { color: var(--muted); margin: 0; }
nav.toc { background: var(--soft); border-radius: 12px; padding: 12px 16px; margin: 16px 0; }
nav.toc ol { margin: 4px 0 0; padding-left: 20px; columns: 2; }
a { color: var(--highlight); text-underline-offset: 2px; }
.stats { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0; }
.stat { background: var(--soft); border-radius: 8px; padding: 12px 16px; min-width: 150px; }
.stat b { display: block; font-size: 24px; }
.stat span { color: var(--muted); font-size: 13px; }
.table { overflow-x: auto; margin: 8px 0 16px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; }
caption { text-align: left; color: var(--muted); padding-bottom: 4px; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { background: var(--soft); white-space: nowrap; }
th button { all: unset; cursor: pointer; font-weight: 600; }
th button:hover { color: var(--highlight); }
th button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
th button::after { content: " ↕"; color: var(--muted); font-weight: 400; }
th[aria-sort] button::after { color: var(--highlight); }
th[aria-sort=ascending] button::after { content: " ↑"; }
th[aria-sort=descending] button::after { content: " ↓"; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.note { background: var(--warn-bg); color: var(--warn); border-radius: 6px; padding: 8px 12px; margin: 8px 0; }
.error { color: var(--bad); }
.empty { color: var(--muted); font-style: italic; }
details { border: 1px solid var(--line); border-radius: 6px; margin: 6px 0; }
details > summary { cursor: pointer; padding: 8px 12px; background: var(--soft); }
details > *:not(summary) { margin: 8px 12px; }
section.findings { background: var(--soft); border-radius: 8px; padding: 4px 20px 12px; margin: 16px 0 24px; }
section.findings h2 { border-top: none; margin-top: 12px; }
ul.findings { margin: 0; padding-left: 20px; }
ul.findings li { margin: 6px 0; }
.intro { max-width: 760px; }
details.detail { border: none; border-radius: 0; margin: 0; }
details.detail > summary { background: none; padding: 0; list-style: none; }
details.detail > summary::-webkit-details-marker { display: none; }
details.detail > summary > h2, details.detail > summary > h3 { display: flex; align-items: baseline; gap: 8px; }
details.detail > summary > :is(h2, h3)::before { content: "▸"; color: var(--muted); font-size: 0.8em; }
details.detail[open] > summary > :is(h2, h3)::before { content: "▾"; }
details.detail > *:not(summary) { margin: 8px 0; }
.count { color: var(--muted); font-weight: 400; }
details.repo { margin-top: 48px; }
details.repo > summary > h2 { font-size: 24px; border-top: 3px solid var(--ink); }
code { font: 13px var(--font-mono); }
footer { margin-top: 48px; color: var(--muted); font-size: 13px; }
@media print {
  body { font-size: 11pt; }
  main { max-width: none; padding: 0; }
  nav.toc, th button::after { display: none; }
  th button { cursor: auto; }
  details { border: none; }
  details > summary { background: none; padding: 4px 0; font-weight: 600; list-style: none; }
  details > summary::-webkit-details-marker { display: none; }
  tr, .stat, .note { break-inside: avoid; }
  thead { display: table-header-group; }
  h2, h3 { break-after: avoid; }
  a { color: inherit; text-decoration: none; }
}
`;

/**
 * Sorting, instance lists drawn when opened, and everything opened and drawn before printing.
 * Reads the instances from the `<script id="instances">` element.
 */
export const SCRIPT = `
(function () {
  var data = JSON.parse(document.getElementById('report-data').textContent);
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function draw(details) {
    if (details.dataset.drawn) return;
    details.dataset.drawn = '1';
    var group = data.groups[details.dataset.group];
    var repo = data.repos[group.repo];
    var rows = group.rows.map(function (r) {
      var file = data.files[r[0]];
      var where = file + ':' + r[1] + ':' + r[2];
      var href = repo.fileBase ? repo.fileBase + file.split('/').map(encodeURIComponent).join('/') + repo.lineAnchor + r[1] : '';
      var place = href ? '<a href="' + esc(href) + '">' + esc(where) + '</a>' : esc(where);
      return '<tr><td data-v="' + esc(file + ':' + String(r[1]).padStart(7, '0')) + '"><code>' + place + '</code></td><td data-v="' + esc(r[3]) + '">' + esc(r[3]) + '</td><td data-v="' + esc(r[4]) + '">' + esc(r[4]) + '</td><td data-v="' + esc(r[5]) + '">' + esc(r[5]) + '</td></tr>';
    }).join('');
    details.querySelector('.rows').innerHTML = '<div class="table"><table class="sortable"><thead><tr>' + (group.head || ['Where', 'Platform', 'Entry', 'Notes']).map(function (h) { return '<th scope="col"><button type="button">' + esc(h) + '</button></th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }
  document.addEventListener('toggle', function (e) {
    if (e.target.dataset && e.target.dataset.group !== undefined && e.target.open) draw(e.target);
  }, true);
  document.addEventListener('click', function (e) {
    var button = e.target.closest && e.target.closest('table.sortable th button');
    if (!button) return;
    var th = button.parentElement;
    var table = th.closest('table');
    var index = Array.prototype.indexOf.call(th.parentElement.children, th);
    var ascending = th.getAttribute('aria-sort') !== 'ascending';
    table.querySelectorAll('th').forEach(function (h) { h.removeAttribute('aria-sort'); });
    th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
    var body = table.tBodies[0];
    var rows = Array.prototype.slice.call(body.rows);
    var values = rows.map(function (r) { return r.cells[index].getAttribute('data-v') || ''; });
    var numeric = values.every(function (v) { return v === '' || !isNaN(Number(v)); });
    var order = rows.map(function (r, i) { return i; }).sort(function (a, b) {
      var x = values[a], y = values[b];
      var c = numeric ? (Number(x || -Infinity) - Number(y || -Infinity)) : x.localeCompare(y, undefined, { numeric: true });
      return (ascending ? c : -c) || a - b;
    });
    order.forEach(function (i) { body.appendChild(rows[i]); });
  });
  // A link into a collapsed section opens it, and every section around it.
  function openTo(id) {
    var el = id && document.getElementById(id);
    for (; el; el = el.parentElement) if (el.tagName === 'DETAILS') el.open = true;
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="#"]');
    if (a) openTo(decodeURIComponent(a.getAttribute('href').slice(1)));
  });
  window.addEventListener('hashchange', function () { openTo(decodeURIComponent(location.hash.slice(1))); });
  if (location.hash) openTo(decodeURIComponent(location.hash.slice(1)));
  window.addEventListener('beforeprint', function () {
    document.querySelectorAll('details').forEach(function (d) { if (d.dataset.group !== undefined) draw(d); d.open = true; });
  });
})();
`;
