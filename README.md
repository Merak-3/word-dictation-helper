# 默写助手 · Dictation Helper

在 Word 正文输入 `apple（`，就能凭记忆写出释义。卡住时，默认按一次看首字母，再按一次看完整单词。交卷后，Word 标出错词和多写的词，面板告诉你漏了什么。

查概念时，输入 `（market failure）`，按「解释」就能在下方写出一句话解释和组成部分。也可以直接选中正文里的词条。插件先在本机查找，少写一个词或拼错一个字母也可能找到。遇到几个相似词条，可以自己选。

看不出题目考什么时，可以选中题目，按「识别 topic」让 AI 从词库里选出最贴切的词条。[配置自己的 AI 密钥](#ai-keys)后，「解释」在本机查不准时也会默认请 AI 帮忙，可单独关闭。两项 AI 功能都按用量计费。

面向 **Word for Mac 16.115.3**。安装只需要浏览器、访达和 Word。使用已发布的安装页时，直接从[第二步](#download)开始。自己发布需要一个 GitHub 账号，练习时无需登录插件，也不用安装开发工具。

> **先保护自己的词库。** 网站里只放插件和示例。个人词库与练习设置保存在当前 Mac 的 Word 网页存储中。自定义快捷键由 Microsoft 365 单独保存。换电脑、更换网址、清理缓存或重装 Office 前，请先[导出 JSON 备份](#backup)。请勿把自己的词库、备份或练习文档上传到 GitHub。

## 第一步　在 GitHub 开启 Pages

本项目已配置到 [Merak-3/word-dictation-helper](https://github.com/Merak-3/word-dictation-helper) 的 `main` 分支。仓库管理员只需开启一次 Pages。**如果[安装页](https://merak-3.github.io/word-dictation-helper/)已经能打开，直接从第二步开始。**

1. 用有仓库管理权限的账号登录 GitHub，直接打开 [Settings → Pages](https://github.com/Merak-3/word-dictation-helper/settings/pages)。也可以先进入仓库，再点顶部的 **Settings**，在左侧找到 **Pages**。
2. 在 **Build and deployment** 下按下表选择。网站使用仓库根目录的静态文件，无需自己运行构建命令。

   | 页面上的选项 | 选择的值 |
   | --- | --- |
   | Source（发布来源） | **Deploy from a branch** |
   | Branch（分支） | **main** |
   | Folder（右侧的目录菜单） | **/ (root)** |

3. 点 **Save**。保持 **Custom domain** 为空。等几分钟，刷新页面。出现 **Visit site** 后点击它，或直接访问[默写助手安装页](https://merak-3.github.io/word-dictation-helper/)。
4. 首次发布可能需要几分钟。若仍显示 404，打开仓库的 [Actions](https://github.com/Merak-3/word-dictation-helper/actions)，查看 Pages 部署任务是否完成。「默写助手测试」单独检查插件功能。设置界面可对照 [GitHub 官方图示](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#publishing-from-a-branch)。

<a id="download"></a>
## 第二步　下载已填好网址的清单

1. 在 Mac 上打开 [https://merak-3.github.io/word-dictation-helper/](https://merak-3.github.io/word-dictation-helper/)。加载项需要读写当前文档才能插入提示和标色，请核对网站地址。
2. 点击蓝色的 **下载 manifest.xml**。浏览器如有询问，允许下载。仓库中的 [manifest.xml](manifest.xml) 已填好上述网址，可直接使用，无需手动修改。
3. 在访达的「下载」中找到 `manifest.xml`，确认扩展名是 `.xml`，末尾没有 `.txt`。需要试用文件导入时，再点网页上的「下载示例词库」。

![默写助手安装页，点击蓝色按钮下载清单](docs/images/install.png)

<details>
<summary>仅在以后迁移网站时修改网址</summary>

本仓库的清单固定使用 `https://merak-3.github.io/word-dictation-helper/`。若以后迁移到其他 Pages 网站，请先导出 JSON 备份。用文本编辑器在 `manifest.xml` 中将上述完整网址全部替换为新网址，保留最后的斜杠。共有 9 处，涵盖图标、帮助页、任务窗格、共享运行时和快捷键。同步更新安装页显示的网址、文档和 `tests/manifest.test.js` 中的网站地址，重新发布后再下载并替换 Mac 上的清单。微软命名空间和 Office.js 地址保持原样。

</details>

## 第三步　在 Mac 安装

1. 保存所有 Word 文档。在 Word 中按 **⌘ Q** 彻底退出。
2. 点程序坞里的蓝白笑脸，打开「访达」。在屏幕顶端点「前往 → 前往文件夹…」，也可以按 **⇧ ⌘ G**。
3. 复制下方整行，粘贴到弹出的框里，按回车。开头的 `~` 也要保留。

   ```text
   ~/Library/Containers/com.microsoft.Word/Data/Documents/wef/
   ```

4. 如果找不到，重新按 **⇧ ⌘ G**，输入 `~/Library/Containers/com.microsoft.Word/Data/Documents/`。在这里按 **⇧ ⌘ N** 新建文件夹，命名为小写 `wef` 并打开它。若连 Documents 都不存在，请先在这台 Mac 启动一次 Word，打开空白文档后退出，再试一次。
5. 把第二步下载的 **manifest.xml** 拖入 `wef`。这里只需要这一个文件。更新时可替换旧版同名清单，保留其他加载项的文件。
6. 重新打开 Word，新建空白文档。在「开始 → 加载项」里选择「默写助手」。部分界面在「插入 → 加载项 → 我的加载项」中列出它。打开后，也可以在「开始」选项卡的「默写练习」组找到按钮。
7. 等待右上角出现「已连接」或「兼容模式」。这是本机安装，每台 Mac 都要单独操作一次。[微软的 Mac 旁加载说明](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac)

## 第四步　用 apple 试一次

本指南的示例使用默认快捷键。改过键时，请按「练习」页显示的实际组合。

1. 点面板的 **载入示例 → 确认导入**。也可在「词库 → 批量导入 → 选择本机文件」选刚下载的 `sample.csv`。预览共 7 条，包含 `apple`、`market failure` 和 `monopoly`。
2. 点击 Word 正文，在新的一行输入 `apple（`。中间没有空格，只打左括号。等待面板显示「正在默写」和 **apple**。此时词库暂时锁定，不显示正确释义。
3. 在正文按回车换行，输入 `One`，再打一个空格。按一次 **Control + Option + H**，光标后只出现灰色 `a`，再按一次变为灰色 `apple`。光标留在灰字前。自行打出 `apple`，灰字会消失，自己输入的 `apple` 显示为提示色。
4. 接着输入 ` a night the doctor away`（开头有一个空格）。这次故意把 `day` 写成 `night`，并漏写 `keeps`。把光标留在 `away` 后，按 **Control + Option + J**。
5. 应显示 **6 / 8 词**、提示 **2 次**。正文中的 `night` 为错误色，面板在正确释义中高亮 `keeps`，正文不会自动补词。

| 载入示例 | 确认导入 | 正在默写 | 交卷对照 |
| --- | --- | --- | --- |
| ![练习首页](docs/images/welcome.png) | ![预览五条词条](docs/images/preview.png) | ![练习只展示词条](docs/images/active.png) | ![交卷显示得分和漏词](docs/images/result.png) |

以上图片来自旧版模拟 Word 环境，示例词库当时有 5 条。新版还增加了「解释」和「识别 topic」按钮。

### 在正文中写出解释和组成部分

1. 载入示例后，另起一段输入 `（market failure）`。把光标留在右括号后，或放在括号里面。英文括号 `(market failure)` 也可以，中英文可混用。左括号在词条前面，不会启动默写。
2. 按 **Control + Option + Shift + E**，或点「练习 → 解释」。光标留在原处，当前段落下方会多出五段笔记。

   ```text
   market failure：市场无法有效配置资源的现象。
   1. monopoly
   2. externalities
   3. public goods
   4. information asymmetry
   ```

3. 也可以用鼠标或 Shift 加方向键选中正文中的 `market failure`，再按「解释」。有选区时优先查选中的文字，操作后选区保留。试着选中刚写出的 `1. monopoly` 整行或只选 `monopoly`，再按一次，就能在它下面看到解释。其他组成部分也可这样查，只要词库里有对应词条。

没有选区和成对括号时，插件会查当前段落中紧贴光标左侧的最长完整词条。

**只记得一部分时，先把它括起来或选中。** 例如，词库里有 `Beveridge model`，输入 `（beveridge）` 后按「解释」。如果只有这一条符合，面板会提示“已按「Beveridge model」解释”，正文沿用词库里的完整写法。插件也能识别常见的单复数、连字符和所有格差异。输入至少 4 个字母可按单词开头查找，至少 5 个字母还可以尝试纠正一处拼写错误。**精确命中或本机只有一个候选时，都不联网。**

- 如果输入 `（model）` 能找到好几个词条，没用 AI 时面板会列出最多 8 个按钮。点一下想查的词条，就会写出它的解释。
- 开启 [AI 帮忙查词](#ai-keys)后，本机有多个候选或没找到时，插件会把**括住或选中的词、所在段落（最多 1000 个字符）及候选列表**发给所选服务商。没找到候选时会发全词库的列表。例如，AI 可能把「俾斯麦模式」对应到词库里的 `Bismarck model`。AI 只负责选词，解释仍取自你的词库。
- 看到「正在查找词条…」时，请保持光标和选区不动。AI 有把握时会直接写入。看到「你是不是要找…？」时，先核对词条，再点「解释它」。等候或选择期间移动了光标，结果只在面板显示。AI 请求失败时，面板会说明原因，仍可从本机候选中选择。

填了「一句话解释」就直接使用。留空时，插件会把释义的**完整第一句**写进正文，找不到句末标点就用整段。中文遇到句号、问号、感叹号或分号就断句。英文会结合标点后的空白和下一句的开头判断，跳过 `U.S.`、`Missouri v. Holland`、`J. M. Keynes` 和 `3.5%` 里的点。

缩写恰好在句末时，插件可能多带一句。**释义很长时，建议直接填「一句话解释」**，这样可以自己决定正文里写多少。

**默写中查词**时，请直接选中词条，或把光标放在词条末尾。插件会撤下灰字，保留当前练习。如果答案已写了几段，回头查前面的词时，笔记会放在作答末段之后。取消选区，把光标放回作答末尾，即可继续提示或交卷。

这些笔记是普通正文，**一键清理会保留它们**。想撤销刚写的内容，在 Word 里按 **⌘ Z**（Windows 用 **Ctrl + Z**）。

### 识别一道题考的 topic

1. [设置 AI 密钥](#ai-keys)后，载入示例词库。在 Word 里输入「为什么只靠买卖双方自由交易，有时无法让社会资源得到最有效的配置？」。
2. 选中题目，按 **Control + Option + Shift + T**，或点「练习 → 识别 topic」。题目可以跨段，最多 4000 个字符。没选文字时会发送光标所在的整段。空白或过长时不会发起请求。
3. 看到「正在识别…」时可以继续打字。想把结果写进正文，请保持题目和选区或光标不动。插件会在面板和题目最后一段下方显示同一行。下一段已有 `Topic：` 或 `Topic（把握不大）：` 开头的笔记时，只在面板显示新结果，保留原笔记。

AI 只能按编号从你的词库里选。插件会按词库里的原始写法显示结果，可以直接选中词条按「解释」。

- 确定时显示 `Topic：market failure`。一道题明显同时考两个概念时，按重要程度排列，例如 `Topic：market failure；monopoly`。
- 把握不大时显示 `Topic（把握不大）：market failure`，建议对照课本核实。
- 没有匹配项时，正文保持原样，面板提示「词库里没有对得上的 topic，可能这部分内容还没加进词库」。
- 词库为空时，面板提示「词库是空的，请先导入词条」，不会调用 AI。

默写期间也能识别。新段落放在作答范围外，不计入评分，仍可继续提示和交卷。「一键清理」会保留这些普通正文笔记，交给别人前请自行检查。

### 快捷键（可在设置页修改）

使用快捷键前，先点 Word 正文，再同时按下组合键。**Ctrl** 即 **Control（⌃）**，**Option（⌥）** 也标作 **Alt**，**⌘** 是 Command。也可以直接点击练习页按钮。

| 操作 | Mac 默认键位 | 其他平台默认键位 | 面板按钮 |
| --- | --- | --- | --- |
| 提示（可启动或重新开始连续提示） | Control + Option + H | Ctrl + Alt + H | 提示 |
| 交卷 | Control + Option + J | Ctrl + Alt + J | 交卷 |
| 解释 | Control + Option + Shift + E | Ctrl + Alt + Shift + E | 解释 |
| 识别 topic | Control + Option + Shift + T | Ctrl + Alt + Shift + T | 识别 topic |
| 一键清理整篇文档 | Control + Option + X | Ctrl + Alt + X | 一键清理 |

[微软的 Word 快捷键表](https://support.microsoft.com/en-us/accessibility/word/keyboard-shortcuts-in-word)中，Windows 的 **Ctrl + Alt + T** 用来插入 ™。因此「识别 topic」和「解释」都按[加载项组合键建议](https://learn.microsoft.com/en-us/office/dev/add-ins/design/keyboard-shortcuts#avoid-key-combinations-in-use-by-other-add-ins)加上 Shift。表中未发现这两个组合与 Word 默认键位相同。系统辅助功能和其他加载项也可能占用按键，可以按下面的方法改键。

**把提示键改成 Control + Option + K**

1. 在 Word 登录 Microsoft 365。打开 **默写助手 → 设置**，往下找到 **正文快捷键**，在「提示」这一行点 **更改**。
2. 让焦点留在面板中，同时按下 **Control + Option + K**。确认「新组合」显示正确后，点 **保存**。按错可以直接重按。点「取消」、切换标签页或离开面板都会放弃未保存的录制。
3. 如果 Word 或其他加载项已占用这个组合，点 **取消** 换一个，或点 **仍然保存**。第一次在正文使用时，Word 可能会让你选择执行哪个操作。
4. 在「练习」页核对新键位。点回正文，输入 `apple（`，用新组合试一次。原来的 H 组合不再触发提示。要改回 H，在「设置」里点「提示」这一行的 **恢复默认**。交卷、解释、识别 topic 和一键清理也可分别修改。

录制时会暂停本插件的快捷键。主键可用一个字母、数字、减号、下划线或加号，配合 Control、Option 或 Mac 上的 ⌘，也可同时加 Shift。单独的字母、仅加 Shift、Tab、回车和方向键都不能用。五个操作的组合不能重复。网页版 Word 还会保留剪切、复制、粘贴等浏览器快捷键。

自定义键位由 Microsoft 365 按账号漫游，**Mac、Windows 和网页版分别保存**。在同一平台重新打开 Word 后，面板从 Office 读取当前组合。快捷键不写入本机词库，也不随 JSON 备份导出或恢复。[微软的改键与保存说明](https://learn.microsoft.com/en-us/office/dev/add-ins/design/keyboard-shortcuts#turn-on-shortcut-customization-for-specific-users)

### 设置提示方式

点面板的 **设置 → 提示方式**，选择适合自己的方式。设置会自动保存在这台电脑上，重启 Word 后仍然有效，也会存入 JSON 备份。升级后如果没有选过，默认使用「首字母」。

| 提示方式 | 在 `One` 后打一个空格，再按提示键 |
| --- | --- |
| 首字母（默认） | 先显示 `a`，同一位置再按一次显示 `apple`。 |
| 整个词 | 第一次就显示 `apple`，开始输入时灰字消失。 |
| 逐字母 | 先显示 `a`，自己打出 `a` 后提示 `p`。已经打出 `app` 时按提示键，直接提示 `l`。 |

中文每次提示一个完整的字。三种方式都遵循「标记靠提示写出的词」开关。练习中切换方式会清掉当前灰字，下次按提示键就用新方式。

**空格后自动提示下一个词**

这个开关默认关闭。在「设置 → 提示方式」选「整个词」或「逐字母」就能打开。选「首字母」时开关变灰。两种方式共用一个开关，旧备份里的选择会保留。只有按过提示键或点过「提示」才会开始连续提示，自己默写时打空格不会显示答案。

**试试整个词连续提示**

1. 选择「整个词」，打开 **空格后自动提示下一个词**。输入 `apple（`，换行后打出 `One apple a day`，再打一个空格。
2. 按一次 **Control + Option + H**，看到灰色 `keeps`。输入 `k` 时灰字消失，继续输入 `eeps`，打空格后会出现灰色 `the`。
3. 输入 `the` 和空格，自动出现 `doctor`。接着输入 `doctor` 和空格，会看到 `away`。面板仍显示「已提示 1 次」。关掉开关后，每个词都要重新按提示键。

英文单词拼对后才会接续。默认忽略词尾标点，先输入逗号再打空格也可以。中文写对提示的字后会直接出现下一个字。拼错（例如把 `the` 写成 `tha`）、移开光标或选中文字时，整词接续会停止。把光标放回正确作答的末尾，再按提示键即可重新开始。

**试试逐字母跟随**

1. 选择「逐字母」，在 Word 输入 `apple（`，换行后打出 `One apple a day`，再打一个空格。按 **Control + Option + H**，光标后会出现灰色 `k`。
2. 自己依次打出 `k`、`e`、`e`、`p`，灰字会依次变成 `e`、`e`、`p`、`s`。光标前自己打的字保持正文颜色，打完 `s` 后灰字消失。默认要再按提示键才能开始下一词。
3. 如果打成了 `ka`，跟随会停止。再按提示键，面板会显示「当前词与释义不符」。删掉写错的 `a`，再按提示键，就能从 `k` 后面继续。
4. 打开 **空格后自动提示下一个词**。用提示写完 `keeps` 后，打一个空格或换行，就会出现 `t`，接着提示 `the` 的其余字母。

每次成功按键或点「提示」计一次，自动换字母、换词不另计次数。交卷时，两种连续提示都会按「标记靠提示写出的词」设置给实际提示过的词标色。拼错、写到释义末尾、切换提示方式、交卷、取消、清理或开始新词条都会结束跟随。

### 发送前一键清理

1. 在要发送的文档中点 **默写助手 → 练习 → 一键清理**，或在 Word 正文按 **Control + Option + X**。无需选中文字。交卷后也能使用。面板关闭时，快捷键会在后台执行，重新打开面板即可查看结果。
2. 这会结束当前练习，删除全文中能确认未被改写的灰色提示，清除所有轮次的提示色和错误色，并移除插件用于标记的隐藏内容控件。例如，原来是蓝色粗体的 `keep` 被标成红色后，清理会恢复蓝色粗体。正文、换行、字号、斜体和原本就有的同色文字都会保留。
3. 查看面板顶部的结果，例如「已清除 1 处提示字、2 处标记」。确认后按 **⌘ S** 保存再发送。想保留带标色的练习记录，可以先另存副本，在副本中清理。

灰字也是 Word 文档中的文字，保存时会一并保存。「取消本次」只结束当前练习并清掉可核验的灰字。需要去掉已交卷的标色时，请用「一键清理」。

**需要手动检查的情况**

- 早期版本只改了字体颜色，没有留下原色记录。这些旧版标色需要手动恢复。如果后来手动改了某个已标记词的颜色，清理会保留新颜色。
- 旧版灰字缺少校验信息。清理时，插件会保留这些文字和被改写过的新版提示，并提醒你核对。
- 如果开启过「修订」，请在「审阅」中检查相关记录。插件不会关闭修订、自动接受或拒绝修改，也不会删除批注、其他书签或云端版本历史。仅切换到「无标记」视图不能删除修订。[微软的修订处理说明](https://support.microsoft.com/en-us/word/accept-or-reject-tracked-changes-in-word)

### 练习规则

- 左括号可用 `(` 或 `（`。不区分大小写，优先匹配最长的完整词条，`New York(` 会选择 `New York`。词条前应是行首、空白或标点。把光标移到旧括号后不会开始新练习。
- 如果没出现「正在默写」，把光标放到答案末尾，直接按「提示」或「交卷」。插件会从光标往前找，最多看 5 段（含当前段），找到最近的有效开头就继续这次操作。切到另一题时会先清掉旧灰字。已正常开始的练习可以超过 5 段。
- **使用注意**　练习时不要给答案补右括号。补上后，回查会把它和开头的左括号配成一对，可能找不到默写开头。答案本身可以有成对的括号，如 `apple（One apple (a fruit) a day`。
- 作答从触发括号后算到**当前光标**。可以换行，英文单词以空白分开，中文按字计算。提示会对齐已写的内容，接着提示最后一个对上的词的下一个词。一个也没对上时从第一个词开始。对到最后一个词后再按提示会显示「已到释义结尾」。
- 漏写或多写了词，仍可以继续按提示。例如释义是 `A person directly subordinate to the head`，写成 `person directly subordinated` 后，按一次提示会看到 `t`，再按一次会看到 `to`。自己补上空格、写出 `to`，提示色会标在 `to` 上。交卷时仍会显示漏写了 `A`，并把 `subordinated` 标为错词。
- 逐字母方式会优先检查还没写完的词。例如要写 `keeps`，打出 `keep` 后按提示会看到 `s`。如果已经打了空格，再按提示会接着提示下一个词。
- 正常作答请在灰字前输入。每按一次有效提示都计数。再输入其他词条和左括号会清理旧提示、切换练习。取消保留已写的正文。
- 「标记靠提示写出的词」和「交卷时整句对照」默认打开。提示词默认橙色，错词和多写的词默认红色，错误色优先。关闭整句对照后，新练习只清理灰字，不标色、不展示答案。需要只关橙色时，单独关掉第一个开关。
- 「标点计入对错」默认关闭，忽略英文单词两端的标点，保留内部撇号和连字符。三种颜色都能单独调整。为便于核对，建议在开始下一次练习前改好设置。

<a id="ai-keys"></a>
## 申请和设置 AI 密钥（识别 topic 和辅助查词）

选一家即可。建议给默写助手单独建一把密钥，给它起个好认的名字，复制后直接粘贴到插件。先查看 API 后台的可用余额和消费限制。只想默写或在本机查词时可跳过本节。

### 申请、充值和控制花费

**Anthropic**

1. 登录 [Claude Console 的 API keys](https://platform.claude.com/keys/api-keys)，点 **Create key**，创建限定在一个工作区的个人密钥。泄露时回到这里，立即 **Disable**，再 **Delete**。[密钥管理说明](https://platform.claude.com/docs/en/manage-claude/api-keys)
2. 在 [Billing](https://platform.claude.com/settings/billing) 点 **Buy credits**，输入要购买的金额并确认。在 [Spend limits](https://platform.claude.com/spending/spend-limits) 选对应的工作区，在 **Monthly spend limit** 旁点 **Set limit** 或 **Adjust limit**，设每月上限。[工作区限额说明](https://platform.claude.com/docs/en/manage-claude/workspaces#setting-workspace-limits)

**OpenAI**

1. 登录 [API Keys](https://platform.openai.com/api-keys)，选好项目，点 **Create new secret key**。如有每月密钥限额选项，填入可接受的美元数额。泄露时在同一页点旧密钥旁的垃圾桶并确认删除。
2. 打开 [API Billing](https://platform.openai.com/settings/organization/billing/overview)，首次使用按提示添加付款方式，再购买额度。在组织设置中选项目，打开 **Limits**，设 **Monthly spend limit** 并开启 **Enforce a hard limit**。只设提醒会继续计费，强制限额生效也可能略有延迟。换密钥后请重新设单密钥限额。[充值说明](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing) · [限额和提醒说明](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)

**DeepSeek**

1. 登录 [DeepSeek 开放平台的 API Keys](https://platform.deepseek.com/api_keys)，点「创建 API key」，命名并复制。泄露时在这一页删除旧密钥。
2. 在左侧点「充值」，按本次预算小额充值，在「用量信息」和「账单」检查扣费。[官方扣费规则](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/#扣费规则)说明费用从账户余额扣除，公开文档未确认单把密钥可设硬性消费上限。同一账户的其他密钥也可能动用余额。

### 在 Word 里保存

1. 打开「默写助手 → 设置 → AI 识别」，粘贴 API 密钥。输入框默认遮住内容，可临时显示核对。误贴的 `Bearer ` 前缀和首尾空格会被去掉。
2. `sk-ant-` 自动选 Anthropic，`sk-proj-` 和 `sk-svcacct-` 自动选 OpenAI。仅有 `sk-` 时，旧版 OpenAI 和 DeepSeek 无法区分，请在高亮的下拉框中选一次。其他开头也要手动选。**手动选择优先**，请按发放密钥的平台核对。插件不会把密钥发给多家试连。
3. 保留默认模型，或填入这家服务商支持的模型 ID。想省费用，可以把 Anthropic 的模型改成 `claude-haiku-5-5`。OpenAI 也可填 `gpt-5-nano` 等支持结构化输出的模型。
4. 「解释查不到时让 AI 帮忙找词条」默认打开，没填密钥时不可用。只想用 AI 识别 topic 时，请关闭这个开关。「解释」仍能在本机近似查找。确认后点「保存」。

**哪些内容会发出去？** 插件用你的密钥直接请求所选服务商。请先确认以下内容可以交给该服务商处理。

- **识别 topic** 会发送题目和全词库的候选列表。
- **解释时请 AI 帮忙** 会发送括住或选中的词、所在段落（最多 1000 个字符）和候选列表。本机找到多个候选时只发这些候选，一个也没找到时发全词库的候选列表。

候选列表包括词条名、一句话解释和组成部分。手填的一句话解释会完整发送。留空时，插件从释义提取第一句，超过 200 个字符就截到限长内最后一个空白处，再加 `…`。没有空白时保留前 200 个字符并加 `…`。不要在共用电脑或不可信的插件页面保存密钥。

**如何清除？** 密钥、服务商、模型和辅助查词开关单独保存在本机插件的网页存储中，不随词库合并，也不进入 JSON 备份或 CSV。网页存储没有额外加密，同一网站来源的脚本可以读取。点「清除密钥」可移除本机保存的 AI 配置。**怀疑泄露时务必去服务商后台作废旧密钥**，检查用量，重新创建并保存新密钥。不要把密钥放入词库、截图、日志或 GitHub。

### 识别一次大约多少钱

2026-12-09 查阅下表所链接的官方价格。单价按每百万 token（计费文本单位）计算，采用普通短上下文、输入未命中缓存的美元价格。假设一次连同题目、词库和指令共输入 2000 token，计费输出 100 token。

| 服务商和模型 | 输入（美元） | 输出（美元） | 每次估算（美分） |
| --- | ---: | ---: | ---: |
| [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) · `claude-opus-5-5`（默认） | 4 | 20 | 1 |
| [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) · `claude-haiku-5-5` | 0.10 | 0.50 | 0.025 |
| [OpenAI](https://developers.openai.com/api/docs/models/gpt-6-luna) · `gpt-6-luna`（默认） | 0.10 | 0.50 | 0.025 |
| [DeepSeek](https://api-docs.deepseek.com/quick_start/pricing/) · `deepseek-flash`（默认，空闲至高峰时段） | 0.15–0.30 | 0.60–1.20 | 0.036–0.072 |

这个例子里，Haiku 的花费约为 Opus 的 1/40。词库越大，输入通常越长，实际费用还随推理用量、模型和计价时段变化。请以服务商账单为准。

## 维护词库

「词库」里可新增、编辑、搜索词条或释义。点「删除」后还要确认一次。词条可以包含多个单词，`Apple` 与 `apple` 算同一个词条。

新增或编辑时，必填「词条」和「释义」。选填的「一句话解释」写在一行内。「组成部分」每行写一个，最多 20 项。想单独查某个组成部分时，给它另建一条词条。

**粘贴 2–4 列**　在 Excel 或 Word 表格中，依次排好词条、释义、一句话解释、组成部分。后两列可省略。只填组成部分时将第三列留空。第四列里用英文或中文分号隔开各项。复制表格后，在「词库 → 批量导入」里粘贴，点「预览导入」。手工输入也可用竖线分列。

```text
apple | One apple a day keeps the doctor away
monopoly | A market with a single seller. | 一个卖家独占市场。
market failure | Markets fail to allocate resources efficiently. | 市场无法有效配置资源的现象。 | monopoly；externalities；public goods；information asymmetry
```

**导入 CSV**　表格软件中选「另存为 → CSV UTF-8」，再点「选择本机文件」。可省略表头。含逗号、双引号或换行的字段用双引号包住，字段内的一个双引号写成两个。可以参考 [sample.csv](sample.csv)。

```csv
term,definition,brief,parts
apple,One apple a day keeps the doctor away,,
public administration,"The study of government, policy and public services",,
market failure,Markets fail to allocate resources efficiently.,市场无法有效配置资源的现象。,monopoly; externalities; public goods; information asymmetry
monopoly,A market with a single seller.,一个卖家独占市场。,
```

**确认重复项**　预览会显示总数、与已有词条重复的数量及文件内重名情况。默认「覆盖」用新内容更新同名词条，文件内保留最后一条。「跳过」保留原有内容，文件内保留第一条。点击「确认导入」后才写入，未涉及的原词条会保留。

<a id="backup"></a>
## 备份、恢复和更新

1. 打开「词库 → 导出备份」。要换电脑、重装或升级，优先点 **导出 JSON**，保留完整词库及本机练习设置。快捷键由 Microsoft 365 单独保存。需要四列表格时点 **导出 CSV**。两种备份均不含 AI 设置，换设备后需[重新填写密钥](#ai-keys)。新版仍能导入旧的两列 CSV 和第 1 版 JSON 备份。在「下载」文件夹确认文件已保存并且大小不为零。
2. 如果 Word 没有下载，点击「选中全部内容」，按 ⌘ C。打开 Mac 的「文本编辑」，新建文档，选「格式 → 制作纯文本」，再粘贴并以 UTF-8 保存。文件名用 `dictation-backup.json` 或 `dictation-backup.csv`，去掉多余的 `.txt`。
3. 恢复时在「词库 → 批量导入 → 选择本机文件」里选备份。JSON 默认勾选「同时恢复备份中的设置」。核对预览，选择重名处理方式，再确认导入。要完整复原到新设备，请在空词库中导入 JSON。
4. 更新时，在原仓库上传新版文件，保持原网址。等待 Pages 完成发布，再从安装页下载新清单，退出 Word，替换 `wef` 里的旧清单，重新打开 Word。旧词库如未显示，按第 3 步导入备份。

## 常见问题

**「识别 topic」没有写入正文，怎么办？**

- 先看面板。词库为空、没有匹配项、等待期间改动了题目或移动了光标和选区，插件都不会写入正文。下一段已有 topic 笔记时也不会重复写入。
- 未填密钥时按[申请说明](#ai-keys)设置。密钥无效时核对服务商和密钥，模型不可用时先恢复表中的默认型号。余额或账户出错时到 API 后台检查余额、权限和消费限额。
- 请求太频繁时稍后重试。网络错误或等待超过 30 秒时，检查网络和学校、公司的访问限制，确认 Word 能连接服务商。AI 拒绝回答或结果格式有误时，可以只选一道题再试。再次识别可能再次计费。

**按「解释」后，下面没有新文字怎么办？**

- 先看「练习」页有没有候选词条或「解释它」按钮。如果已经移动光标，请重新括住或选中要查的词，再按「解释」。
- 看到「下面已经有解释了」时，下一段已用同一个词条和全角冒号开头。插件不会重复插入，也不会覆盖你改过的笔记。
- 看到「请只括住或选中一个词条」时，请把括号里的文字或选区限制在同一段的 100 个字符以内。选中编号项时可以带上 `1. ` 或 `2、`。
- 看到「词库里没有」时，请检查拼写并在词库里补上该词。列在组成部分里的词不会自动建立词条。示例中的 `monopoly` 可以继续查，`externalities` 需要自己补充。

**可以同时打开多个默写助手面板吗？**

可以。共用同一本机词库的面板会自动刷新词条和设置。一个面板改设置时，会保留另一个面板刚新增或删除词条的结果。正在填写的编辑框也会保留。

如果两个面板改了同一词条，先保存的版本保留原名，后保存的内容会加上「待核对」。打开「词库」，搜索原词条，比较两个版本，确认需要的内容后再删除多余的副本。如果一个面板已删除该词条，另一个面板的修改会另存为副本。若删除前别人刚更新了词条，插件会跳过这次删除并提醒你。

**为什么会提示「有 N 处提示内容被保留」？**

旧版灰字或改写过的提示里可能有你输入的正文。插件只会解除这些位置的提示控件，里面的文字可能仍是灰色。清理、取消、交卷、重新提示、自动更新或开始新练习时都可能看到这条提醒。请检查灰字附近的文字，只删除确认多余的部分。要恢复字色，选中需保留的文字，在 Word「开始 → 字体颜色」中选择原色。

**按提示后显示「光标已移动」**

插件准备提示时检测到光标、选区或作答有变化，已取消这次插入，不计提示次数。请取消选区，把光标放回作答末尾，再按一次提示键。自动接续遇到这种情况不会弹出消息。逐字母方式会等下次输入时再检查，整个词方式需要重新按提示键。

**Word 里看不到插件**

确认已经打开可编辑文档。检查 `wef` 的位置与扩展名，确保没有多套一层文件夹，用 ⌘ Q 退出并重开 Word。确认装入的是网站下载的清单。若使用单位管理的 Mac，加载项或本机安装功能可能已被管理员停用。

**网页显示 404，或面板一直在连接**

检查 Pages 的分支、根目录和大小写。浏览器分别打开安装页地址后接 `taskpane.html` 和 `shortcuts.json`，应能看到面板和一段键位配置。浏览器里的「未连接」是正常现象，实际默写要在 Word 中进行。加载插件时需要能访问 GitHub Pages 和微软 Office.js 官方站点。

**输入括号没有开始，或提示「没找到默写的开头」**

打开插件，确认词条已保存。取消选区，把光标放在已写答案末尾，按 **Control + Option + H** 提示或 **Control + Option + J** 交卷。练习首页也有这两个按钮。即使打开面板前已经写了几行，也不用重打答案。

仍找不到时，检查词条和左括号之间有没有空格、是否给答案补了右括号。中英文括号也会互相配对。若开头已在 5 段之外，把光标移回词条后，重新输入左括号，等显示「正在默写」后再把光标移回答案末尾。

**Mac 上点「提示」报「操作未完成」，或灰字停在同一个字母**

1. 用 ⌘ Q 完全退出 Word，再打开文档和默写助手。如果旧灰字还在，点「练习 → 一键清理」。这也会还原当前文档中插件添加的标色。
2. 在可编辑的新文档里试一下示例词条。输入 `apple（`，换行打出 `One apple a day` 和一个空格，选择「逐字母」，点「提示」。看到灰色 `k` 后依次输入 `keeps`，灰字应依次变为 `e`、`e`、`p`、`s`，最后消失。
3. 如果仍然报错，请把面板顶部的整行提示、Word 版本和提示方式发给维护者。例如 `操作未完成（读取作答：GeneralException）` 中，「读取作答」是出错步骤，`GeneralException` 是 Word 返回的错误码。只要这行文字即可，无需发送文档或词库。若还看不到括号里的信息，按下方「更新后仍显示旧版」处理。

**快捷键没有反应**

先点正文，按「练习」页显示的组合，注意区分 Control 和 ⌘。遇到冲突对话框，选择「默写助手」对应的 Hint、Submit、解释、识别 topic 或 Cancel。清理键沿用原来的 Cancel 名称。

如果显示 **有冲突，未生效**，可以换个组合。想重新选择时，在 Word 顶部搜索框查找 **Reset Office Add-in Shortcut Preferences**，有的版本写作 **Reset Office Add-ins shortcut preferences**。这个命令会重置所有加载项的快捷键冲突选择。执行后，在正文再次按键，选中默写助手，再到「设置」点「重新读取快捷键」。若搜不到，可从「自定义功能区」的所有命令中查找。[微软快捷键和冲突处理说明](https://learn.microsoft.com/en-us/office/dev/add-ins/design/keyboard-shortcuts)

**没有「更改」按钮，或快捷键保存失败**

- 请在 Word 内登录 Microsoft 365。匿名用户无法改键。若提示版本不支持，请先更新 Word。Mac 版需 16.88（24081116）及以上，Windows 版需支持此接口的 2408（17928.20114）及以上版本。也可使用网页版 Word 或练习页按钮。[微软支持的版本](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/keyboard-shortcuts-requirement-sets)
- 提示重复时，先给占用该组合的另一个操作改键。提示 Word 不接受组合时，试试 Control + Option 加另一个字母。未通过检查或保存失败时，原组合不变。
- 如果提示无法读取，检查网络和登录状态，点「重新读取快捷键」。若提示 Word 已接受更改但无法确认新键位，先重新读取，再按面板显示的组合测试。

**更新后仍显示旧版**

先导出 JSON 并确认文件可用。尝试彻底退出 Word 再打开。如果还没有更新，在任务窗格右上角的菜单中找 **Clear Web Cache（清除 Web 缓存）**，清除后重启并检查词库。此操作可能影响网页存储，必要时从备份恢复。没有这个选项时请参考[微软的 Mac 缓存说明](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/clear-cache#clear-the-office-cache-on-mac)，不要随意删掉其他加载项。

**照着提示打字，自己写的字也变灰了**

请在灰字前输入，等提示更新。三种提示方式和中文整字提示都会尝试恢复正文颜色。练习中请让「提示灰字颜色」与正文颜色不同，避免把手动设置成同一种灰色的字也当作跟随输入。

如果 Mac 版 Word 拒绝逐字读取字体信息，插件会换一种方式取色，提示和跟随仍可继续。如果 Word 连基本颜色也无法提供，插件就无法可靠还原输入前的字色。请只选中自己写的字，在 Word 的「开始 → 字体颜色」中手动还原。旧练习里没有原色记录的灰字也可这样处理。

**清理后还有颜色，或交卷后按 X 没反应**

先点「练习 → 一键清理」，看面板顶部的结果。可以用示例词条 `apple（`，输入 `One apple a day, keep the doctor away`，交卷让 `keep` 变红。关掉面板，点击正文并按 **Control + Option + X**。重新打开面板应显示已清除 1 处标记，`keep` 恢复原色。再次清理会显示「没有需要清理的内容」。

- 如果仍显示旧版「清理文档中残留的提示」，请按上面的更新步骤重开 Word。
- 如果报告没有标记，文字仍有颜色，可能是原文配色、手动改色或旧版本的标色。请只选中确认要恢复的文字，在 Word「开始 → 字体颜色」里选择原色。
- 如果提示未完成，请检查文档是否可编辑、控件是否锁定，解除限制后重试。自动色或主题色需要支持相应接口的桌面版 Word。

## 实现说明

- 插件为静态 HTML、CSS 和原生 JavaScript 模块。加载项专用 XML 清单启用 SharedRuntime 1.1 和 KeyboardShortcuts 1.1。任务窗格、功能文件和长生命周期运行时按[微软的共享运行时要求](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/configure-your-add-in-to-use-a-shared-runtime)共用 `taskpane.html`。快捷键由 `ExtendedOverrides` 加载 `shortcuts.json`。微软的自定义组合键指南未将 Return 列入可用主键，所以交卷选用 J，避开 Tab。
- `js/shortcuts.js` 按物理键位识别和校验组合。`js/shortcut-editor.js` 通过 [Office.actions](https://learn.microsoft.com/en-us/javascript/api/office/office.actions?view=common-js) 读取键位、检查占用、保存和恢复默认值。两页共用 Office 回读的结果。缺少改键接口时只读显示，无法读取时注明显示的是默认值或上次读取的组合。
- `js/word.js` 负责 Word 文档操作和快捷键绑定。优先用 WordApi 1.6 的段落变更与新增事件，不支持或注册失败时用选区变化和 400 毫秒轮询比较段落内容。跨行作答通过 Word 跟踪范围定位。为防止误改同名文字，标色前在答案范围内核对字符位置。超过 Word 单次查找上限的超长词或无法准确定位的内容会跳过标色，并在交卷时提示。
- 只有手动提示或交卷时需要补登记，才通过 [Word 段落接口](https://learn.microsoft.com/en-us/javascript/api/word/word.paragraph#word-word-paragraph-getpreviousornullobject-member(1)) 批量读取当前段光标前的文字和至多 4 个前段。插件在本机跳过已配对的括号和前面没有词条的左括号，再跟踪命中的左括号起点。
- 手动和自动插入共用位置核对。读取作答时保留折叠范围，写入前用 [compareLocationWith](https://learn.microsoft.com/en-us/javascript/api/word/word.range#word-word-range-comparelocationwith-member(1)) 比较选区起点，再检查选区是否为空、作答是否仍与本轮一致。确认后只向原范围写入。正常的逐字母自动接续与取色共用同步。
- 逐字母跟随使用[段落事件](https://learn.microsoft.com/en-us/office/dev/add-ins/word/word-add-ins-events)，在原[灰字控件](https://learn.microsoft.com/en-us/javascript/api/word/word.contentcontrol)内替换字母。输入过快时会合并事件，必要时暂时撤下灰字，等读到最新作答再继续。若光标离开提示位置、选中了文字或手动改了灰字，检测到后会停止跟随。请把光标放回作答末尾，再按提示键。
- **延迟与限制**　在 Windows 上用模拟 Word 测试，每次同步人为等待 25 毫秒，逐个输入 `keeps the`。常规方式每次更新约 91～100 毫秒，模拟 Mac 拒绝逐字取色时约 92～156 毫秒。后备方式核对控件和设置输入颜色可能增加同步次数。实际使用还要加上 Word 发出事件的时间，输入法可能合并多次输入，兼容模式还可能多等一个轮询周期。快速输入时可能跳过中间字母。
- 手动或自动插入提示前，插件记录光标左边的字色。如果这个字已经是提示灰，就取触发左括号的颜色。更新或撤下提示、交卷、取消和清理时，只修正本次作答中与实际提示灰完全同色、且在内容控件外的字。逐字母跟随把修正与提示更新合并写回。标色时若仍读到提示灰，用记录的正文色作为清理依据。
- **Mac 取色兼容**　先同步选区、左括号位置和作答文字，再单独取色。若 Word 拒绝通配符逐字查找、读取主题色或批量读取父控件，本题不再尝试该批请求。插件改读光标处的 [字体 RGB](https://learn.microsoft.com/en-us/javascript/api/word/word.font#word-word-font-color-member)，必要时取左括号颜色。插入灰字后，尝试把控件前的输入颜色设回正文色。随后用普通查找定位可能染灰的字，逐个核对是否在控件外。RGB 只能保留当时看到的颜色，无法保留「自动」或主题色随主题变化的效果。
- 取色失败后能继续的操作只在控制台记录诊断。需要用户处理的错误会在面板显示中文步骤和错误码。控制台同时记录 [Word 错误详情](https://learn.microsoft.com/en-us/javascript/api/office/officeextension.error)中的 `code`、`message` 和可用的 `debugInfo`。
- `js/marks.js` 编码与校验原色、标记色和灰字校验值。标色使用[隐藏外观的内容控件](https://learn.microsoft.com/en-us/javascript/api/word/word.contentcontrol)，标签为 `dictation-mark-hint` 或 `dictation-mark-error`，标题只记录颜色。清理时仅还原仍为标记色的范围，确认成功后用 `delete(true)` 解除控件并保留正文。支持 WordApiDesktop 1.3 时还会记录自动色和主题色明暗信息。无法可靠读取单一原色时跳过标色。
- `js/practice.js` 使用词级最长公共子序列（LCS）对齐释义和作答。提示定位允许去掉 `s`、`es`、`ed`、`d`、`ing` 后相同的词，也允许两个都至少有 5 个字母的词相差至多 2 次插入、删除或替换。能对上同样多的词时，优先选择拼写完全相同的词。中文按字匹配。插件分别记录释义和作答中的位置，用来跟随输入、清除灰字并标记实际写出的提示词。
- 交卷仍按原来的大小写和标点设置严格比较。相邻未匹配部分先配对为错词，余下分别为漏写或多写。得分为正确单位数除以释义总单位数。多写内容单独列出。第一版在每条词条的 `history` 里预留练习记录字段，尚未启用累计与排序。
- `js/library.js` 在本机 WebView 的 `localStorage` 保存词库与练习设置。每次保存重读最新版本，按词条和设置字段合并改动。支持 [Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API) 的环境还会让各面板排队写入。其他面板收到 `storage` 事件后重新读取。读取失败时保护旧数据，写入失败时提示导出。个人备份请放在仓库之外。
- **Word for Mac 验证记录（2026-12-09）**　当前开发环境为 Windows，Anthropic、OpenAI、DeepSeek 三家均待用户在 Mac 的 Word 面板中用自己的密钥验证。自动测试使用模拟请求。可逐家保存密钥，按上面的示例题试一次，检查面板和正文中的关键词。没有密钥的服务商可跳过。
- 开发者可用 Node.js 24 在项目根目录运行 `node --test`。GitHub Actions 在推送和拉取请求时自动测试。网站不需要编译。模拟测试覆盖正文事件、光标、提示、标色和清理，实际 Mac 快捷键、输入法和 Word 原生控件行为仍需在目标版本按第四步确认。

### 更新 Anthropic SDK（仅供维护者）

插件随仓库提供[官方 `@anthropic-ai/sdk`](https://github.com/anthropics/anthropic-sdk-typescript) **1.18.0** 的浏览器 ESM 构建 `js/vendor/anthropic.js`，运行时不从第三方 CDN 下载 SDK。「识别 topic」和辅助查词共用 Anthropic 请求适配器，使用 `dangerouslyAllowBrowser: true`。请勿把开发者共用的密钥写进前端。安装或使用插件无需执行以下步骤。

1. 在仓库外新建空目录，进入该目录。用 Node.js 和 npm 执行以下命令。升级时把 SDK 版本改为已核对的确切版本。

   ```sh
   npm init -y
   npm install --ignore-scripts --no-audit --no-fund --save-exact @anthropic-ai/sdk@1.18.0 esbuild@0.25.12
   ```

2. 在临时目录新建 `entry.mjs`，内容为 `export { default } from "@anthropic-ai/sdk";`。在同一目录执行打包命令。

   ```sh
   npx esbuild entry.mjs --bundle --format=esm --platform=browser --target=es2022 --minify --legal-comments=inline --metafile=meta.json --outfile=anthropic.js
   ```

3. 将生成的 `anthropic.js` 复制到仓库 `js/vendor/`，根据 `meta.json` 中实际打包的依赖和 SDK 内嵌代码更新[第三方许可](js/vendor/anthropic.LICENSE.txt)。同步修改本节的版本号和 `js/ai-topic.js` 中 `./vendor/anthropic.js?v=1.18.0` 的版本参数。回到仓库根目录，运行 `node --test`，核对请求头、结构化输出、回退参数和错误处理。
