# Relay 项目说明

Relay 是一款本地优先的 AI 团队工作台。用户可以像联系同事一样，单聊一个长期使用的 Agent 队友，也可以把多个队友拉进同一个项目群。产品借鉴 Grok Bot 的队友和群聊体验，执行任务的引擎由用户从本机可用的 Agent 中选择。

目前项目提供可离线打开的[单文件 HTML Demo](./index.html)。队友创建、群聊、消息路由和项目记忆可以交互体验。引擎检测、账号授权、Agent 回复和扩展清单使用本地示例数据。桌面首版代码位于 `desktop/`，已接入本地存储、真实引擎协议与显式任务交接。启动方法和待验收范围见 [README.md](./README.md)。

## 产品约定

- **引擎与队友**　Codex、Claude Code、Antigravity 等是执行引擎。队友是用户创建的身份，包含名称、角色职责、头像和所用引擎。新建时由用户填写名称和职责。同一个引擎可以支持多个角色。
- **项目群与 Leader**　用户为群选择成员、协调者和工作目录。普通群消息由协调者接手，用户也可以用 `@` 直接找某个成员。群里显示「后端工程师（Codex）」这样的完整身份，任务交接对用户可见。Leader 是群内分工，可由已有队友担任。
- **对话与记忆**　单聊保留在对应对话中。值得后续复用的群聊结论会显示「建议记住」，用户点「保存到项目」后，同群其他队友也可以读取。群成员可共享项目决定，各自所用的引擎和扩展可以不同。
- **首版使用场景**　一名用户在同一台电脑上带多个 Agent 围绕项目协作。若后续支持真人同事或跨设备使用，需要再设计成员身份、权限和同步。

## 技术栈选择

建议正式首版优先适配 macOS，使用 **Electron + React + Vite + TypeScript + SQLite**。核心集成工作是发现本地 CLI、启动和恢复会话、接收流式事件，以及向用户展示账号授权提示和工具操作审批请求。Electron 的 Node.js 环境便于管理子进程，也便于复用厂商提供的 TypeScript SDK。

| 层次 | 选择 | 职责 |
| --- | --- | --- |
| 桌面与界面 | Electron、React、Vite、TypeScript | 展示队友、群聊、项目面板、流式回复和审批请求。界面通过受限 IPC 调用本地运行层。 |
| 本地运行层 | Node.js、TypeScript | 检测 CLI 路径与版本，按项目目录启动后台进程，处理会话、退出、取消和恢复。用户安装并认证引擎后，只需打开 Relay。 |
| Agent 接入 | ACP（Agent Client Protocol）与厂商专用适配器 | 统一消息、工具事件和审批的界面表示，保留每个引擎实际支持的能力。 |
| 协作调度 | TypeScript 状态机 | 记录当前负责人、交接目标和完成条件，控制讨论轮次，支持中断。由 Agent 生成分析和结论。 |
| 项目存储 | SQLite | 保存队友配置、群成员、工作目录、引擎会话 ID、消息、任务与项目记忆。厂商负责自身登录流程，应用管理的密钥使用系统凭据存储。 |

**正式版调用链**　用户在群里发消息 → Relay 解析收件人和项目目录 → 对应适配器启动或恢复 Agent 会话 → Agent 使用本次会话可用的工具 → Relay 把进度、结果和待确认事项送回原群。

建议先用 Codex 和 Antigravity 验证两种接入方式。Codex 使用 `codex app-server`，Antigravity 使用 `agy acp`。其余引擎按实际能力扩展，例如 Claude Code 的 Agent SDK、DeepSeek Harness 的 `dsh acp`、Pi 的 RPC 接口。登录入口应按厂商的第三方接入方式提供，尤其要区分本地 CLI 登录、第三方应用授权和 API Key。[Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) · [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) · [Claude 第三方认证规则](https://code.claude.com/docs/en/legal-and-compliance)

### Skill、插件和 MCP

创建队友只保存用户定义的角色。正式接入时，由适配器查询**该引擎在当前工作目录和会话配置下**实际加载的能力。Skill 提供可复用的工作步骤，Agent 可按任务匹配或由用户点名使用。插件可以打包 Skill 或工具配置，MCP 服务则提供外部数据和操作能力，需要独立显示连接与授权状态。

Codex 可针对当前目录调用 `skills/list`。Claude Agent SDK 应设置正确的 `cwd` 和用户级、项目级配置来源；已有插件也可以按安装路径加载。切换项目、更换引擎或刷新配置时，应重新查询可用能力。检测到文件、成功加载和本轮实际调用是三个不同的状态。[Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Claude SDK Skills](https://code.claude.com/docs/en/agent-sdk/skills) · [Claude SDK Plugins](https://code.claude.com/docs/en/agent-sdk/plugins)

## 当前 Demo 功能

直接用浏览器打开 [index.html](./index.html)，无需安装依赖或启动服务。原型使用原生 HTML、CSS 和 JavaScript，数据保存到浏览器的 `localStorage`。Lucide 图标和 8 款 Notionists 插画头像已嵌入页面。[Lucide](https://github.com/lucide-icons/lucide) · [Notionists](https://www.dicebear.com/styles/notionists/)

| 入口 | 可以体验的功能 |
| --- | --- |
| Agent 目录 | 展示 Codex、Claude Code、Antigravity、DeepSeek Harness、Pi、OpenCode 和 GitHub Copilot CLI。已检测的引擎可模拟授权或创建队友，未检测到的引擎提供官方安装页和简短说明。 |
| 新队友 | 自定义名称、职责、引擎和头像，可直接加入当前群。点击成员旁的铅笔可以修改资料。 |
| 单聊和项目群 | 单聊队友，创建或编辑群，选择协调者、成员和项目目录。群消息及提及候选显示队友名称与引擎，同名但使用不同引擎的队友可以分别点名。 |
| 任务进度 | 在 Compose 示例群体验协调者分派、成员复核和结果汇总。聊天记录显示交接对象，右侧面板显示当前任务状态。 |
| 共享记忆 | 保存聊天中的建议，手动添加或编辑群内记忆，在群里询问已有约定。当前原型按群保存，同一目录下的两个群分别维护记录。 |
| 队友详情 | 从群成员或单聊打开，切换单聊环境与该队友参与的项目群，查看示例 Skill 的作用范围、插件加载状态、MCP 连接和授权状态。 |
| 布局与恢复 | 桌面三栏展示，窄屏可展开导航与项目面板。刷新后可恢复已保存的队友、群聊、消息和记忆。 |

**快速走查**　在「Compose 升级讨论」中打开「后端工程师（Codex）」的队友详情，切换项目和单聊环境，对比「部署检查」的可见范围。回到群里点击「保存到项目」，再向「方案审阅（Antigravity）」询问项目记忆，即可分别验证引擎能力按环境加载、项目决定在群内共享的两种交互。

## 下一步验证

正式接入的第一个里程碑，是让两个真实的本机 Agent 在用户选定的目录中完成一次可中断的任务交接，关闭并重新打开 Relay 后仍能继续会话。验收应覆盖 CLI 路径检测、实际授权、按目录发现 Skill、流式回复、工具审批和会话恢复；当前 Demo 的模拟结果只验证交互设计。
