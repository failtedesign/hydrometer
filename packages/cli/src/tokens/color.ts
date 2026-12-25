/**
 * Colors as CSS writes them, and how far apart two are. Colors are compared in sRGB:
 * hex, rgb(), hsl(), hwb(), the named colors, and oklch() and oklab(), which Tailwind 4 writes its
 * palette in, clipped to sRGB. Others, such as lab() or color(), are still colors, so
 * they're counted, but no token is suggested for them.
 */

/** Red, green and blue from 0 to 255, and alpha from 0 to 1. */
export type Rgba = [number, number, number, number];

/** The CSS named colors, by lowercase name. `transparent` and `currentcolor` are keywords, not colors. */
const NAMED: Record<string, string> = {
  aliceblue: 'f0f8ff', antiquewhite: 'faebd7', aqua: '00ffff', aquamarine: '7fffd4', azure: 'f0ffff', beige: 'f5f5dc', bisque: 'ffe4c4',
  black: '000000', blanchedalmond: 'ffebcd', blue: '0000ff', blueviolet: '8a2be2', brown: 'a52a2a', burlywood: 'deb887', cadetblue: '5f9ea0',
  chartreuse: '7fff00', chocolate: 'd2691e', coral: 'ff7f50', cornflowerblue: '6495ed', cornsilk: 'fff8dc', crimson: 'dc143c', cyan: '00ffff',
  darkblue: '00008b', darkcyan: '008b8b', darkgoldenrod: 'b8860b', darkgray: 'a9a9a9', darkgreen: '006400', darkgrey: 'a9a9a9',
  darkkhaki: 'bdb76b', darkmagenta: '8b008b', darkolivegreen: '556b2f', darkorange: 'ff8c00', darkorchid: '9932cc', darkred: '8b0000',
  darksalmon: 'e9967a', darkseagreen: '8fbc8f', darkslateblue: '483d8b', darkslategray: '2f4f4f', darkslategrey: '2f4f4f',
  darkturquoise: '00ced1', darkviolet: '9400d3', deeppink: 'ff1493', deepskyblue: '00bfff', dimgray: '696969', dimgrey: '696969',
  dodgerblue: '1e90ff', firebrick: 'b22222', floralwhite: 'fffaf0', forestgreen: '228b22', fuchsia: 'ff00ff', gainsboro: 'dcdcdc',
  ghostwhite: 'f8f8ff', gold: 'ffd700', goldenrod: 'daa520', gray: '808080', green: '008000', greenyellow: 'adff2f', grey: '808080',
  honeydew: 'f0fff0', hotpink: 'ff69b4', indianred: 'cd5c5c', indigo: '4b0082', ivory: 'fffff0', khaki: 'f0e68c', lavender: 'e6e6fa',
  lavenderblush: 'fff0f5', lawngreen: '7cfc00', lemonchiffon: 'fffacd', lightblue: 'add8e6', lightcoral: 'f08080', lightcyan: 'e0ffff',
  lightgoldenrodyellow: 'fafad2', lightgray: 'd3d3d3', lightgreen: '90ee90', lightgrey: 'd3d3d3', lightpink: 'ffb6c1', lightsalmon: 'ffa07a',
  lightseagreen: '20b2aa', lightskyblue: '87cefa', lightslategray: '778899', lightslategrey: '778899', lightsteelblue: 'b0c4de',
  lightyellow: 'ffffe0', lime: '00ff00', limegreen: '32cd32', linen: 'faf0e6', magenta: 'ff00ff', maroon: '800000',
  mediumaquamarine: '66cdaa', mediumblue: '0000cd', mediumorchid: 'ba55d3', mediumpurple: '9370db', mediumseagreen: '3cb371',
  mediumslateblue: '7b68ee', mediumspringgreen: '00fa9a', mediumturquoise: '48d1cc', mediumvioletred: 'c71585', midnightblue: '191970',
  mintcream: 'f5fffa', mistyrose: 'ffe4e1', moccasin: 'ffe4b5', navajowhite: 'ffdead', navy: '000080', oldlace: 'fdf5e6', olive: '808000',
  olivedrab: '6b8e23', orange: 'ffa500', orangered: 'ff4500', orchid: 'da70d6', palegoldenrod: 'eee8aa', palegreen: '98fb98',
  paleturquoise: 'afeeee', palevioletred: 'db7093', papayawhip: 'ffefd5', peachpuff: 'ffdab9', peru: 'cd853f', pink: 'ffc0cb', plum: 'dda0dd',
  powderblue: 'b0e0e6', purple: '800080', rebeccapurple: '663399', red: 'ff0000', rosybrown: 'bc8f8f', royalblue: '4169e1',
  saddlebrown: '8b4513', salmon: 'fa8072', sandybrown: 'f4a460', seagreen: '2e8b57', seashell: 'fff5ee', sienna: 'a0522d', silver: 'c0c0c0',
  skyblue: '87ceeb', slateblue: '6a5acd', slategray: '708090', slategrey: '708090', snow: 'fffafa', springgreen: '00ff7f',
  steelblue: '4682b4', tan: 'd2b48c', teal: '008080', thistle: 'd8bfd8', tomato: 'ff6347', turquoise: '40e0d0', violet: 'ee82ee',
  wheat: 'f5deb3', white: 'ffffff', whitesmoke: 'f5f5f5', yellow: 'ffff00', yellowgreen: '9acd32',
};

/** CSS color functions. Those past hwb() aren't sRGB, so they're colors that can't be compared. */
const FUNCTIONS = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i;

/** Whether a value, as written, is a color: a hex color, a color function or a named color. */
export function isColorLiteral(text: string): boolean {
  return /^#[0-9a-f]{3,8}$/i.test(text) || FUNCTIONS.test(text) || Object.hasOwn(NAMED, text.toLowerCase());
}

