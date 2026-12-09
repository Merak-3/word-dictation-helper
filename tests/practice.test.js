import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  matchTerm, insertedAt, findTrigger, isCurrentAnswer, tokenize, compare, hintText,
  startPractice, nextHint, followHint, recordHint, hintPassed, colorPlan
} from "../js/practice.js";
import { parseEntries, defaults } from "../js/library.js";

const entries = parseEntries(readFileSync(new URL("../sample.csv", import.meta.url), "utf8"), "csv");
const apple = entries.find(row => row.term === "apple");
const words = (text, punctuation) => tokenize(text, punctuation).map(token => token.text);
const letters = { ...defaults, hintMode: "letterByLetter" };
const continuous = { ...letters, autoHintAfterSpace: true };
const whole = { ...defaults, hintMode: "wholeWord" };
const wholeAuto = { ...whole, autoHintAfterSpace: true };
const person = { term: "deputy", definition: "A person directly subordinate to the head…" };

test("匹配最长词条，要求行首、空白或标点和紧邻的左括号", () => {
  for (const text of ["nEW yOrK(", "New York（", "…NEW YORK（", "abc\nNew York("]) {
    assert.equal(matchTerm(text, entries).term, "New York");
    assert.equal(matchTerm(text, entries.slice().reverse()).term, "New York");
  }
  assert.equal(matchTerm("（York(", entries).term, "York");
  assert.equal(matchTerm("春天（", entries).term, "春天");
  assert.equal(matchTerm("PUBLIC ADMINISTRATION(", entries).term, "public administration");
  for (const text of ["pineapple(", "myYork(", "去春天（", "apple (", "apple( ", "apple)", ""]) {
    assert.equal(matchTerm(text, entries), null);
  }
});

test("选择和在别处修改不会把旧括号当成新输入", () => {
  assert.equal(insertedAt("apple(", "apple(", 5), false);
  assert.equal(insertedAt("apple(以前", "新 apple(以前", 7), false);
  assert.equal(insertedAt("apple(以前", "apple(现在", 5), false);
  assert.equal(insertedAt("apple以前", "apple(以前", 5), true);
  assert.equal(insertedAt("apple", "apple（", 5), true);
  assert.equal(insertedAt("apple(", "apple（", 5), true);
});

test("往前找最近的完整词条，跳过嵌套、混配和非词条左括号", () => {
  for (const text of ["apple（One apple (a fruit) a day", "apple(One (not a term",
    "apple（One (York（something)）", "apple(One pineapple( New York (", "apple((a) (b)"]) {
    assert.deepEqual(findTrigger([text], entries), { entry: apple, paragraph: 0, index: 5 }, text);
  }
  for (const text of ["apple(One apple a day）keeps", "apple（One)", "pineapple(", "apple (", ""]) {
    assert.equal(findTrigger([text], entries), null, text);
  }
  const lines = ["apple（One", "…NEW YORK(inside (", "春天（nested）)"];
  assert.deepEqual(findTrigger(lines, entries), {
    entry: entries.find(row => row.term === "New York"), paragraph: 1, index: 9
  });
});

test("括号可跨段配对，空段也计入含光标段在内的五段上限", () => {
  const lines = ["apple（", "One (", "", "a fruit）", "a day"];
  assert.equal(findTrigger(lines, entries).entry, apple);
  assert.equal(findTrigger([...lines, ""], entries), null);
  assert.equal(findTrigger(["旧题", ...lines], entries).paragraph, 1);
  assert.equal(isCurrentAnswer("One (春天（x)\ry） (not a term", entries), true);
  assert.equal(isCurrentAnswer("One\r春天（春", entries), false);
  assert.equal(isCurrentAnswer("One）后文", entries), false);
});

test("英文去掉首尾标点，保留内部撇号、连字符和原始字符位置", () => {
  const text = "  “Don't,”\r\nwell-known\tÉcole.\u00a0... ";
  assert.deepEqual(words(text), ["Don't", "well-known", "École"]);
  assert.deepEqual(words(text, true), ["“Don't,”", "well-known", "École.", "..."]);
  for (const token of tokenize(text)) assert.equal(text.slice(token.start, token.end), token.text);
});

