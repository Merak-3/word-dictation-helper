import test from "node:test";
import assert from "node:assert/strict";
import { findExplanation, findExplanationCandidates, normalizeExplanationTerm } from "../js/explain.js";

const entries = ["Beveridge model", "Bismarck model", "externalities", "Out-of-Pocket model"]
  .map(term => ({ term }));

test("统一写法处理重音、分隔符、所有格、冠词和每个英文词的单复数", () => {
  for (const [input, expected] of [
    ["  The  BÍSMARCK’S__MODELS ", "bismarck model"],
    ["An/out‐of‑pocket_model", "out of pocket model"],
    ["a Café's   TAXES / Policies", "cafe tax policy"],
    ["Classes services BUS US", "class service bus us"],
    ["The aspects of an economy", "aspect of an economy"],
    ["俾斯麦模式", "俾斯麦模式"]
  ]) assert.equal(normalizeExplanationTerm(input), expected, input);
});

test("近似查词返回最佳等级和原词条，支持完整词双向包含、前缀和单次编辑", () => {
  for (const [query, index, grade] of [
    ["externality", 2, "A"], ["out of pocket model", 3, "A"], ["Bismarck's model", 1, "A"],
    ["beveridge", 0, "B"], ["bismarck", 1, "B"], ["out of pocket", 3, "B"],
    ["the famous Beveridge model", 0, "B"], ["pocket out of", 3, "B"],
    ["beve", 0, "C"], ["bever", 0, "C"], ["Beveridg", 0, "C"],
    ["Beverudge", 0, "D"], ["Bevridge", 0, "D"], ["Beveriidge", 0, "D"],
    ["Beveridg model", 0, "D"]
  ]) {
    const result = findExplanationCandidates(entries, query);
    assert.deepEqual(result, [{ entry: entries[index], grade }], query);
    assert.equal(result[0].entry, entries[index]);
  }
  for (const query of ["modle", "NHI", "俾斯麦模式", "unrelated"]) {
    assert.deepEqual(findExplanationCandidates(entries, query), [], query);
  }
  assert.deepEqual(findExplanationCandidates(entries, "xodel").map(item => item.grade), ["D", "D", "D"]);
});

test("仅取最优等级，保留同级所有候选，短词排在前面，同长按词库顺序", () => {
  const ranked = ["baton", "baconian", "bacon dinner", "bácon"].map(term => ({ term }));
  for (const grade of ["A", "B", "C", "D"]) {
    const result = findExplanationCandidates(ranked, "bacon");
    assert.deepEqual(result, [{ entry: ranked.pop(), grade }]);
  }
  const models = ["Beveridge model", "U.K. model", "Bismarck model", "U.S. model", "modeling"]
    .map(term => ({ term }));
  assert.deepEqual(findExplanationCandidates(models, "model").map(item => item.entry.term),
    ["U.K. model", "U.S. model", "Bismarck model", "Beveridge model"]);
});

test("短查询不做前缀或拼错匹配，空词不匹配，整词仍可很短", () => {
  for (const query of ["bev", "mo", "odel", "modl", "th", "the", "___", ""]) {
    assert.deepEqual(findExplanationCandidates(entries, query), [], query);
  }
  assert.deepEqual(findExplanationCandidates(entries, "of"), [{ entry: entries[3], grade: "B" }]);
});

test("精确命中优先，只有明确括住或选中的有效未命中才提供查词内容", () => {
  const exact = { term: "Externality" };
  const library = [...entries, exact];
  assert.deepEqual(findExplanation({ selection: " EXTERNALITY " }, library), { entry: exact });
  assert.deepEqual(findExplanation({ before: "（Externality）", after: "" }, library), { entry: exact });
  assert.equal(findExplanation({ selection: " 2、Béveridge！" }, library).query, "Béveridge");
  assert.equal(findExplanation({ before: "（Bism", after: "arck）" }, library).query, "Bismarck");
  for (const input of [{ before: "beveridge", after: "" }, { selection: "cross\rparagraph" },
    { selection: "..." }, { before: "（beveridge）", after: "", inAnswer: true }]) {
    assert.equal(findExplanation(input, library).query, undefined);
  }
});
