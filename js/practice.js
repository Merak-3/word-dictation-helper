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
  const before = beforeCaret.slice(0, -1);
  let best = null;
  for (const entry of entries) {
    const length = entry.term.length;
    if (length > before.length || length <= (best?.term.length ?? 0)) continue;
    if (before.slice(-length).toLowerCase() !== termKey(entry.term)) continue;
    if (length === before.length || /[\s\p{P}]$/u.test(before.slice(0, -length))) best = entry;
  }
  return best;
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
    hinted: new Set(), visibleHint: null };
}

// The caller commits the new state only once Word has inserted the control.
export function nextHint(session, answer, { punctuationCounts = false, hintMode = "firstLetter" } = {}) {
  const index = tokenize(answer, punctuationCounts).length;
  const token = tokenize(session.definition, punctuationCounts)[index];
  if (!token) return null;
  const level = !token.cjk && (hintMode === "wholeWord" || session.visibleHint?.index === index) ? 2 : 1;
  return { index, level, text: hintText(token, level) };
}

export function recordHint(session, hint) {
  session.visibleHint = hint;
  session.hinted.add(hint.index);
  session.hintCount++;
}

export function hintPassed(session, answer, punctuationCounts = false) {
  return !!session.visibleHint && tokenize(answer, punctuationCounts).length > session.visibleHint.index;
}

// Hirschberg's LCS keeps only two rows instead of allocating a sentence-sized
// square matrix. Matches retain both indices, including repeated occurrences.
function scores(a, b) {
  let prev = new Uint32Array(b.length + 1);
  let row = new Uint32Array(b.length + 1);
  for (const token of a) {
    for (let j = 1; j <= b.length; j++) {
      row[j] = token.key === b[j - 1].key ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    }
    [prev, row] = [row, prev];
  }
  return prev;
}

function align(expected, actual, i, j, matches) {
  if (!expected.length || !actual.length) return;
  if (expected.length === 1) {
    const index = actual.findIndex(token => token.key === expected[0].key);
    if (index >= 0) matches.push([i, j + index]);
    return;
  }
  const mid = Math.floor(expected.length / 2);
  const left = scores(expected.slice(0, mid), actual);
  const right = scores(expected.slice(mid).reverse(), actual.slice().reverse());
  let best = -1, cut = 0;
  for (let k = 0; k <= actual.length; k++) {
    const points = left[k] + right[actual.length - k];
    if (points > best || (points === best && Math.abs(k - mid) < Math.abs(cut - mid))) {
      best = points;
      cut = k;
    }
  }
  if (best === 0) return;
  align(expected.slice(0, mid), actual.slice(0, cut), i, j, matches);
  align(expected.slice(mid), actual.slice(cut), i + mid, j + cut, matches);
}

export function compare(definition, answer, punctuationCounts = false) {
  const expected = tokenize(definition, punctuationCounts);
  const actual = tokenize(answer, punctuationCounts);
  const matches = [];
  align(expected, actual, 0, 0, matches);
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

export function colorPlan(session, actual, settings, result = null) {
  const plan = new Map();
  if (!settings.compareOnSubmit) return plan;
  if (settings.markHinted) {
    for (const index of session.hinted) if (actual[index]) plan.set(index, settings.hintedColor);
  }
  // A wrong answer stays red even when the learner asked for a hint.
  for (const pair of result?.wrong ?? []) plan.set(pair.actual, settings.errorColor);
  for (const index of result?.extra ?? []) plan.set(index, settings.errorColor);
  return plan;
}