test("CJK 按字分词，混排、扩展汉字、组合音标和换行均保留位置", () => {
  const text = "猫𠀀,Go中文。\rカナ 한글 e\u0301";
  assert.deepEqual(words(text), ["猫", "𠀀", "Go", "中", "文", "カ", "ナ", "한", "글", "e\u0301"]);
  assert.deepEqual(words("你好，世界！", true), ["你", "好", "，", "世", "界", "！"]);
  for (const token of tokenize(text)) assert.equal(text.slice(token.start, token.end), token.text);
  assert.equal(compare("École", "e\u0301COLE").correct, 1);
});

test("换行输入 One 和空格，两次提示 a → apple，自行输入后清除并标记", () => {
  const session = startPractice(apple);
  const first = nextHint(session, "\rOne ");
  assert.deepEqual(first, { index: 1, actualIndex: 1, level: 1, text: "a" });
  recordHint(session, first);
  assert.equal(hintPassed(session, "\rOne "), false);
  const second = nextHint(session, "\rOne ");
  assert.deepEqual(second, { index: 1, actualIndex: 1, level: 2, text: "apple" });
  recordHint(session, second);
  assert.equal(hintPassed(session, "\rOne apple"), true);
  assert.equal(session.hintCount, 2);
  assert.deepEqual([...colorPlan(session, tokenize("\rOne apple"), defaults)], [[1, defaults.hintedColor]]);
  assert.equal(nextHint(session, "\rOne apple").text, "a");
  assert.equal(nextHint(session, apple.definition), null);
});

test("中文只有整字提示，组合字符按完整首字母提示", () => {
  const session = startPractice({ term: "示例", definition: "今天天气" });
  const first = nextHint(session, "今");
  assert.equal(first.text, "天");
  recordHint(session, first);
  assert.deepEqual(nextHint(session, "今"), first);
  assert.equal(hintText(tokenize("e\u0301cole")[0], 1), "e\u0301");
  assert.equal(hintText(tokenize("keeps")[0], 1), "k");
  assert.equal(hintText(tokenize("keeps")[0], 2), "keeps");
});

test("选择整个词时首次与重复提示均为整词，中文两种方式都提示整字", () => {
  const session = startPractice(apple);
  const settings = { ...defaults, hintMode: "wholeWord" };
  const first = nextHint(session, "\rOne ", settings);
  assert.deepEqual(first, { index: 1, actualIndex: 1, level: 2, text: "apple" });
  recordHint(session, first);
  assert.deepEqual(nextHint(session, "\rOne ", settings), first);
  const chinese = startPractice({ term: "季节", definition: "春天" });
  assert.equal(nextHint(chinese, "春", settings).text, "天");
  assert.equal(nextHint(chinese, "春", defaults).text, "天");
});

test("整词接续只由手动提示启动，输入中撤下灰字，拼对后等空格或换行", () => {
  const session = startPractice(apple);
  const start = "One apple a day ";
  assert.equal(followHint(session, start, wholeAuto), null);
  recordHint(session, nextHint(session, start, whole));
  assert.equal(followHint(session, start + "keeps ", wholeAuto), null);
  recordHint(session, nextHint(session, start, wholeAuto));
  assert.equal(followHint(session, start, wholeAuto).text, "keeps");
  for (const typed of ["K", "Ke", "Keeps", "Keeps,"]) {
    const waiting = followHint(session, start + typed, wholeAuto);
    assert.ok(waiting);
    assert.equal(waiting.text, undefined);
    session.following = waiting;
  }
  for (const space of [" ", "\r", "\u00a0"]) {
    const next = followHint(session, start + "Keeps," + space, wholeAuto);
    assert.equal(next.text, "the");
    assert.equal(next.index, 5);
  }
  assert.equal(followHint(session, start + "Keeps, ", whole), null);
  assert.equal(followHint(session, start + "Keeps, ", continuous), null);
  assert.equal(followHint(session, start + "Keeps", wholeAuto), null);
});

