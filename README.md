# 云效工作台（Yunxiao Workbench）

面向 Apple Silicon macOS 的 Electron 本地桌面工作台：将云效 Bug 同步、本地 AI Agent 修复、Diff 审查推送、合并 `test` 与 Jenkins 构建整合到同一个桌面应用中。

宣传海报：[docs/yunxiao-workbench-promo.png](docs/yunxiao-workbench-promo.png) · 桌面端详细说明：[desktop/README.md](desktop/README.md)

## 核心能力

- **云效同步与自动派单**：直连云效拉取指派给当前账号的 Bug，支持按 5 分钟间隔自动核对并派发给本地 Agent 预修复。
- **多 Agent 原生协同**：通过 IPC + worker 直接驱动本机已登录的 **Codex**、**Antigravity** 或 **Pi** CLI，自动归属 Codex 项目并支持会话原地恢复与追问。
- **图文与录屏流式排查**：自动同步 Bug 描述、截图与视频附件，大体积录屏通过自定义只读协议流式播放并支持拖动进度条。
- **原仓库目录修复**：支持一项目绑定多修复仓库，同目录任务自动互斥防冲突；直接在项目原目录与当前本地分支改码，完整复用现有依赖与环境。
- **Diff 审查与一键交付**：内置目录级 Diff 审查、Commit / Push、可选自动合并 `test` 分支并交给 Agent 触发 Jenkins 构建，以及云效工作项状态回写。
- **纯本地安全运行**：SQLite 数据与凭据纯本地保存（`0600` 权限，免钥匙串弹窗），支持 macOS 菜单栏常驻与桌面通知。

## 目录结构

```text
.
├── desktop/    # Electron 主进程、worker、CLI/ACP 通信、凭据与托盘模块及测试
├── frontend/   # 桌面端渲染层源码（React + TypeScript + Ant Design + Vite）
└── docs/       # 宣传海报与历史设计文档
```

## 快速开始

### 1. 安装依赖

```bash
cd frontend && pnpm install --frozen-lockfile
cd ../desktop && npm ci
```

### 2. 启动桌面开发模式

```bash
cd desktop
npm run dev
```

`npm run dev` 会同时启动本地 Vite 开发服务（`127.0.0.1:5174`）和 Electron 窗口；修改 `desktop/*.cjs` 会自动重启 Electron。

### 3. 构建与打包

```bash
# 构建渲染层并本地预览
cd desktop
npm run start

# 打包 macOS Apple Silicon 应用（ad-hoc 签名）
npm run package -- --config.mac.identity=-
```

产物输出在 `desktop/dist/` 目录。
