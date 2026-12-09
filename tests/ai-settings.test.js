import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MODELS, detectProvider, normalizeKey, openAISettings, providerPrompt, validateTopicText } from "../js/ai-settings.js";
import { exportCSV, makeEntry, openLibrary, readBackup } from "../js/library.js";

function storage() {
  const items = new Map();
  return { localStorage: {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key)
  } };
}

test("清理 Bearer 和首尾空格，只自动识别明确前缀", () => {
  assert.equal(normalizeKey("  bEaReR   sk-ant-test  "), "sk-ant-test");
  assert.equal(detectProvider("Bearer sk-ant-test"), "anthropic");
  for (const value of ["sk-proj-test", "sk-svcacct-test"]) assert.equal(detectProvider(value), "openai");
  for (const value of ["", "other", " sk-test ", "Bearer sk-"]) assert.equal(detectProvider(value), "");
  assert.match(providerPrompt("Bearer sk-test"), /OpenAI 或 DeepSeek/);
  assert.match(providerPrompt("other"), /认不出这个密钥，请在下拉框里选服务商/);
});

test("不猜测模糊密钥的归属，允许手选覆盖，空模型回到所选服务商默认值", () => {
  const host = storage(), store = openAISettings(host, "/");
  for (const key of ["", " Bearer ", "sk-test", "unrecognized"]) assert.throws(() => store.save({ key }));
  assert.equal(store.read(), null);
  store.save({ key: "sk-ant-test", provider: "openai", model: " custom " });
  assert.deepEqual(store.read(), { key: "sk-ant-test", provider: "openai", model: "custom", explain: true });
  store.save({ key: "  Bearer sk-test ", provider: "deepseek", model: " " });
  assert.deepEqual(store.read(), { key: "sk-test", provider: "deepseek", model: DEFAULT_MODELS.deepseek, explain: true });
  store.save({ key: "sk-proj-test" });
  assert.equal(store.read().model, "gpt-6-luna");
  store.save({ key: "sk-ant-test" });
  assert.equal(store.read().model, "claude-opus-5-5");
  assert.equal(openAISettings(host, "/another/").read(), null);
});

test("AI 配置独立保存和清除，多面板合并、JSON 备份恢复和 CSV 均不带入密钥", () => {
  const host = storage(), store = openAISettings(host, "/"), other = openAISettings(host, "/");
  const libraryKey = "dictation-helper:v1:/";
  const a = openLibrary(host, libraryKey), b = openLibrary(host, libraryKey);
  const settings = { key: "sk-test-private", model: "test-only-model", provider: "deepseek" };
  store.save(settings);
  assert.deepEqual(other.read(), { ...settings, explain: true });
  assert.equal(host.localStorage.getItem(libraryKey), null);
  a.save({ ...a.data }, { entries: [makeEntry("market failure", "Definition.")] });
  b.save({ ...b.data }, { settings: { ...b.data.settings, markHinted: false } });
  a.reload();
  assert.equal(a.data.settings.markHinted, false);
  assert.equal(b.data.entries[0].term, "market failure");
  const backup = JSON.stringify(a.data);
  const restored = readBackup(JSON.stringify({ ...b.data, settings: { ...b.data.settings, ...settings } }));
  for (const text of [host.localStorage.getItem(libraryKey), backup, JSON.stringify(restored), exportCSV(b.data.entries)]) {
    for (const value of Object.values(settings)) assert.ok(!text.includes(value));
  }
  other.clear();
  assert.equal(store.read(), null);
  assert.deepEqual(openLibrary(host, libraryKey).data, a.data);
});

test("已有的 AI 配置默认开启辅助查词，关闭后其他面板同步读取，清除密钥一并清除开关", () => {
  const host = storage(), store = openAISettings(host, "/");
  const legacy = { key: "sk-proj-test", provider: "openai", model: "model" };
  host.localStorage.setItem(store.name, JSON.stringify(legacy));
  assert.equal(store.read().explain, true);
  store.save({ ...legacy, explain: false });
  assert.deepEqual(openAISettings(host, "/").read(), { ...legacy, explain: false });
  store.clear();
  assert.equal(store.read(), null);
});

test("存储拒绝访问和损坏的设置均不回显密钥", () => {
  const host = storage(), store = openAISettings(host, "/");
  const key = "sk-proj-secret-test";
  host.localStorage.setItem(store.name, key);
  const safe = error => !error.message.includes(key) && /本机存储/.test(error.message);
  assert.throws(store.read, safe);
  Object.defineProperty(host, "localStorage", { get() { throw new Error(key); } });
  for (const call of [store.read, store.clear, () => store.save({ key })]) assert.throws(call, safe);
});

test("题目长度按 Unicode 字符计算，空白题目和超过四千字符的选区被拦截", () => {
  const full = "𠀀".repeat(4000);
  assert.equal(validateTopicText(full), full);
  assert.equal(validateTopicText(" 第一段\r第二段\r"), "第一段\r第二段");
  assert.throws(() => validateTopicText(full + "甲"), /太长/);
  assert.throws(() => validateTopicText(" （" + "甲".repeat(3999)), /太长/);
  assert.throws(() => validateTopicText(" \r　\n"), /请选中题目/);
});
