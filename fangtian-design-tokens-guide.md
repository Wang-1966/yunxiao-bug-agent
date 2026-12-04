# 方田云视觉风格与 Design Tokens 跨项目复用指南

本文档整理自方田云桌面客户端（`fangtian-cloud`）当前的样式体系，供其他项目同事在 Web、桌面端或中后台系统中直接复用视觉语言、色板 Token、圆角阴影标尺与核心组件样式规范。

> [!NOTE]
> 本文档中的所有变量名、色值、圆角、阴影、尺寸与交互规则均以当前应用真实样式源码为准（对应桌面客户端运行时 Electron 45 / Chromium 156+）。若你的项目面向普通公网浏览器，请重点参考第 6 节的浏览器兼容降级方案与第 7 节的跨项目适配模板。

---

## 1. 视觉风格与设计原则（Design Philosophy）

当前应用采用**现代扁平、中性克制（Neutral-First Flat UI）**的设计语言：

1. **中性基底 + 单一品牌蓝色点缀**
   - 浅色模式以冷灰白（`#f7f7f7` / `#f2f3f5` / `#ffffff`）建立清晰克制的层级，深色模式以深炭蓝灰（`#131518` / `#191c21` / `#20242b` / `#252a33`）替代纯黑，降低长时间阅读疲劳。
   - 品牌主色采用方田蓝（Light `#539af8` / Dark `#60a5fa`），只用于关键交互焦点、选中状态、进度条、链接和品牌标识，不做大面积高饱和色块堆砌。
2. **纯色扁平（Flat Solid）**
   - 按钮、卡片、面板一律采用**纯色填充**，禁用渐变背景（`linear-gradient`）和彩色外发光阴影。
   - 按钮和卡片默认依靠明度差与 1px 细边框区隔层次，仅浮层/抽屉/模态框使用轻量中性阴影。
3. **四层表面高度（Surface Hierarchy）**
   - 从底层到顶层依次为：**外壳层（`shell` / `subtle`）→ 画布底板（`canvas` / `sunken`）→ 卡片与激活面（`base` / `raised`）→ 浮层与模态层（`floating`）**。
   - 在深色模式下，由于阴影在深背景上对比减弱，浮层与面板统一叠加顶部 `1px` 内嵌微高光（`inset 0 1px 0 var(--ft-sys-rim-highlight)`，即 `rgba(255, 255, 255, 0.06)`），形成清晰的边缘轮廓。
4. **三类核心强调色严格分工（避免混淆）**
   - **`--ft-brand`（`#539af8` / `#60a5fa`）**：品牌标识色。用于聚焦描边、文本链接、选中卡片高亮、加载进度条、图标高亮。**不直接当作白字实心主按钮底色**（Light `#539af8` 配白字对比度不足 WCAG AA 4.5:1）。
   - **`--ft-comp-button-primary-bg`（`#2563eb`）**：蓝色主操作按钮底色。专门校准过明度，搭配纯白文字在浅/深双主题下均满足 WCAG AA `>= 4.5:1` 对比度。
   - **`--ft-comp-button-solid-bg` / `--ft-solid`（Light `#272b2d` / Dark `#edf0f5`）**：高对比度中性墨色实心按钮（确认、重试、登录主 CTA 等），浅色为深墨灰配白字，深色自动反转为浅灰白配深字（`#14171d`）。
5. **无障碍对比度与系统偏好适配底线**
   - 所有实心按钮（`primary` / `solid` / `danger` / `status-solid`）在浅色和深色模式下均满足白字（或反色字）对比度 `>= 4.5:1`，且深色模式 `hover` 状态保持或提高对比度。
   - 原生支持 `prefers-contrast: more`（高对比边框与深色底）、`forced-colors: active`（Windows 高对比模式系统色映射）与 `prefers-reduced-motion: reduce`（减弱或关闭位移动效）。
6. **线性图标体系**
   - 统一使用 `lucide-react` 线性图标，常用尺寸阶梯为 `14px`（按钮/关闭/行内小图标）、`16px`（输入框/列表箭头/常规操作）、`18px`（顶栏工具按钮/账号菜单图标）、`20px`（全局搜索栏）、`22px`（左侧主导航栏），默认描边宽度约 `1.6 ~ 1.75`。

> [!NOTE]
> 仓库中面向外部浏览器的独立落地页 `web/desktop-launcher/open-client.html` 使用了紫色强调色（`#6255f5` / `#8178ff`）与偏暖/偏灰页卡配色，属于外部落地页独立样式，不属于本应用主界面 Design System。

---

## 2. Token 三层架构与完整变量速查表

### 2.1 三层命名与 CSS Cascade Layer 顺序

应用渲染端样式以 `tokens.css` 为**唯一真源（Single Source of Truth）**，所有变量采用三层命名结构：

1. **基础 / 原型层（`--ft-*`）**：品牌主色、中性文本、壳层背景、字体栈、圆角与阴影标尺（如 `--ft-brand`、`--ft-shell-bg`、`--ft-radius-md`）。
2. **系统语义层（`--ft-sys-*`）**：抽象的表面高度、文本层级、边框层级、状态色、遮罩与焦点环（如 `--ft-sys-surface-raised`、`--ft-sys-text-primary`、`--ft-sys-status-error-soft`）。
3. **组件语义层（`--ft-comp-*`）**：直接绑定到按钮、表单输入框、面板、抽屉、卡片、Toast、Tooltip、进度条和滚动条的专用 Token（如 `--ft-comp-button-primary-bg`、`--ft-comp-field-border-focus`）。

所有渲染进程 CSS 遵循统一的级联分层顺序（定义于 `tokens.css` 首行）：

```css
@layer properties, theme, base, components, shortcuts, default;
```

- `tokens.css` 位于 `@layer theme`
- 全局重置与原生控件基础样式（`base.css`）位于 `@layer base` 与 `@layer components`
- 特性模块 CSS 全部包裹在 `@layer components` 内
- UnoCSS 生成的 shortcuts 与原子类分别位于 `@layer shortcuts` 与 `@layer default`

---

### 2.2 品牌色与基础主色

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-primary` | `#272b2d` | `#edf0f5` | `text-primary` / `bg-primary` | 中性主墨色（强调标题、实心锚点色） |
| `--ft-solid` | `#272b2d` | `#edf0f5` | `bg-solid` | 高对比度中性实心填充底色 |
| `--ft-solid-text` | `#ffffff` | `#14171d` | `text-solid-text` | 搭配 `--ft-solid` 使用的反色文字 |
| `--ft-brand` | `#539af8` | `#60a5fa` | `text-brand` / `bg-brand` / `border-brand` | 方田蓝品牌主色（焦点、链接、选中、进度） |
| `--ft-brand-hover` | `#418df2` | `#7bb6fb` | `bg-brand-hover` | 品牌主色悬浮态 |
| `--ft-brand-active` | `#2f7ce6` | `#3b82f6` | `bg-brand-active` | 品牌主色按下态 |
| `--ft-brand-soft` | `#eef5ff` | `rgba(96, 165, 250, 0.16)` | `bg-brand-soft` | 品牌浅底高亮（选中选项、搜索结果高亮、Soft 按钮底） |
| `--ft-brand-soft-border` | `#e0ecfd` | `rgba(96, 165, 250, 0.32)` | `border-brand-border` | 品牌浅底卡片或标签的配套边框 |
| `--ft-sys-accent-strong` | `#1d5fc4` | `#93c5fd` | `text-brand-strong` | 高对比度强调文字色（用于 Soft 按钮文字等） |

---

### 2.3 表面与背景层级

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-shell-bg` | `#f7f7f7` | `#131518` | `bg-shell` | 窗口最外层壳背景（主壳、左侧导航栏底） |
| `--ft-topbar-bg` | `#f7f7f7` | `#131518` | —（CSS 变量直用） | 顶部标题/标签栏背景，与 `--ft-shell-bg` 一致 |
| `--ft-canvas-bg` | `#f2f3f5` | `#191c21` | `bg-canvas` | 主工作区画布底板、内凹内容块底色 |
| `--ft-selected` | `#e9eaeb` | `#303744` | `bg-selected` | 导航项/列表项选中底色 |
| `--ft-hover` | `#ededee` | `#282d37` | `bg-hover` | 透明按钮或壳层条目悬浮底色 |
| `--ft-sys-surface-base` | `#ffffff` | `#20242b` | `bg-surface` | 标准内容表面底色 |
| `--ft-sys-surface-subtle` | `#f7f7f7` | `#131518` | `bg-surface-subtle` | 最弱对比的壳/次级区表面 |
| `--ft-sys-surface-raised` | `#ffffff` | `#20242b` | `bg-surface-raised` | 抬升表面（卡片、激活标签页、顶部栏面板） |
| `--ft-sys-surface-floating` | `#ffffff` | `#252a33` | `bg-surface-floating` | 最高层级浮层表面（弹窗、Popover、下拉框） |
| `--ft-sys-surface-sunken` | `#f2f3f5` | `#191c21` | `bg-surface-sunken` | 下沉凹槽表面（骨架屏、代码块、分区底托） |
| `--ft-sys-surface-muted` | `#f7f9fc` | `#1b1f27` | `bg-surface-muted` | 带微蓝冷调的柔和辅助面板/表头/页脚底色 |
| `--ft-sys-surface-hover` | `#eeeeef` | `#282d37` | `bg-surface-hover` | 通用表面交互悬浮底色 |
| `--ft-sys-surface-active` | `#e9eaeb` | `#303744` | `bg-surface-active` | 通用表面交互按下/激活底色 |

---

### 2.4 文本层级

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-sys-text-primary` | `#303234` | `#edf0f5` | `text-fg` | 正文主文字、标题、表单输入内容（推荐优先使用） |
| `--ft-sys-text-secondary` | `#687383` | `#a6b0bf` | `text-fg-secondary` | 次要说明、副标题、列表辅助字段（推荐优先使用） |
| `--ft-sys-text-tertiary` | `#8c8e91` | `#818a99` | `text-fg-tertiary` | 弱提示、时间戳、分组标题、禁用前导说明（推荐优先使用） |
| `--ft-sys-text-on-accent` | `#ffffff` | `#ffffff` | `text-fg-inverse` | 彩色或深红/蓝实心底色上的反白文字 |
| `--ft-ink` | `#303234` | `#edf0f5` | `text-ink` | `--ft-sys-text-primary` 原型期别名 |
| `--ft-secondary` | `#687383` | `#a6b0bf` | `text-secondary` | `--ft-sys-text-secondary` 原型期别名 |
| `--ft-inactive` | `#828487` | `#7c8594` | `text-inactive` | 未激活导航/标签图标与标签文字色 |
| `--ft-muted` | `#8c8e91` | `#818a99` | `text-muted` | `--ft-sys-text-tertiary` 原型期别名 |

