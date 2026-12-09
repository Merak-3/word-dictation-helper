// The hidden control's title stores only the two colors, never the answer.
const pattern = /^DHv1_(A|[0-9a-f]{6}|T[0-9a-f]{7})_([0-9a-f]{6})$/i;
const themes = [
  "MainDark1", "MainLight1", "MainDark2", "MainLight2", "Accent1", "Accent2",
  "Accent3", "Accent4", "Accent5", "Accent6", "Hyperlink", "HyperlinkFollowed",
  "Background1", "Text1", "Background2", "Text2"
];

export function rgb(value) {
  const text = value?.toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  const names = { black: "#000000", white: "#ffffff", red: "#ff0000", blue: "#0000ff",
    green: "#008000", orange: "#ffa500", gray: "#808080", grey: "#808080" };
  return Object.hasOwn(names, text) ? names[text] : null;
}

export function originalColor(color, colorIndex, theme, tint) {
  if (!color && colorIndex !== "Auto") return null;
  if (colorIndex === "Auto") return "A";
  const index = themes.indexOf(theme);
  if (index >= 0) {
    if (!Number.isFinite(tint) || Math.abs(tint) > 1) return null;
    // Word stores theme tints at much lower precision than six decimal places.
    return "T" + index.toString(16) + Math.round((tint + 1) * 1e6).toString(16).padStart(6, "0");
  }
  return rgb(color)?.slice(1) ?? null;
}

// Validate a temporary control before deleting its text. Do not store a second
// copy of the hint, which could disclose it even after the user edits the control.
export function hintStamp(text) {
  let checksum = 2166136261;
  for (let i = 0; i < text.length; i++) checksum = Math.imul(checksum ^ text.charCodeAt(i), 16777619);
  return "DHh1_" + text.length + "_" + (checksum >>> 0).toString(16);
}

export function decodeColor(code) {
  if (/^A$/i.test(code)) return { auto: true };
  if (/^[0-9a-f]{6}$/i.test(code)) return { color: "#" + code.toLowerCase() };
  if (!/^T[0-9a-f]{7}$/i.test(code)) return null;
  const tint = (parseInt(code.slice(2), 16) - 1e6) / 1e6;
  if (Math.abs(tint) > 1) return null;
  return { theme: themes[parseInt(code[1], 16)], tint };
}

export function makeMark(original, applied) {
  if (!decodeColor(original) || !rgb(applied)) throw new Error("Invalid mark color");
  return "DHv1_" + original + "_" + rgb(applied).slice(1);
}

export function parseMark(title) {
  const match = pattern.exec(title);
  if (!match || !decodeColor(match[1])) return null;
  return { original: match[1], applied: "#" + match[2].toLowerCase() };
}
