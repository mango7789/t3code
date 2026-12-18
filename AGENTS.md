# T3 Code

T3 Code is a minimal GUI for coding agents. A Node WebSocket server wraps provider CLIs and agents (Codex, Claude Code, Cursor, Grok, OpenCode, Antigravity, Kiro, Pi, Muse Code, fx) and serves web, desktop, and mobile clients.

You can think of T3 Code as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

## 本仓库的定制与上游同步

- `origin/main` 是 [mango7789/t3code](https://github.com/mango7789/t3code)，`upstream/main` 是 [官方 T3 Code](https://github.com/pingdotgg/t3code)。首次分叉点为 `8e055e0507494e70c037387f438346031e7343be`。用 `git merge-base HEAD upstream/main` 确认共同基线。按提交来源、补丁等价性和当前实现去重，不能只靠共同基线判断是否已移植。
- 用户要求同步时，先用 `git status --short --branch` 确认当前分支和未提交改动，分别 fetch 两个远程的 main，检查 `git log --left-right --oneline HEAD...upstream/main` 及两侧改动范围。默认按官方 commit 的 diff 选择性移植，先检查前置依赖、测试和本地定制。完整补丁可用 `git cherry-pick -x`，局部移植在提交说明记录来源 SHA 和取舍。保留本地工作和 origin 已有提交，不自动合并整个上游，不改写已发布历史或强推。
- 保留 GitHub、通用 Git、旧记录识别、访客分享和 iPhone 远程连接。同步时不要重新引入 Jira、Linear、其他托管平台驱动、1Password 或手机设备控制及其依赖。
- 默认保留下面的定制。冲突按文件逐处合并，兼顾官方修复与定制行为，避免整文件选一侧。只有两边行为确实无法兼容时，再列出具体取舍让用户决定。无文本冲突时也要验证重叠功能，尤其是侧栏、输入框和桌面启动。同步后更新这里的长期约定，向用户说明合入范围、冲突处理与验证结果。仅在获准后推送到 origin。
- 侧栏保留分组数量和折叠状态，工作中和项目用中性标题，已搞定用灰底灰字。项目会话单行显示标题、彩色模型图标和时间，标题小幅缩进，图标不重叠，行间无线，选中态无左侧蓝条。工作中是快捷入口，运行中的会话也留在项目内。工作中卡片第一行保留项目图标、项目名、模型图标和状态，第二行显示标题和运行耗时。待输入、审批、后台任务和未读完成保留置顶，打开结果时保持 Done，切走后才移除快捷入口。保留自定义布局、搜索定位、键盘和右键操作，切换会话和流式输出时避免整列刷新。熄屏、锁屏、不可见或减少动态效果时暂停装饰动画。缺少列表统计的远程环境复用打开会话或悬停预取的记录，按环境和会话缓存数字，不批量拉取聊天。Antigravity 会话按模型显示 Gemini 四角星或 Claude 橙色图标，未知模型保留原图标。保留中文项目图标自然字宽，新会话默认关闭详情，记住手动开关。卡片模式的已完成默认显示 10 条，可继续展开和收起。展开时可定位当前会话，手动折叠时完整隐藏，折叠项目或会话组时高亮当前所在的标题。卡片和项目模式都要检查重复行、搜索定位与键盘导航。
- 桌面和网页仅加载简体中文与英文界面，保留系统默认。保留其他翻译源码与完整词条校验，升级翻译工具后核对构建清单。移动端语言独立。
- 聊天宽度从适中到宽按 0–100% 插值，支持 25%、50%、75% 预设、自定义整数百分比和独立全宽，旧「均衡」对应 50%。侧栏与聊天正文的字体和字号分别设置。聊天正文默认跟随界面，在普通和高级排版中均可预览和重置，覆盖用户消息和助手回复，不改变输入框和代码块。命令摘要与展开的命令使用相同的等宽字体和字号，时间与状态仍用界面字体。设置 → 外观 → 字体排版 → 代码配色，保留自动及独立的 Quiet Light、Dark Modern、One Dark Pro、GitHub Light、GitHub Dark、Dracula。命令原地展开，去掉可安全识别的外层 shell 包装，单条 SSH 命令标明主机，混合本地管道、重定向或多个主机时保留命令边界。输出中的统一差异按区块标红绿。自己发送的文字用浅蓝底细描边，访客和自动化保留原样。额度悬浮显示本地重置时间，同一模型组只写一次，周期和百分比同行，百分号不单独换行。保留紧凑消息气泡和单行起步的输入框。Mac 菜单栏图标可关闭，点击唤回主窗口。桌面端打开期间防休眠同时保持显示器唤醒，任务运行期间的独立开关仅防系统空闲睡眠，不改系统锁屏或屏保偏好。安装后用 pmset 核对 T3 自身的显示器断言。输入框显示当前提供商最近一次已完成且用量完整的主 Agent 轮次平均 TPS（常驻显示 xx TPS，说明放悬浮提示），按输出 Token 除以整轮秒数，包含等待和工具时间，忽略已回退轮次与本地命令，不轮询。输入框在模型旁显示上下文和按模型切换的额度。额度外环为周，内环为 5 小时，数字先 5 小时后周。保留阈值配色和快速悬浮提示。流式输出时避免重复挂载和无关刷新。
- 设置 → 会话 → 导入历史会话按环境、来源、项目手动触发，复用会话扫描与事件导入，保留原生 ID。手动导入不受首次引导 30 天限制，默认需审批。Codex 使用原生会话，Antigravity 从本机主会话数据库创建独立 SQLite 快照，保留已续聊副本，未关联目录的记录由用户指定已有项目。不写真实用户库做测试，不随包附带个人记录或登录信息。
- 本地框选、代码和差异评论按 Enter 加入草稿，Shift+Enter 换行，输入法选字不提交。发送前点草稿评论标签可改文字，同一条不重复附图。外部 PR 审批保留原有显式提交方式。
- 右侧文件预览支持图片、PPTX、PDF 和 DOCX 按页多区域评论。输入框贴着选区，编号与归一化位置保存在当前会话的草稿评论中。可点编号修改，编辑不重复附图。按需裁剪局部，不上传整个文件。PDF 可选文字后按 C，Notebook 按单元格评论。保留代码按行评论、网页标注和草稿发送流程。
- 回复末尾按轮次快照汇总文件和增删行，展开后点击文件定位右侧差异，整轮入口清除仓库筛选，不混入工作区其他改动。快照晚到、更新或撤回时同步刷新回复和独立页脚。重启时先保存被中断轮次的快照，再续聊。旧版只对相邻轮次、续聊来源、根节点和同一范围的前后快照均匹配的记录补展示，不修改历史或用于回退。每轮只显示一张最终差异卡片，每个文件只列一次，统计整轮净增删，点击文件看整轮差异。卡片和右栏按绝对路径区分文件，显示时将当前用户的家目录缩写为 ~/，右侧文件头分两行显示文件名和所在目录，悬停和复制使用完整绝对路径，SSH 路径保留主机。按轮次合并项目快照、提供商最终补丁和已成功的文件编辑记录，补齐项目外及其他仓库改动，不把当前工作区差异当成历史记录。同名不同路径分别展示，完整回退不计，缺少原文时不编造行数。只有 SSH 写入路径时点击预览远程文件。Agent 在执行前用用户的语言简述目的，有关键结果或方向变化时简述进展和下一步。保留运行时展开、完成后折叠过程的行为。命令组和独立命令使用代码图标，组内命令使用折角箭头。在持续终端里一次配置环境，后续直接执行命令，不给每条命令重复添加环境前缀。
- 保留全局正体、macOS arm64 打包流程、预编译语音助手支持、默认关闭官方自动更新和本地钥匙串兼容逻辑。不得把真实凭据或本地密钥写入仓库。
- 本地 Mac 会话中，Linux 绝对路径保留原路径与行列号。Agent 返回带 SSH 别名的文件链接，点击后仅从本机 SSH 配置中的明确别名读取，在右栏只读预览。正文预览器的父级保持纵向 flex，避免只显示行数。顶部复用本地文件工具栏样式，支持路径逐级跳转、换行、复制、另存与刷新。点击文件夹按需浏览同一主机的单层目录，短暂复用最近几页，不递归、不轮询、不落盘。仅旧链接缺少主机时再让用户选择。仅用户明确选择时才映射本地同名项目，禁止自动搜索本地同名文件。已连接的远程 T3 环境始终使用原环境。
- 聊天文件链接优先保留明确路径。助手回复内的短路径不遍历无关项目。若同一回复中只有一个明确的本地 macOS 应用包，行内代码里的 `Contents/…` 从应用包根目录解析，`PlugIns/…` 等从该包的 `Contents` 解析。保留主应用和插件内同名文件的区别。多个应用包或 SSH 链接不用于猜测本地目录。
- 本仓库已移除依赖 Blacksmith 的主工作流 `.github/workflows/ci.yml`。同步官方更新时保留这项删除，继续在本地运行 `vp run check:changed`。打包和发布工作流单独维护。

### Mac 本地开发

- 正式版应用为 `/Applications/T3 Code.app`，保留原 bundle ID 和签名身份。Mac 默认以真实目录 `~/.t3` 作为数据根目录。`userdata` 存放后端数据，`desktop` 存放 Electron 用户配置，`recovery` 存放后端进程恢复记录。正式版不创建兼容软链接或额外的 `runtime` 层。不要在应用运行中移动数据库或浏览器配置。

- 新会话、添加账户与运行时只启用 Codex、Claude 和 Antigravity。历史记录和旧设置保留原始标识，开发服务器仍可用 Replay 做隔离测试。Mac 保留简体中文和英文文档字体及终端符号。同步上游时保留这些限制。
- 全新开发目录可用 `node --run mac:install` 安装桌面、网页、服务端和必要工具的依赖。直接用 Node 启动，避免包管理器预先安装全工作区。日常开发用 `node --run mac:dev`，Node 24 下的 ARM64 目录打包用 `node --run mac:build`。完整仓库检查仍需完整依赖，签名安装沿用下面的流程。

### 定制版发布与清理

- 验收聊天差异时，检查真实会话末尾的原生卡片，核对文件数、净增删和右栏定位。重启中断后单独检查改动轮次是否仍关联快照。HTML、截图或补丁链接不能代替原生卡片验收。
- 本仓库功能修改完成后统一检查、打包、签名、安装并验收，无需用户重复提醒。未提交时给独立产物目录加本地批次标识。新增或改动同一行的控件时，主动对齐相邻图标的尺寸、间距、文字基线和组间距，验收时测量实际尺寸并检查窄窗口。输入框三项指标与模型按钮统一字号、字重和基线，图标 16px，图文间距 6px，组间距 24px。速度悬浮按同一会话同模型最近 12 个有效轮次统计，折线按实际完成时间间距绘制，纵轴从 0 标出 TPS 刻度，横轴显示本地时间，短间隔显示秒、跨天带日期。叠层图标代表上下文，仅在提供商返回最近请求明细时展示缓存和新增输入。额度按窗口展示进度与本地重置时间。每次界面改动都要附改动区域的真实渲染截图，注明测试数据或安装版实拍。截图放在仓库外或对应发布批次的 screenshots 子目录，不堆在 release 顶层，不提交到源码。验收后按用户授权清理无用的过程图，保留当批用于交付的实测图。推送和上游同步仍需各自授权。
- 侧栏卡片、项目列表和搜索结果按会话所属的 T3 环境显示名称和设备图标。执行 SSH 命令和预览远程文件不改变标签，远程文件仍按链接中的主机打开。同版本构建增加会话列表统计字段时，更新 shellIdentity 的 summaryRevision，避免旧缓存跳过首次刷新。验收需核对已有会话的真实缓存和数据库统计。

- 仅发布时不合入上游。核对分支、远程和暂存差异，运行 `vp run check:changed`，修复问题后按授权推送，核对远端 main 与本地提交一致。
- 打包前核对本机未跟踪的 `.env.local` 中有 `.env.example` 提供的四项公开配置（Clerk 发布密钥、JWT 模板、CLI OAuth 客户端 ID 和 Relay 地址）。验包时确认内置 CLI 的 `connect status` 能识别 T3 Connect，重启后复查在线状态。缺配置先重打包，保留现有手机绑定，不要重置凭据。
- 本机检查与打包串行，禁止重复启动检查。检查用仓库指定的 Node，设置 `CHECK_CHANGED_CONCURRENCY=1`、`GOMAXPROCS=3`、`RAYON_NUM_THREADS=3` 和 `VITEST_MAX_WORKERS=2`。通过后改用 Node 24 在仓库根目录打包（确认本机已装同名应用、原签名身份和语音助手可用；未提交改动时输出目录加 `-local-<时间>` 后缀；需要分发 DMG 时改用 `pnpm run dist:desktop:dmg:arm64` 并用 `hdiutil verify` 校验）：
  ```sh
  export PATH="$HOME/Library/pnpm/bin:$PWD/node_modules/.bin:$HOME/.local/bin:$HOME/.local/node/bin:$PATH"
  export T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true
  export T3CODE_DESKTOP_PREBUILT_APPLE_SPEECH="/Applications/T3 Code.app/Contents/Resources/apple-speech/t3-apple-speech"
  export T3CODE_DESKTOP_OUTPUT_DIR="$PWD/release/$(git rev-parse --short HEAD)"
  test -x "$T3CODE_DESKTOP_PREBUILT_APPLE_SPEECH" && test ! -e "$T3CODE_DESKTOP_OUTPUT_DIR" && pnpm run dist:desktop:local:arm64
  ```
- 本机快速构建可在 Node 24 环境下使用 `python3 scripts/swap_local_app.py build "$T3CODE_DESKTOP_OUTPUT_DIR"`，输出目录需预先创建。直接组装应用并签名验签，不生成 ZIP，不退出当前应用。分发仍走原打包流程。快速构建和本地 ZIP 在构建锁内核对源码、构建环境和产物摘要。首次全量编译，只有网页 src 或 public、桌面 src、服务端 src 其中一端变化时单独构建该端，完全一致时复用三端。测试和场景文件不触发产品编译。共享代码、依赖、配置或多端变化时重新构建。保留 `node_modules/.cache/desktop-local.sha256`，禁止手动跳过检查。本机 arm64 目录构建优先复用已验签且桌面端、服务端和原生工具摘要匹配的应用外壳，整体替换网页资源并更新 ASAR 完整性信息。首次构建、摘要不匹配或快速组包校验失败时走完整组包。每次仍需签名、验签和检查内置 CLI。
- 签名、重装与回退统一使用本仓库内的 `scripts/swap_local_app.py`（配套飞书文档：[定制版同步、打包与重装](https://my.feishu.cn/wiki/NwZIwr5EgijdkAk4RufcnLCAngb)）。先运行 `python3 scripts/swap_local_app.py prepare "$T3CODE_DESKTOP_OUTPUT_DIR"` 校验唯一 ZIP、在 `rollback` 解包、用 `T3 Code Local Dev` 签名并严格验签；通知用户将短暂退出后，执行 `python3 scripts/swap_local_app.py swap "$T3CODE_DESKTOP_OUTPUT_DIR"` 正常退出并同卷原子交换应用（当前会话由 T3 承载时让 swap 独立运行并写日志；退出超时不强杀，检查失败先核对是否已交换）。启动后核对进程、签名、安装包摘要及不继承构建变量终端下的 `t3 connect status --json`。仅替换应用，保留用户数据和钥匙串；需要回退时核对两包后对原目录再执行一次 swap。
- 用户已长期授权本仓库的常规发布清理。新版安装并验收通过后，`release/` 只保留最新安装包所在目录和最新验收通过的构建记录目录，二者相同时只留一个目录。最新构建未生成安装包时，继续保留上一次的最新安装包。安装包只留一份，同批次优先保留 DMG，否则保留 ZIP。保留最新构建的验收记录和交付截图。
- 清理前核对安装版本、路径和占用。自动删除已结束且无人使用的其他历史构建目录（含旧日志、截图、补丁和验收记录），并清理保留目录中的多余安装包、对应的 blockmap 和 `rollback/` 中暂存的旧应用，无需逐批询问。保留构建缓存和预编译工具。清理后汇报实际可用空间变化。系统临时目录里的 `t3code-desktop-mac-stage-*` 和 `t3code-icon-build-*` 按需列清单确认后清理。其他删除操作仍按全局规则执行。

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
- **Extra checkouts:** Put `git worktree add` next to this worktree, not in `/tmp`, and remove it when done.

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

- Do not commit implementation plans, research notes, or agent scratch files (keep temporary material outside the worktree).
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