> [!TIP]
> 新项目移植时，建议业务组件统一优先使用 `fg` / `fg-secondary` / `fg-tertiary` / `fg-inverse`（对应 `--ft-sys-text-*`）；`--ft-ink` / `--ft-secondary` / `--ft-muted` 作为兼容别名保留。

---

### 2.5 边框、分割线与高光

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-sys-border-subtle` | `#ececec` | `#292e38` | `border-line-subtle` | 最轻细边框（卡片外框、弹窗内部分区线） |
| `--ft-sys-border-default` | `#e8e8e8` | `#323846` | `border-line` | 标准默认边框 |
| `--ft-sys-border-divider` | `#dedfe2` | `#3b4252` | `border-line-divider` | 显式分割线（工具栏竖线、未激活标签分隔线） |
| `--ft-sys-border-strong` | `#dcdedf` | `#464f61` | `border-line-strong` | 悬浮强调边框、搜索框/输入框悬浮聚焦轮廓 |
| `--ft-line` | `#e8e8e8` | `#323846` | `border-line-hairline` | 通用细线（等同 `--ft-sys-border-default`） |
| `--ft-sys-rim-highlight` | `transparent` | `rgba(255, 255, 255, 0.06)` | `inset-shadow-rim` | 深色模式下浮层/弹窗/面板顶部 1px 内微高光 |

---

### 2.6 状态语义色（Success / Warning / Error / Info / Neutral）

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-sys-status-success` | `#22c55e` | `#22c55e` | `text-success` / `bg-success` | 成功主色（图标、状态点） |
| `--ft-sys-status-success-soft` | `#ecfdf3` | `rgba(34, 197, 94, 0.16)` | `bg-success-soft` | 成功浅底胶囊/提示框背景 |
| `--ft-sys-status-success-text` | `#15803d` | `#86efac` | `text-success-text` | 成功态高可读文字色 |
| `--ft-sys-status-success-border` | `#bbf7d0` | `rgba(34, 197, 94, 0.35)` | `border-success-border` | 成功提示框边框 |
| `--ft-comp-status-success-solid-bg` | `#15803d` | `#15803d` | `bg-success-solid` | 白字实心成功标签/按钮底（WCAG AA） |
| `--ft-sys-status-warning` | `#dd9940` | `#dd9940` | `text-warning` / `bg-warning` | 警告主色 |
| `--ft-sys-status-warning-soft` | `#fff7eb` | `rgba(221, 153, 64, 0.16)` | `bg-warning-soft` | 警告浅底背景 |
| `--ft-sys-status-warning-text` | `#b45309` | `#fcd34d` | `text-warning-text` | 警告态高可读文字色 |
| `--ft-sys-status-warning-border` | `#fde68a` | `rgba(221, 153, 64, 0.35)` | `border-warning-border` | 警告提示框边框 |
| `--ft-comp-status-warning-solid-bg` | `#b45309` | `#a1490a` | `bg-warning-solid` | 白字实心警告标签/按钮底（WCAG AA） |
| `--ft-sys-status-error` | `#ef4444` | `#ef4444` | `text-error` / `bg-error` | 错误/危险主色（角标、校验红线） |
| `--ft-sys-status-error-soft` | `#fef2f2` | `rgba(239, 68, 68, 0.16)` | `bg-error-soft` | 错误浅底背景 |
| `--ft-sys-status-error-text` | `#dc2626` | `#fca5a5` | `text-error-text` | 错误态高可读文字色 |
| `--ft-sys-status-error-border` | `#fecaca` | `rgba(239, 68, 68, 0.35)` | `border-error-border` | 错误提示框边框 |
| `--ft-comp-status-error-solid-bg` | `#c93037` | `#b91c1c` | `bg-error-solid` | 白字实心错误标签/按钮底（WCAG AA） |
| `--ft-sys-status-info` | `#539af8` | `#539af8` | `text-info` / `bg-info` | 信息主色 |
| `--ft-sys-status-info-soft` | `#eef5ff` | `rgba(96, 165, 250, 0.16)` | `bg-info-soft` | 信息浅底背景 |
| `--ft-sys-status-info-text` | `#1d5fc4` | `#93c5fd` | `text-info-text` | 信息态高可读文字色 |
| `--ft-sys-status-info-border` | `#bfdbfe` | `rgba(96, 165, 250, 0.35)` | `border-info-border` | 信息提示框边框 |
| `--ft-comp-status-neutral-solid-bg` | `#4b5563` | `#3f4a5c` | `bg-neutral-solid` | 白字实心中性标签/状态底（WCAG AA） |

---

### 2.7 遮罩、焦点环与快捷键

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-sys-overlay-scrim` | `rgba(24, 32, 46, 0.24)` | `rgba(0, 0, 0, 0.58)` | `bg-overlay` | 模态框背后的半透明遮罩层 |
| `--ft-sys-focus-ring` | `rgba(83, 154, 248, 0.22)` | `rgba(96, 165, 250, 0.28)` | `ring-focus-ring` | 组合输入框 `focus-within:ring-2` 外晕圈 |
| `--ft-sys-kbd-bg` | `#f7f7f7` | `#262b35` | —（CSS 变量直用） | 键盘快捷键 `<kbd>` 背景 |
| `--ft-sys-kbd-border` | `#e8e8e8` | `#384050` | —（CSS 变量直用） | 键盘快捷键 `<kbd>` 边框 |
| `--ft-sys-kbd-text` | `#8c8e91` | `#b5becb` | —（CSS 变量直用） | 键盘快捷键 `<kbd>` 文字色 |

---

### 2.8 容器类组件 Token（Panel / Drawer / Preview / Card）

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-comp-panel-bg` | `#ffffff` | `#252a33` | `bg-panel` | 悬浮面板/右键菜单/下拉菜单背景 |
| `--ft-comp-panel-border` | `#dedfe0` | `#384050` | `border-panel-border` | 悬浮面板/弹窗/Popover 边框 |
| `--ft-comp-panel-shadow` | `0 0 10px rgba(15, 23, 42, 0.07), 0 4px 12px rgba(15, 23, 42, 0.08)` | `0 0 10px rgba(0, 0, 0, 0.44), 0 4px 12px rgba(0, 0, 0, 0.36)` | `shadow-panel` | 独立弹层面板阴影 |
| `--ft-comp-drawer-bg` | `#f5f7fa` | `#171a20` | `bg-drawer` | 侧滑抽屉（如通知抽屉）背景 |
| `--ft-comp-drawer-border` | `#e4e8ef` | `#343c4b` | `border-drawer-border` | 抽屉边框 |
| `--ft-comp-preview-bg` | `#f5f9ff` | `#1b2433` | `bg-preview` | 预览区（如外观设置预览卡）淡蓝底 |
| `--ft-comp-preview-border` | `#d4e4fc` | `#2e4366` | `border-preview-border` | 预览区边框 |
| `--ft-comp-card-bg` | `#ffffff` | `#20242b` | `bg-card` | 列表卡片背景 |
| `--ft-comp-card-bg-accent` | `#f2f7ff` | `#1c2638` | `bg-card-accent` | 强调态信息卡背景（如版本徽标底） |
| `--ft-comp-card-border` | `#e5ebf4` | `#2f3644` | `border-card-border` | 卡片边框 |

---

### 2.9 表单输入组件 Token（Field）

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-comp-field-bg` | `#f7f7f7` | `#1a1e25` | `bg-field` | 填充型输入框默认背景 |
| `--ft-comp-field-hover-bg` | `#f2f3f5` | `#222731` | `bg-field-hover` | 输入框悬浮背景 |
| `--ft-comp-field-focus-bg` | `#ffffff` | `#20242b` | `bg-field-focus` | 输入框聚焦/白底输入容器背景 |
| `--ft-comp-field-border` | `#e8e8e8` | `#323846` | `border-field-border` | 输入框与选择器默认边框 |
| `--ft-comp-field-border-focus` | `#539af8` | `#60a5fa` | `border-field-border-focus` | 输入框聚焦边框 |
| `--ft-comp-field-placeholder` | `#8c8e91` | `#818a99` | `text-field-placeholder` / `placeholder:text-field-placeholder` | 占位提示文字色 |

---

### 2.10 按钮组件 Token（Button）

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-comp-button-primary-bg` | `#2563eb` | `#2563eb` | `bg-btn-primary` | 蓝色主操作按钮底色（WCAG AA） |
| `--ft-comp-button-primary-hover-bg` | `#1d4ed8` | `#1d4ed8` | `bg-btn-primary-hover` | 蓝色主按钮悬浮底 |
| `--ft-comp-button-primary-active-bg` | `#1e40af` | `#1e40af` | `bg-btn-primary-active` | 蓝色主按钮按下底 |
| `--ft-comp-button-solid-bg` | `#272b2d` | `#edf0f5` | `bg-btn-solid` | 墨色高对比实心按钮底 |
| `--ft-comp-button-solid-hover-bg` | `#3a3f42` | `#ffffff` | `bg-btn-solid-hover` | 墨色实心按钮悬浮底 |
| `--ft-comp-button-solid-active-bg` | `#1a1d1f` | `#dbe1ea` | `bg-btn-solid-active` | 墨色实心按钮按下底 |
| `--ft-comp-button-solid-text` | `#ffffff` | `#14171d` | `text-btn-solid-text` | 墨色实心按钮文字色 |
| `--ft-comp-button-soft-bg` | `var(--ft-brand-soft)` | `var(--ft-brand-soft)` | `bg-btn-soft` | 浅蓝强调按钮底 |
| `--ft-comp-button-soft-hover-bg` | `#e0edff` | `rgba(96, 165, 250, 0.22)` | `bg-btn-soft-hover` | 浅蓝按钮悬浮底 |
| `--ft-comp-button-soft-active-bg` | `#d2e4ff` | `rgba(96, 165, 250, 0.3)` | `bg-btn-soft-active` | 浅蓝按钮按下底 |
| `--ft-comp-button-soft-border` | `transparent` | `transparent` | `border-btn-soft-border` | 浅蓝按钮边框 |
| `--ft-comp-button-soft-text` | `var(--ft-sys-accent-strong)` | `var(--ft-sys-accent-strong)` | `text-btn-soft-text` | 浅蓝按钮文字色 |
| `--ft-comp-button-secondary-bg` | `#f2f3f5` | `#272c36` | `bg-btn-secondary` | 中性次级按钮底 |
| `--ft-comp-button-secondary-hover-bg` | `#e8eaee` | `#303744` | `bg-btn-secondary-hover` | 次级按钮悬浮底 |
| `--ft-comp-button-secondary-active-bg` | `#dfe2e8` | `#394152` | `bg-btn-secondary-active` | 次级按钮按下底 |
| `--ft-comp-button-secondary-border` | `transparent` | `rgba(255, 255, 255, 0.06)` | `border-btn-secondary-border` | 次级按钮边框 |
| `--ft-comp-button-secondary-text` | `#556070` | `#d5dce6` | `text-btn-secondary-text` | 次级按钮文字色 |
| `--ft-comp-button-outline-soft-border` | `#dce8fa` | `#394458` | `border-btn-outline-soft-border` | 柔蓝描边按钮边框 |
| `--ft-comp-button-danger-bg` | `#cf3037` | `#c93037` | `bg-btn-danger` | 危险/删除按钮底（WCAG AA） |
| `--ft-comp-button-danger-hover-bg` | `#b9232a` | `#b3242b` | `bg-btn-danger-hover` | 危险按钮悬浮底 |
| `--ft-comp-button-danger-active-bg` | `#9f1c22` | `#9b1c22` | `bg-btn-danger-active` | 危险按钮按下底 |

