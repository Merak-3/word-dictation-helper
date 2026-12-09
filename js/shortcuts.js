// 只在无法读取 Office 键位时展示默认值，也用于检查“恢复默认”是否会造成重复。
// manifest.test.js 对照 shortcuts.json 校验这张表。
export const defaultShortcuts = {
  DictationHint: "Ctrl+Alt+H", DictationSubmit: "Ctrl+Alt+J", DictationCancel: "Ctrl+Alt+X",
  DictationExplain: "Ctrl+Alt+Shift+E", DictationTopic: "Ctrl+Alt+Shift+T"
};
export const shortcutNames = {
  DictationHint: "提示", DictationSubmit: "交卷", DictationCancel: "一键清理", DictationExplain: "解释",
  DictationTopic: "识别 topic"
};

const modifiers = ["Ctrl", "Alt", "Cmd", "Shift"];
const aliases = new Map([
  ["ctrl", "Ctrl"], ["control", "Ctrl"], ["alt", "Alt"], ["option", "Alt"],
  ["cmd", "Cmd"], ["command", "Cmd"], ["shift", "Shift"]
]);
const reserved = new Set([
  "Ctrl+X", "Ctrl+C", "Ctrl+V", "Ctrl+N", "Ctrl+Shift+N", "Ctrl+T", "Ctrl+Shift+T",
  "Ctrl+W", "Ctrl+Shift+W", "Ctrl+Shift+S", "Ctrl+Shift+X", "Alt+Shift+N", "Alt+Shift+S"
]);

// Option 会改变 event.key 的字符。只按物理键位识别，不把修饰键当作主键。
export function shortcutFromEvent({ code, ctrlKey, altKey, metaKey, shiftKey }) {
  if (/^(Control|Alt|Meta|Shift)(Left|Right)$/.test(code)) return null;
  let key = /^(?:Key([A-Z])|(?:Digit|Numpad)([0-9]))$/.test(code) ? code.at(-1) : "";
  if (code === "Minus") key = shiftKey ? "_" : "-";
  if (code === "NumpadSubtract") key = "-";
  if (code === "NumpadAdd" || (code === "Equal" && shiftKey)) key = "+";
  if (!key) return "";
  const pressed = [ctrlKey, altKey, metaKey, shiftKey];
  return [...modifiers.filter((_, i) => pressed[i]), key].join("+");
}

function parts(shortcut) {
  const text = shortcut.replaceAll(" ", "");
  // 末尾的两个加号分别是分隔符和主键。
  const keys = text.endsWith("++") ? [...text.slice(0, -2).split("+"), "+"] : text.split("+");
  const key = keys.pop().toUpperCase();
  const mods = keys.map(item => aliases.get(item.toLowerCase()));
  if (!/^[A-Z0-9_+-]$/.test(key) || mods.includes(undefined) || new Set(mods).size !== mods.length) return null;
  return [...modifiers.filter(item => mods.includes(item)), key];
}

export function shortcutError(shortcut, { mac, web } = {}) {
  const keys = shortcut && parts(shortcut);
  if (!keys) return "主键只能是一个字母、数字、减号、下划线或加号。";
  if (keys.length === 1) return mac ? "请同时按住 Control、Option 或 ⌘。" : "请同时按住 Ctrl 或 Alt。";
  if (keys.length === 2 && keys[0] === "Shift") return "Shift 不能作为唯一的修饰键。";
  if (!mac && keys.includes("Cmd")) return "只有 Mac 可以使用 ⌘。";
  if (web && reserved.has(keys.join("+"))) return "网页版 Word 不能覆盖这个浏览器快捷键，请换一个组合。";
  return "";
}

export function shortcutLabels(shortcut, { mac } = {}) {
  const labels = mac ? { Ctrl: "Control", Alt: "Option", Cmd: "⌘" } : {};
  return (parts(shortcut) ?? [shortcut]).map(key => labels[key] ?? key);
}

// Office 把同一物理键上的 - 和 _ 视为同一个主键，修饰键顺序和别名也不影响重复判断。
export function duplicateShortcut(values, id, shortcut) {
  const normalize = value => value && parts(value)?.join("+").replace("_", "-");
  const target = normalize(shortcut);
  return Object.keys(shortcutNames).find(other => other !== id && target && normalize(values[other]) === target);
}
