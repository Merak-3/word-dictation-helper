import test from "node:test";
import assert from "node:assert/strict";
import { findExplanation, explanationParagraphs } from "../js/explain.js";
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
    assert.deepEqual(explanationParagraphs({ term: "test", definition: "one\r\ntwo" + end + " three" }),
      ["test：one two" + end]);
  }
  assert.deepEqual(explanationParagraphs({ term: "词", definition: "𠮷".repeat(121) }), ["词：" + "𠮷".repeat(120)]);
});