---

### 2.11 反馈与辅助组件 Token（Tooltip / Toast / Badge / Progress / Scrollbar）

| Token 名称 | 浅色值（Light） | 深色值（Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- | --- |
| `--ft-comp-tooltip-bg` | `#323436` | `#e8ecf2` | `bg-tooltip` | Tooltip 背景（浅色下深底、深色下浅底，反色对比） |
| `--ft-comp-tooltip-text` | `#ffffff` | `#14171d` | `text-tooltip-text` | Tooltip 文字色 |
| `--ft-comp-toast-bg` | `#323436` | `#2d3340` | `bg-toast` | Toast 卡片背景（双主题均保持深底高可见度） |
| `--ft-comp-toast-text` | `#ffffff` | `#ffffff` | `text-toast-text` | Toast 正文文字色 |
| `--ft-comp-toast-border` | `rgba(255, 255, 255, 0.08)` | `#434c5e` | `border-toast-border` | Toast 边框 |
| `--ft-comp-toast-icon-success` | `#4ade80` | `#4ade80` | `text-toast-success` | Toast 成功图标色 |
| `--ft-comp-toast-icon-warning` | `#fbbf24` | `#fbbf24` | `text-toast-warning` | Toast 警告图标色 |
| `--ft-comp-toast-icon-error` | `#f87171` | `#f87171` | `text-toast-error` | Toast 错误图标色 |
| `--ft-comp-toast-icon-info` | `#60a5fa` | `#60a5fa` | `text-toast-info` | Toast 信息/加载图标色 |
| `--ft-comp-badge-bg` | `#f2f3f5` | `#252c3a` | `bg-badge` | 中性角标/标签背景 |
| `--ft-comp-badge-text` | `#687383` | `#cbd5e1` | `text-badge-text` | 中性角标/标签文字 |
| `--ft-comp-progress-track` | `#e4e8f0` | `#252c38` | `bg-progress-track` | 进度条轨道底色 |
| `--ft-comp-progress-fill` | `var(--ft-brand)` | `var(--ft-brand)` | `bg-progress-fill` | 进度条填充色 |
| `--ft-comp-scrollbar-track` | `transparent` | `transparent` | —（全局 `:root` 绑定） | 滚动条轨道色 |
| `--ft-comp-scrollbar-thumb` | `rgba(96, 102, 112, 0.45)` | `rgba(168, 178, 194, 0.42)` | —（全局 `:root` 绑定） | 滚动条滑块色 |

---

### 2.12 字体、圆角与阴影标尺

| Token 名称 | 值（Light / Dark） | UnoCSS 语义类 | 用途说明 |
| --- | --- | --- | --- |
| `--ft-font-family` | `"PingFang SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Microsoft YaHei", Arial, sans-serif` | `font-sans` | 全局跨平台中文无衬线字体栈 |
| `--ft-radius-xs` | `4px` | `rounded-xs` | 微小标签、`<kbd>` 快捷键芯片 |
| `--ft-radius-sm` | `6px` | `rounded-sm` | `xs`/`sm` 按钮、关闭图标按钮、Tooltip、骨架条 |
| `--ft-radius-md` | `8px` | `rounded-md` | `md`/`lg` 按钮、搜索结果条目、列表行、小图标块 |
| `--ft-radius-input` | `10px` | `rounded-input` | 输入框、Select、顶栏搜索触发器、`xl` 按钮 |
| `--ft-radius-tab` | `11px` | `rounded-tab` | 顶栏工作区标签页（TabChip） |
| `--ft-radius-lg` | `12px` | `rounded-lg` | Popover 弹层、左侧栏导航项、内容卡片、空状态图标盒 |
| `--ft-radius-card` | `14px` | `rounded-card` | 标准信息/业务卡片 |
| `--ft-radius-xl` | `16px` | `rounded-xl` | 大面板、大圆角容器（二维码容器、通知抽屉默认圆角） |
| `--ft-radius-modal` | `20px` | `rounded-modal` | 标准模态框（Dialog）、工作区主体边框圆角 |
| `--ft-radius-sheet` | `22px` | `rounded-sheet` | 大型 Sheet / 外观设置弹窗 / 账号菜单浮层 |
| `--ft-shadow-sm` | `0 1px 2px light-dark(rgba(15, 23, 42, 0.04), rgba(0, 0, 0, 0.3))` | `shadow-sm` | 轻量卡片、搜索框微立体阴影 |
| `--ft-shadow-md` | `0 4px 16px light-dark(rgba(15, 23, 42, 0.07), rgba(0, 0, 0, 0.42)), 0 1px 3px light-dark(rgba(15, 23, 42, 0.04), rgba(0, 0, 0, 0.28))` | `shadow-md` | Popover、Select 下拉面板、Toast、Tooltip |
| `--ft-shadow-lg` | `0 14px 36px light-dark(rgba(15, 23, 42, 0.11), rgba(0, 0, 0, 0.56)), 0 2px 8px light-dark(rgba(15, 23, 42, 0.05), rgba(0, 0, 0, 0.32))` | `shadow-lg` | 模态 Dialog 主阴影 |
| `--ft-comp-panel-shadow` | 见 2.8 节 | `shadow-panel` | 独立悬浮面板与上下文菜单阴影 |

---

### 2.13 特殊固定表面与可选品牌动效 Token（按需裁剪）

> [!NOTE]
> 以下 Token 服务于方田云特定业务场景（扫码防反色、纸张文档、四象限 Logo、更新弹窗火箭插画与加载舞台背景），**其他项目移植时可按实际需要保留或删除**。

| Token 名称 | 浅色值（Light） | 深色值（Dark） | 用途说明 |
| --- | --- | --- | --- |
| `--ft-surface-qr` | `#ffffff` | `#ffffff` | 扫码登录二维码底板（深色下保持纯白确保识别率） |
| `--ft-doc-paper-bg` | `#ffffff` | `#ffffff` | 文档/Office 预览纸张底色 |
| `--ft-doc-paper-ink` | `#111827` | `#111827` | 纸张上正文固定墨色 |
| `--ft-logo-mark-color` | `#4479f0` | `#60a5fa` | 方田四象限 Logo 默认填充色 |
| `--ft-rocket-ink` | `#272b2d` | `#e2e8f0` | 更新弹窗火箭插画描边/线条 |
| `--ft-rocket-body` | `#ffffff` | `#252a33` | 更新弹窗火箭机身 |
| `--ft-rocket-window` | `#454a4e` | `#94a3b8` | 更新弹窗火箭舷窗 |
| `--ft-rocket-flame` | `#6e7378` | `#64748b` | 更新弹窗火箭尾焰 |
| `--ft-loading-grid-line` | `rgba(68, 121, 240, 0.045)` | `rgba(96, 165, 250, 0.055)` | 全局加载舞台 24×24px 背景网格线 |
| `--ft-loading-aura` | `rgba(83, 154, 248, 0.08)` | `rgba(96, 165, 250, 0.1)` | 加载舞台与登录页顶部径向光晕 |

---

## 3. 字体排版、圆角阴影与布局尺寸体系

### 3.1 全局排版渲染规范

在 `base.css` 中统一施加以下排版与阅读增强细节：

- **抗锯齿与字距优化**：`-webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;`
- **标题与段落折行**：`h1, h2, h3` 启用 `text-wrap: balance;` 避免末行孤字；长说明段落工具类 `.ft-prose-pretty` 使用 `text-wrap: pretty;`
- **等宽数字对齐**：版本号、时间戳、未读数角标、统计指标统一启用 `font-variant-numeric: tabular-nums;`
- **文本选区颜色**：`::selection` 使用 `color-mix(in srgb, var(--ft-brand) 24%, transparent)` 与 `--ft-sys-text-primary`

### 3.2 字号与字重使用阶梯

| 层级 | 字号 | 字重 | 典型场景 |
| --- | --- | --- | --- |
| **角标 / 极小标注** | `10px ~ 11px` | `500 ~ 600` | 未读红点角标（`10px`）、版本标签 / 版权信息 / 列表底注（`11px`） |
| **辅助说明 / 元信息** | `12px` | `400 ~ 500` | `xs` 按钮、Dialog 描述副标题、字段 label、时间戳、Tooltip、快捷键提示 |
| **紧凑控件 / 次级正文** | `13px` | `400 ~ 500` | `sm` 按钮、Toast 内容、顶栏搜索触发器、左侧导航展开文字、通知副标题 |
| **标准正文 / 默认控件** | `14px` | `400 ~ 600` | `md` 按钮、输入框默认值、顶栏 Tab 标题、右键/账号菜单行、表单主体 |
| **卡片 / 区块标题** | `15px ~ 16px` | `600` | `lg`/`xl` 按钮（`15px`）、抽屉/搜索框标题（`15px`）、Dialog 标题（`16px`） |
| **页面 / 品牌展示标题** | `20px ~ 22px` | `600 ~ 700` | 关于弹窗/加载舞台品牌名（`20px`）、更新弹窗主标题（`22px`） |

