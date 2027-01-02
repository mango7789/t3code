# T3 Code

T3 Code is a minimal GUI for coding agents. A Node WebSocket server wraps provider CLIs and agents (Codex, Claude Code, Cursor, Grok, OpenCode, Antigravity, Kiro, Pi, Muse Code, fx) and serves web, desktop, and mobile clients.

You can think of T3 Code as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

## 本仓库定制与上游同步

### 上游同步规则

- **远程与基线**：`origin/main` 为 [mango7789/t3code](https://github.com/mango7789/t3code)，`upstream/main` 为 [官方 T3 Code](https://github.com/pingdotgg/t3code)，首次分叉点 `8e055e0507494e70c037387f438346031e7343be`。同步前先执行 `git status --short --branch`，分别 fetch 两侧 `main`，用 `git merge-base HEAD upstream/main` 与 `git log --left-right --oneline HEAD...upstream/main` 核对范围；按提交来源、补丁等价性与当前实现去重，不只靠共同基线。
- **移植方式**：默认按官方 commit diff 选择性移植（完整补丁用 `git cherry-pick -x`，局部移植在 commit 说明记录来源 SHA 与取舍）。不自动整合并、不改写已发布历史或强推；仅在获准后推送到 `origin`。
- **选择性同步记录**：2026-12-28 从官方截至 `331f31e11` 的历史中选取 47 条提交，本地范围为 `40006329a..bdc1dc7ac`。后续同步按提交说明中的原始 SHA 去重，仍需检查此前未选的补丁。复测计划预览截断时的完整复制、长代码吸顶、输入法组词、重启续聊和定时任务恢复。
- **第二批同步**：同日从截至 `2b60931f0` 的历史中另选 40 条，本地范围为 `a2e81b164..8008bc75c`。后续保留 Markdown 复制时相邻文本与数字上下标的处理顺序，复测侧聊移除后的输入焦点、表格键盘导航和跨仓库差异中的新增、删除与重命名。
- **第三批同步**：2026-12-29 从截至 `61e75015e` 的历史中另选 42 条，本地范围为 `4fab07993..ea44e04b6`。另按 `c9a7cf079` 适配完整回退，复测忽略规则变化时根目录与子项目的本地文件保护，保留父目录和独立项目的边界。
- **第四批同步**：2026-12-29 从截至 `2c8f6cad3` 的历史中另选 79 条，本地范围为 `8ec4a7edb..474251418`。回退前检查快照和 Git 索引锁，复测跨仓库失败时恢复暂存区及保留原有混合换行。保留终端分组与浮层焦点、Notebook 公式回退和会话查找中的制表符处理。
- **第五批同步**：2027-01-02 先清理仓库误入的 `.repos/`（24,494 文件）与 29 个无用上游 CI workflow（`35d7c0b33`，保留 `build-mac-fork.yml` 及锁文件兼容性），再从官方 `2c8f6cad3..f44618560` 中精选 63 条优化提交（本地范围为 `c956648e2..e7a27299f`，含 `rawAsset` 服务端资源内嵌支持）。覆盖 Antigravity 重启保登录、Codex 强停后继续跑队列、松散检查点免启动 Git 进程、桌面连接存储原子写、输入文件免重建视图、插话空 Worked 折叠清理与内置浏览器稳定性修复；复测时核对 `looseCheckpointRef.raw.cjs` 打包内嵌与 HTML/Markdown 源码预览切换。
- **第六批同步**：同日从官方截至 `e970abc24` 的历史中再选 39 条提交（30 条无冲突 + 9 条冲突适配，本地范围为 `4d0274a9e..f18afeefc`）。重点覆盖 VPN/代理切路由后 T3 Connect 自动重连（`cloudflared` QUIC 路由变更检测）、Claude 全量回复模式跳过冗余流式更新、排队消息优先于 PR 通知、Git 推送失败明确诊断、缩窄窗口终端保焦点、分栏终端新建修复、ACP 子代理模型与状态收敛、多配置 `t3` 链接防误删、grep 匹配结果解析修复，以及输入框撤销与图片标注体验修复。
- **冲突与验证**：按文件逐处合并，禁止整文件选一侧；确实无法兼容时列出取舍由用户拍板。无文本冲突时也需复测重叠功能（尤其侧栏、输入框、桌面启动）。同步后同步更新本节长期约定。
- **范围裁剪**：保留 GitHub、通用 Git、旧记录识别、访客分享、iPhone 远程连接；**不引入** Jira、Linear、其他托管平台驱动、1Password、手机设备控制及其依赖；仅保留 `.github/workflows/build-mac-fork.yml`，移除官方其他上游 CI workflow，并在 `package.json` 的 `check` 中跳过未使用的 marketing Astro 站检查（本地跑 `pnpm run mac:check` / `vp run check:changed`）。

### 保留的核心定制

- **侧栏与卡片**：
  - 保留分组数量与折叠状态；「工作中」与「项目」用中性标题，「已搞定」用灰底灰字。
  - 项目会话单行展示标题（小幅缩进）、彩色模型图标与时间；图标不重叠、行间无线、选中态无左侧蓝条。保留中文项目图标自然字宽；新会话默认关闭详情并记住手动开关。
  - 「工作中」为快捷入口，运行中会话仍留在项目内；卡片首行显示项目图标、项目名、模型图标与状态，次行显示标题与运行耗时。待输入、审批、后台任务、未读完成置顶；打开结果保持 Done，切走后移除入口。
  - 卡片与项目模式均需避免重复行、保持搜索定位与键盘/右键操作；切换会话与流式输出避免整列刷新；熄屏/锁屏/不可见/减少动态效果时暂停装饰动画。
  - 卡片模式「已完成」默认显示 10 条（可展开/收起，展开可定位当前会话，折叠完整隐藏并高亮当前所在标题）。
  - Antigravity 会话按模型显示 Gemini 四角星或 Claude 橙色图标（未知模型保留原图标）。
  - 缺少列表统计的远程环境复用打开会话或悬停预取记录，按环境与会话缓存，不批量拉取聊天。同版本新增列表统计字段时，递增 `shellIdentity` 的 `summaryRevision` 以触发刷新。
  - 侧栏卡片、项目列表与搜索结果按所属 T3 环境显示名称和设备图标；执行 SSH 或预览远程文件不改变标签。
- **聊天与排版**：
  - 宽度支持 0–100% 插值（25%/50%/75% 预设、自定义整数、独立全宽；旧「均衡」对应 50%）。
  - 侧栏与聊天正文独立设置字体和字号；正文默认跟随界面（支持预览与重置），覆盖用户与助手消息，不改输入框与代码块。命令摘要与展开命令使用相同等宽字体和字号，时间与状态用界面字体。
  - 设置 → 外观 → 字体排版 → 代码配色保留自动、VSCode Modern、One Pro、GitHub、Dracula，各组随界面明暗切换。One Pro 浅色用 One Light Pro 均衡版，深色保留 One Dark Pro。
  - 自己发送的文字用浅蓝底细描边（访客与自动化保持原样）；保留紧凑消息气泡与单行起步输入框。
  - 命令原地展开，去掉可安全识别的外层 shell 包装；单条 SSH 命令标明主机，混合管道/重定向或多主机时保留边界；输出中的统一差异按区块标红绿。
  - 命令组与独立命令用代码图标，组内命令用折角箭头；持续终端一次配置环境，后续命令不重复加环境前缀。
  - Agent 执行前用用户语言简述目的，关键结果或方向变化时简述进展与下一步；保留运行时展开、完成后折叠过程。
- **输入框与指标**：
  - 模型旁显示上下文（叠层图标；仅提供商返回最近请求明细时展示缓存与新增输入）和按模型切换的额度（外环为周、内环为 5 小时，数字先 5 小时后周；悬浮显示本地重置时间，同模型组只写一次，周期与百分比同行且百分号不单独换行；保留阈值配色）。
  - 常驻显示最近一次已完成且用量完整的主 Agent 轮次平均 TPS（`xx TPS`，输出 Token ÷ 整轮秒数含等待与工具时间，忽略已回退轮次与本地命令，不轮询）。速度悬浮按同会话同模型最近 12 个有效轮次绘制折线（横轴按实际完成时间间距，短间隔带秒、跨天带日期；纵轴从 0 起）。
  - 新增/改动同行控件需对齐尺寸、间距、文字基线与组间距（输入框三项指标与模型按钮统一字号字重基线，图标 16px，图文间距 6px，组间距 24px），流式输出避免重复挂载。
- **预览与评论**：
  - 本地框选、代码与差异评论按 `Enter` 入草稿、`Shift+Enter` 换行（输入法选字不提交）；发送前点标签可编辑，不重复附图。外部 PR 审批保留显式提交。
  - 右侧预览支持图片、PPTX、PDF、DOCX 按页多区域评论（输入框贴选区，编号与归一化位置存入草稿，按需裁剪不上传整文件）；PDF 可选文字按 `C`，Notebook 按单元格评论；保留代码按行评论与网页标注。
  - 工作区 HTML 文件（`.html`/`.htm`）与 Markdown（`README.md`）保持一致：默认展示可编辑源码，右上角支持一键切换渲染预览/源码，文件树右键支持「打开预览」，编辑源码后切预览自动随保存刷新。
- **轮次差异与文件链接**：
  - 每轮末尾仅显示一张最终差异卡片（按轮次合并项目快照、提供商最终补丁与成功编辑记录，补齐项目外及其他仓库改动，不混入当前工作区未提交差异）；每个文件按绝对路径只列一次（同名不同路径分别展示，完整回退不计，缺原文不编造行数），统计整轮净增删。
  - 点击文件定位右侧差异，整轮入口清除仓库筛选；路径显示将家目录缩写为 `~/`，右侧文件头分两行显示文件名与目录，悬停和复制用完整绝对路径（SSH 保留主机）。
  - 快照晚到/更新/撤回同步刷新回复与页脚；重启先保存被中断轮次快照再续聊。旧版仅对前后快照均匹配的相邻记录补展示，不修改历史或用于回退。
  - 本地 Mac 会话保留 Linux 绝对路径与行列号；带 SSH 别名的链接仅从本机 SSH 配置中的明确别名读取，在右栏只读预览（父级保持纵向 flex，顶部复用本地工具栏，点击文件夹按需浏览单层并短暂复用，不递归、不轮询、不落盘）。仅旧链接缺主机时询问用户，仅用户明确选择时映射本地同名项目，禁止自动搜索本地同名文件；已连接远程 T3 环境始终使用原环境。
  - 聊天文件链接优先保留明确路径，短路径不遍历无关项目。若同一回复仅含一个明确本地 macOS `.app`，行内 `Contents/…` 从包根目录解析，`PlugIns/…` 等从 `Contents` 解析，区分主应用与插件内同名文件；多个应用包或 SSH 链接不用于猜测本地目录。
- **语言、导入与系统**：
  - 桌面与网页仅保留简体中文与英文界面，支持跟随系统。翻译生成和词条校验仅覆盖中英文，上游同步时不引入其他语言的翻译文件。移动端语言独立。
  - 设置 → 会话 → 导入历史会话支持按环境/来源/项目手动触发（不受 30 天限制，默认需审批，保留原生 ID）。Codex 用原生会话；Antigravity 从主库创建独立 SQLite 快照并保留已续聊副本；未关联目录由用户指定已有项目。
  - 保留全局正体、macOS arm64 打包流程、预编译语音助手、默认关闭官方自动更新、本地钥匙串兼容与可关闭的 Mac 菜单栏图标（点击唤回主窗口）。
  - 桌面端打开期间防休眠并保持显示器唤醒；任务运行期间独立开关仅防系统空闲睡眠，不改系统锁屏/屏保偏好（安装后用 `pmset` 核对断言）。
  - **禁止**写真实用户库做测试，**禁止**将真实凭据、本地密钥或个人记录写入仓库或随包附带。

### 项目文件存放规则

- 禁止在桌面、`~` 或项目父目录（`../`）另建文件、文件夹、克隆副本或手工 `git worktree`（隔离分支统一走 T3 Code 原生 worktree）；展示截图时直接引用已有文件。
- 临时脚本、运行日志、测试数据、草稿和临时截图、录屏统一放在系统 `/tmp` 下，用 `mktemp -d /tmp/t3-XXXXXX` 为任务创建独立目录。任务完成后清理本次创建的临时文件。
- 发布产物和验收记录放在 `release/<批次>/`，交付截图和录屏放在该批次的 `screenshots/`。展示时直接引用项目内的文件，禁止在项目外另存副本。临时文件和发布产物均不提交到 Git。

### Mac 本地开发与目录

- **应用与数据目录**：正式版为 `/Applications/T3 Code.app`（保留原 bundle ID 与签名身份）。Mac 统一以真实目录 `~/.t3` 作为唯一数据根目录（不创建兼容软链或额外 `runtime` 层；**运行中禁止移动数据库或浏览器配置**）：
  - `userdata/`（后端数据与 `statev2.sqlite`）、`desktop/`（Electron 用户配置）、`recovery/`（后端恢复记录）、`projects/`、`scratch/`、`tools/`、`worktrees/`、`bin/`、`caches/`。
- **Provider 与字体**：新会话、添加账户与运行时仅启用 Codex、Claude、Antigravity（历史记录与旧设置保留原标识；开发服仍可用 Replay 做隔离测试）。保留简中/英文档字体与终端符号。
- **常用命令**：
  - 首次轻量装依赖：`node --run mac:install`（直接用 Node 启动，避免预装全工作区）
  - 日常开发：`node --run mac:dev`
  - ARM64 目录打包（Node 24）：`node --run mac:build`（完整仓库检查仍需完整依赖）

### 发布、构建、签名与清理

- **验收与截图**：功能修改完成后统一检查、打包并验签，通过后直接安装并重启本机 T3，再核验运行状态。重启前告知即可，无需逐次确认。用户明确要求暂不安装时例外，推送与上游同步仍需各自授权。差异验收必须看真实会话末尾的原生卡片（含重启中断轮次）；界面改动附改动区域真实渲染截图（注明测试数据或安装版实拍），按上方项目文件存放规则归档，并检查窄窗口与控件对齐。
- **仅发布核对**：不合入上游。打包前确认本机未跟踪的 `.env.local` 包含 `.env.example` 四项公开配置（Clerk 发布密钥、JWT 模板、CLI OAuth 客户端 ID、Relay 地址），避免重打包后丢失 T3 Connect；保留现有手机绑定，不重置凭据。
- **一键本地流水线（默认入口）**：统一通过 `scripts/local_release.py`（底层复用 `scripts/swap_local_app.py`，自动补齐 Node 24 PATH、校验 `.env.local` 四项公开配置与预编译语音助手、加独占构建锁、注入本机 Chromium headless shell 跑测试、按需独立脱离运行交换并写日志），禁止每次手敲长串环境变量与命令：
  - 全链路发布安装重启核验并清理：`pnpm run mac:ship`（支持 `-- --mode fast|zip|dmg`、`-- --skip-check`、`-- --no-swap`、`-- --no-cleanup`；默认 `fast` 增量构建并签名验签，通知用户即将短暂退出后自动脱离进程执行原子交换、`verify` 与 `cleanup`，日志写至 `<批次目录>/swap.log` 与 `swap-status.json`）
  - 分步命令：`pnpm run mac:check`（串行 `vp run check:changed --compact`）、`pnpm run mac:build:local`（仅增量构建并签名验签，不退出应用；`-- --mode zip|dmg` 产分发包并验 `hdiutil verify`）、`pnpm run mac:swap`（原子交换最新构建并重启后自动核验）、`pnpm run mac:verify`（干净环境核对签名、进程、摘要、`t3 connect status --json` 与 `pmset` 断言）、`pnpm run mac:cleanup`（按下方规则清理 `release/` 历史构建，支持 `-- --dry-run`）、回退执行 `python3 scripts/local_release.py rollback [目录]`。
- **底层构建与交换约束**：
  - `fast` 模式调用 `scripts/swap_local_app.py build`（核对 `node_modules/.cache/desktop-local.sha256`，仅重编变化端，外壳匹配时复用并替换网页资源；禁止跳过检查）。
  - 交换通过 `osascript` 正常退出后同卷 `RENAME_SWAP` 原子替换应用（保留 `~/.t3` 数据与钥匙串，退出超时不强杀，失败先核对 `swap-status.json` 与已安装摘要再决定是否重试；配套文档：[定制版同步、打包与重装](https://my.feishu.cn/wiki/NwZIwr5EgijdkAk4RufcnLCAngb)）。
- **常规清理（已长期授权）**：新版验收通过后，`pnpm run mac:cleanup`（或 `mac:ship` 自动阶段）在 `release/` 仅保留最新安装包所在目录与最新验收目录（相同时只留一个；无新安装包则留上次的），且绝不删除 `*-upstream-*` 等非构建评审目录。安装包只留一份（优先 DMG，否则 ZIP），保留验收记录、日志与交付截图；自动删除其他已结束的历史构建目录、多余安装包/blockmap 及 `rollback/` 暂存旧应用，保留构建缓存与预编译工具并汇报释放空间。系统临时目录的 `t3code-desktop-mac-stage-*`、`t3code-icon-build-*` 仍需确认后清理。

## What makes T3 Code special?

We have over 500,000 users who love T3 Code. It's important we maintain the things they love as we continue to iterate on the product. Here's a brief list of the things we can never compromise on.

### 1. Open at the core

T3 Code is truly open. We share our roadmap, we share how we think about things, and of course we share all our code. A large number of our users run forks (our MIT license covers source code only, not T3 Code's trademarks or branding; see [TRADEMARK.md](TRADEMARK.md)). We work in the open, and should strive to stay that way.

### 2. Performance without compromise

Lots of apps have gotten bogged down with bad tech decisions and "slop". We have not, and we're proud of the performance of T3 Code. We regularly audit for performance regressions, often caused by sending too much data over websockets, css animations causing gpu spikes, lists being hard to render, and more. Make sure all changes are considerate of performance impact.

### 3. Remote ready

The architecture of T3 Code's websocket layer (`t3`) enables a lot of awesome remote features. These have become core to the product. Whether users are connecting directly over their local network, using Tailscale, or leaning in fully with T3 Connect (our tunnel solution, also in this repo), we need to make sure new features are properly supported.

### 4. Multi-surface

T3 Code has 3 key app surfaces: **web**, **desktop**, and **mobile**.

**Web** is kind of two surfaces, as we have the public facing "app.t3.codes" as well as locally hosting the web app through the `t3` command. Both need to be supported by all new features where reasonable.

**Desktop** is the main surface most users install first. It's a full Electron app that bundles the server runner as well. The desktop app can also be used as the host server, allowing remote connections from app.t3.codes or the mobile app.

**Mobile** is a React Native app for both iOS and Android, available on the App Store and Google Play. The mobile app allows for connecting to any T3 Code server to control work remotely.

## A note from Theo

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

Of note: Most T3 Code contributions will come from T3 Code itself, often controlled remotely. This means you should be careful about accessing data, killing dev servers, and other things that may damage the T3 Code instance that the contributor is using.

## Terminology

- **you** = the agent reading this file. **we / us / maintainers** = Theo, Julius, and the people building T3 Code. **user** = person driving coding agents in T3 Code. **agent** = coding agent running inside T3 Code.
- Domain terms (environment, project, thread, turn, provider, checkpoint, etc.): [00_glossary.md](docs/internals/00_glossary.md).

## The three ways to hurt yourself

1. **Killing by pattern.** Never `pkill -f`, `pgrep | kill`, or `kill` a PID you found by matching a name, path, or worktree string. Your own agent process has this worktree's path in its argv, and this machine runs several other dev servers at once. Kill only a PID you captured at spawn, or the owner of your port from `ss -H -ltnp` after confirming `/proc/<pid>/cwd` is your worktree.
2. **Writing to the live install.** `~/.t3/userdata` is the developer's real T3 Code database, in use while you work. Reading or copying from it is fine. Never start a server against it, never open it read-write, never clean it up.
3. **Baking in origins.** Never set `VITE_HTTP_URL` or `VITE_WS_URL` for dev. Dev is single-origin and Vite proxies `/api`, `/ws`, `/oauth`, and `/.well-known`. Setting them bakes localhost into the bundle and silently breaks every remote browser.

## Hit every surface

The most common defect in this repo is a change that works on the path you tested and is missing everywhere else. Before calling frontend work done, walk this list and say which entries applied:

- **Entry points.** Chat view, Settings, command palette, and keybindings. Fixing one is not fixing the feature.
- **Clients.** Web, desktop (Electron shell/IPC), and both mobile clients (`apps/mobile` React Native and `apps/mobile-nitro` Nitro UI). Shared logic lives in `packages/client-runtime`.
- **Providers.** Every provider adapter needs a decision, even if the decision is "not supported here".
- **Agents.** Capabilities a user triggers should be service methods reachable by MCP tools and scheduled tasks, not inline handler code.
- **Contracts.** Wire changes go in `packages/contracts` so server, web, mobile, and desktop follow.
- **Reverse states.** Every way in needs a way out and a way to see it (snooze/unsnooze, close/reopen). A one-way door is a bug.
- **Connection modes.** Local, remote/relay, and tunnel; multi-device and multi-environment.
- **Languages.** Translate user-facing copy in `apps/{web,mobile}/src/i18n/translations` (`vp run i18n:generate` / `vp run i18n:check`) and `apps/marketing/src/i18n`. See [14_i18n.md](docs/internals/14_i18n.md).
- **Docs.** Check whether the change makes existing guidance inaccurate. Follow [Documentation](#documentation).

## Dev servers and test data

See [00_development.md](docs/operations/00_development.md) for setup, ports, seeding (`vp run migrate-dev-db`), and [reusable dev auth](docs/operations/00_development.md#reusable-dev-credential). Agent-specific rules:

- **Worktree setup:** Wait while `.t3/setup-running` names a live PID; do not run `vp i` concurrently. If no `.t3/setup-*` marker exists, run `vp i` yourself.
- **Process lifecycle:** Start dev servers, Metro, and builds from your own shell so they exit with your session—never detach with `systemd-run`, `nohup`, `setsid`, or `tmux` unless asked. Stop background tasks with your harness's own stop (`vp` does not forward SIGTERM to child Vite/server processes).
- **Sharing (`vp run dev --share`):** Wait for `pairingUrl:` and hand the full URL to the user. Never wire `tailscale serve` by hand, open the URL yourself, or consume the user's one-time pairing link. Mint another with `node apps/server/src/bin.ts pair` if needed.
- **Test data:** Always copy in (never symlink) and refresh `statev2.sqlite`, not `state.sqlite`. Bring `secrets` / `settings.json` only if the flow under test needs them.
- **Extra checkouts:** Keep additional local checkouts under the project’s ignored `.t3/worktrees/` directory and remove them when done.

## Verifying

- Before you push, run `vp run check:changed`. **Do not run repo-wide checks** (`vp run -r test`) unless asked—CI owns the full suite.
- Iterate with `vp test run <files>` (add `-t "<name>"` for large files) and `vp run check <paths>` (format, lint, type errors and the Effect rules in one pass; without paths it checks the whole workspace in about a minute). Plain `vp lint` and `vp check` fail with an unknown `effecttsgo` plugin: only this script loads the Effect build of Oxlint. Run `node -e` snippets from the owning package (`effect` does not resolve from repo root).
- Proof of a fix is not automatically a permanent test: commit a new test only when it clears the keep bar in [15_testing.md](docs/internals/15_testing.md) (zero new tests is valid, and almost never add a new standalone test file for a single bug fix). Follow [15_testing.md](docs/internals/15_testing.md) for draining async work (no sleeps/polling), web browser tests (`await using screen = await render(...)`), and real-app [Scenarios](docs/internals/15_testing.md#scenarios) (`vp run scenarios:prove`).
- Give user-visible frontend changes one integrated pass in a real client: `test-t3-app` for web, `test-t3-mobile` for mobile (primary agent only; subagents do not launch dev servers). Inspect the rendered result and walk the flow as a user using the feature—checking layout, visual hierarchy, and ergonomics—and fix anything rough until you are satisfied before handing back. Use the free `Replay (dev)` provider unless the change depends on a real provider (then pick its cheapest model, e.g. Haiku or Luna). On mobile, run `vp run mobile:install <ios|android> [device-id]` before Metro rather than rebuilding from scratch.

## Evals

`evals/` checks how real models behave with T3 Code's model-facing text: agent instructions, MCP tool descriptions and schemas, and generated titles. Before changing that text, read [evals/README.md](evals/README.md) and run the evals it names. When fixing a model behavior bug, add a case that fails before the fix.

## Pull requests

- Never make a PR unless the developer explicitly asks you to do so.
- `origin` is not always GitHub. Check `git remote get-url origin` before your first forge command and use that forge's CLI and skill. See [Forge mirror](docs/operations/00_development.md#forge-mirror-optional).
- Conventional commit titles, plain language: `fix(web): new threads no longer spike CPU`.
- Body: the problem in a sentence or two, then how you fixed it. In Verification, list your proof (including ephemeral repro output or captures); `Tests kept: none` is normal when a fix does not clear the keep bar. End with the model and harness that did the work.
- UI changes need before/after images; motion or timing needs a short video. Upload PR evidence to GitHub—never commit PR-only screenshots or assets.
- One request is one PR. Split only when asked. Outside contributions follow [CONTRIBUTING.md](CONTRIBUTING.md#one-problem).
- When babysitting: call `watch_pull_request` and end your turn. Do not poll or sleep. Verify each bot finding against the source, fix real ones, dismiss false positives with a written reason. Stay quiet when nothing is new; stop when bots are green on the latest commit.

## Documentation

Most code changes do not need an internal documentation change. Agents can read the code.

- `docs/internals/` is for architectural decisions and their reasons, constraints that span components, and implementation traps that are hard to discover from the source. Before adding a paragraph, ask what a maintainer would get wrong without it. If reading the relevant code answers the question, leave it out.
- Do not document every feature, enumerate fields, methods, constants, timeouts, or migration numbers, narrate control flow, maintain file catalogs, or append PR summaries. Anything that can drift will drift; types, tests, and code already record the implementation. The glossary defines shared vocabulary; it is not a feature index.
- A local reason the code can't show goes in a short nearby code comment. Use an internal doc when the reasoning crosses boundaries or needs context the code cannot carry well. Link to the relevant source instead of copying it.
- When a documented decision or constraint changes, rewrite or remove the affected text. Do not append another account of the new behavior. A new internal page needs a distinct, durable reason to exist.
- `docs/user/` helps users accomplish tasks in the shipped product's voice, without implementation details or contributor tooling. Focus on what a feature does, how to start, and anything unintuitive—not descriptions of buttons, layouts, or UI tweaks.
- `docs/operations/` holds maintainer setup, release, and debugging runbooks. Keep end-user server instructions in `docs/user/`.

## Plans and work artifacts

- Keep temporary plans, research notes, and agent scratch files in a task-specific directory under `/tmp`. Do not commit them.
- Track active maintainer work in its GitHub issue or project item; external proposals belong in Ideas discussions. A merged PR is the implementation record.

## Where code lives

- `apps/server` - WebSocket, event-sourced orchestration (`Orchestrator` → `EventSink` → `EffectWorker`), providers, checkpointing. Read [02_effect-services.md](docs/internals/02_effect-services.md) and `.repos/effect/LLMS.md`.
- `apps/web` - React/Vite UI. `apps/desktop` wraps it; `apps/mobile` is React Native; `apps/mobile-nitro` is the Nitro UI mobile client; `apps/marketing` is the site.
- `packages/contracts` - Effect/Schema wire contracts plus small derived helpers. No heavy runtime logic.
- `packages/shared` - shared runtime utils, subpath exports, no barrel.
- `packages/client-runtime` - client connection and domain state shared by web and mobile.
- `.repos/` - vendored read-only references. Never edit or import from them (`vpr sync:repos` updates them; if sparse-checked-out, read via `git show origin/main:.repos/<path>`).

### Internal docs by area

Read the matching doc before changing code in that area; code review enforces them.

| Area                                       | Read first                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture & orchestration               | [00_glossary.md](docs/internals/00_glossary.md), [01_architecture.md](docs/internals/01_architecture.md)                                                                                          |
| Server Effect services & errors            | [02_effect-services.md](docs/internals/02_effect-services.md)                                                                                                                                     |
| Providers & ACP                            | [03_providers.md](docs/internals/03_providers.md)                                                                                                                                                 |
| Auth, MCP, guest links, assets, security   | [04_environment-auth.md](docs/internals/04_environment-auth.md), [SECURITY.md](SECURITY.md)                                                                                                       |
| Remote routes, peer links, previews        | [05_remote.md](docs/internals/05_remote.md)                                                                                                                                                       |
| T3 Connect & relay                         | [06_t3-connect.md](docs/internals/06_t3-connect.md)                                                                                                                                               |
| Server updates & crash recovery            | [07_server-updates.md](docs/internals/07_server-updates.md)                                                                                                                                       |
| Telemetry & analytics                      | [08_product-analytics.md](docs/internals/08_product-analytics.md)                                                                                                                                 |
| Client connection & sync runtime           | [09_connection-runtime.md](docs/internals/09_connection-runtime.md)                                                                                                                               |
| Web UI primitives, styles & React Compiler | [10_web-ui.md](docs/internals/10_web-ui.md)                                                                                                                                                       |
| Mobile layout, navigation & dev lifecycle  | [11_mobile-layout.md](docs/internals/11_mobile-layout.md), [12_mobile-navigation.md](docs/internals/12_mobile-navigation.md), [13_mobile-development.md](docs/internals/13_mobile-development.md) |
| Translations & UI copy                     | [14_i18n.md](docs/internals/14_i18n.md)                                                                                                                                                           |
| Writing & reviewing tests                  | [15_testing.md](docs/internals/15_testing.md)                                                                                                                                                     |
| Wire budgets, server metrics & perf        | [16_performance-regressions.md](docs/internals/16_performance-regressions.md)                                                                                                                     |
| Repo & package scripts                     | [17_scripts.md](docs/internals/17_scripts.md)                                                                                                                                                     |

## Taste

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb.
- Client mutations use `createEnvironmentRpcCommand`, declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, and gate UI with `permissionAtom` (server stays authoritative). Keep raw RPC clients inside `rpc/`.
- Server features are Effect services using `Effect.fn("Service.operation")` with thin transport handlers; see [02_effect-services.md](docs/internals/02_effect-services.md).
- `apps/web/src/components/ui` exports own their look (`shadcn/no-restyle` enforces this); see [10_web-ui.md](docs/internals/10_web-ui.md).
- Inferred types over annotations. `any` is the enemy.
- Default to no comment. Write one only for a constraint, external quirk, or invariant the code can't show (1–4 lines max; `t3code/no-low-value-comments` enforces this).
- React effects are only for synchronizing with external systems. Derive in render and act in handlers; any remaining effect states its reason via `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>`.
- No continuously repainting animations; they peg the GPU on high-refresh displays.
- Security matters, but do not over-index on dev-mode or maintainer-only features. Read [SECURITY.md](SECURITY.md) before auditing or triaging reports.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.
