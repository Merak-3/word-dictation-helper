import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { actions } from "../js/word.js";
import { defaultShortcuts, shortcutLabels, shortcutNames } from "../js/shortcuts.js";

const file = path => new URL("../" + path, import.meta.url);
const read = path => readFileSync(file(path), "utf8");
const xml = read("manifest.xml");
const site = "https://merak-3.github.io/word-dictation-helper/";

test("正式清单中的 9 处地址直接指向 Merak-3 的 Pages 网站，所有资源均存在", () => {
  const urls = [...xml.matchAll(/(?:DefaultValue|Url)="(https?:[^"]+)"/g)].map(match => match[1]);
  const paths = ["assets/icon-32.png", "assets/icon-64.png", "", "taskpane.html",
    "assets/icon-16.png", "assets/icon-32.png", "assets/icon-80.png", "taskpane.html", "shortcuts.json"];
  assert.deepEqual(urls, paths.map(path => site + path));
  for (const path of paths) assert.ok(existsSync(file(path || "index.html")), path);
});

test("安装页直接下载仓库的 XML 清单和示例词库", () => {
  const html = read("index.html");
  assert.match(html, /href="manifest\.xml" download="manifest\.xml"/);
  assert.match(html, /href="sample\.csv" download="sample\.csv"/);
  assert.ok(read("README.md").includes(site));
});

test("共享运行时、功能文件和任务窗格使用同一个 URL，资源齐全", () => {
  for (const name of ["SharedRuntime", "KeyboardShortcuts"]) assert.ok(xml.includes('Name="' + name + '" MinVersion="1.1"'));
  assert.match(xml, /Runtime resid="Taskpane.Url" lifetime="long"/);
  assert.match(xml, /FunctionFile resid="Taskpane.Url"/);
  assert.match(xml, /SourceLocation resid="Taskpane.Url"/);
  assert.match(xml, /<\/VersionOverrides>\s*<ExtendedOverrides Url="[^"]+\/shortcuts.json"/);
  for (const [, ref] of xml.matchAll(/resid="([^"]+)"/g)) assert.ok(xml.includes('id="' + ref + '"'));
  for (const size of [16, 32, 64, 80]) {
    const png = readFileSync(file("assets/icon-" + size + ".png"));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  assert.match(read("taskpane.html"), /https:\/\/appsforoffice.microsoft.com\/lib\/1\/hosted\/office.js/);
});

test("动作、只读默认键位和 Mac 键帽与清单一致，面板不写死键位", () => {
  const config = JSON.parse(read("shortcuts.json"));
  assert.deepEqual(config.actions.map(item => item.id), Object.keys(actions));
  assert.deepEqual(config.shortcuts.map(item => item.action), Object.keys(actions));
  assert.deepEqual(Object.keys(shortcutNames), Object.keys(actions));
  assert.doesNotMatch(read("taskpane.html"), /<kbd>|<template id="keys"/);
  for (const { action, key } of config.shortcuts) {
    assert.equal(defaultShortcuts[action], key.default);
    assert.equal(shortcutLabels(key.default, { mac: true }).join("+"), key.mac.replace("Ctrl", "Control"));
    assert.equal(key.default, key.mac.replace("Option", "Alt"));
    assert.doesNotMatch(key.mac, /Tab|Return/);
  }
});