### 3.3 圆角与阴影组合规则

| 容器类型 | 推荐圆角 | 边框 + 背景 + 阴影组合 |
| --- | --- | --- |
| **普通信息卡片** | `rounded-card` (`14px`) / `rounded-lg` (`12px`) | `surface-card`：`border border-line-subtle bg-surface-raised text-fg shadow-sm` |
| **下拉菜单 / Popover** | `rounded-lg` (`12px`) | `surface-floating`：`border border-panel-border bg-surface-floating text-fg shadow-md inset-shadow-rim` |
| **独立悬浮面板（右键/环境切换/账号菜单）** | `16px ~ 22px` | `surface-panel`：`border border-panel-border bg-surface-floating text-fg shadow-panel inset-shadow-rim` |
| **模态 Dialog** | `rounded-modal` (`20px`) / `rounded-sheet` (`22px`) | `surface-modal`：`border border-panel-border bg-surface-floating text-fg shadow-lg inset-shadow-rim` |

### 3.4 桌面端 / 工作台标准布局尺寸

来源：`src/shared/surface.ts`（`LAYOUT_METRICS`）与 `src/renderer/src/features/shell/shell.css`。

| 布局要素 | 精确尺寸 | 说明 |
| --- | --- | --- |
| 顶栏高度（`HEADER_HEIGHT`） | `58px` | 固定顶部，macOS 预留左侧 `94px`（非全屏），Windows 预留右侧 `144px` 系统按钮区 |
| 左侧栏收起宽度（`SIDEBAR_COLLAPSED_WIDTH`） | `60px` | 图标按钮 `44×44px`，圆角 `12px`，间距 `13px` |
| 左侧栏展开宽度（`SIDEBAR_EXPANDED_WIDTH`） | `160px` | 水平对齐 `padding: 0 13px`，图标与文字间距 `12px` |
| 工作区内容框（`.ft-workspace`） | `right: 12px; bottom: 12px;` | 外边距右/下各 `12px`，`1px solid var(--ft-line)`，圆角 `20px` |
| 顶栏标签页（`.ft-tab`） | 宽 `168px`（`120~210px` 弹性），高 `38px` | 圆角 `11px`，标签间距 `8px`，未激活标签间 `1×14px` 竖线分隔 |
| 常用弹窗宽度 | `420px`（确认框）/ `440px`（关于、更新）/ `480px`（默认 Dialog）/ `680px`（全局搜索） | 统一限制 `max-width: calc(100vw - 32px)`，`max-height: calc(100dvh - 32px)` |
| 侧边通知抽屉宽度 | `440px` | 内边距 `16px`，卡片圆角 `13px`，内间距 `14px` |

---

## 4. 核心组件样式与交互规范

### 4.1 按钮矩阵（`Button.tsx`）

所有按钮基础类：`inline-flex-center font-medium transition-[background-color,border-color,color] duration-120 ease-out select-none disabled:pointer-events-none disabled:opacity-50`

| `variant` | 样式组合（UnoCSS 语义类） | 适用场景 |
| --- | --- | --- |
| `primary`（默认） | `bg-btn-primary text-fg-inverse border border-transparent hover:bg-btn-primary-hover active:bg-btn-primary-active` | 页面/表单蓝色主提交动作（强视觉引导） |
| `solid` | `bg-btn-solid text-btn-solid-text border border-transparent hover:bg-btn-solid-hover active:bg-btn-solid-active` | 高对比度中性实心确认/重试/主 CTA（如确认框确定、加载失败重试） |
| `soft` | `bg-btn-soft text-btn-soft-text border border-btn-soft-border hover:bg-btn-soft-hover active:bg-btn-soft-active` | 轻量强调操作（列表内操作、次级引导） |
| `secondary` | `bg-btn-secondary text-btn-secondary-text border border-btn-secondary-border hover:bg-btn-secondary-hover hover:border-line active:bg-btn-secondary-active` | 通用次要动作（取消、返回、辅助按钮） |
| `outline` | `bg-surface-raised text-fg border border-field-border hover:bg-surface-hover hover:border-line-strong active:bg-surface-active` | 白/亮底描边按钮（与输入框同视觉重量时） |
| `ghost` | `bg-transparent text-fg-secondary border border-transparent hover:bg-hover hover:text-fg active:bg-selected` | 顶栏/工具栏/列表行内无底色轻操作 |
| `danger` | `bg-btn-danger text-fg-inverse border border-transparent hover:bg-btn-danger-hover active:bg-btn-danger-active` | 删除、注销、不可逆危险确认 |

**按钮尺寸与圆角阶梯**：

| `size` | 高度 | 水平内边距 | 字号 | 图标间距 | 默认圆角 |
| --- | --- | --- | --- | --- | --- |
| `xs` | `28px` (`h-7`) | `10px` (`px-2.5`) | `12px` (`text-xs`) | `4px` (`gap-1`) | `rounded-sm` (`6px`) |
| `sm` | `32px` (`h-8`) | `12px` (`px-3`) | `13px` (`text-[13px]`) | `6px` (`gap-1.5`) | `rounded-sm` (`6px`) |
| `md` | `36px` (`h-9`) | `16px` (`px-4`) | `14px` (`text-sm`) | `6px` (`gap-1.5`) | `rounded-md` (`8px`) |
| `lg` | `44px` (`h-[44px]`) | `20px` (`px-5`) | `15px` (`text-[15px]`) | `8px` (`gap-2`) | `rounded-md` (`8px`) |
| `xl` | `48px` (`h-12`) | `24px` (`px-6`) | `15px` `font-semibold` | `8px` (`gap-2`) | `rounded-input` (`10px`) |

> [!TIP]
> 支持 `pill`（`rounded-full`）或 `rounded="compact"`（`rounded-[7px]`）/ `rounded="input"`（`rounded-input`）覆盖默认圆角。危险操作确认弹窗（`Popconfirm` / `ConfirmDialog`）中，**`autoFocus` 优先落到取消按钮**以防止回车误删。

### 4.2 全局语义 Shortcuts（`unocss.config.ts`）

| Shortcut | 展开规则 | 用途 |
| --- | --- | --- |
| `flex-center` | `flex items-center justify-center` | 块级居中容器 |
| `inline-flex-center` | `inline-flex items-center justify-center` | 行内弹性居中（按钮、图标按钮） |
| `focus-ring` | `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand` | 键盘焦点外轮廓 |
| `icon-btn` | `inline-flex-center shrink-0 rounded-sm border-0 bg-transparent text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-45` | 弹窗关闭按钮、轻量图标按钮 |
| `surface-card` | `border border-line-subtle bg-surface-raised text-fg shadow-sm` | 卡片表面 |
| `surface-floating` | `border border-panel-border bg-surface-floating text-fg shadow-md inset-shadow-rim` | Popover / 悬浮气泡 |
| `surface-modal` | `border border-panel-border bg-surface-floating text-fg shadow-lg inset-shadow-rim` | 模态 Dialog |
| `surface-panel` | `border border-panel-border bg-surface-floating text-fg shadow-panel inset-shadow-rim` | 独立工具面板 |

### 4.3 表单输入框与选择控件

- **标准白底/亮底输入控件（`Select` / 模态内表单）**：
  - 基础类：`rounded-input border border-field-border bg-field-focus text-fg hover:border-line-strong focus-visible:border-field-border-focus h-9 px-3 text-sm`
- **填充型组合输入框（如品牌命名输入盒）**：
  - 外层容器承担边框与聚焦晕圈，内部 `<input>` 去除默认 `outline`：
    `rounded-input border border-field-border bg-field focus-within:border-brand focus-within:bg-field-focus focus-within:ring-2 focus-within:ring-focus-ring`
- **交互校验失败态**：
  - 使用 `:user-invalid`（而非一加载就变红的 `:invalid`）或 `[aria-invalid="true"]` 触发 `border-color: var(--ft-sys-status-error)`。
- **常用高度**：紧凑表格筛选 `28px`（`h-7`）、工具栏/小弹窗 `32px`（`h-8`）、标准表单 `36px`（`h-9`）、大输入框 `39px`。

### 4.4 浮层与反馈组件规范

- **Dialog**：
  - 声明式标准内边距：Header `px-7 pt-6 pb-3`（标题 `16px font-semibold`，描述 `12px text-muted`）、Body `px-7 py-2`、Footer `border-t border-line-subtle px-7 py-4`（按钮右对齐 `gap-2.5`）。
  - 支持 `overscroll-behavior: contain` 防止滚穿背景。
- **Popover / Popconfirm**：
  - `PopoverContent`：`surface-floating overscroll-contain rounded-lg p-3 outline-none`，默认 `sideOffset = 6px`。
  - `Popconfirm`：固定宽 `232px`，`AlertCircle` 图标（危险态用 `text-warning`，常规用 `text-info`），底部采用 `xs` 尺寸 `secondary` + `solid`/`danger` 按钮组合。
- **Tooltip**：
  - 反色小胶囊：`bg-tooltip text-tooltip-text rounded-sm px-2.5 py-[5px] text-xs font-medium shadow-md select-none`，默认显示延迟 `220ms`，消失延迟 `150ms`。
- **Toast**：
  - 顶部居中展示（`top-4`），最大宽 `460px`，卡片样式：`rounded-[9px] px-4 py-2.5 text-[13px] font-medium`，配色始终保持深色胶囊（`--ft-comp-toast-bg` + 白字），支持悬停或聚焦自动暂停倒计时。
- **Progress / Skeleton / Scrollbar**：
  - `Progress`：`rounded-full`（`999px`），轨道 `--ft-comp-progress-track`，填充 `--ft-comp-progress-fill`；全局顶栏加载条高 `2px`（全宽无圆角），居中小条宽 `160~168px`、高 `3px`。
  - `Skeleton`：圆角 `6px`，背景 `--ft-sys-surface-sunken`，斜向扫光动画 `1.4s`。
  - 全局滚动条：细窄风格 `scrollbar-width: thin; scrollbar-color: var(--ft-comp-scrollbar-thumb) var(--ft-comp-scrollbar-track);`（粗指针触摸设备与高对比模式下自动回退 `scrollbar-width: auto`）。

---

