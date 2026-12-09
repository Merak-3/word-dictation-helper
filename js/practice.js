// Offsets are UTF-16 indices into the original text, including its line breaks.
export const termKey = term => term.trim().toLowerCase();

// Exclude both the unchanged prefix and suffix. A moved caret or an edit
// elsewhere in a paragraph must not reactivate an existing opening bracket.
export function insertedAt(previous, current, index) {
  if (previous === undefined) return true;
  let left = 0, right = 0;
  while (left < Math.min(previous.length, current.length) && previous[left] === current[left]) left++;
  while (right < Math.min(previous.length, current.length) - left &&
         previous.at(-1 - right) === current.at(-1 - right)) right++;
  return index >= left && index < current.length - right;
}

export function matchTerm(beforeCaret, entries) {
  if (!/[（(]$/u.test(beforeCaret)) return null;
  return matchTermSuffix(beforeCaret.slice(0, -1), entries);
}

export function matchTermSuffix(before, entries) {
  let best = null;
  for (const entry of entries) {
    const length = entry.term.length;
    if (length > before.length || length <= (best?.term.length ?? 0)) continue;
    if (before.slice(-length).toLowerCase() !== termKey(entry.term)) continue;
    if (length === before.length || /[\s\p{P}]$/u.test(before.slice(0, -length))) best = entry;
  }
  return best;
}

export const scanLimit = 5;

// 段落按正文顺序排列，最后一段只含光标前的文字。两种括号共用一个计数器。
function scanBrackets(paragraphs, entries, first) {
  let depth = 0;
  for (let p = paragraphs.length - 1; p >= first; p--) {
    const text = paragraphs[p];
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === ")" || text[i] === "）") depth++;
      if (text[i] !== "(" && text[i] !== "（") continue;
      if (depth) {
        depth--;
        continue;
      }
      const entry = matchTerm(text.slice(0, i + 1), entries);
      if (entry) return { trigger: { entry, paragraph: p, index: i }, depth };
    }
  }
  return { trigger: null, depth };
}

export function findTrigger(paragraphs, entries) {
  return scanBrackets(paragraphs, entries, Math.max(0, paragraphs.length - scanLimit)).trigger;
}

// 只在手动请求时检查已读到的作答。已跟踪的长答案不受补登记的五段限制。
export function isCurrentAnswer(answer, entries) {
  if (!/[()（）]/u.test(answer)) return true;
  const { trigger, depth } = scanBrackets(answer.split(/\r\n?|\n/u), entries, 0);
  return !trigger && depth === 0; // 有更新的开头，或原来的左括号已被配对。
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー々]/u;
const edges = /^\p{P}+|\p{P}+$/gu;

export function tokenize(text, punctuationCounts = false) {
  const tokens = [];
  function add(start, end, isCjk = false) {
    const raw = text.slice(start, end);
    const word = punctuationCounts ? raw : raw.replace(edges, "");
    if (!word) return;
    start += raw.indexOf(word);
    tokens.push({ text: word, key: word.normalize("NFC").toLowerCase(), start,
      end: start + word.length, cjk: isCjk });
  }
  let start = 0;
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const char = match[0];
    const chinese = cjk.test(char);
    if (!chinese && !/\s/u.test(char)) continue;
    add(start, match.index);
    start = match.index + char.length;
    if (chinese) add(match.index, start, true);
  }
  add(start, text.length);
  return tokens;
}

export function hintText(token, level) {
  if (token.cjk || level >= 2) return token.text;
  return token.text.match(/^.\p{M}*/u)[0];
}

export function startPractice(entry) {
  return { term: entry.term, definition: entry.definition, hintCount: 0,
    hinted: new Map(), visibleHint: null, following: null };
}

// 只为提示构造宽松匹配的词形。中文、标点和数字仍逐字比较。
function hintWord({ key, cjk }) {
  if (cjk || !/^\p{L}+$/u.test(key)) return { key };
  const forms = [key];
  for (const suffix of ["s", "es", "ed", "d", "ing"]) {
    if (key.endsWith(suffix) && key.length >= suffix.length + 2) forms.push(key.slice(0, -suffix.length));
  }
  return { key, forms, letters: Array.from(key) };
}

