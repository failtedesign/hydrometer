/**
 * Finds the styles in markup: `<style>` elements, which are stylesheets, and static `style`
 * attributes, which are declarations. It reads HTML files, Vue single-file components (whose
 * top-level `<style>` blocks are elements too) and Angular templates. Comments and scripts are
 * skipped. A bound style, such as Vue's `:style` or Angular's `[style.color]`, is JavaScript, so it
 * isn't read here.
 */
import { closeQuote, type StyleSyntax } from './stylesheet.js';

export interface StyleBlock {
  text: string;
  /** Where the text starts in the file. */
  offset: number;
  syntax: StyleSyntax;
}

export interface MarkupStyles {
  /** `<style>` elements, with the syntax their `lang` gives. */
  sheets: StyleBlock[];
  /** Static `style` attribute values: lists of declarations. */
  attributes: StyleBlock[];
  /** `<style>` elements in a language that isn't read, such as `lang="stylus"`, at their offsets. */
  notRead: { offset: number; lang: string }[];
  /** Style bindings, whose values are expressions: Vue's `:style`, Angular's `[ngStyle]`, `[style]` and `[style.width.px]`. */
  bindings: StyleBinding[];
  /** `<script>` elements, for Vue's template bindings to find what they refer to. */
  scripts: { text: string; offset: number; lang: string }[];
  /** Static `class` attribute values, and the class in Angular's `[class.p-4]`, for Tailwind. */
  classes: { text: string; offset: number }[];
  /** Class bindings, whose values are expressions: Vue's `:class`, Angular's `[class]` and `[ngClass]`. */
  classBindings: { text: string; offset: number }[];
}

export interface StyleBinding {
  /** The expression, as written. */
  text: string;
  offset: number;
  /** For `[style.width.px]`, the property, `width`, and its unit, `px`. A whole style object otherwise. */
  property?: string;
  unit?: string;
}

const OBJECT_BINDINGS = new Set([':style', 'v-bind:style', '[ngstyle]', '[style]']);
const CLASS_BINDINGS = new Set([':class', 'v-bind:class', '[class]', '[ngclass]', '[classname]']);

export function scanMarkup(text: string): MarkupStyles {
  const styles: MarkupStyles = { sheets: [], attributes: [], notRead: [], bindings: [], scripts: [], classes: [], classBindings: [] };
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    const name = /^<([a-zA-Z][\w:.-]*)/.exec(text.slice(lt, lt + 64));
    if (!name) {
      i = lt + 1;
      continue;
    }
    const tag = name[1]!.toLowerCase();
    // The tag's attributes, to its closing ">".
    let j = lt + name[0].length;
    const attributes = new Map<string, { value: string; offset: number; nameAt: number }>();
    while (j < text.length && text[j] !== '>') {
      if (text[j] === '/' || /\s/.test(text[j]!)) {
        j++;
        continue;
      }
      const attr = /^[^\s=>/"']+/.exec(text.slice(j, j + 256));
      if (!attr) {
        j++;
        continue;
      }
      const attrName = attr[0];
      const nameAt = j;
      j += attrName.length;
      while (/\s/.test(text[j] ?? '')) j++;
      if (text[j] !== '=') {
        attributes.set(attrName, { value: '', offset: j, nameAt });
        continue;
      }
      j++;
      while (/\s/.test(text[j] ?? '')) j++;
      if (text[j] === '"' || text[j] === "'") {
        const close = closeQuoteAcrossLines(text, j);
        attributes.set(attrName, { value: text.slice(j + 1, close), offset: j + 1, nameAt });
        j = close + 1;
      } else {
        const bare = /^[^\s>]*/.exec(text.slice(j))![0];
        attributes.set(attrName, { value: bare, offset: j, nameAt });
        j += bare.length;
      }
    }
    const style = attributes.get('style');
    if (style && style.value.trim()) styles.attributes.push({ text: style.value, offset: style.offset, syntax: 'css' });
    const classes = attributes.get('class');
    if (classes && classes.value.trim()) styles.classes.push({ text: classes.value, offset: classes.offset });
    for (const [attrName, { value, offset, nameAt }] of attributes) {
      const toggled = /^\[class\.(.+)\]$/.exec(attrName);
      if (toggled) styles.classes.push({ text: toggled[1]!, offset: nameAt + '[class.'.length });
      if (!value.trim()) continue;
      const lower = attrName.toLowerCase();
      if (CLASS_BINDINGS.has(lower)) styles.classBindings.push({ text: value, offset });
      if (OBJECT_BINDINGS.has(lower)) styles.bindings.push({ text: value, offset });
      const one = /^\[style\.([\w-]+)(?:\.(\w+|%))?\]$/i.exec(attrName);
      if (one) styles.bindings.push({ text: value, offset, property: one[1]!, ...(one[2] ? { unit: one[2] } : {}) });
    }
    i = j + 1;
    // The contents of <script> and <style> aren't markup.
    if (tag === 'script' || tag === 'style') {
      const close = text.toLowerCase().indexOf(`</${tag}`, i);
      const end = close < 0 ? text.length : close;
      if (tag === 'script') styles.scripts.push({ text: text.slice(i, end), offset: i, lang: (attributes.get('lang')?.value ?? 'js').toLowerCase() });
      if (tag === 'style') {
        const lang = (attributes.get('lang')?.value ?? 'css').toLowerCase();
        if (lang === 'css' || lang === 'scss' || lang === 'less' || lang === 'postcss') {
          styles.sheets.push({ text: text.slice(i, end), offset: i, syntax: lang === 'postcss' ? 'css' : (lang as StyleSyntax) });
        } else {
          styles.notRead.push({ offset: lt, lang });
        }
      }
      i = end;
    }
  }
  return styles;
}

/** Attribute values may run over several lines, unlike strings in CSS. */
function closeQuoteAcrossLines(text: string, open: number): number {
  const close = text.indexOf(text[open]!, open + 1);
  return close < 0 ? text.length : close;
}

export { closeQuote };