## 5. 动效规范（Motion & Easing）

当前应用动效遵循**快速响应、入场减速、退场果断**原则：

| 组件 / 场景 | 入场 / 交互时长 | 退场时长 | 缓动函数（Easing） | 关键属性变化 |
| --- | --- | --- | --- | --- |
| 按钮 / 列表项 / 标签页状态切换 | `120ms ~ 140ms` | — | `ease` / `ease-out` | 仅过渡 `background-color`、`border-color`、`color` |
| Popover / Tooltip / Select Picker | `140ms ~ 160ms` | `110ms ~ 140ms` | 入场 `cubic-bezier(0.16, 1, 0.3, 1)`<br>退场 `cubic-bezier(0.4, 0, 1, 1)` | `opacity: 0 -> 1` + `translate3d(0, -4px/-6px, 0) scale(0.97) -> none` |
| Toast 通知卡片 | `180ms` | — | `cubic-bezier(0.22, 1, 0.36, 1)` | `opacity: 0 -> 1` + `translateY(-6px) scale(0.98) -> none` |
| 抽屉（Drawer） | `200ms` | `130ms` | 入场 `cubic-bezier(0.16, 1, 0.3, 1)`<br>退场 `cubic-bezier(0.4, 0, 1, 1)` | `opacity` + 水平位移 `±14px -> 0` |
| 模态 Dialog & 遮罩层 | 内容 `210~220ms`<br>遮罩 `200ms` | `140ms ~ 150ms` | 入场 `cubic-bezier(0.16, 1, 0.3, 1)`<br>退场 `cubic-bezier(0.4, 0, 1, 1)` | `opacity` + `translateY(8px) scale(0.97) -> none` |
| 骨架屏扫光 / 进度条不定态 | `1.4s` / `1.45s` 循环 | — | `cubic-bezier(0.4, 0, 0.2, 1)` / `cubic-bezier(0.45, 0, 0.55, 1)` | 仅 GPU 合成属性（`transform` / `translate`） |

**`prefers-reduced-motion: reduce` 强制降级**：

- 所有位移动画、缩放动画、入场 `@starting-style` 缩放全部关闭（`transform: none; transition: none` 或只保留极短 `80ms` 透明度过渡）；
- 不定态进度条降速至 `10s`（或隐藏双段辅条），消除前庭眩晕风险。

---

## 6. 主题切换、无障碍适配与跨项目浏览器兼容指南

### 6.1 三态主题切换机制（Light / Dark / System）

应用通过**单源属性 + `<meta name="color-scheme">`** 驱动浅色、深色与跟随系统三种模式（`src/renderer/src/App.tsx` + `src/renderer/src/styles/tokens.css`）：

1. **固定浅色（`light`）**：移除 `html[data-theme]`，设置 `<meta name="color-scheme" content="light">`，`:root` 计算为 `color-scheme: light`，`light-dark(L, D)` 全部解析为 `L`。
2. **固定深色（`dark`）**：设置 `<html data-theme="dark">` 与 `<meta name="color-scheme" content="dark">`，`color-scheme: dark`，`light-dark(L, D)` 自动解析为 `D`。
3. **跟随系统（`system`）**：设置 `<meta name="color-scheme" content="light dark">`；并通过 `:root:has(> head > meta[name="color-scheme"][content="light dark"])` 让浏览器直接响应操作系统的深浅色切换，若应用处于桌面窗口内，主进程同步更新窗口底色（Light `#f7f7f7` / Dark `#14171d`）防止启动闪白。

### 6.2 高对比度与强制颜色覆盖

- **`@media (prefers-contrast: more)`**：加强所有边框至 `#6b7280` / `#8c9bb0` / `#94a3b8`；实心按钮进一步加深或反差化（如 `--ft-comp-button-primary-bg: #1d4ed8`、`--ft-comp-button-danger-bg: #b91c1c`、`--ft-comp-button-solid-bg: light-dark(#14171d, #ffffff)`），提升可读性。
- **`@media (forced-colors: active)`**：将全部背景、边框、文字、按钮与状态色映射至 CSS 系统颜色关键字（`Canvas`、`CanvasText`、`GrayText`、`Highlight`、`HighlightText`、`ButtonFace`、`ButtonBorder`、`ButtonText`、`Field`），确保系统高对比主题完整可用。

### 6.3 面向其他项目的浏览器兼容指南

> [!IMPORTANT]
> 本项目运行环境为 **Electron 45 / Chromium 156+**，可以直接依赖最新原生 Web 特性。如果你的项目需要服务 **Safari、Firefox、移动端 WebView 或较旧版本的 Chrome**，请按下方对照表判断是否需要兼容改写：

| 特性 | 本项目写法 | 外部浏览器兼容性 | 跨项目建议 |
| --- | --- | --- | --- |
| **Token 色值 / 圆角 / 阴影 / 字号体系** | `--ft-*` CSS 变量 | 全浏览器通用 | **直接复用** |
| **`light-dark(L, D)` 函数** | 单行声明浅深双色 | Chrome 123+、Safari 17.5+、Firefox 120+（国内旧 WebView 可能不支持） | 公网项目建议改用 **7.2 节的双主题变量降级模板**（`:root` + `[data-theme="dark"]` + `@media (prefers-color-scheme: dark)`） |
| **`@layer` 级联分层** | `@layer properties, theme, ...` | Baseline Widely Available（Chrome 99+ / Safari 15.4+） | 现代项目可直接复用 |
| **`color-mix(in srgb, ...)`** | 用于 `::selection` 与选中态半透明混色 | Chrome 111+ / Safari 16.2+ / Firefox 113+ | 若需兼容更老浏览器，改为预定义的 `rgba(...)` Token |
| **`@starting-style` + `transition-behavior: allow-discrete`** | 原生 `<dialog>` 与 Popover 进退场动画 | 渐进增强特性（不支持时仅无进场动画，功能不受影响） | 可直接保留作为渐进增强 |
| **Popover API / Anchor Positioning / `interestfor` / `appearance: base-select`** | 依赖 Chromium 156+ 原生顶层定位与自定义 `<select>` | `base-select`、`interestfor`、部分 Anchor 属性仍偏前沿 | 非 Chromium 156+ 项目，建议 `<Select>`、`<Popover>`、`<Tooltip>` 使用常规组件库（如 Floating UI / Radix / Headless UI）承接定位，**视觉类名与 Token 保持不变** |

---

## 7. 开箱即用移植模板（Starter Templates）

### 7.1 模板一：核心 `tokens.css`（可直接复制到现代浏览器 / Electron 项目）

> 若新项目不需要方田云专属的二维码底板、四象限 Logo 与更新火箭插画变量，可按注释标记直接删除底部的业务专属区块。