/** A color as sRGB, or undefined when it isn't one this can read. */
export function parseColor(text: string): Rgba | undefined {
  const t = text.trim().toLowerCase();
  const named = NAMED[t];
  if (named) return fromHex(named);
  if (t.startsWith('#')) return fromHex(t.slice(1));
  const ok = /^(oklch|oklab)\(\s*([^)]*)\)$/.exec(t);
  if (ok) return fromOk(ok[1] as 'oklch' | 'oklab', ok[2]!);
  const fn = /^(rgba?|hsla?|hwb)\(\s*([^)]*)\)$/.exec(t);
  if (!fn) return undefined;
  const args = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3 || args.length > 4) return undefined;
  const alpha = args[3] === undefined ? 1 : unit(args[3], 1);
  if (alpha === undefined) return undefined;
  if (fn[1]!.startsWith('rgb')) {
    const rgb = args.slice(0, 3).map((a) => unit(a, 255));
    if (rgb.some((c) => c === undefined)) return undefined;
    return [...(rgb as number[]).map((c) => clamp(c, 255)), clamp(alpha, 1)] as Rgba;
  }
  const hue = angle(args[0]!);
  const b = unit(args[1]!, 1);
  const c = unit(args[2]!, 1);
  if (hue === undefined || b === undefined || c === undefined) return undefined;
  const rgb = fn[1]!.startsWith('hsl') ? hslToRgb(hue, b, c) : hwbToRgb(hue, b, c);
  return [...rgb.map((v) => clamp(v * 255, 255)), clamp(alpha, 1)] as Rgba;
}

/** oklch() and oklab(), through linear sRGB, clipped to sRGB. */
function fromOk(kind: 'oklch' | 'oklab', body: string): Rgba | undefined {
  const args = body.split(/[\s,/]+/).filter(Boolean);
  if (args.length < 3 || args.length > 4) return undefined;
  const L = unit(args[0]!, 1);
  const alpha = args[3] === undefined ? 1 : unit(args[3], 1);
  if (L === undefined || alpha === undefined) return undefined;
  let a: number | undefined;
  let b: number | undefined;
  if (kind === 'oklch') {
    const c = unit(args[1]!, 0.4);
    const h = args[2] === 'none' ? 0 : angle(args[2]!);
    if (c === undefined || h === undefined) return undefined;
    a = c * Math.cos((h * Math.PI) / 180);
    b = c * Math.sin((h * Math.PI) / 180);
  } else {
    a = unit(args[1]!, 0.4);
    b = unit(args[2]!, 0.4);
    if (a === undefined || b === undefined) return undefined;
  }
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return [...linear.map((v) => clamp(gamma(Math.min(1, Math.max(0, v))) * 255, 255)), clamp(alpha, 1)] as Rgba;
}

function fromHex(hex: string): Rgba | undefined {
  if (!/^[0-9a-f]+$/i.test(hex) || ![3, 4, 6, 8].includes(hex.length)) return undefined;
  const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return [n(0), n(2), n(4), full.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
}

/** A number, or a percentage of `scale`. */
function unit(text: string, scale: number): number | undefined {
  const m = /^(-?\d*\.?\d+)(%?)$/.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]);
  return m[2] ? (n / 100) * scale : n;
}

function angle(text: string): number | undefined {
  const m = /^(-?\d*\.?\d+)(deg|turn|rad|grad)?$/.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]);
  const deg = m[2] === 'turn' ? n * 360 : m[2] === 'rad' ? (n * 180) / Math.PI : m[2] === 'grad' ? n * 0.9 : n;
  return ((deg % 360) + 360) % 360;
}

function clamp(n: number, max: number): number {
  return Math.min(max, Math.max(0, max === 1 ? Math.round(n * 1000) / 1000 : Math.round(n)));
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function hwbToRgb(h: number, w: number, b: number): [number, number, number] {
  if (w + b >= 1) {
    const gray = w / (w + b);
    return [gray, gray, gray];
  }
  return hslToRgb(h, 1, 0.5).map((c) => c * (1 - w - b) + w) as [number, number, number];
}

/** `#5b2bd6`, or `#5b2bd680` with alpha. */
export function hexOf([r, g, b, a]: Rgba): string {
  const two = (n: number) => n.toString(16).padStart(2, '0');
  return `#${two(r)}${two(g)}${two(b)}${a < 1 ? two(Math.round(a * 255)) : ''}`;
}

/** Whether two colors are the same, as CSS would draw them. */
export function sameColor(a: Rgba, b: Rgba): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && Math.abs(a[3] - b[3]) < 0.005;
}

/** CIELAB, under D65, from sRGB. */
export function lab([r, g, b]: Rgba): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/**
 * How different two colors look, as CIEDE2000: under 1 is hard to see, and around 2 is seen only
 * side by side. Alpha isn't part of it, so colors with different alpha are never compared.
 */
export function deltaE2000(a: Rgba, b: Rgba): number {
  return deltaE2000Lab(lab(a), lab(b));
}

/** CIEDE2000 between two CIELAB colors, as Sharma, Wu and Dalal (2005) give it. */
export function deltaE2000Lab([L1, a1, b1]: [number, number, number], [L2, a2, b2]: [number, number, number]): number {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (x: number, y: number) => (x === 0 && y === 0 ? 0 : ((Math.atan2(y, x) / rad) + 360) % 360);
  const h1p = hue(a1p, b1);
  const h2p = hue(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else hbarp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hbarp - 30) * rad) + 0.24 * Math.cos(2 * hbarp * rad) + 0.32 * Math.cos((3 * hbarp + 6) * rad) - 0.2 * Math.cos((4 * hbarp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}