// 只关心两次编辑以内的结果。跳过相同前缀，遇到不同字母才尝试替换、插入或删除。
function withinTwoEdits(a, b, i = 0, j = 0, left = 2) {
  if (Math.abs((a.length - i) - (b.length - j)) > left) return false;
  while (i < a.length && a[i] === b[j]) { i++; j++; }
  if (i === a.length || j === b.length) return true;
  return left > 0 && (withinTwoEdits(a, b, i + 1, j + 1, left - 1) ||
    withinTwoEdits(a, b, i + 1, j, left - 1) || withinTwoEdits(a, b, i, j + 1, left - 1));
}

function hintAlignment(expected, actual) {
  const matches = [];
  // 首先最大化对齐词数，长度相同的路径优先保留原词，避免近似词抢走精确匹配。
  const unit = Math.min(expected.length, actual.length) + 1;
  function weight(a, b) {
    if (a.key === b.key) return unit + 1;
    if (!a.forms || !b.forms) return 0;
    if (a.forms.some(form => b.forms.includes(form))) return unit;
    return a.letters.length >= 5 && b.letters.length >= 5 && withinTwoEdits(a.letters, b.letters) ? unit : 0;
  }
  align(expected.map(hintWord), actual.map(hintWord), 0, 0, matches, weight);
  return matches;
}

function nextIndex(matches) {
  return (matches.at(-1)?.[0] ?? -1) + 1;
}

// 英文词尾的撇号或连字符可能是单词的一部分（如 don' 和 well-）。
// 分词会剥掉末尾标点，判断前缀时要保留光标前的原文和组合音标。
function letterAt(expected, actual, answer, index, actualIndex) {
  const target = expected[index];
  if (!target) return null;
  const word = actual[actualIndex];
  let text = hintText(target, 1);
  if (word) {
    const prefix = answer.slice(word.start);
    if (word.cjk || target.cjk || !target.key.startsWith(prefix.normalize("NFC").toLowerCase())) {
      return { mismatch: true };
    }
    const letters = /\P{M}\p{M}*|\p{M}+/gu;
    text = target.text.match(letters)[prefix.match(letters).length];
    if (!text) return { mismatch: true };
  }
  return { index, actualIndex, level: 1, text, follow: true };
}

// The caller commits the new state only once Word has inserted the control.
export function nextHint(session, answer, {
  punctuationCounts = false, hintMode = "firstLetter", autoHintAfterSpace = false
} = {}) {
  const actual = tokenize(answer, punctuationCounts);
  const expected = tokenize(session.definition, punctuationCounts);
  const last = actual.at(-1);
  if (hintMode === "letterByLetter" && last && !last.cjk && !/\s$/u.test(answer)) {
    // 先对齐已写完的部分。仍在输入的 keep 应提示 s，不能被宽松匹配提前判为 keeps。
    const index = nextIndex(hintAlignment(expected, actual.slice(0, -1)));
    const partial = letterAt(expected, actual, answer, index, actual.length - 1);
    if (partial && !partial.mismatch) return partial;
    // 已经跟随过的当前词仍须拼对。否则把 keept 当作 keeps 会让重试直接跳到下一词。
    if (last.end === answer.length && last.key !== expected[index]?.key &&
        session.hinted.get(index) === actual.length - 1) return { mismatch: true };
  }
  const matches = hintAlignment(expected, actual);
  const index = nextIndex(matches);
  const token = expected[index];
  if (!token) return null;
  if (hintMode === "letterByLetter") {
    return letterAt(expected, actual, answer, index, actual.length);
  }
  if (hintMode === "wholeWord" && autoHintAfterSpace) return wholeHint(token, index, actual.length, answer);
  const repeated = session.visibleHint?.index === index && session.visibleHint.actualIndex === actual.length;
  const level = !token.cjk && (hintMode === "wholeWord" || repeated) ? 2 : 1;
  return { index, actualIndex: actual.length, level, text: hintText(token, level) };
}

