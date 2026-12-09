import { matchTermSuffix, termKey } from "./practice.js?v=13";

// 从光标分别向两端找最近的配对括号，跳过途中的完整括号。
function bracketBoundary(text, backwards) {
  let depth = 0;
  const step = backwards ? -1 : 1;
  for (let i = backwards ? text.length - 1 : 0; i >= 0 && i < text.length; i += step) {
    const open = text[i] === "(" || text[i] === "（";
    if (!open && text[i] !== ")" && text[i] !== "）") continue;
    if (open !== backwards) depth++;
    else if (!depth) return i;
    else depth--;
  }
  return -1;
}

const edges = /^[\s\p{P}]+|[\s\p{P}]+$/gu;
const invalid = "请只括住或选中一个词条";

export function findExplanation({ selection, before, after, inAnswer, moreBefore, moreAfter }, entries) {
  // 在 Word 里整行选中时，末尾可能附带一个段落标记。内部的段落标记不能忽略。
  let raw = selection?.replace(/(?:\r\n?|\n)$/u, "");
  if (raw == null && !inAnswer) {
    // 紧跟右括号时，按光标在该括号之前处理。
    const left = before.replace(/[)）]$/u, "");
    const right = before.slice(left.length) + after;
    const start = bracketBoundary(left, true), end = bracketBoundary(right, false);
    if (start !== -1 && end !== -1) raw = left.slice(start + 1) + right.slice(0, end);
    // 只有两侧都可能配对时才向 Word 请求段外的文字。跨段即拒绝，不按后缀误匹配。
    else if ((start !== -1 || moreBefore) && (end !== -1 || moreAfter)) {
      return start === -1 ? { readBefore: true } : { readAfter: true };
    }
  }
  let entry, term;
  if (raw != null) {
    if (!/^.{1,100}$/u.test(raw)) return { message: invalid };
    term = raw.replace(edges, "").replace(/^\d+[.．、)）]/u, "").replace(edges, "");
    const key = termKey(term);
    entry = entries.find(item => termKey(item.term) === key);
  } else {
    const prefix = before.slice(Math.max(before.lastIndexOf("\r"), before.lastIndexOf("\n")) + 1);
    entry = matchTermSuffix(prefix, entries);
    term = prefix.match(/[^\s()（）]+$/u)?.[0] ?? "";
  }
  if (entry) return { entry };
  return { message: term ? "词库里没有「" + term + "」，可以在词库里添加" : invalid };
}

export function firstSentence(definition) {
  const line = definition.replace(/[\r\n\v\f\u2028\u2029]+/gu, " ").trim();
  const end = line.search(/[。.!！?？;；]/u);
  return Array.from(end < 0 ? line : line.slice(0, end + 1)).slice(0, 120).join("");
}

export function explanationParagraphs({ term, definition, brief, parts = [] }) {
  return [term + "：" + (brief || firstSentence(definition)),
    ...parts.map((part, index) => (index + 1) + ". " + part)];
}
