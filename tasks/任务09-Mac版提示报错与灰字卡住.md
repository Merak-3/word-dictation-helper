# 任务 09：修好 Word for Mac 上按提示就报“操作未完成”，并让报错显示具体原因

> 项目：默写助手（Word 默写练习插件）。仓库：[Merak-3/word-dictation-helper](https://github.com/Merak-3/word-dictation-helper)，`main` 分支。总需求见仓库根目录《Word默写插件-Codex任务说明.md》。
> 依赖：在任务 08 之后完成。

## 背景（2026-12-09 在用户的 Word for Mac 上实测，代码为提交 859b5a5「任务08」）

**实测结果：在 Mac 上，三种提示方式下按提示都失败。**

1. 新建文档，输入 `Principal(`（词库里有 Principal），光标在括号后，点面板的「提示」。
2. 面板先切到“正在默写 Principal”（`begin` 成功），随后显示：“操作未完成。请把光标放在可编辑正文的作答末尾再试，必要时点击「一键清理」。”
3. 正文里没有出现任何灰字。提示方式为「整个词」和「逐字母」时结果相同；在已有会话里再按一次也一样。

所以用户说的“输入 `principle（` 后按提示报错”并不是那个词或全角括号的问题，而是**现在 Mac 上任何提示都会失败**。

**原因分析（按代码和实测推断，错误码还看不到）：**

- 失败发生在 `begin` 之后的 `readCurrent()`（即带 `sample` 的 `readAnswer`）或 `insertHint` 里。`insertHint` 在任务 07 前后基本没变，任务 07 前 Mac 上提示是能出来的。
- 任务 07 在 `readAnswer` 里新增了逐字读取：`span.search("?", { matchWildcards: true })`，并且用一次 `chars.load({ font: { color, colorIndex, textColor: {...} }, parentContentControlOrNullObject: { id } })` 读每个字的颜色、主题色和所在控件。按提示、逐字母跟随、清除灰字（`clearHints`）都会走到这段。
- 最可疑的是这段逐字读取在 Word for Mac 上被拒绝（可能是通配符搜索、`textColor`（WordApiDesktop 1.3）或在集合上加载 `parentContentControlOrNullObject` 之一）。模拟 Word（`tests/support/word-host.js`）全都支持，所以测试测不出来。
- 用户还反映逐字母模式下“灰字一直留着、不出下一个字母、打的字一直是灰色”。这次实测因为提示根本插不进去，没能看到灰字。但如果灰字已经在文档里，跟随时的 `refreshLetters` 和清除时的 `clearHints` 也要走同一段逐字读取，每次失败都会让跟随停下、灰字留下、颜色修复不执行，正好是用户描述的样子。所以这两个问题很可能是同一个原因。
- 面板里只有通用兜底提示，错误码只写进 `console.warn`，Mac 上用户看不到，所以无法确定具体是哪一步。

**另外确认：练习进行中「词库」标签点不了，是现有设计**（`panel.js` 的 `practice()` 会禁用 `tab-library`，悬停提示“交卷或取消后可以查看词库”），不是 bug。本任务不改，用户如果要改会另行说明。

## 需求

### A. 报错能定位（先做）

1. “操作未完成”后面附上**出错步骤**和**错误码**，例如：`操作未完成（读取作答：GeneralException）。……`。步骤名用中文，至少区分：读取作答、读取颜色、查找开头、清除灰字、插入提示、更新跟随、交卷标色。
2. 控制台同时输出 `error.code`、`error.message`、`error.debugInfo`（若有）。
3. 其他提示文字不变。

### B. Mac 上提示和跟随不能因为读颜色而失败

1. 把“逐字读颜色”从 `readAnswer` 的主批次里拆出来：先只读选区、锚点关系和作答文字（任务 07 之前的读取方式），同步成功后再单独读颜色。
2. 读颜色那一步失败时**不能让整个操作失败**：捕获错误，按“能力不支持”处理，在本次会话里记下（例如 `session.features.charColors = false`），之后不再尝试；提示照常插入，跟随照常进行。
3. 找一个在 Mac 上可用的取色方式，替代或作为后备，例如：
   - 取正文色：读光标左侧一个字的范围的 `font.color`（只读 RGB，不读 `textColor`），或读折叠选区的字体；
   - 判断字是否在灰字控件里：不用 `parentContentControlOrNullObject`，改为对比灰字控件的位置（`control.getRange("Whole")` 与字的范围做 `compareLocationWith`），或只修复灰字控件**之前**的范围；
   - 只有在宿主确实支持时才读 `colorIndex`、`textColor`，失败就退回只用 RGB。
4. 读颜色不可用时，任务 07 的“跟着提示打字不变灰”仍要尽量做到：至少在插入灰字后把光标前的输入格式恢复为正文色（例如插入提示后对光标处的折叠范围设置 `font.color` 为正文色），并在 README 说明 Mac 上的限制。
5. 不能为了绕开错误去掉功能或跳过测试。

### C. 测试

1. 给 `tests/support/word-host.js` 加选项模拟 Mac 的限制：逐字 `search("?", { matchWildcards: true })` 抛错、加载 `textColor` 抛错、在集合上加载 `parentContentControlOrNullObject` 抛错（三种分别可开）。
2. 在每种限制下：按提示能插入灰字，逐字母跟随能连续换字母并在打完后消失，清除灰字不报错。
3. 报错信息里包含步骤名和错误码。
4. 原有测试全部通过。

## 验收标准

1. Word for Mac，三种提示方式都试：输入 `Principal(`，按提示能出现灰字，不再显示“操作未完成”。
2. 逐字母方式：输入 `apple（`，换行输入 `One apple a day `，按提示出现灰色 `k`。依次打 `k`、`e`、`e`、`p`、`s`：灰字依次变为 `e`、`e`、`p`、`s`，打完后消失，`keeps` 不是灰色，正文里没有残留灰字。
3. 如果 Mac 上仍有失败，面板显示具体步骤和错误码（用户可以把这行字发回来）。
4. Word for Windows / 网页版行为不变。
5. 所有测试通过。

## 完成后

- 更新 README（常见问题：Mac 上按提示报错、错误码怎么看；实现说明：Mac 上读颜色的限制和后备方式）和《Word默写插件-Codex任务说明.md》相关章节。
- 单独提交一次，提交信息以 `任务09:` 开头，推送到 GitHub。
