import test from "node:test";
import assert from "node:assert/strict";
import { originalColor, makeMark, parseMark, decodeColor, rgb } from "../js/marks.js";

test("标记控件的标题只记录原色和标记色，支持自动色、主题色和 RGB", () => {
  for (const code of [
    originalColor("#10a4ee"), originalColor("#000000", "Auto"),
    originalColor("#abcdef", "Blue", "Accent3", -0.375)
  ]) {
    const name = makeMark(code, "#D63638");
    assert.equal(name, "DHv1_" + code + "_d63638");
    assert.equal(parseMark(name).original, code);
    assert.equal(parseMark(name.toUpperCase()).applied, "#d63638");
  }
  assert.deepEqual(decodeColor(originalColor("#fff000", "Black", "Accent3", -0.375)),
    { theme: "Accent3", tint: -0.375 });
  assert.deepEqual(decodeColor(originalColor("#000000", "Auto")), { auto: true });
  assert.deepEqual(decodeColor(originalColor("Black")), { color: "#000000" });
  assert.equal(rgb("not a color"), null);
  assert.equal(originalColor(null), null);
});

test("不使用缺失、无效或格式相似的控件标题还原颜色", () => {
  for (const name of [undefined, "", "chapter", "DHv1_test", "DHv1_T0ffffff_ffffff",
    "DHv1_000000_fffffg", "DHv1_fefefe_ffffff_more"]) {
    assert.equal(parseMark(name), null);
  }
});