function wholeHint(token, index, actualIndex, answer) {
  return { index, actualIndex, level: token.cjk ? 1 : 2, text: token.text,
    follow: true, mode: "wholeWord", prefix: answer };
}

// 整词跟随保留已经读到的作答。开始拼写后不再显示灰字，只记住正在等哪个词。
function followWholeWord(session, answer, punctuationCounts) {
  const previous = session.following;
  if (!answer.startsWith(previous.prefix)) return null;
  if (answer === previous.prefix) return previous; // 插件自身写入产生的事件。
  const actual = tokenize(answer, punctuationCounts);
  if (actual.length <= previous.actualIndex) {
    // 在上一词末尾按提示键后，允许先补一个空格。
    return previous.text && /^\s+$/u.test(answer.slice(previous.prefix.length))
      ? { ...previous, prefix: answer } : null;
  }
  const expected = tokenize(session.definition, punctuationCounts);
  const last = actual.at(-1);
  const complete = last.cjk || /\s$/u.test(answer);
  const finished = complete ? actual : actual.slice(0, -1);
  let index = previous.index;
  if (finished.length > previous.actualIndex) {
    // 跟随只接受精确拼写。对齐可容忍提示前的漏词，不能把 keep 当作打对了 keeps。
    const matches = hintAlignment(expected, finished);
    const added = matches.filter(([, position]) => position >= previous.actualIndex);
    if (added.length !== finished.length - previous.actualIndex || added[0][0] !== index ||
        added.some(([i, j]) => expected[i].key !== finished[j].key)) return null;
    index = nextIndex(matches);
  }
  const target = expected[index];
  if (!target) return null;
  if (complete) return wholeHint(target, index, actual.length, answer);
  // 拼完英文词仍要等空白。默认忽略词尾标点，词内的撇号、连字符保留用于前缀检查。
  const typed = answer.slice(last.start).normalize("NFC").toLowerCase();
  if (last.key === target.key) {
    if (!expected[index + 1]) return null;
  } else if (!target.key.startsWith(typed)) return null;
  return { mode: "wholeWord", index, actualIndex: finished.length, prefix: answer };
}

// 只有手动提示才能启动跟随。一次事件可能合并了若干次输入，逐词检查中间
// 的内容，跳过已拼完的词。仅等分隔符时不显示灰字，打错或到末尾就结束。
export function followHint(session, answer, { hintMode, punctuationCounts, autoHintAfterSpace }) {
  const previous = session.following;
  if (previous?.mode === "wholeWord") {
    return hintMode === "wholeWord" && autoHintAfterSpace ? followWholeWord(session, answer, punctuationCounts) : null;
  }
  if (!previous || hintMode !== "letterByLetter") return null;
  if (previous.pausedAt !== undefined && !answer.startsWith(previous.pausedAt)) return null;
  if (previous.waitingForSpace && (!autoHintAfterSpace || !answer.startsWith(previous.waitingForSpace))) return null;
  const expected = tokenize(session.definition, punctuationCounts);
  const actual = tokenize(answer, punctuationCounts);
  let { index, actualIndex } = previous;
  if (actual.length < actualIndex) return null;
  while (actual[actualIndex] && actual[actualIndex].key === expected[index]?.key) {
    if (!autoHintAfterSpace || !expected[index + 1]) return null;
    if (actual[actualIndex].end === answer.length) return { index, actualIndex, waitingForSpace: answer };
    if (actual[actualIndex + 1]?.start === actual[actualIndex].end) return null;
    index++;
    actualIndex++;
  }
  if (actualIndex < actual.length - 1) return null;
  const hint = letterAt(expected, actual, answer, index, actualIndex);
  return hint?.mismatch ? null : hint;
}

export function recordHint(session, hint, automatic = false) {
  session.visibleHint = hint;
  session.following = hint.follow ? hint : null;
  session.hinted.set(hint.index, hint.actualIndex);
  if (!automatic) session.hintCount++;
}