test("整词接续用精确拼写验证对齐词，漏词、多词和合并输入不改变提示位置", () => {
  for (const before of ["apple a day ", "One extra apple a day "]) {
    const session = startPractice(apple);
    recordHint(session, nextHint(session, before, wholeAuto));
    assert.equal(session.visibleHint.text, "keeps");
    const next = followHint(session, before + "keeps ", wholeAuto);
    assert.equal(next.text, "the");
    assert.equal(next.index, 5);
    assert.equal(next.actualIndex, tokenize(before).length + 1);
    assert.equal(followHint(session, before + "keeps the ", wholeAuto).text, "doctor");
    for (const typed of ["ka", "keep ", "keept ", "the ", "keeps tha ", "keeps the doctor away "]) {
      assert.equal(followHint(session, before + typed, wholeAuto), null, typed);
    }
    recordHint(session, next, true);
    assert.equal(followHint(session, before + "keeps the ", wholeAuto).text, "doctor");
    assert.equal(session.hintCount, 1);
  }
});

test("整词接续遵守标点开关，支持词内撇号和连字符", () => {
  const settings = { ...wholeAuto, punctuationCounts: true };
  const session = startPractice({ definition: "Don't well-known, away" });
  recordHint(session, nextHint(session, "", settings));
  assert.ok(followHint(session, "don'", settings));
  recordHint(session, followHint(session, "don't ", settings), true);
  assert.ok(followHint(session, "don't well-", settings));
  assert.equal(followHint(session, "don't well-known ", settings), null);
  assert.equal(followHint(session, "don't well-known, ", settings).text, "away");
});

test("整词接续中文打对即给下一个字，打错或到末尾立即停止", () => {
  const session = startPractice({ definition: "春风又绿" });
  recordHint(session, nextHint(session, "春", wholeAuto));
  assert.equal(followHint(session, "春雨", wholeAuto), null);
  for (const [answer, text] of [["春风", "又"], ["春风又", "绿"]]) {
    const next = followHint(session, answer, wholeAuto);
    assert.equal(next.text, text);
    recordHint(session, next, true);
  }
  assert.equal(followHint(session, "春风又绿", wholeAuto), null);
  assert.equal(session.hintCount, 1);
});

test("漏掉 A 且把 subordinate 写成 subordinated，三种方式都定位到 to，评分仍严格", () => {
  const answer = "person directly subordinated";
  const session = startPractice(person);
  const first = nextHint(session, answer);
  assert.deepEqual(first, { index: 4, actualIndex: 3, level: 1, text: "t" });
  assert.equal(nextHint(session, answer, whole).text, "to");
  assert.equal(nextHint(session, answer, letters).text, "t");
  recordHint(session, first);
  assert.equal(nextHint(session, answer, defaults).text, "to");
  assert.equal(hintPassed(session, answer + " "), false);
  assert.equal(hintPassed(session, "A " + answer + " "), false);
  assert.equal(hintPassed(session, answer + " t"), true);
  const result = compare(person.definition, answer + " to the head");
  assert.deepEqual(result.missing, [0]);
  assert.deepEqual(result.wrong, [{ expected: 3, actual: 2 }]);
  assert.equal(result.correct, 5);
  assert.deepEqual([...colorPlan(session, result.actual, defaults, result)],
    [[3, defaults.hintedColor], [2, defaults.errorColor]]);
});

test("多写与末尾未对上的词不推进提示，没有匹配从头提示，已对齐最后一词时结束", () => {
  const session = startPractice(person);
  const before = "A new person\rdirectly subordinate maybe ";
  const hint = nextHint(session, before, whole);
  assert.equal(hint.text, "to");
  recordHint(session, hint);
  assert.equal(hintPassed(session, before), false);
  assert.equal(hintPassed(session, before + "to"), true);
  assert.deepEqual([...colorPlan(session, tokenize(before + "to"), defaults)], [[6, defaults.hintedColor]]);
  for (const mode of [defaults, whole, letters]) {
    assert.equal(nextHint(startPractice(person), "never ever", mode).text, "A");
    assert.equal(nextHint(startPractice(person), before.trim(), mode).index, 4);
    assert.equal(nextHint(startPractice(person), "person directly subordinate to the head ", mode), null);
  }
});