```css
@layer properties, theme, base, components, shortcuts, default;

@layer theme {
  :root {
    color-scheme: light;
    accent-color: var(--ft-brand);

    /* Prototype Design Tokens (Single Source of Truth) */
    --ft-primary: light-dark(#272b2d, #edf0f5);
    --ft-solid: light-dark(#272b2d, #edf0f5);
    --ft-solid-text: light-dark(#ffffff, #14171d);
    --ft-brand: light-dark(#539af8, #60a5fa);
    --ft-brand-hover: light-dark(#418df2, #7bb6fb);
    --ft-brand-active: light-dark(#2f7ce6, #3b82f6);
    --ft-brand-soft: light-dark(#eef5ff, rgba(96, 165, 250, 0.16));
    --ft-brand-soft-border: light-dark(#e0ecfd, rgba(96, 165, 250, 0.32));
    --ft-ink: light-dark(#303234, #edf0f5);
    --ft-secondary: light-dark(#687383, #a6b0bf);
    --ft-inactive: light-dark(#828487, #7c8594);
    --ft-muted: light-dark(#8c8e91, #818a99);
    --ft-shell-bg: light-dark(#f7f7f7, #131518);
    --ft-topbar-bg: light-dark(#f7f7f7, #131518);
    --ft-canvas-bg: light-dark(#f2f3f5, #191c21);
    --ft-selected: light-dark(#e9eaeb, #303744);
    --ft-hover: light-dark(#ededee, #282d37);
    --ft-line: light-dark(#e8e8e8, #323846);

    /* Typography & Radii & Shadows */
    --ft-font-family:
      "PingFang SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Microsoft YaHei", Arial,
      sans-serif;
    --ft-radius-xs: 4px;
    --ft-radius-sm: 6px;
    --ft-radius-md: 8px;
    --ft-radius-input: 10px;
    --ft-radius-tab: 11px;
    --ft-radius-lg: 12px;
    --ft-radius-card: 14px;
    --ft-radius-xl: 16px;
    --ft-radius-modal: 20px;
    --ft-radius-sheet: 22px;
    --ft-shadow-sm: 0 1px 2px light-dark(rgba(15, 23, 42, 0.04), rgba(0, 0, 0, 0.3));
    --ft-shadow-md:
      0 4px 16px light-dark(rgba(15, 23, 42, 0.07), rgba(0, 0, 0, 0.42)),
      0 1px 3px light-dark(rgba(15, 23, 42, 0.04), rgba(0, 0, 0, 0.28));
    --ft-shadow-lg:
      0 14px 36px light-dark(rgba(15, 23, 42, 0.11), rgba(0, 0, 0, 0.56)),
      0 2px 8px light-dark(rgba(15, 23, 42, 0.05), rgba(0, 0, 0, 0.32));

    /* Semantic Surface & Text Tokens */
    --ft-sys-accent-strong: light-dark(#1d5fc4, #93c5fd);
    --ft-sys-surface-base: light-dark(#ffffff, #20242b);
    --ft-sys-surface-subtle: light-dark(#f7f7f7, #131518);
    --ft-sys-surface-raised: light-dark(#ffffff, #20242b);
    --ft-sys-surface-floating: light-dark(#ffffff, #252a33);
    --ft-sys-surface-sunken: light-dark(#f2f3f5, #191c21);
    --ft-sys-surface-muted: light-dark(#f7f9fc, #1b1f27);
    --ft-sys-surface-hover: light-dark(#eeeeef, #282d37);
    --ft-sys-surface-active: light-dark(#e9eaeb, #303744);
    --ft-sys-text-primary: light-dark(#303234, #edf0f5);
    --ft-sys-text-secondary: light-dark(#687383, #a6b0bf);
    --ft-sys-text-tertiary: light-dark(#8c8e91, #818a99);
    --ft-sys-text-on-accent: #ffffff;
    --ft-sys-border-subtle: light-dark(#ececec, #292e38);
    --ft-sys-border-default: light-dark(#e8e8e8, #323846);
    --ft-sys-border-divider: light-dark(#dedfe2, #3b4252);
    --ft-sys-border-strong: light-dark(#dcdedf, #464f61);
    --ft-sys-rim-highlight: light-dark(transparent, rgba(255, 255, 255, 0.06));
    --ft-sys-status-success: #22c55e;
    --ft-sys-status-success-soft: light-dark(#ecfdf3, rgba(34, 197, 94, 0.16));
    --ft-sys-status-success-text: light-dark(#15803d, #86efac);
    --ft-sys-status-success-border: light-dark(#bbf7d0, rgba(34, 197, 94, 0.35));
    --ft-sys-status-warning: #dd9940;
    --ft-sys-status-warning-soft: light-dark(#fff7eb, rgba(221, 153, 64, 0.16));
    --ft-sys-status-warning-text: light-dark(#b45309, #fcd34d);
    --ft-sys-status-warning-border: light-dark(#fde68a, rgba(221, 153, 64, 0.35));
    --ft-sys-status-error: #ef4444;
    --ft-sys-status-error-soft: light-dark(#fef2f2, rgba(239, 68, 68, 0.16));
    --ft-sys-status-error-text: light-dark(#dc2626, #fca5a5);
    --ft-sys-status-error-border: light-dark(#fecaca, rgba(239, 68, 68, 0.35));
    --ft-sys-status-info: #539af8;
    --ft-sys-status-info-soft: light-dark(#eef5ff, rgba(96, 165, 250, 0.16));
    --ft-sys-status-info-text: light-dark(#1d5fc4, #93c5fd);
    --ft-sys-status-info-border: light-dark(#bfdbfe, rgba(96, 165, 250, 0.35));
    --ft-sys-overlay-scrim: light-dark(rgba(24, 32, 46, 0.24), rgba(0, 0, 0, 0.58));
    --ft-sys-focus-ring: light-dark(rgba(83, 154, 248, 0.22), rgba(96, 165, 250, 0.28));
    --ft-sys-kbd-bg: light-dark(#f7f7f7, #262b35);
    --ft-sys-kbd-border: light-dark(#e8e8e8, #384050);
    --ft-sys-kbd-text: light-dark(#8c8e91, #b5becb);

    /* Component Tokens */
    --ft-comp-panel-bg: light-dark(#ffffff, #252a33);
    --ft-comp-panel-border: light-dark(#dedfe0, #384050);
    --ft-comp-panel-shadow:
      0 0 10px light-dark(rgba(15, 23, 42, 0.07), rgba(0, 0, 0, 0.44)),
      0 4px 12px light-dark(rgba(15, 23, 42, 0.08), rgba(0, 0, 0, 0.36));
    --ft-comp-drawer-bg: light-dark(#f5f7fa, #171a20);
    --ft-comp-drawer-border: light-dark(#e4e8ef, #343c4b);
    --ft-comp-preview-bg: light-dark(#f5f9ff, #1b2433);
    --ft-comp-preview-border: light-dark(#d4e4fc, #2e4366);
    --ft-comp-card-bg: light-dark(#ffffff, #20242b);
    --ft-comp-card-bg-accent: light-dark(#f2f7ff, #1c2638);
    --ft-comp-card-border: light-dark(#e5ebf4, #2f3644);
    --ft-comp-field-bg: light-dark(#f7f7f7, #1a1e25);
    --ft-comp-field-hover-bg: light-dark(#f2f3f5, #222731);
    --ft-comp-field-focus-bg: light-dark(#ffffff, #20242b);
    --ft-comp-field-border: light-dark(#e8e8e8, #323846);
    --ft-comp-field-border-focus: light-dark(#539af8, #60a5fa);
    --ft-comp-field-placeholder: light-dark(#8c8e91, #818a99);
    --ft-comp-button-primary-bg: #2563eb;
    --ft-comp-button-primary-hover-bg: #1d4ed8;
    --ft-comp-button-primary-active-bg: #1e40af;
    --ft-comp-button-solid-bg: light-dark(#272b2d, #edf0f5);
    --ft-comp-button-solid-hover-bg: light-dark(#3a3f42, #ffffff);
    --ft-comp-button-solid-active-bg: light-dark(#1a1d1f, #dbe1ea);
    --ft-comp-button-solid-text: light-dark(#ffffff, #14171d);
    --ft-comp-button-soft-bg: var(--ft-brand-soft);
    --ft-comp-button-soft-hover-bg: light-dark(#e0edff, rgba(96, 165, 250, 0.22));
    --ft-comp-button-soft-active-bg: light-dark(#d2e4ff, rgba(96, 165, 250, 0.3));
    --ft-comp-button-soft-border: transparent;
    --ft-comp-button-soft-text: var(--ft-sys-accent-strong);
    --ft-comp-button-secondary-bg: light-dark(#f2f3f5, #272c36);
    --ft-comp-button-secondary-hover-bg: light-dark(#e8eaee, #303744);
    --ft-comp-button-secondary-active-bg: light-dark(#dfe2e8, #394152);
    --ft-comp-button-secondary-border: light-dark(transparent, rgba(255, 255, 255, 0.06));
    --ft-comp-button-secondary-text: light-dark(#556070, #d5dce6);
    --ft-comp-button-outline-soft-border: light-dark(#dce8fa, #394458);
    --ft-comp-button-danger-bg: light-dark(#cf3037, #c93037);
    --ft-comp-button-danger-hover-bg: light-dark(#b9232a, #b3242b);
    --ft-comp-button-danger-active-bg: light-dark(#9f1c22, #9b1c22);
    --ft-comp-status-success-solid-bg: light-dark(#15803d, #15803d);
    --ft-comp-status-warning-solid-bg: light-dark(#b45309, #a1490a);
    --ft-comp-status-error-solid-bg: light-dark(#c93037, #b91c1c);
    --ft-comp-status-neutral-solid-bg: light-dark(#4b5563, #3f4a5c);
    --ft-comp-tooltip-bg: light-dark(#323436, #e8ecf2);
    --ft-comp-tooltip-text: light-dark(#ffffff, #14171d);
    --ft-comp-toast-bg: light-dark(#323436, #2d3340);
    --ft-comp-toast-text: #ffffff;
    --ft-comp-toast-border: light-dark(rgba(255, 255, 255, 0.08), #434c5e);
    --ft-comp-toast-icon-success: #4ade80;
    --ft-comp-toast-icon-warning: #fbbf24;
    --ft-comp-toast-icon-error: #f87171;
    --ft-comp-toast-icon-info: #60a5fa;
    --ft-comp-badge-bg: light-dark(#f2f3f5, #252c3a);
    --ft-comp-badge-text: light-dark(#687383, #cbd5e1);
    --ft-comp-progress-track: light-dark(#e4e8f0, #252c38);
    --ft-comp-progress-fill: var(--ft-brand);
    --ft-comp-scrollbar-track: transparent;
    --ft-comp-scrollbar-thumb: light-dark(rgba(96, 102, 112, 0.45), rgba(168, 178, 194, 0.42));

    /* [可选] 方田业务专属固定底色与插画动效 Token，通用项目可按需裁剪 */
    --ft-surface-qr: #ffffff;
    --ft-doc-paper-bg: #ffffff;
    --ft-doc-paper-ink: #111827;
    --ft-logo-mark-color: light-dark(#4479f0, #60a5fa);
    --ft-rocket-ink: light-dark(#272b2d, #e2e8f0);
    --ft-rocket-body: light-dark(#ffffff, #252a33);
    --ft-rocket-window: light-dark(#454a4e, #94a3b8);
    --ft-rocket-flame: light-dark(#6e7378, #64748b);
    --ft-loading-grid-line: light-dark(rgba(68, 121, 240, 0.045), rgba(96, 165, 250, 0.055));
    --ft-loading-aura: light-dark(rgba(83, 154, 248, 0.08), rgba(96, 165, 250, 0.1));
  }

  :root:has(> head > meta[name="color-scheme"][content="light dark"]) {
    color-scheme: light dark;
  }

  :root:has(> head > meta[name="color-scheme"][content="dark"]) {
    color-scheme: dark;
  }

  :root:has(> head > meta[name="color-scheme"][content="light"]) {
    color-scheme: light;
  }

  [data-theme="dark"] {
    color-scheme: dark;
  }

  @media (prefers-contrast: more) {
    :root {
      --ft-comp-scrollbar-thumb: light-dark(rgba(48, 52, 60, 0.85), rgba(226, 232, 240, 0.85));
      --ft-sys-border-default: light-dark(#6b7280, #8c9bb0);
      --ft-sys-border-divider: light-dark(#6b7280, #8c9bb0);
      --ft-sys-border-strong: light-dark(#4b5563, #cbd5e1);
      --ft-comp-panel-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-drawer-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-preview-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-card-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-field-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-toast-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-button-primary-bg: #1d4ed8;
      --ft-comp-button-solid-bg: light-dark(#14171d, #ffffff);
      --ft-comp-button-solid-hover-bg: light-dark(#000000, #ffffff);
      --ft-comp-button-solid-active-bg: light-dark(#000000, #e2e8f0);
      --ft-comp-button-solid-text: light-dark(#ffffff, #000000);
      --ft-comp-button-secondary-border: light-dark(#6b7280, #94a3b8);
      --ft-comp-button-outline-soft-border: light-dark(#4b5563, #94a3b8);
      --ft-comp-button-danger-bg: #b91c1c;
    }
  }

  @media (forced-colors: active) {
    :root {
      --ft-brand: Highlight;
      --ft-sys-surface-base: Canvas;
      --ft-sys-surface-subtle: Canvas;
      --ft-sys-surface-raised: Canvas;
      --ft-sys-surface-floating: Canvas;
      --ft-sys-surface-sunken: Canvas;
      --ft-sys-surface-hover: ButtonFace;
      --ft-sys-surface-active: ButtonFace;
      --ft-sys-surface-muted: Canvas;
      --ft-sys-text-primary: CanvasText;
      --ft-sys-text-secondary: CanvasText;
      --ft-sys-text-tertiary: GrayText;
      --ft-sys-text-on-accent: HighlightText;
      --ft-sys-border-subtle: ButtonBorder;
      --ft-sys-border-default: ButtonBorder;
      --ft-sys-border-divider: ButtonBorder;
      --ft-sys-border-strong: ButtonBorder;
      --ft-sys-rim-highlight: transparent;
      --ft-comp-panel-bg: Canvas;
      --ft-comp-panel-border: ButtonBorder;
      --ft-comp-drawer-bg: Canvas;
      --ft-comp-drawer-border: ButtonBorder;
      --ft-comp-preview-bg: Canvas;
      --ft-comp-preview-border: ButtonBorder;
      --ft-comp-card-bg: Canvas;
      --ft-comp-card-border: ButtonBorder;
      --ft-comp-field-bg: Field;
      --ft-comp-field-hover-bg: Field;
      --ft-comp-field-focus-bg: Field;
      --ft-comp-field-border: ButtonBorder;
      --ft-comp-field-border-focus: Highlight;
      --ft-comp-toast-bg: Canvas;
      --ft-comp-toast-text: CanvasText;
      --ft-comp-toast-border: ButtonBorder;
      --ft-logo-mark-color: Highlight;
      --ft-rocket-ink: CanvasText;
      --ft-rocket-body: Canvas;
      --ft-rocket-window: CanvasText;
      --ft-rocket-flame: GrayText;
      --ft-comp-progress-track: Canvas;
      --ft-comp-progress-fill: Highlight;
      --ft-loading-grid-line: transparent;
      --ft-loading-aura: transparent;
      --ft-comp-scrollbar-thumb: ButtonText;
      --ft-comp-scrollbar-track: Canvas;
      --ft-comp-button-primary-bg: Highlight;
      --ft-comp-button-primary-hover-bg: Highlight;
      --ft-comp-button-primary-active-bg: Highlight;
      --ft-comp-button-solid-bg: Highlight;
      --ft-comp-button-solid-hover-bg: Highlight;
      --ft-comp-button-solid-active-bg: Highlight;
      --ft-comp-button-solid-text: HighlightText;
      --ft-comp-button-soft-bg: ButtonFace;
      --ft-comp-button-soft-hover-bg: ButtonFace;
      --ft-comp-button-soft-active-bg: ButtonFace;
      --ft-comp-button-soft-border: ButtonBorder;
      --ft-comp-button-soft-text: ButtonText;
      --ft-comp-button-secondary-bg: ButtonFace;
      --ft-comp-button-secondary-hover-bg: ButtonFace;
      --ft-comp-button-secondary-active-bg: ButtonFace;
      --ft-comp-button-secondary-border: ButtonBorder;
      --ft-comp-button-secondary-text: ButtonText;
      --ft-comp-button-outline-soft-border: ButtonBorder;
      --ft-comp-button-danger-bg: Highlight;
      --ft-comp-button-danger-hover-bg: Highlight;
      --ft-comp-button-danger-active-bg: Highlight;
      --ft-comp-status-success-solid-bg: Highlight;
      --ft-comp-status-warning-solid-bg: Highlight;
      --ft-comp-status-error-solid-bg: Highlight;
      --ft-comp-status-neutral-solid-bg: Highlight;
    }
  }
}
```

