import { DEFAULT_MODELS, detectProvider, normalizeKey, openAISettings, providerPrompt } from "./ai-settings.js?v=13";
import { identifyTopic } from "./ai-topic.js?v=13";

export function createTopicPanel({ path, entries, openSettings }) {
  const $ = id => document.getElementById(id);
  const store = openAISettings(window, path);
  const key = $("ai-key"), provider = $("ai-provider"), model = $("ai-model");
  let manual = false, dirty = false;

  function showKey(show) {
    key.type = show ? "text" : "password";
    $("show-key").textContent = show ? "隐藏密钥" : "显示密钥";
    $("show-key").setAttribute("aria-pressed", String(show));
  }
  function feedback(text, error = false) {
    const node = $("ai-message");
    node.textContent = text;
    node.hidden = !text;
    node.classList.toggle("error", error);
  }
  function setProvider(value, currentModel) {
    provider.value = value;
    const prompt = normalizeKey(key.value) && !value ? providerPrompt(key.value) : "";
    provider.setAttribute("aria-invalid", String(!!prompt));
    $("provider-prompt").textContent = prompt;
    $("provider-prompt").hidden = !prompt;
    model.disabled = !value;
    model.value = currentModel ?? DEFAULT_MODELS[value] ?? "";
    const suggestions = value ? [DEFAULT_MODELS[value]] : [];
    if (value === "anthropic") suggestions.push("claude-haiku-5-5");
    if (value === "openai") suggestions.push("gpt-5-nano");
    $("ai-models").replaceChildren(...suggestions.map(id => new Option(id, id)));
  }
  function display(settings) {
    showKey(false);
    key.value = settings?.key ?? "";
    setProvider(settings?.provider ?? "", settings?.model);
    manual = dirty = false;
    feedback("");
    if (!$("topic-setup").hidden) $("topic-notice").hidden = true;
  }
  function load() {
    try { display(store.read()); }
    catch (error) { display(null); feedback(error.message, true); }
  }
  function changed() {
    dirty = true;
    feedback("");
  }
  key.onbeforeinput = event => {
    // 全选后粘贴另一把密钥，不把上一把密钥的手选服务商带过去。
    if (key.value && key.selectionStart === 0 && key.selectionEnd === key.value.length &&
        event.inputType.startsWith("insert")) manual = false;
  };
  key.oninput = () => {
    changed();
    // 手动指定只对本次编辑优先。替换已保存的密钥时重新判断，避免沿用上一家的设置。
    if (!normalizeKey(key.value)) manual = false;
    if (!manual) {
      const value = detectProvider(key.value);
      setProvider(value, value === provider.value ? model.value : undefined);
    }
  };
  provider.onchange = () => {
    changed();
    manual = !!provider.value;
    setProvider(provider.value || detectProvider(key.value));
  };
  model.oninput = changed;
  $("show-key").onclick = () => showKey(key.type === "password");
  document.addEventListener("visibilitychange", () => { if (document.hidden) showKey(false); });
  $("ai-settings").onsubmit = event => {
    event.preventDefault();
    showKey(false);
    try {
      display(store.save({ key: key.value, provider: provider.value, model: model.value }));
      feedback("AI 设置已保存在本机。");
    } catch (error) { feedback(error.message, true); }
  };
  $("clear-key").onclick = () => {
    showKey(false);
    try {
      store.clear();
      display(null);
      feedback("已清除本机密钥。");
    } catch (error) { feedback(error.message, true); }
  };
  window.addEventListener("storage", event => {
    if (event.key === store.name || event.key === null) load();
  });
  load();

  const notice = $("topic-notice"), button = $("topic");
  function result(line, detail = "", error = false, setup = false) {
    $("topic-line").textContent = line;
    $("topic-detail").textContent = detail;
    $("topic-setup").hidden = !setup;
    notice.classList.toggle("error", error);
    notice.hidden = false;
    notice.scrollIntoView({ block: "nearest" });
  }
  $("open-ai").onclick = () => {
    notice.hidden = true;
    openSettings();
    $("ai-settings").scrollIntoView({ block: "start" });
    key.focus({ preventScroll: true });
  };
  function topicBusy(busy) {
    button.disabled = busy;
    button.setAttribute("aria-busy", String(busy));
    button.textContent = busy ? "正在识别…" : "识别 topic";
    if (busy) notice.hidden = true;
  }
  async function request(text) {
    let settings;
    try { settings = store.read(); }
    catch (error) { result(error.message, "", true, true); return null; }
    if (dirty || !settings) {
      result(dirty ? "请先在设置页保存 AI 设置。" : providerPrompt(""), "", true, true);
      return null;
    }
    result("正在识别…");
    try { return await identifyTopic({ ...settings, text, candidates: entries() }); }
    catch (error) {
      result(error?.name === "TopicError" ? error.message : "识别失败，请稍后再试。", "", true);
      return null;
    }
  }
  function topicResult(line, outside, moved) {
    const detail = (moved ? "题目或光标位置已变，未写入正文。" : "") +
      (outside ? "可以把词库外的关键词加进词库。" : "");
    result(line, detail);
  }
  return { identifyTopic: request, topicBusy, topicResult, hideKey: () => showKey(false) };
}