test("常见词尾和长词两次编辑仅影响提示，短词、三次编辑和标点开关不放宽", () => {
  for (const [correct, written] of [["keeps", "keep"], ["goes", "go"], ["walk", "walked"],
    ["hoped", "hope"], ["rest", "resting"], ["walked", "walking"], ["apple", "apxle"],
    ["doctor", "doctro"], ["directly", "direectlyy"], ["directly", "dircty"]]) {
    const entry = { term: "test", definition: correct + " next" };
    assert.equal(nextHint(startPractice(entry), written, whole).text, "next", written);
    assert.equal(compare(entry.definition, written).correct, 0);
  }
  for (const [correct, written] of [["word", "ward"], ["apple", "apxxz"], ["apple", "aple"], ["20230", "20231"]]) {
    const session = startPractice({ term: "test", definition: correct + " next" });
    assert.equal(nextHint(session, written, whole).index, 0, written);
  }
  const session = startPractice({ term: "test", definition: "(fruit) today" });
  assert.equal(nextHint(session, "fruit", whole).text, "today");
  assert.equal(nextHint(session, "fruit", { ...whole, punctuationCounts: true }).text, "(fruit)");
});

test("近似词与原词都能对齐时选原词，重复词按出现位置标色，修改前文后重新定位", () => {
  const session = startPractice({ term: "test", definition: "apply apple and apple again" });
  const hint = nextHint(session, "apple and ", whole);
  assert.equal(nextHint(session, "apple ", whole).text, "and");
  assert.equal(hint.index, 3);
  recordHint(session, hint);
  assert.deepEqual([...colorPlan(session, tokenize("apple and apple"), defaults)], [[2, defaults.hintedColor]]);
  assert.deepEqual([...colorPlan(session, tokenize("extra apple and apple"), defaults)], [[3, defaults.hintedColor]]);
  const skipped = compare(session.definition, "apple and again");
  assert.equal(colorPlan(session, skipped.actual, defaults, skipped).size, 0);
});

test("带括号的释义、跨段作答和 CJK 按对齐位置提示与标记", () => {
  const phrase = startPractice({ term: "test", definition: "One apple (a fruit) a day" });
  assert.equal(nextHint(phrase, "apple\r(a fruit) ", whole).text, "a");
  assert.equal(nextHint(phrase, "apple\r(a fruit) a ", defaults).text, "d");
  for (const mode of [defaults, whole, letters]) {
    const session = startPractice({ term: "季节", definition: "春风又绿江南岸" });
    const hint = nextHint(session, "风又", mode);
    assert.equal(hint.text, "绿");
    recordHint(session, hint);
    assert.equal(hintPassed(session, "风又"), false);
    assert.equal(hintPassed(session, "风又绿"), true);
    assert.deepEqual([...colorPlan(session, tokenize("风又绿"), defaults)], [[2, defaults.hintedColor]]);
  }
});

test("逐字母在错位后仍检查当前前缀，拼完并换行才自动接续，跟随期间不容错", () => {
  for (const before of ["apple a day ", "One extra apple a day "]) {
    const session = startPractice(apple);
    const hint = nextHint(session, before + "keep", continuous);
    assert.equal(hint.text, "s");
    recordHint(session, hint);
    assert.equal(followHint(session, before + "keept", continuous), null);
    assert.deepEqual(nextHint(session, before + "keept", continuous), { mismatch: true });
    session.following = followHint(session, before + "keeps", continuous);
    assert.equal(session.following.waitingForSpace, before + "keeps");
    const resumed = followHint(session, before + "keeps\rth", continuous);
    assert.equal(resumed.text, "e");
    assert.equal(resumed.index, 5);
    assert.equal(nextHint(session, before + "keep ", continuous).text, "t");
  }
});

test("逐字母可从正确前缀开始，按原文大小写显示，重复按键不会升级为整词", () => {
  const session = startPractice(apple);
  const start = "\rOne apple a day ";
  for (const [typed, expected] of [["", "k"], ["K", "e"], ["ke", "e"], ["KEe", "p"], ["keep", "s"]]) {
    const hint = nextHint(session, start + typed, letters);
    assert.equal(hint.index, 4);
    assert.equal(hint.text, expected);
    recordHint(session, hint);
    assert.equal(nextHint(session, start + typed, letters).text, expected);
  }
  assert.equal(nextHint(session, start + "ka", letters).mismatch, true);
  assert.equal(nextHint(session, start + "keeps", letters).text, "t");
  assert.equal(nextHint(session, apple.definition, letters), null);
});

