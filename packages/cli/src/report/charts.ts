import { esc } from './html.js';

/**
 * Charts for the reports, drawn as inline SVG so a report stays one file that works offline
 * and without JavaScript. Every chart writes its numbers on it, has a text alternative, and sits
 * beside the table it comes from, so nothing depends on seeing the bars or telling colors apart.
 */

const WIDTH = 720;
const LABEL = 190;
const ROW = 30;
const BAR = 18;
const VALUE = 170;
const PLOT = WIDTH - LABEL - VALUE;

/** Text that fits a label column, cut with an ellipsis. */
function fit(text: string, max = 26): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function frame(id: string, title: string, description: string, height: number, body: string, legend = ''): string {
  return `<figure class="chart">
<svg viewBox="0 0 ${WIDTH} ${height}" width="100%" role="img" aria-labelledby="${esc(id)}-title ${esc(id)}-desc" preserveAspectRatio="xMinYMin meet">
<title id="${esc(id)}-title">${esc(title)}</title>
<desc id="${esc(id)}-desc">${esc(description)}</desc>
${body}
</svg>
<figcaption>${esc(title)}${legend}</figcaption>
</figure>`;
}

export interface Bar {
  label: string;
  /** From 0 to `max`. */
  value: number;
  /** The number written beside the bar, such as `85%` or `3 repos`. */
  text: string;
}

/** One horizontal bar per row, longest first as given, with each bar's number beside it. */
export function barChart(id: string, title: string, bars: Bar[], max: number): string {
  if (bars.length === 0 || max <= 0) return '';
  const height = bars.length * ROW + 8;
  const body = bars
    .map((b, i) => {
      const y = i * ROW + 4;
      const w = Math.max(0, Math.min(1, b.value / max)) * PLOT;
      return `<g><text class="label" x="${LABEL - 10}" y="${y + BAR / 2 + 5}" text-anchor="end">${esc(fit(b.label))}</text>`
        + `<rect class="track" x="${LABEL}" y="${y}" width="${PLOT}" height="${BAR}" rx="3"></rect>`
        + `<rect class="bar" x="${LABEL}" y="${y}" width="${w.toFixed(1)}" height="${BAR}" rx="3"></rect>`
        + `<text class="value" x="${LABEL + PLOT + 10}" y="${y + BAR / 2 + 5}">${esc(b.text)}</text></g>`;
    })
    .join('\n');
  const description = bars.map((b) => `${b.label}: ${b.text}`).join('; ');
  return frame(id, title, `${description}.`, height, body);
}

export interface Segment {
  /** A class giving the segment its fill: `ok`, `minor`, `major` or `none`. */
  kind: 'ok' | 'minor' | 'major' | 'none';
  value: number;
  /** Its name in the row's text, such as `up to date`. */
  name: string;
}

const KINDS: { kind: Segment['kind']; name: string }[] = [
  { kind: 'ok', name: 'Up to date' },
  { kind: 'minor', name: 'Behind on minors' },
  { kind: 'major', name: 'Behind on majors' },
  { kind: 'none', name: 'Not measured' },
];

/** One bar per row split into segments, with the counts written beside it, and a legend. */
export function stackedChart(id: string, title: string, rows: { label: string; segments: Segment[] }[]): string {
  if (rows.length === 0) return '';
  const height = rows.length * ROW + 8;
  const words = (segments: Segment[]) => segments.filter((s) => s.value > 0).map((s) => `${s.value} ${s.name}`).join(', ');
  const body = rows
    .map((r, i) => {
      const y = i * ROW + 4;
      const total = r.segments.reduce((n, s) => n + s.value, 0);
      let x = LABEL;
      const rects = r.segments
        .filter((s) => s.value > 0)
        .map((s) => {
          const w = total > 0 ? (s.value / total) * PLOT : 0;
          const rect = `<rect class="seg seg-${s.kind}" x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${BAR}"></rect>`;
          x += w;
          return rect;
        })
        .join('');
      return `<g><text class="label" x="${LABEL - 10}" y="${y + BAR / 2 + 5}" text-anchor="end">${esc(fit(r.label))}</text>${rects}`
        + `<text class="value" x="${LABEL + PLOT + 10}" y="${y + BAR / 2 + 5}">${esc(fit(words(r.segments), 30))}</text></g>`;
    })
    .join('\n');
  const used = new Set(rows.flatMap((r) => r.segments.filter((s) => s.value > 0).map((s) => s.kind)));
  const legend = `<span class="legend">${KINDS.filter((k) => used.has(k.kind)).map((k) => `<span><i class="swatch seg-${k.kind}"></i>${esc(k.name)}</span>`).join('')}</span>`;
  const description = rows.map((r) => `${r.label}: ${words(r.segments) || 'none'}`).join('; ');
  return frame(id, title, `${description}.`, height, body, legend);
}

