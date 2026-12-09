# 任务 13：新增“识别 topic”快捷键，用 AI 看出一段题目讲的是哪个 topic

> 项目：默写助手（Word 默写练习插件）。仓库：[Merak-3/word-dictation-helper](https://github.com/Merak-3/word-dictation-helper)，`main` 分支（**公开仓库**）。总需求见仓库根目录《Word默写插件-Codex任务说明.md》。
> 依赖：在任务 12 之后完成。沿用任务 08 的快捷键编辑、任务 09 的 `wordStep` 报错、任务 10 的插入位置核对和词库合并、任务 12 的 `brief` / `parts` 字段和“解释”的插入方式。

## 背景

用户复习老师出的练习题时，有些题一上来看不懂在考哪个内容。希望选中这段题目，按一个快捷键，插件就告诉他这段讲的是哪个 topic，**只给 topic 的关键词**，不要别的内容。老师的题目写法无法预料，用户决定**只用 AI 识别**（不做本地关键词匹配），并且**不想被限定在某一家**：Anthropic、OpenAI、DeepSeek 的密钥都要能用，用户只管粘贴密钥。

## 需求

### A. 使用方式

1. 新增动作 `DictationTopic`（显示名“识别 topic”），加到 `shortcuts.json`、`js/shortcuts.js`、设置页的快捷键编辑和练习页说明里。默认键位选一个与 Word for Mac、Windows、网页版都不冲突的组合（建议 `Ctrl+Option+T` / `Ctrl+Alt+T`，实现前核对；冲突就换），写进 README。练习页加同名按钮。
2. 取题目文字：
   - 有选区：用选中的文字，可以跨多个段落，最多 4000 个字符（超出时提示“选中的内容太长，请只选一道题”）。
   - 没有选区：用光标所在的整段。
   - 空白内容直接提示，不调用 AI。
3. 调用期间面板显示“正在识别…”，按钮暂时不可用；不要占住 Word 操作队列（`enqueue`），用户可以继续打字。
4. 得到结果后：
   - 面板显示 topic 关键词。
   - 在选区（或光标所在段落）的**最后一段之后**插入一个新段落：`Topic：market failure`。有两个 topic 时写成 `Topic：market failure；externalities`。格式沿用当前段落，不用内容控件，“一键清理”不删除。
   - 插入前按任务 10 的规则核对选区或光标没有移走；已经移走时只在面板显示结果，不写正文。
   - 下一段已经是同样的 `Topic：` 内容时不重复插入。
   - 用户之后可以把关键词括起来，用任务 12 的“解释”查看一句话解释和组成部分。
5. 默写进行中也能用：不结束默写，不写进作答范围（插入到作答所在段落之后即可）。

### B. 支持三家 AI，按密钥自动识别

**已核实（2026-12-09）**：从普通网页（`https://example.com`）直接用 `fetch` 调用下面三个接口都能通过浏览器的跨域检查（CORS），带无效密钥时都能拿到 401 响应：
- Anthropic `https://api.anthropic.com/v1/messages`：**必须**带请求头 `anthropic-dangerous-direct-browser-access: true`，否则被浏览器拦下（官方 SDK 的 `dangerouslyAllowBrowser: true` 会自动加）。
- OpenAI `https://api.openai.com/v1/chat/completions`（`/v1/responses` 也通）。
- DeepSeek `https://api.deepseek.com/chat/completions`（OpenAI 格式）。
实现后请在 Word for Mac 的面板里再各实测一次，结果写进 README。

1. **按密钥开头自动认出是哪家**（去掉首尾空格和用户误贴的 `Bearer ` 前缀后判断）：
   - `sk-ant-` 开头：Anthropic。
   - `sk-proj-`、`sk-svcacct-` 开头：OpenAI。
   - 只有 `sk-` 开头（OpenAI 旧密钥和 DeepSeek 都是这样）：分不出来。设置页的“服务商”下拉框高亮，请用户点选一次。**不要**拿密钥去两家轮流试连，那样会把一家的密钥发给另一家公司。
   - 其他开头：提示“认不出这个密钥，请在下拉框里选服务商”。
   - 下拉框始终可以手动改，手动选择优先于自动识别。
2. **各家的默认模型**（设置页有“模型”输入框，显示当前默认值，用户可以改；实现前按各家官方模型和价格页核对 ID 仍然有效）：
   - Anthropic：默认 `claude-opus-5-5`，下拉建议里提供更便宜的 `claude-haiku-5-5`。只用确切 ID，不加日期后缀。
   - OpenAI：默认 `gpt-6-luna`（官方价格页 2026-12：每百万输入 0.10 美元、输出 0.50 美元），也可以填 `gpt-5-nano` 等。
   - DeepSeek：默认 `deepseek-flash`，基础网址 `https://api.deepseek.com`。
3. **代码结构**：新建 `js/ai-topic.js`，对外只有一个函数，例如 `identifyTopic({ provider, key, model, text, candidates, signal })`，返回 `{ topics, inLibrary }` 或抛出统一的错误类型（见第 6 条）。三家各写一个适配器，面板和 Word 部分不关心是哪家。
   - Anthropic：使用官方 `@anthropic-ai/sdk`，把固定版本的浏览器 ESM 构建放进 `js/vendor/`（README 写明版本和更新方法），不要运行时从第三方 CDN 加载；`dangerouslyAllowBrowser: true`。这里可以这样做，因为密钥是用户自己的、只存在用户自己的电脑上。用结构化输出（`output_config.format`，JSON schema），`output_config.effort` 设为 `low`，不传 `temperature`、不关闭思考。`claude-opus-5-5` 按官方文档打开服务器端回退（`server-side-fallback-2026-07-01` 加 `fallbacks: "default"`），并处理 `stop_reason === "refusal"`。具体参数以官方文档为准。
   - OpenAI：用 `fetch` 调 Chat Completions，`Authorization: Bearer <密钥>`，`response_format` 用 JSON schema 结构化输出。
   - DeepSeek：用 `fetch` 调 OpenAI 格式的 `/chat/completions`，`response_format: { type: "json_object" }`（DeepSeek 的 JSON 模式要求提示里出现 “json” 字样，并给出示例格式）。
   - 三家都设 `max_tokens`（或对应字段）约 1024，超时 30 秒，用 `AbortController`。
4. **提示内容（三家相同）**：
   - 系统提示：说明任务是判断一段练习题考的是哪个 topic，只回答 topic 关键词；**优先从给出的词库词条里选**，用词库里的原始写法；只有词库里没有合适的才自己给一个简短的英文关键词；最多 2 个，通常 1 个；只输出 JSON：`{"topics": [...], "inLibrary": [...]}`。
   - 词库所有词条的 `term` 和 `brief`（没有就用释义第一句，截到 120 个字符）作为候选列表放在系统提示里；题目文字放在用户消息里。
   - 收到后统一解析和校验：`topics` 为 1–2 个非空字符串；`inLibrary` 为真的必须真在词库里（按 `termKey` 比较），否则改为假；格式不对时提示“AI 返回的内容无法识别，请再试一次”。
5. 词库外的 topic 在正文里写成 `Topic：xxx（词库外）`，面板提示可以把它加进词库。
6. **错误提示（三家统一成中文）**：没填密钥、密钥无效（401）、余额不足或账户问题（Anthropic/OpenAI 的计费错误、DeepSeek 的 402）、请求太频繁（429）、模型名不存在（404 或对应错误）、AI 拒绝回答（显示“这段内容无法识别，请换一段试试”）、网络不通（含被浏览器拦下）、超时、其他错误（附服务商名和 HTTP 状态码）。错误时不改正文。提示里不能出现密钥。

### C. 密钥与隐私

1. 设置页新增“AI 识别”一组：API 密钥输入框（密码样式，可切换显示）、自动识别出的服务商（下拉框，可改）、模型输入框、“保存”“清除密钥”按钮，以及一行说明“选中的题目和词库词条名会发送给你选的 AI 服务商用于识别；密钥只保存在这台电脑的插件里”。
2. 密钥和服务商、模型单独存在本机 `localStorage` 的独立键名下，**不**写进词库数据，**不**进入 JSON 备份和 CSV 导出，**不**写进任何日志、控制台或报错信息，也不放进仓库。任务 10 的多面板合并不能把密钥带进词库数据。
3. 第一次使用时，如果没有密钥，面板提示去设置页填写，并链接到 README 里的申请说明。
4. README 分别写清三家怎么申请密钥、充值、在后台设置花费上限、密钥泄露时如何作废，以及大致费用（以各家官方价格页为准，写明查阅日期）：
   - Anthropic：Opus 5.5 每百万输入 4 美元、输出 20 美元，一次识别约 1 美分；Haiku 5.5 便宜约 40 倍。
   - OpenAI：gpt-6-luna 每百万输入 0.10 美元、输出 0.50 美元，一次识别远不到 1 美分。
   - DeepSeek：deepseek-flash 每百万输入约 0.15–0.30 美元、输出约 0.60–1.20 美元（分时段计价），一次识别远不到 1 美分。

### D. 测试

1. 单元测试（模拟 SDK 或 `fetch`，不真的调用 API）：按密钥前缀识别服务商（`sk-ant-`、`sk-proj-`、`sk-svcacct-`、只有 `sk-`、带 `Bearer `、其他）且只有 `sk-` 时不发任何请求；三家各自组装的请求（网址、请求头、模型、JSON 格式参数、候选列表、题目）；解析和校验返回、`inLibrary` 纠正；三家各类错误转成统一中文提示；refusal 处理；超长或空白内容不调用。
2. 确认密钥不出现在 JSON 备份、CSV 导出、多面板合并后的词库数据和报错文字里。
3. 用 `tests/support/word-host.js` 做流程测试：选中两段题目按“识别 topic”，最后一段后插入 `Topic：…`；调用期间移动光标则只在面板显示；重复按不重复插入；默写中使用不影响提示和交卷。
4. 全部现有测试通过。

## 验收标准

1. 设置页粘贴一个 Anthropic、OpenAI 或 DeepSeek 的密钥（`sk-ant-`、`sk-proj-` 开头的自动认出服务商；只有 `sk-` 开头的点选一次）。在 Word 里选中一道讲市场失灵、但没出现 market failure 字样的题目，按“识别 topic”：几秒后题目下方出现 `Topic：market failure`，面板也显示同样内容。
2. 选中一道讲词库外内容的题，结果标注“（词库外）”。
3. 没填密钥、断网、填错密钥时，面板分别给出对应的中文提示，正文不变。
4. 导出的 JSON 备份和 CSV 里找不到密钥。
5. 设置页可以修改“识别 topic”的快捷键，可以改服务商和模型。三家各用一个真实密钥实测一次都能识别（用户自己测，没有的密钥可以跳过）。
6. 默写、提示、交卷、清理、解释的行为不变。
7. 所有测试通过。

## 完成后

- 同步更新 README（新功能、快捷键、密钥申请与费用、隐私说明、常见问题）和《Word默写插件-Codex任务说明.md》：第 2 节加入“本功能需联网并使用用户自己的 AI 密钥（Anthropic、OpenAI 或 DeepSeek）”的例外说明，3.8 节加入 AI 设置，新增一节说明“识别 topic”。
- 单独提交一次，提交信息以 `任务13:` 开头，推送到 GitHub。提交前确认没有任何真实密钥进入仓库。