test("逐字母保留组合字符与词内标点，中文直接显示完整的字", () => {
  const session = startPractice({ term: "a", definition: "École don't well-known 𠀀春" });
  for (const [typed, expected] of [["", "É"], ["e\u0301", "c"], ["École don", "'"],
    ["École don'", "t"], ["École don't well-", "k"], ["École don't well-known ", "𠀀"],
    ["École don't well-known 𠀀", "春"]]) {
    assert.equal(nextHint(session, typed, letters).text, expected);
  }
  const punctuation = startPractice({ term: "a", definition: "Hello, World!" });
  assert.equal(nextHint(punctuation, "hello", { ...letters, punctuationCounts: true }).text, ",");
  assert.equal(nextHint(punctuation, "hello, ", letters).text, "W");
});

test("连续提示须由手动提示启动，词尾等待分隔符，错误、中断和最后一个词均停止", () => {
  const session = startPractice({ term: "a", definition: "keeps the doctor away" });
  assert.equal(followHint(session, "keeps ", continuous), null);
  recordHint(session, nextHint(session, "", continuous));
  assert.equal(followHint(session, "k", continuous).text, "e");
  for (const text of ["ka", "ka ", "keep ", "keepsx", "keeps thx ", "keeps the doctor away"]) {
    assert.equal(followHint(session, text, continuous), null, text);
  }
  assert.equal(followHint(session, "keeps ", letters), null);
  assert.equal(followHint(session, "keeps ", defaults), null);
  session.following = followHint(session, "keeps", continuous);
  assert.equal(session.following.waitingForSpace, "keeps");
  assert.equal(followHint(session, "kee", continuous), null);
  for (const separator of [" ", "\t", "\r", "\u00a0", ", "]) {
    assert.equal(followHint(session, "keeps" + separator, continuous).text, "t");
  }
  const next = followHint(session, "keeps the do", continuous);
  assert.equal(next.text, "c");
  recordHint(session, next, true);
  assert.equal(session.hintCount, 1);
  assert.deepEqual([...session.hinted], [[0, 0], [2, 2]]);
});

test("整句对照区分错词、漏词和多词，重复词只命中指定位置", () => {
  const result = compare(apple.definition, "one pear a day the doctor very away");
  assert.equal(result.correct, 6);
  assert.equal(result.total, 8);
  assert.deepEqual(result.wrong, [{ expected: 1, actual: 1 }]);
  assert.deepEqual(result.missing, [4]);
  assert.deepEqual(result.extra, [6]);
  assert.deepEqual(compare("a b a", "a b b a").extra, [2]);
  assert.deepEqual(compare("a b a", "a a").missing, [1]);
  assert.deepEqual(compare("a b", "").missing, [0, 1]);
  assert.deepEqual(compare("", "a b").extra, [0, 1]);
});

test("标点开关不改变忽略大小写的规则", () => {
  assert.equal(compare("Hello, WORLD!", "hello world").correct, 2);
  assert.equal(compare("Hello, WORLD!", "hello world", true).correct, 0);
  assert.equal(compare("Hello, WORLD!", "hello, world!", true).correct, 2);
  assert.deepEqual(compare("你，好", "你好", true).missing, [1]);
});

test("标记可以关闭，交卷时错误色优先，整句对照关闭时不标色", () => {
  const session = startPractice(apple);
  recordHint(session, nextHint(session, "One"));
  const result = compare(apple.definition, "One pear");
  assert.equal(colorPlan(session, result.actual, { ...defaults, markHinted: false }).size, 0);
  assert.equal(colorPlan(session, result.actual, defaults, result).get(1), defaults.errorColor);
  assert.equal(colorPlan(session, result.actual, { ...defaults, compareOnSubmit: false }, result).size, 0);
});
