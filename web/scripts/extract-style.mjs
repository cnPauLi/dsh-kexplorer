#!/usr/bin/env node
/**
 * 从 kodbox 的压缩样式 static/style/dist/main.css 中抽取文件管理器相关规则。
 * 零第三方依赖：只用 node:fs / node:path / node:url。
 *
 * 用法：node web/scripts/extract-style.mjs
 * 输出：web/src/styles/extract/kodbox.css
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
const KODBOX_ROOT = path.resolve(WEB_ROOT, '..', 'kodbox');
const SRC = path.join(KODBOX_ROOT, 'static/style/dist/main.css');
const OUT = path.join(WEB_ROOT, 'src/styles/extract/kodbox.css');

/* ------------------------------------------------------------------ */
/* 白名单                                                              */
/* ------------------------------------------------------------------ */

// 选择器只要“包含”其中任一 token 就保留整条规则
const CONTAINS = [
  'frame-main-explorer', 'frame-main',
  'menu-left', 'menu-content', 'menu-body', 'menu-item', 'menu-header',
  'menu-dropdown', 'menu-show',
  'toolbar',
  'path-',
  'file-list', 'file-item', 'file-icon', 'file-preview', 'file-info',
  'file-cover', 'file-select', 'file-view',
  'tree',
  'kod-',
  'preview-',
  'hljs-',
  'dialog',
  'resizer',
  'explorer',
  'loading-',
  'icon-',
  'remixicon',
  'scrollbar',
  'drag-',
  // 弹窗模块样式：aui 皮肤（.aui-outer/.aui-header/.aui-title/.aui-close/.aui-content/.aui-buttons 等）
  // 与原 artDialog 类名（.artDialog，选择器已转小写，故用 artdialog 片段判断）
  'aui-', 'artdialog',
];

// 工具类：精确匹配（允许紧跟 : [ . # > + ~ 空格 等边界）
const CLASS_TOKENS = [
  '.hide', '.fl', '.fr', '.clearfix', '.ellipsis', '.text-ellipsis',
  '.box', '.user-select-none', '.disabled',
];

// 基础元素：标签名精确 + 边界判断
const ELEMENTS = new Set([
  'html', 'body', 'a', 'input', 'button', 'textarea', 'select', 'option',
  'img', 'ul', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'label', 'hr',
]);

const BOUNDARY = /[\s.:#>+~[,)\]]/;

function startsWithToken(sel, token) {
  if (sel === token) return true;
  if (!sel.startsWith(token)) return false;
  return BOUNDARY.test(sel[token.length]);
}

// 按 CSS 标识符片段包含：token 前面不能是字母/数字（`.artDialog` 不算命中 `dialog`）
function containsToken(sel, token) {
  let i = sel.indexOf(token);
  while (i !== -1) {
    if (i === 0) return true;
    if (!/[a-z0-9]/.test(sel[i - 1])) return true;
    i = sel.indexOf(token, i + 1);
  }
  return false;
}

function matchSingleSelector(rawPart) {
  const sel = rawPart.trim().toLowerCase();
  if (!sel) return false;

  if (sel === '*' || sel.startsWith('*:') || sel.startsWith('* ') || sel.startsWith('*[')) {
    return true;
  }
  if (sel === ':root' || sel.startsWith(':root:') || sel.startsWith(':root[')) {
    return true;
  }
  for (const token of CONTAINS) {
    if (containsToken(sel, token)) return true;
  }
  for (const token of CLASS_TOKENS) {
    if (startsWithToken(sel, token)) return true;
  }
  const tag = /^([a-z][a-z0-9]*)/.exec(sel);
  if (tag && ELEMENTS.has(tag[1])) {
    const rest = sel.slice(tag[1].length);
    if (rest === '' || BOUNDARY.test(rest[0])) return true;
  }
  return false;
}

function selectorMatches(selector) {
  return splitTopLevel(selector, ',').some(matchSingleSelector);
}

/* ------------------------------------------------------------------ */
/* 最小 CSS 扫描器                                                     */
/* ------------------------------------------------------------------ */

function skipString(css, i, end) {
  const quote = css[i];
  i++;
  while (i < end) {
    const c = css[i];
    if (c === '\\') { i += 2; continue; }
    if (c === quote) return i + 1;
    i++;
  }
  return end;
}

function skipComment(css, i, end) {
  const close = css.indexOf('*/', i + 2);
  return close === -1 || close + 2 > end ? end : close + 2;
}

// 扫描到 depth 0 的停止字符（跳过字符串/注释/括号/中括号内的内容）
function scanTo(css, i, end, stops) {
  let paren = 0;
  let bracket = 0;
  while (i < end) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') { i = skipComment(css, i, end); continue; }
    if (c === '"' || c === "'") { i = skipString(css, i, end); continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '(') { paren++; i++; continue; }
    if (c === ')') { if (paren > 0) paren--; i++; continue; }
    if (c === '[') { bracket++; i++; continue; }
    if (c === ']') { if (bracket > 0) bracket--; i++; continue; }
    if (paren === 0 && bracket === 0 && stops.includes(c)) return i;
    i++;
  }
  return end;
}

