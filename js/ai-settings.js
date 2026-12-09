export const DEFAULT_MODELS = Object.freeze({
  anthropic: "claude-opus-5-5", openai: "gpt-6-luna", deepseek: "deepseek-flash"
});

export function normalizeKey(key) {
  return typeof key === "string" ? key.trim().replace(/^Bearer(?:\s+|$)/i, "") : "";
}

export function detectProvider(key) {
  const value = normalizeKey(key);
  if (value.startsWith("sk-ant-")) return "anthropic";
  if (/^sk-(proj|svcacct)-/.test(value)) return "openai";
  return "";
}

export function providerPrompt(key) {
  if (!normalizeKey(key)) return "请先在设置页填写并保存 API 密钥。";
  return normalizeKey(key).startsWith("sk-")
    ? "这个密钥可能来自 OpenAI 或 DeepSeek，请选择服务商。"
    : "认不出这个密钥，请在下拉框里选服务商";
}

export const emptyLibrary = "词库是空的，请先导入词条";

export function validateTopicText(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error("请选中题目，或把光标放在有题目的段落。");
  // 按 Unicode 字符计数，长选区无需拆成完整的字符数组。
  if (text.length > 8000 || (text.length > 4000 && Array.from(text).length > 4000)) {
    throw new Error("选中的内容太长，请只选一道题");
  }
  return text.trim();
}

// AI 凭据单独读写。词库的合并、恢复、导出都不接触这个对象。
export function openAISettings(host, path) {
  const name = "dictation-helper:ai:v1:" + path;
  function read() {
    try {
      const raw = host.localStorage.getItem(name);
      if (raw === null) return null;
      const { key, provider, model, explain = true } = JSON.parse(raw);
      if (normalizeKey(key) && Object.hasOwn(DEFAULT_MODELS, provider) && typeof model === "string") {
        return { key: normalizeKey(key), provider, model: model.trim() || DEFAULT_MODELS[provider], explain: explain === true };
      }
    } catch { /* 存储和解析异常可能含有原始数据，不能直接展示。 */ }
    throw new Error("无法读取 AI 设置，请检查本机存储权限或重新保存密钥。");
  }
  function save({ key, provider, model, explain = true }) {
    key = normalizeKey(key);
    provider = provider || detectProvider(key);
    if (!key || !Object.hasOwn(DEFAULT_MODELS, provider)) throw new Error(providerPrompt(key));
    const settings = { key, provider, model: model?.trim() || DEFAULT_MODELS[provider], explain: explain === true };
    try { host.localStorage.setItem(name, JSON.stringify(settings)); }
    catch { throw new Error("AI 设置保存失败，请检查本机存储权限和剩余空间。"); }
    return settings;
  }
  function clear() {
    try { host.localStorage.removeItem(name); }
    catch { throw new Error("密钥清除失败，请检查本机存储权限。"); }
  }
  return { name, read, save, clear };
}
