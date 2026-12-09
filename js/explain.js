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
  if (!term) return { message: invalid };
  const message = "词库里没有「" + term + "」，可以在词库里添加";
  // 普通光标前的后缀只用于精确匹配，不能把未明确选中或括住的文字交给 AI。
  return raw == null ? { message } : { message, query: term };
}

function singular(word) {
  if (!/^[a-z]{4,}$/u.test(word)) return word;
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  // boxes、classes 去掉 es，services 等本身以 e 结尾的词只去掉 s。
  if (/(?:[sxz]|ch|sh|o)es$/u.test(word)) return word.slice(0, -2);
  return word.endsWith("ss") ? word : word.replace(/s$/u, "");
}

export function normalizeExplanationTerm(term) {
  return term.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    .replace(/[\s\p{Pd}_/]+/gu, " ").trim().replace(/['’]s(?= |$)/gu, "")
    .replace(/^(?:the|an?)(?: |$)/u, "").split(" ").map(singular).join(" ");
}

// 跳过共同前缀后，剩余的内容必须只差一次替换、插入或删除。
function oneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  if (a.length > b.length) [a, b] = [b, a];
  let i = 0;
  while (a[i] === b[i]) i++;
  return a.slice(a.length === b.length ? i + 1 : i) === b.slice(i + 1);
}

export function findExplanationCandidates(entries, query) {
  const key = normalizeExplanationTerm(query);
  if (!key) return [];
  const words = key.split(" ");
  const prefix = /^[a-z]{4,}$/u.test(key);
  const typo = key.replace(/[^a-z]/gu, "").length >= 5;
  const groups = { A: [], B: [], C: [], D: [] };
  for (const entry of entries) {
    const name = normalizeExplanationTerm(entry.term);
    if (!name) continue;
    const parts = name.split(" ");
    let grade;
    if (key === name) grade = "A";
    else if (words.every(word => parts.includes(word)) || parts.every(word => words.includes(word))) grade = "B";
    else if (prefix && parts.some(word => word.startsWith(key))) grade = "C";
    else if (typo && (oneEdit(key, name) || parts.some(word => oneEdit(key, word)))) grade = "D";
    else continue;
    groups[grade].push({ entry, grade });
  }
  const best = Object.values(groups).find(group => group.length) ?? [];
  return best.sort((a, b) => a.entry.term.length - b.entry.term.length);
}

const abbreviations = new Set([
  "u.s.", "u.k.", "u.n.", "e.u.", "e.g.", "i.e.", "etc.", "vs.", "v.", "cf.", "al.",
  "dr.", "mr.", "mrs.", "ms.", "prof.", "st.", "no.", "inc.", "ltd.", "co.", "corp.",
  "jan.", "feb.", "mar.", "apr.", "may.", "jun.", "jul.", "aug.", "sep.", "sept.", "oct.", "nov.", "dec.",
  "approx.", "ca."
]);

function isAbbreviation(line, period) {
  let start = period;
  while (start > 0 && /[\p{Script=Latin}.]/u.test(line[start - 1])) start--;
  const word = line.slice(start, period + 1).toLowerCase();
  return abbreviations.has(word) || /^(?:\p{Script=Latin}\.)+$/u.test(word);
}

export function firstSentence(definition) {
  const line = definition.replace(/[\r\n\v\f\u2028\u2029]+/gu, " ").trim();
  // 英文句点后须有空白和下一句的开头（或文末），自然排除小数、版本号及网址内部的点。
  // 末尾单独的 … 表示后文省略。缩写在句末也宁可多取一句。
  const endings = /[。！？；]|[!?;](?=\s|$)|\.(?=$|\s+(?:[\p{Lu}\p{Nd}"'“‘「『(（\p{Script=Han}]|…$))/gu;
  for (const match of line.matchAll(endings)) {
    if (match[0] === "." && isAbbreviation(line, match.index)) continue;
    return line.slice(0, match.index + 1);
  }
  return line;
}

export function explanationParagraphs({ term, definition, brief, parts = [] }) {
  return [term + "：" + (brief || firstSentence(definition)),
    ...parts.map((part, index) => (index + 1) + ". " + part)];
}