### 7.2 模板二：兼容旧版 Web 浏览器的双主题 CSS 写法示例

如果同事的 Web 项目需要兼容不支持 `light-dark()` 或 `:has()` 的旧版浏览器，可采用“默认浅色 + `@media (prefers-color-scheme: dark)` + `[data-theme="dark"]` 显式覆盖 + `@supports (color: light-dark(white, black))` 渐进增强”模式（参考仓库内 `web/desktop-launcher/open-client.html` 思路）：

```css
:root {
  color-scheme: light;
  --ft-brand: #539af8;
  --ft-shell-bg: #f7f7f7;
  --ft-canvas-bg: #f2f3f5;
  --ft-sys-surface-base: #ffffff;
  --ft-sys-surface-floating: #ffffff;
  --ft-sys-text-primary: #303234;
  --ft-sys-text-secondary: #687383;
  --ft-sys-border-default: #e8e8e8;
  --ft-comp-button-primary-bg: #2563eb;
  /* 其余变量按第 2 节 Light 列填写 */
}

/* 跟随系统模式（当 html 设置 data-theme="system" 或未锁定浅色时生效） */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --ft-brand: #60a5fa;
    --ft-shell-bg: #131518;
    --ft-canvas-bg: #191c21;
    --ft-sys-surface-base: #20242b;
    --ft-sys-surface-floating: #252a33;
    --ft-sys-text-primary: #edf0f5;
    --ft-sys-text-secondary: #a6b0bf;
    --ft-sys-border-default: #323846;
    --ft-comp-button-primary-bg: #2563eb;
    /* 其余变量按第 2 节 Dark 列填写 */
  }
}

/* 手动强制深色覆盖 */
[data-theme="dark"] {
  color-scheme: dark;
  --ft-brand: #60a5fa;
  --ft-shell-bg: #131518;
  --ft-canvas-bg: #191c21;
  --ft-sys-surface-base: #20242b;
  --ft-sys-surface-floating: #252a33;
  --ft-sys-text-primary: #edf0f5;
  --ft-sys-text-secondary: #a6b0bf;
  --ft-sys-border-default: #323846;
}
```

### 7.3 模板三：UnoCSS（`presetWind4`）配置片段

注意入口文件引入顺序必须严格为：`tokens.css` → `uno`（`import "virtual:uno.css"`，全应用仅单点引入）→ `base.css`。

```ts
import { type PresetWind4Theme, defineConfig, presetWind4 } from "unocss";

export default defineConfig<PresetWind4Theme>({
  outputToCssLayers: true,
  presets: [
    presetWind4({
      dark: { dark: '[data-theme="dark"]' },
    }),
  ],
  theme: {
    colors: {
      brand: {
        DEFAULT: "var(--ft-brand)",
        hover: "var(--ft-brand-hover)",
        active: "var(--ft-brand-active)",
        soft: "var(--ft-brand-soft)",
        border: "var(--ft-brand-soft-border)",
        strong: "var(--ft-sys-accent-strong)",
      },
      primary: "var(--ft-primary)",
      solid: { DEFAULT: "var(--ft-solid)", text: "var(--ft-solid-text)" },
      ink: "var(--ft-ink)",
      secondary: "var(--ft-secondary)",
      inactive: "var(--ft-inactive)",
      muted: "var(--ft-muted)",
      shell: "var(--ft-shell-bg)",
      canvas: "var(--ft-canvas-bg)",
      selected: "var(--ft-selected)",
      hover: "var(--ft-hover)",
      overlay: "var(--ft-sys-overlay-scrim)",
      "focus-ring": "var(--ft-sys-focus-ring)",
      fg: {
        DEFAULT: "var(--ft-sys-text-primary)",
        secondary: "var(--ft-sys-text-secondary)",
        tertiary: "var(--ft-sys-text-tertiary)",
        inverse: "var(--ft-sys-text-on-accent)",
      },
      surface: {
        DEFAULT: "var(--ft-sys-surface-base)",
        subtle: "var(--ft-sys-surface-subtle)",
        raised: "var(--ft-sys-surface-raised)",
        floating: "var(--ft-sys-surface-floating)",
        sunken: "var(--ft-sys-surface-sunken)",
        muted: "var(--ft-sys-surface-muted)",
        hover: "var(--ft-sys-surface-hover)",
        active: "var(--ft-sys-surface-active)",
      },
      line: {
        DEFAULT: "var(--ft-sys-border-default)",
        subtle: "var(--ft-sys-border-subtle)",
        strong: "var(--ft-sys-border-strong)",
        divider: "var(--ft-sys-border-divider)",
        hairline: "var(--ft-line)",
      },
      success: {
        DEFAULT: "var(--ft-sys-status-success)",
        soft: "var(--ft-sys-status-success-soft)",
        text: "var(--ft-sys-status-success-text)",
        border: "var(--ft-sys-status-success-border)",
        solid: "var(--ft-comp-status-success-solid-bg)",
      },
      warning: {
        DEFAULT: "var(--ft-sys-status-warning)",
        soft: "var(--ft-sys-status-warning-soft)",
        text: "var(--ft-sys-status-warning-text)",
        border: "var(--ft-sys-status-warning-border)",
        solid: "var(--ft-comp-status-warning-solid-bg)",
      },
      error: {
        DEFAULT: "var(--ft-sys-status-error)",
        soft: "var(--ft-sys-status-error-soft)",
        text: "var(--ft-sys-status-error-text)",
        border: "var(--ft-sys-status-error-border)",
        solid: "var(--ft-comp-status-error-solid-bg)",
      },
      info: {
        DEFAULT: "var(--ft-sys-status-info)",
        soft: "var(--ft-sys-status-info-soft)",
        text: "var(--ft-sys-status-info-text)",
        border: "var(--ft-sys-status-info-border)",
      },
      "neutral-solid": "var(--ft-comp-status-neutral-solid-bg)",
      panel: { DEFAULT: "var(--ft-comp-panel-bg)", border: "var(--ft-comp-panel-border)" },
      drawer: { DEFAULT: "var(--ft-comp-drawer-bg)", border: "var(--ft-comp-drawer-border)" },
      preview: { DEFAULT: "var(--ft-comp-preview-bg)", border: "var(--ft-comp-preview-border)" },
      card: {
        DEFAULT: "var(--ft-comp-card-bg)",
        accent: "var(--ft-comp-card-bg-accent)",
        border: "var(--ft-comp-card-border)",
      },
      field: {
        DEFAULT: "var(--ft-comp-field-bg)",
        hover: "var(--ft-comp-field-hover-bg)",
        focus: "var(--ft-comp-field-focus-bg)",
        border: "var(--ft-comp-field-border)",
        "border-focus": "var(--ft-comp-field-border-focus)",
        placeholder: "var(--ft-comp-field-placeholder)",
      },
      badge: { DEFAULT: "var(--ft-comp-badge-bg)", text: "var(--ft-comp-badge-text)" },
      tooltip: { DEFAULT: "var(--ft-comp-tooltip-bg)", text: "var(--ft-comp-tooltip-text)" },
      toast: {
        DEFAULT: "var(--ft-comp-toast-bg)",
        text: "var(--ft-comp-toast-text)",
        border: "var(--ft-comp-toast-border)",
        success: "var(--ft-comp-toast-icon-success)",
        warning: "var(--ft-comp-toast-icon-warning)",
        error: "var(--ft-comp-toast-icon-error)",
        info: "var(--ft-comp-toast-icon-info)",
      },
      progress: {
        track: "var(--ft-comp-progress-track)",
        fill: "var(--ft-comp-progress-fill)",
      },
      btn: {
        primary: "var(--ft-comp-button-primary-bg)",
        "primary-hover": "var(--ft-comp-button-primary-hover-bg)",
        "primary-active": "var(--ft-comp-button-primary-active-bg)",
        solid: "var(--ft-comp-button-solid-bg)",
        "solid-hover": "var(--ft-comp-button-solid-hover-bg)",
        "solid-active": "var(--ft-comp-button-solid-active-bg)",
        "solid-text": "var(--ft-comp-button-solid-text)",
        soft: "var(--ft-comp-button-soft-bg)",
        "soft-hover": "var(--ft-comp-button-soft-hover-bg)",
        "soft-active": "var(--ft-comp-button-soft-active-bg)",
        "soft-border": "var(--ft-comp-button-soft-border)",
        "soft-text": "var(--ft-comp-button-soft-text)",
        secondary: "var(--ft-comp-button-secondary-bg)",
        "secondary-hover": "var(--ft-comp-button-secondary-hover-bg)",
        "secondary-active": "var(--ft-comp-button-secondary-active-bg)",
        "secondary-border": "var(--ft-comp-button-secondary-border)",
        "secondary-text": "var(--ft-comp-button-secondary-text)",
        "outline-soft-border": "var(--ft-comp-button-outline-soft-border)",
        danger: "var(--ft-comp-button-danger-bg)",
        "danger-hover": "var(--ft-comp-button-danger-hover-bg)",
        "danger-active": "var(--ft-comp-button-danger-active-bg)",
      },
    },
    radius: {
      xs: "var(--ft-radius-xs)",
      sm: "var(--ft-radius-sm)",
      md: "var(--ft-radius-md)",
      input: "var(--ft-radius-input)",
      tab: "var(--ft-radius-tab)",
      lg: "var(--ft-radius-lg)",
      card: "var(--ft-radius-card)",
      xl: "var(--ft-radius-xl)",
      modal: "var(--ft-radius-modal)",
      sheet: "var(--ft-radius-sheet)",
    },
    shadow: {
      sm: "var(--ft-shadow-sm)",
      md: "var(--ft-shadow-md)",
      lg: "var(--ft-shadow-lg)",
      panel: "var(--ft-comp-panel-shadow)",
    },
    insetShadow: {
      rim: "inset 0 1px 0 var(--ft-sys-rim-highlight)",
    },
    font: {
      sans: "var(--ft-font-family)",
    },
  },
  shortcuts: {
    "flex-center": "flex items-center justify-center",
    "inline-flex-center": "inline-flex items-center justify-center",
    "focus-ring":
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
    "surface-card": "border border-line-subtle bg-surface-raised text-fg shadow-sm",
    "surface-floating":
      "border border-panel-border bg-surface-floating text-fg shadow-md inset-shadow-rim",
    "surface-modal":
      "border border-panel-border bg-surface-floating text-fg shadow-lg inset-shadow-rim",
    "surface-panel":
      "border border-panel-border bg-surface-floating text-fg shadow-panel inset-shadow-rim",
    "icon-btn":
      "inline-flex-center shrink-0 rounded-sm border-0 bg-transparent text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-45",
  },
});
```