/** One small line per row across the same points in time, from 0 to 1, with its first and last values written. */
export function trendChart(id: string, title: string, rows: { label: string; values: (number | null)[]; text: (v: number) => string }[], points: number): string {
  const drawn = rows.filter((r) => r.values.filter((v) => v !== null).length >= 2);
  if (drawn.length === 0 || points < 2) return '';
  const height = drawn.length * ROW + 8;
  const step = PLOT / (points - 1);
  const body = drawn
    .map((r, i) => {
      const top = i * ROW + 4;
      const yOf = (v: number) => (top + BAR - v * BAR).toFixed(1);
      const coords = r.values.map((v, j) => (v === null ? null : `${(LABEL + j * step).toFixed(1)},${yOf(v)}`)).filter((c): c is string => c !== null);
      const known = r.values.filter((v): v is number => v !== null);
      const first = known[0]!;
      const last = known[known.length - 1]!;
      const dots = r.values.map((v, j) => (v === null ? '' : `<circle class="dot" cx="${(LABEL + j * step).toFixed(1)}" cy="${yOf(v)}" r="2.5"></circle>`)).join('');
      return `<g><text class="label" x="${LABEL - 10}" y="${top + BAR / 2 + 5}" text-anchor="end">${esc(fit(r.label))}</text>`
        + `<line class="track-line" x1="${LABEL}" y1="${top + BAR}" x2="${LABEL + PLOT}" y2="${top + BAR}"></line>`
        + `<polyline class="line" points="${coords.join(' ')}"></polyline>${dots}`
        + `<text class="value" x="${LABEL + PLOT + 10}" y="${top + BAR / 2 + 5}">${esc(`${r.text(first)} → ${r.text(last)}`)}</text></g>`;
    })
    .join('\n');
  const description = drawn.map((r) => `${r.label}: ${r.values.map((v) => (v === null ? 'not scanned' : r.text(v))).join(', ')}`).join('; ');
  return frame(id, title, `${description}, oldest first.`, height, body);
}

/** The charts' styles, added to the report's. */
export const CHART_STYLE = `
figure.chart { margin: 12px 0 20px; max-width: 760px; }
figure.chart svg { display: block; overflow: visible; }
figure.chart text { font-size: 13px; fill: var(--ink); }
figure.chart text.value { font-variant-numeric: tabular-nums; fill: var(--muted); }
figure.chart .track { fill: var(--soft); }
figure.chart .bar { fill: var(--highlight); }
figure.chart .track-line { stroke: var(--line); stroke-width: 1; }
figure.chart .line { fill: none; stroke: var(--highlight); stroke-width: 2; }
figure.chart .dot { fill: var(--highlight); }
.seg-ok { fill: var(--ok); background: var(--ok); }
.seg-minor { fill: var(--warn); background: var(--warn); }
.seg-major { fill: var(--bad); background: var(--bad); }
.seg-none { fill: var(--none); background: var(--none); }
figure.chart .seg { stroke: var(--bg); stroke-width: 1; }
figcaption { color: var(--muted); font-size: 13px; margin-top: 4px; }
.legend { display: inline-flex; flex-wrap: wrap; gap: 12px; margin-left: 12px; }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
`;