// 返回与 css[openIndex] === '{' 匹配的 '}' 下标
function findBlockEnd(css, openIndex, end) {
  let depth = 0;
  let i = openIndex;
  while (i < end) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') { i = skipComment(css, i, end); continue; }
    if (c === '"' || c === "'") { i = skipString(css, i, end); continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return end;
}

// 顶层（括号/字符串/注释之外）逗号切分
function splitTopLevel(text, sep) {
  const out = [];
  let start = 0;
  let i = 0;
  const end = text.length;
  let paren = 0;
  let bracket = 0;
  while (i < end) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') { i = skipComment(text, i, end); continue; }
    if (c === '"' || c === "'") { i = skipString(text, i, end); continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '(') paren++;
    else if (c === ')') { if (paren > 0) paren--; }
    else if (c === '[') bracket++;
    else if (c === ']') { if (bracket > 0) bracket--; }
    else if (c === sep && paren === 0 && bracket === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  out.push(text.slice(start));
  return out;
}

/* ------------------------------------------------------------------ */
/* 解析：把 CSS 拆成顶层条目                                           */
/* ------------------------------------------------------------------ */

const NESTED_AT = new Set(['media', 'supports', 'document', 'layer', 'container']);
const RAW_AT = new Set(['font-face', 'keyframes', '-webkit-keyframes', 'page']);
const DROPPED_AT_STATEMENT = new Set(['charset', 'import', 'namespace']);

function parseRules(css, start, end) {
  const items = [];
  let i = start;
  while (i < end) {
    // 跳过空白与注释
    while (i < end) {
      const c = css[i];
      if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f') { i++; continue; }
      if (c === '/' && css[i + 1] === '*') { i = skipComment(css, i, end); continue; }
      break;
    }
    if (i >= end) break;

    const ruleStart = i;

    if (css[i] === '@') {
      const m = /^@([-\w]+)/.exec(css.slice(i, Math.min(end, i + 48)));
      const name = m ? m[1].toLowerCase() : '';
      const bodyStart = i + (m ? m[0].length : 1);
      const stop = scanTo(css, bodyStart, end, '{;}');
      if (stop >= end || css[stop] === '}') {
        // 不完整的 at-rule，直接吞到结尾
        items.push({ kind: 'broken', raw: css.slice(ruleStart, stop) });
        i = stop + (stop < end ? 1 : 0);
        continue;
      }
      if (css[stop] === ';') {
        items.push({ kind: 'at-statement', name, raw: css.slice(ruleStart, stop + 1) });
        i = stop + 1;
        continue;
      }
      const prelude = css.slice(ruleStart, stop).trim();
      const blockEnd = findBlockEnd(css, stop, end);
      const inner = css.slice(stop + 1, blockEnd);
      const raw = css.slice(ruleStart, Math.min(blockEnd + 1, end));
      if (NESTED_AT.has(name)) {
        items.push({ kind: 'at-block', name, prelude, inner, raw });
      } else if (RAW_AT.has(name)) {
        items.push({ kind: 'at-raw', name, prelude, inner, raw });
      } else {
        items.push({ kind: 'at-unknown', name, prelude, inner, raw });
      }
      i = blockEnd + 1;
      continue;
    }

    const brace = scanTo(css, i, end, '{}');
    if (brace >= end) {
      items.push({ kind: 'broken', raw: css.slice(ruleStart, end) });
      break;
    }
    if (css[brace] === '}') {
      // 多余的右花括号，跳过
      i = brace + 1;
      continue;
    }
    const selector = css.slice(ruleStart, brace);
    const blockEnd = findBlockEnd(css, brace, end);
    items.push({
      kind: 'rule',
      selector: selector.trim(),
      raw: css.slice(ruleStart, Math.min(blockEnd + 1, end)),
    });
    i = blockEnd + 1;
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* 过滤与输出                                                          */
/* ------------------------------------------------------------------ */

let keptRules = 0;
let keptAtBlocks = 0;

function collect(items) {
  const parts = [];
  for (const item of items) {
    if (item.kind === 'rule') {
      if (selectorMatches(item.selector)) {
        parts.push(item.raw);
        keptRules++;
      }
      continue;
    }
    if (item.kind === 'at-statement') {
      if (DROPPED_AT_STATEMENT.has(item.name)) continue;
      parts.push(item.raw);
      continue;
    }
    if (item.kind === 'at-block') {
      const inner = collect(parseRules(item.inner, 0, item.inner.length));
      if (inner.length === 0) continue;
      parts.push(`${item.prelude}{${inner}}`);
      keptAtBlocks++;
      continue;
    }
    if (item.kind === 'at-raw') {
      parts.push(item.raw);
      continue;
    }
    // at-unknown / broken 一律丢弃
  }
  return parts.join('');
}

/* ------------------------------------------------------------------ */

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.error(`[extract-style] 输入文件不存在: ${SRC}`);
    process.exit(1);
  }

  const input = fs.readFileSync(SRC, 'utf8');
  const items = parseRules(input, 0, input.length);
  const body = collect(items);

  const header =
    '/*\n' +
    ' * 由 extract-style.mjs 从 static/style/dist/main.css 抽取，请勿手改。\n' +
    ' * 仅保留文件管理器自绘 UI 相关规则；重新生成: node web/scripts/extract-style.mjs\n' +
    ' */\n';

  const output = header + body + '\n';
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, output, 'utf8');

  const inSize = Buffer.byteLength(input, 'utf8');
  const outSize = Buffer.byteLength(output, 'utf8');

  console.log('[extract-style] 输入:', SRC);
  console.log('[extract-style] 输出:', OUT);
  console.log(`[extract-style] 输入大小: ${formatBytes(inSize)} (${inSize} B)`);
  console.log(`[extract-style] 输出大小: ${formatBytes(outSize)} (${outSize} B)`);
  console.log(`[extract-style] 保留规则数: ${keptRules}，保留 @ 嵌套块: ${keptAtBlocks}`);

  const assertions = [
    ['.file-list-list', true],
    ['.file-list-icon', true],
    ['.file-list-split', true],
    ['.tree-node', true],
    ['.toolbar-item', true],
    ['.path-item', true],
    ['.file-preview', true],
    ['kod-dialog', false],
    ['.hljs-keyword', true],
    ['.aui-outer', true],
    ['.aui-header', true],
    ['.aui-title', true],
    ['.aui-close', true],
    ['.aui-content', true],
    ['.aui-buttons', true],
    ['.dialog-file-panel', true],
    ['.artDialog', true],
  ];

  const missing = [];
  for (const [selector, required] of assertions) {
    const inOut = output.includes(selector);
    const inSrc = input.includes(selector);
    if (inOut) {
      console.log(`[extract-style] ✓ ${selector}`);
      continue;
    }
    if (!inSrc) {
      console.warn(`[extract-style] ! 原始 CSS 中不存在 ${selector}，跳过检查`);
      continue;
    }
    console.error(`[extract-style] ✗ 输出缺少 ${selector}`);
    if (required) missing.push(selector);
  }

  if (missing.length > 0) {
    console.error(`[extract-style] 断言失败，缺失: ${missing.join(', ')}`);
    process.exit(1);
  }
  console.log('[extract-style] 断言全部通过');
}

main();
