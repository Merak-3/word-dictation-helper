import test from "node:test";
import assert from "node:assert/strict";
import { findExplanation, explanationParagraphs, firstSentence } from "../js/explain.js";
import { matchTerm } from "../js/practice.js";

const market = { term: "market failure", definition: "完整释义", brief: "市场失灵。",
  parts: ["monopoly", "externalities", "public goods", "information asymmetry"] };
const monopoly = { term: "monopoly", definition: "垄断；还有第二句。" };
const failure = { term: "failure", definition: "失败" };
const entries = [failure, monopoly, market];
const find = (before, after = "", extra = {}) => findExplanation({ before, after, ...extra }, entries);

test("括号在词条前不会触发默写，中英文括号可混搭，光标可在内部任意位置或紧随其后", () => {
  for (const [left, right] of [["（", "）"], ["(", ")"], ["（", ")"], ["(", "）"]]) {
    const text = left + " Market FAILURE " + right;
    for (let i = 1; i <= text.length; i++) {
      const before = text.slice(0, i);
      assert.equal(matchTerm(before, entries), null);
      assert.equal(find(before, text.slice(i) + "后文").entry, market);
    }
  }
  assert.equal(matchTerm("market failure（", entries), market);
  assert.equal(find("(failure)（mon", "opoly）").entry, monopoly);
  assert.equal(find("（外层 (monopoly)", " 更多）").entry, monopoly);
});

test("明确选区优先，忽略外围空白、标点、括号和编号，未命中不改查短词", () => {
  for (const selection of ["  1. （Monopoly）！ ", "“2、MONOPOLY。”", "（3） monopoly\r", "monopoly"]) {
    assert.equal(find("（market", " failure）", { selection }).entry, monopoly);
  }
  assert.equal(find("（ 2、 ‘Market Failure’。)").entry, market);
  assert.equal(find("(unlisted failure)").message, "词库里没有「unlisted failure」，可以在词库里添加");
  assert.equal(find("(monopoly)", "", { selection: "unknown" }).message, "词库里没有「unknown」，可以在词库里添加");
});

test("兜底只查本段紧贴光标的最长完整词，作答中忽略括号但仍接受选区和后缀", () => {
  assert.equal(find("复习：MARKET failure", " more").entry, market);
  assert.equal(find("text market\rfailure").entry, failure);
  assert.equal(find("Market failure ").entry, undefined);
  assert.equal(find("notmonopoly").entry, undefined);
  assert.equal(find("term（market", " failure）", { inAnswer: true }).entry, undefined);
  assert.equal(find("term（Market failure", "）", { inAnswer: true }).entry, market);
  assert.equal(find("term（market", " failure）", { inAnswer: true, selection: "failure" }).entry, failure);
});

test("跨段、空内容和超过 100 个字符的指定文字不查词，整行末尾的单个段落标记可忽略", () => {
  const invalid = "请只括住或选中一个词条";
  for (const raw of ["market\rfailure", "market\nfailure", "字".repeat(101), "　", ""]) {
    assert.equal(find("（" + raw + "）").message, invalid);
    assert.equal(find("monopoly", "", { selection: raw }).message, invalid);
  }
  const long = { term: "𠮷".repeat(100) };
  assert.equal(findExplanation({ selection: long.term + "\r" }, [long]).entry, long);
  assert.equal(findExplanation({ selection: long.term + "字" }, [long]).message, invalid);
});

test("首段优先用简介，各组成部分独立编号，缺少简介时按中英文标点截取第一句", () => {
  assert.deepEqual(explanationParagraphs(market), [
    "market failure：市场失灵。", "1. monopoly", "2. externalities", "3. public goods", "4. information asymmetry"
  ]);
  assert.deepEqual(explanationParagraphs(monopoly), ["monopoly：垄断；"]);
  for (const end of "。.!！?？;；") {
    assert.deepEqual(explanationParagraphs({ term: "test", definition: "one\r\ntwo" + end + " Three" }),
      ["test：one two" + end]);
  }
  assert.deepEqual(explanationParagraphs({ term: "词", definition: "𠮷".repeat(121) }), ["词：" + "𠮷".repeat(121)]);
});

test("释义中的国家缩写、判例和中文句号都保留到第一句末尾", () => {
  for (const [definition, expected] of [
    ["The U.S. mixes public and private insurance. Most adults …",
      "The U.S. mixes public and private insurance."],
    ["Agreements such as Missouri v. Holland show that treaties can expand federal power. …",
      "Agreements such as Missouri v. Holland show that treaties can expand federal power."],
    ["Policy myopia is common in the U.S. political system because … elections. …",
      "Policy myopia is common in the U.S. political system because … elections."],
    ["一年中的第一个季节。天气转暖。", "一年中的第一个季节。"],
    ["  An explanation without punctuation  ", "An explanation without punctuation"],
    ["They live in the U.S. The next sentence follows. More text.", "They live in the U.S. The next sentence follows."]
  ]) assert.equal(firstSentence(definition), expected);
});

test("缩写、人名首字母、小数、版本号和网址内部的点不结束句子", () => {
  for (const sentence of [
    "Some states, e.g. California, set other rules.",
    "The capital, i.e. Paris, hosts the meeting.",
    "Records include letters, notes, etc. Each is dated.",
    "The case concerns Brown vs. Board of Education.",
    "Dr. Smith led the study.", "J. M. Keynes wrote about demand.",
    "Growth reached 3.5% this year.", "At 9 a.m. Monday the doors open.",
    "See https://example.org/news?id=1.2.3 for version 1.2.3.",
    "B. C. and D.E.F. All appear here."
  ]) assert.equal(firstSentence(sentence + " Next sentence."), sentence);

  for (const abbr of ["U.K.", "U.N.", "E.U.", "cf.", "et al.", "Mr.", "Mrs.", "Ms.", "Prof.", "St.",
    "No.", "Inc.", "Ltd.", "Co.", "Corp.", "Jan.", "Feb.", "Mar.", "Apr.", "May.", "Jun.", "Jul.",
    "Aug.", "Sep.", "Sept.", "Oct.", "Nov.", "Dec.", "approx.", "ca."]) {
    const sentence = "See " + abbr.toUpperCase() + " 12 for details.";
    assert.equal(firstSentence(sentence + " Next."), sentence);
  }
});

test("仅在合适的后文前截断英文标点，中文标点不要求空白", () => {
  for (const next of ["Another", "École", "2026", '"Quoted"', "'Single'", "“引文”", "‘引文’", "(More)", "（补充）", "后文"]) {
    assert.equal(firstSentence("Ends here.  " + next), "Ends here.");
  }
  assert.equal(firstSentence("Not yet. still here. Next."), "Not yet. still here.");
  for (const end of "!?;") {
    assert.equal(firstSentence("one" + end + "two" + end + " three"), "one" + end + "two" + end);
  }
  for (const end of "。！？；") assert.equal(firstSentence("前" + end + "后"), "前" + end);
});