### 7.4 模板四：Tailwind CSS v4 / v3 适配示例

若同事的项目使用 Tailwind CSS 而非 UnoCSS，先在入口引入 `tokens.css`，再通过 `@theme`（v4）或 `tailwind.config.ts`（v3）把 `--ft-*` 映射为相同语义类名：

**Tailwind CSS v4（CSS-first `@theme`）**：

```css
@import "./tokens.css";
@import "tailwindcss";

@theme inline {
  --font-sans: var(--ft-font-family);

  --color-brand: var(--ft-brand);
  --color-brand-hover: var(--ft-brand-hover);
  --color-brand-active: var(--ft-brand-active);
  --color-brand-soft: var(--ft-brand-soft);
  --color-brand-border: var(--ft-brand-soft-border);
  --color-brand-strong: var(--ft-sys-accent-strong);

  --color-shell: var(--ft-shell-bg);
  --color-canvas: var(--ft-canvas-bg);
  --color-fg: var(--ft-sys-text-primary);
  --color-fg-secondary: var(--ft-sys-text-secondary);
  --color-fg-tertiary: var(--ft-sys-text-tertiary);
  --color-fg-inverse: var(--ft-sys-text-on-accent);

  --color-surface: var(--ft-sys-surface-base);
  --color-surface-subtle: var(--ft-sys-surface-subtle);
  --color-surface-raised: var(--ft-sys-surface-raised);
  --color-surface-floating: var(--ft-sys-surface-floating);
  --color-surface-sunken: var(--ft-sys-surface-sunken);
  --color-surface-muted: var(--ft-sys-surface-muted);
  --color-surface-hover: var(--ft-sys-surface-hover);
  --color-surface-active: var(--ft-sys-surface-active);

  --color-line: var(--ft-sys-border-default);
  --color-line-subtle: var(--ft-sys-border-subtle);
  --color-line-strong: var(--ft-sys-border-strong);
  --color-line-divider: var(--ft-sys-border-divider);

  --color-field: var(--ft-comp-field-bg);
  --color-field-focus: var(--ft-comp-field-focus-bg);
  --color-field-border: var(--ft-comp-field-border);
  --color-field-border-focus: var(--ft-comp-field-border-focus);
  --color-field-placeholder: var(--ft-comp-field-placeholder);

  --color-btn-primary: var(--ft-comp-button-primary-bg);
  --color-btn-primary-hover: var(--ft-comp-button-primary-hover-bg);
  --color-btn-primary-active: var(--ft-comp-button-primary-active-bg);
  --color-btn-solid: var(--ft-comp-button-solid-bg);
  --color-btn-solid-text: var(--ft-comp-button-solid-text);
  --color-btn-danger: var(--ft-comp-button-danger-bg);

  --radius-xs: var(--ft-radius-xs);
  --radius-sm: var(--ft-radius-sm);
  --radius-md: var(--ft-radius-md);
  --radius-input: var(--ft-radius-input);
  --radius-tab: var(--ft-radius-tab);
  --radius-lg: var(--ft-radius-lg);
  --radius-card: var(--ft-radius-card);
  --radius-xl: var(--ft-radius-xl);
  --radius-modal: var(--ft-radius-modal);
  --radius-sheet: var(--ft-radius-sheet);

  --shadow-sm: var(--ft-shadow-sm);
  --shadow-md: var(--ft-shadow-md);
  --shadow-lg: var(--ft-shadow-lg);
  --shadow-panel: var(--ft-comp-panel-shadow);
}
```

**Tailwind CSS v3（`tailwind.config.ts`）核心片段**：

```ts
export default {
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: { sans: ["var(--ft-font-family)"] },
      colors: {
        brand: {
          DEFAULT: "var(--ft-brand)",
          hover: "var(--ft-brand-hover)",
          active: "var(--ft-brand-active)",
          soft: "var(--ft-brand-soft)",
          border: "var(--ft-brand-soft-border)",
          strong: "var(--ft-sys-accent-strong)",
        },
        shell: "var(--ft-shell-bg)",
        canvas: "var(--ft-canvas-bg)",
        fg: {
          DEFAULT: "var(--ft-sys-text-primary)",
          secondary: "var(--ft-sys-text-secondary)",
          tertiary: "var(--ft-sys-text-tertiary)",
          inverse: "var(--ft-sys-text-on-accent)",
        },
        surface: {
          DEFAULT: "var(--ft-sys-surface-base)",
          raised: "var(--ft-sys-surface-raised)",
          floating: "var(--ft-sys-surface-floating)",
          sunken: "var(--ft-sys-surface-sunken)",
          hover: "var(--ft-sys-surface-hover)",
        },
        line: {
          DEFAULT: "var(--ft-sys-border-default)",
          subtle: "var(--ft-sys-border-subtle)",
          strong: "var(--ft-sys-border-strong)",
        },
        btn: {
          primary: "var(--ft-comp-button-primary-bg)",
          "primary-hover": "var(--ft-comp-button-primary-hover-bg)",
          solid: "var(--ft-comp-button-solid-bg)",
          "solid-text": "var(--ft-comp-button-solid-text)",
          danger: "var(--ft-comp-button-danger-bg)",
        },
      },
      borderRadius: {
        xs: "var(--ft-radius-xs)",
        sm: "var(--ft-radius-sm)",
        md: "var(--ft-radius-md)",
        input: "var(--ft-radius-input)",
        lg: "var(--ft-radius-lg)",
        card: "var(--ft-radius-card)",
        xl: "var(--ft-radius-xl)",
        modal: "var(--ft-radius-modal)",
        sheet: "var(--ft-radius-sheet)",
      },
      boxShadow: {
        sm: "var(--ft-shadow-sm)",
        md: "var(--ft-shadow-md)",
        lg: "var(--ft-shadow-lg)",
        panel: "var(--ft-comp-panel-shadow)",
      },
    },
  },
};
```

### 7.5 团队样式落地与代码审查 Checklist

在当前项目中以下规则已由自动化测试（`src/renderer/src/styles/tokens.test.ts`）强制门禁；推荐在其他项目中也作为 Code Review 基线：

- [ ] **唯一色值源**：所有颜色与主题变量集中维护在 `tokens.css`，业务 `.tsx` / `.css` 中禁止硬编码 `#hex` 色值（Canvas/截屏绘板等画布例外）。
- [ ] **使用语义类而非裸变量**：组件 TSX 中优先使用 `text-fg`、`bg-surface-raised`、`border-line-subtle`、`rounded-card` 等语义类名，禁止手写 `[var(--ft-...)]`。
- [ ] **CSS 分层包裹**：自定义 CSS 规则必须包裹在 `@layer components`（或 `@layer base`）中，避免覆盖工具类优先级。
- [ ] **保持纯色扁平与对比度**：不给按钮增加渐变背景或外发光；所有实心按钮文字对比度保持 `>= 4.5:1`，深色模式 hover 不削弱对比度。
- [ ] **类名排序维护**：若使用 UnoCSS / Tailwind，推荐开启格式化排序工具（本项目使用 `oxfmt` 的 `sortTailwindcss` 配合 `cn` 工具函数）保持原子类顺序一致。