export function hintPassed(session, answer, punctuationCounts = false) {
  const hint = session.visibleHint;
  if (!hint) return false;
  const actual = tokenize(answer, punctuationCounts);
  const expected = tokenize(session.definition, punctuationCounts);
  // 完成或跳过目标词时按对齐结果判断。只打出一个字母时也要在新词开始时撤下灰字。
  const matches = hintAlignment(expected, actual);
  const next = nextIndex(matches);
  if (next !== hint.index) return next > hint.index;
  return actual.length > hint.actualIndex && (matches.at(-1)?.[1] ?? -1) < actual.length - 1;
}

// Hirschberg's LCS keeps only two rows instead of allocating a sentence-sized
// square matrix. Matches retain both indices, including repeated occurrences.
function scores(a, b, weight) {
  let prev = new Uint32Array(b.length + 1);
  let row = new Uint32Array(b.length + 1);
  for (const token of a) {
    for (let j = 1; j <= b.length; j++) {
      const points = weight(token, b[j - 1]);
      row[j] = Math.max(prev[j], row[j - 1], prev[j - 1] + points);
    }
    [prev, row] = [row, prev];
  }
  return prev;
}

function align(expected, actual, i, j, matches, weight) {
  if (!expected.length || !actual.length) return;
  if (expected.length === 1) {
    let index = -1, best = 0;
    for (let k = 0; k < actual.length; k++) {
      const points = weight(expected[0], actual[k]);
      if (points > best) { index = k; best = points; }
    }
    if (index >= 0) matches.push([i, j + index]);
    return;
  }
  const mid = Math.floor(expected.length / 2);
  const left = scores(expected.slice(0, mid), actual, weight);
  const right = scores(expected.slice(mid).reverse(), actual.slice().reverse(), weight);
  let best = -1, cut = 0;
  for (let k = 0; k <= actual.length; k++) {
    const points = left[k] + right[actual.length - k];
    if (points > best || (points === best && Math.abs(k - mid) < Math.abs(cut - mid))) {
      best = points;
      cut = k;
    }
  }
  if (best === 0) return;
  align(expected.slice(0, mid), actual.slice(0, cut), i, j, matches, weight);
  align(expected.slice(mid), actual.slice(cut), i + mid, j + cut, matches, weight);
}

export function compare(definition, answer, punctuationCounts = false) {
  const expected = tokenize(definition, punctuationCounts);
  const actual = tokenize(answer, punctuationCounts);
  const matches = [];
  align(expected, actual, 0, 0, matches, (a, b) => Number(a.key === b.key));
  const wrong = [], extra = [], missing = [];
  let i = 0, j = 0;
  for (const [ei, aj] of [...matches, [expected.length, actual.length]]) {
    // Pair the unmatched words between two anchors before counting omissions.
    while (i < ei && j < aj) wrong.push({ expected: i++, actual: j++ });
    while (i < ei) missing.push(i++);
    while (j < aj) extra.push(j++);
    i = ei + 1;
    j = aj + 1;
  }
  return { expected, actual, correct: matches.length, total: expected.length, wrong, extra, missing };
}

export function colorPlan(session, actual, settings, result = null, answerLength = null) {
  const plan = new Map();
  if (!settings.compareOnSubmit) return plan;
  if (settings.markHinted && session.hinted.size) {
    const expected = result?.expected ?? tokenize(session.definition, settings.punctuationCounts);
    const positions = new Map(hintAlignment(expected, actual));
    const matched = new Set(positions.values());
    for (const [index, startedAt] of session.hinted) {
      // 漏词、插词或回头修改都会移动作答位置。未拼对的词只在练习中暂用请求时的插入位置。
      let position = positions.get(index);
      if (position === undefined && !result && !matched.has(startedAt)) position = startedAt;
      const token = actual[position];
      if (!token || !expected[index]) continue;
      // 单词还在逐键输入时不在光标旁建立标色控件。
      if (!result && !token.cjk && token.end === answerLength && token.key.length < expected[index].key.length) continue;
      plan.set(position, settings.hintedColor);
    }
  }
  // A wrong answer stays red even when the learner asked for a hint.
  for (const pair of result?.wrong ?? []) plan.set(pair.actual, settings.errorColor);
  for (const index of result?.extra ?? []) plan.set(index, settings.errorColor);
  return plan;
}
