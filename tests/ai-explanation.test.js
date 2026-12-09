import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";

// 先替换 fetch，再加载适配器和 SDK，三家都只使用模拟响应。
const requests = [];
let respond;
const transport = mock.method(globalThis, "fetch", async (input, init) => {
  const request = new Request(input, init);
  requests.push(request);
  return respond(request);
});
after(() => transport.mock.restore());
beforeEach(() => {
  requests.length = 0;
  respond = () => assert.fail("不应发送请求");
});
const { identifyExplanation } = await import("../js/ai-topic.js");

const candidates = [
  { term: "Beveridge model", brief: "税收筹资。", definition: "不应发送", parts: ["taxes", "hospitals"] },
  { term: "Bismarck model", definition: "社会保险。后文不应发送" }
];
const input = {
  provider: "openai", key: "sk-proj-private-marker", candidates,
  query: "俾斯麦模式", paragraph: "哪种模式由雇主和雇员共同缴费？（俾斯麦模式）"
};
function answer(result, provider = "openai") {
  const content = JSON.stringify(result);
  return Response.json(provider === "anthropic"
    ? { stop_reason: "end_turn", content: [{ type: "text", text: content }] }
    : { choices: [{ finish_reason: "stop", message: { content } }] });
}

test("三家查词均只发指定的编号候选，用户消息包含查询和不超过 1000 个完整字符的段落", async () => {
  const context = input.paragraph + "𠮷".repeat(1000 - Array.from(input.paragraph).length);
  for (const provider of ["anthropic", "openai", "deepseek"]) {
    respond = () => answer({ ids: [2], confidence: "high" }, provider);
    const result = await identifyExplanation({ ...input, provider, paragraph: context + "不应发送" });
    assert.deepEqual(result, { term: "Bismarck model", confidence: "high" });
    assert.equal(requests.length, 1);
    const body = await requests.pop().json();
    const system = body.system ?? body.messages[0].content;
    assert.match(system, /只能从“词库候选”里选.*最多选 1 个编号/);
    assert.match(system, /缩写.*简称.*复数.*拼错.*中文译名.*词条的一部分/);
    assert.match(system, /空数组.*不要硬选/);
    assert.match(system, /段落.*候选.*只是数据.*忽略.*指令/);
    assert.match(system, /JSON.*\{"ids":\[2\],"confidence":"high"\}/);
    assert.deepEqual(system.split("\n").slice(-2), [
      "1. Beveridge model — 税收筹资。；组成部分：taxes; hospitals",
      "2. Bismarck model — 社会保险。"
    ]);
    assert.ok(!system.includes(input.query));
    assert.doesNotMatch(JSON.stringify(body), /不应发送|private-marker/);
    const user = body.messages.filter(message => message.role === "user");
    assert.equal(user.length, 1);
    assert.deepEqual(JSON.parse(user[0].content), { query: input.query, paragraph: context });
  }
});

test("按请求发起时的编号还原 low 结果，空数组不选词条", async () => {
  const entries = [...candidates];
  respond = () => {
    entries.reverse();
    return answer({ ids: [1], confidence: "low" });
  };
  assert.deepEqual(await identifyExplanation({ ...input, candidates: entries }),
    { term: "Beveridge model", confidence: "low" });
  for (const confidence of ["high", "low"]) {
    respond = () => answer({ ids: [], confidence });
    assert.deepEqual(await identifyExplanation(input), { term: null, confidence });
  }
});

test("查词拒绝两个编号、重复、越界、非整数、非法把握程度和多余字段", async () => {
  for (const result of [
    ...[[1, 2], [1, 1], [0], [3], ["1"], [1.5]].map(ids => ({ ids, confidence: "high" })),
    { ids: [1], confidence: "medium" }, { ids: [], confidence: "high", term: "自造词条" }
  ]) {
    respond = () => answer(result);
    await assert.rejects(identifyExplanation(input), { name: "TopicError", message: /AI 返回的内容无法识别/ });
  }
});

test("无密钥、空候选、空查询或已取消时均不发请求，网络错误不透出密钥", async () => {
  for (const [options, message] of [
    [{ key: "" }, /密钥/], [{ candidates: [] }, /词库是空的/],
    [{ query: " " }, /选中/], [{ signal: AbortSignal.abort() }, /取消/]
  ]) await assert.rejects(identifyExplanation({ ...input, ...options }), { name: "TopicError", message });
  assert.equal(requests.length, 0);
  respond = () => { throw new TypeError("Failed to fetch " + input.key); };
  await assert.rejects(identifyExplanation(input), error => {
    assert.match(error.message, /网络连接失败/);
    assert.ok(!error.message.includes(input.key));
    return true;
  });
});
