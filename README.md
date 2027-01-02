# Markdown Looker

<p align="center">
  <img src="./icon.svg" alt="图标" width="256" height="256">
</p>

极简、优雅、具备**极致丝滑左右双向滚动同步**的本地 Markdown 桌面编辑器。基于 Tauri + Vite + 原生前端构建，体积小、内存低、原生性能好。

## 核心特性

- **滚动同步**：移植并重构 [markups](https://github.com/Nir-Bhay/markups) 的 `data-source-line` 行号锚点映射算法；快速拖拽、慢速滚动均左右对齐，无滚轮漂移。
- **编辑器**：左侧使用 VS Code 同款 **Monaco Editor**，提供 Markdown 语法高亮与编辑体验。
- **Markdown 工具栏**：标签页下方五组快捷操作，仅作用于左侧编辑器，全部**单步撤销**，不误改预览区。
  - **行内格式**：加粗、斜体、删除线、行内代码、文本高亮；仅编辑器存在非空选区时可用。
  - **标题**：H1–H6，对选区覆盖的每一行行首追加 `#`。
  - **列表**：无序列表、有序列表（按非空行自动编号）、任务列表（`- [ ] ` / `- [x] ` 逐行切换）。
  - **插入**：链接、图片、表格、代码块；表格与警示块使用按钮下方无遮罩下拉面板。
  - **块级**：引用、警示块（NOTE / TIP / IMPORTANT / WARNING / CAUTION）、分割线。
- **多标签页**：多文件标签切换，标签右侧关闭按钮，标签名后显示未保存标记（●），支持跨窗口拖拽标签页。
- **未保存保护**：关闭标签或窗口时，若有未保存文件，逐个弹出「取消 / 不保存 / 保存」确认框。取消或 Esc 中止关闭；不保存丢弃更改并关闭；保存后关闭。
- **渲染支持**：
  - **Mermaid** 流程图/时序图，支持「一键复制代码」「全屏查看」。
  - **KaTeX** 数学公式（`$ ... $` 与 `$$ ... $$`）。
  - **Shiki** 代码块高亮，深浅主题切换零重新渲染，右上角「一键复制」。
  - GitHub 风格 Alert 警告块（NOTE、TIP、WARNING 等）。
- **导出 HTML**：菜单「导出 → HTML」提供深色/浅色，导出**当前标签页**渲染结果为自包含 HTML。
  - 保留 Mermaid、Shiki、KaTeX、GitHub Alert。
  - `style.css` + `katex.min.css` 字符串内嵌，脱离原目录可双击打开。
  - 深/浅色固化到 `<html class="light">`，不依赖系统主题。
  - 剔除代码复制、Mermaid 全屏按钮和 `data-source-line` 锚点。
  - 本地图片（`asset:` 协议）尝试转 data URL 内嵌，失败保留原路径，不中断导出。
- **导出 PDF**：菜单「导出 → PDF」打开独立设置窗口，按页导出**当前标签页**。
  - 可选 A3/A4/A5/自定义毫米页面、横向/纵向、四边页边距（毫米）、深色/浅色主题；深色导出整页同色无白边。
  - 保留 Mermaid、Shiki、KaTeX；截图式渲染约 288dpi；PDF 文字不可选中，但 http/https/mailto 外部链接可点击。
  - 图表与代码高亮配色在预览渲染时确定；需与所选主题完全一致时，先切换软件主题再导出。
- **导出 Word**：菜单「导出 → Word」打开独立设置窗口，导出当前标签页为 `.docx`。
  - 可选 A3/A4/A5/自定义毫米页面、横向/纵向、四边页边距（毫米）；固定浅色导出。
  - 流程图导出为 Word 浮动图片：上下型环绕、可直接拖动、水平居中；超宽图等比缩至内容区宽度（纸张宽 − 左右页边距），不超限保持原尺寸；不带预览外框。表格按内容区宽度均分列宽。
  - 打包逻辑内联改写自 [html-docx-js-typescript](https://github.com/caiyexiang/html-docx-js-typescript)（MIT）的 altChunk 方案：Word 打开时自行渲染内嵌内容，**正文可编辑**，保留标题、表格、列表、图片、链接。
  - 导出前自动：浅色计算样式固化为内联样式；正文 KaTeX 公式转 Word 原生 OMML（可继续编辑）；Mermaid SVG 固化为透明背景高清 PNG；本地与远程图片尽量内嵌；剔除交互按钮与锚点。
  - MHT 部件严格按 MIME 规范 76 列换行，修复原库大图在 Word 显示红叉。
  - 已知局限：Word HTML 导入滤镜不解析公式，含公式段落以原生 OOXML 与正文 HTML 交错混排；表格/列表/引用块内公式以透明背景 PNG 回退；流程图为透明背景图片（清晰但不可作公式/图形编辑）；建议 Microsoft Word 打开，WPS 等对 altChunk 兼容有限；打印级保真请用 PDF 导出。
- **轻量代码高亮**：内置 Java、C、C++、Python、Rust、JavaScript、HTML、CSS、Markdown 9 种语言，打包进主程序，首屏零闪烁；其余语言通过 exe 同级 `langs/` 按需加载，按需放入语法文件，不占打包体积。
- **轻量桌面应用**：`.exe` 体积小、启动快，原生支持文件关联（双击 `.md` 打开）。
- **主题**：跟随系统 / 深色 / 浅色，自动记忆到本地存储与 Tauri 配置文件。
- **设置窗口**：独立界面，按面板动态加载，修改即时写入 `config.json`。
  - **外观**：主题三选一、渲染模式（双栏/预览/源码）、设置窗口大小（相对主窗口百分比，拖动实时预览）。
  - **图床**：插入图片行为（本地/云端）；本地支持固定位置/相同目录/子目录；云端集成 [PicNexus](https://github.com/littlecode/PicNexus) CLI。
  - **快捷键**：表格化管理所有动作，支持编辑、重置、解绑、录制多段序列（如 `Ctrl+K Ctrl+S`）及冲突检测。

## 技术栈

### 前端

- **构建**：[Vite](https://vitejs.dev/)
- **语言**：原生 JavaScript（ES Modules）
- **编辑器**：[Monaco Editor](https://microsoft.github.io/monaco-editor/)
- **Markdown 解析**：[Marked](https://marked.js.org/)、`marked-katex-extension`、`marked-alert`、`marked-footnote`、`marked-gfm-heading-id`
- **图表/公式**：[Mermaid](https://mermaid.js.org/)、[KaTeX](https://katex.org/)
- **代码高亮**：[Shiki](https://shiki.style/)（TextMate 语法，深浅双主题）
- **安全过滤**：[DOMPurify](https://github.com/cure53/DOMPurify)（防 XSS）
- **UI 样式**：原生 CSS 变量（深/浅主题无缝切换）

### 后端与打包

- **桌面框架**：[Tauri v2](https://tauri.app/)
- **后端语言**：[Rust](https://www.rust-lang.org/)
- **系统交互**：Tauri IPC 实现原生文件读写、系统对话框、窗口主题控制、窗口关闭拦截、额外语言语法文件按需读取。

## 项目结构

```text
markdown-looker/
├── .github/
│   └── workflows/
│       └── build-desktop.yml     # macOS/Linux 云端构建（Ad-hoc 签名 Universal dmg / AppImage）
├── src/                          # 前端源码
│   ├── core/
│   │   ├── scroll-sync.js        # 双向滚动同步核心算法
│   │   ├── source-lines.js       # Markdown 块级行号锚点提取
│   │   ├── sanitize.js           # HTML 安全过滤
│   │   ├── debounce.js           # 性能防抖
│   │   ├── eventBus.js           # 事件总线
│   │   └── shiki-highlighter.js  # Shiki 高亮器（内置语言 + 额外语言按需加载）
│   ├── settings/                 # 设置窗口面板（动态 import）
│   │   ├── appearance.js         # 外观：主题/渲染模式/设置窗口大小
│   │   ├── imagehost.js          # 图床：本地保存/PicNexus
│   │   └── shortcuts.js          # 快捷键
│   ├── toolbar.js                # Markdown 工具栏逻辑
│   ├── toolbar-icons.js          # 工具栏图标
│   ├── word-export.js            # Word 导出核心（浅色样式固化/公式转 OMML/Mermaid 透明 PNG/docx 打包）
│   ├── settings.js               # 设置窗口入口：导航 + 面板挂载
│   ├── main.js                   # 应用入口，串联 Monaco 与 Markdown 渲染
│   └── style.css                 # 全局 UI 与 Markdown 渲染样式
├── src-tauri/                    # Tauri（Rust）后端
│   ├── src/
│   │   ├── lib.rs                # 入口与命令注册
│   │   └── grammar.rs            # 从 exe 同级 langs/ 读取语法文件
│   ├── capabilities/
│   │   └── default.json          # 窗口权限（关闭、主题等）
│   ├── Cargo.toml                # Rust 依赖
│   ├── tauri.conf.json           # Tauri 基础配置（Windows 裸 exe）
│   ├── tauri.macos.conf.json     # macOS 覆盖（bundle + Ad-hoc 签名 + 文件关联）
│   └── tauri.linux.conf.json     # Linux 覆盖（bundle + AppImage）
├── scripts/
│   └── sync-version.mjs          # 版本号同步脚本
├── index.html                    # 主页面骨架
├── settings.html                 # 设置窗口骨架
├── package.json                  # 前端依赖与脚本
├── vite.config.js                # Vite 配置
├── build.bat                     # Windows 本地一键编译（裸 exe）
└── build-desktop.bat             # macOS/Linux：触发云端构建并上传产物到 Release
```

启用额外语言高亮时，在 exe 同级创建 `langs/`：

```text
markdown-looker.exe
langs/
  go.tmLanguage.json
  ruby.tmLanguage.json
  bash.tmLanguage.json
  ...
```

## 开发与构建

### 环境准备

安装 [Node.js](https://nodejs.org/)（推荐 v24+）、[Rust](https://www.rust-lang.org/tools/install)（rustup）、[Tauri CLI](https://tauri.app/v1/guides/getting-started/prerequisites)。

### 安装依赖

```bash
npm install
```

### 本地开发

```bash
# 纯前端浏览器预览（推荐调试 UI 和同步逻辑）
npm run dev

# Tauri 桌面端热更新开发
npm run tauri dev
```

### 生产构建

- **Windows**：双击 `build.bat`，本地执行 `tauri build` 并复制裸 exe 到 `D:\software\markdown looker`。需全局安装 Tauri CLI（`cargo install tauri-cli` 或 `npm i -g @tauri-apps/cli`），因为 `build.bat` 调用 `tauri build` 而非 `npm run tauri build`。
- **macOS / Linux**：双击 `build-desktop.bat`，选择平台并输入发行版标签，触发 GitHub Actions `build-desktop.yml` 云端构建；完成后自动上传产物（macOS 为 **Ad-hoc 签名 Universal `.dmg`**，Linux 为 **AppImage**）到对应 GitHub Release。Tauri 无法在 Windows 交叉编译 macOS，Linux 也需 WebKitGTK 工具链，因此走云端。

基础 `src-tauri/tauri.conf.json` 中 `bundle.active` 为 `false`，Windows 构建产物为裸 exe，不需要 WiX/NSIS。macOS 由 `tauri.macos.conf.json` 覆盖为 `bundle.active: true`，产出 `.app` 与 `.dmg`；Linux 由 `tauri.linux.conf.json` 覆盖为 `bundle.active: true`（targets: `appimage`）。

产物路径：

```text
src-tauri/target/release/markdown-looker.exe          # Windows（本地 build.bat）
src-tauri/target/universal-apple-darwin/release/bundle/dmg/*.dmg   # macOS（云端 CI）
src-tauri/target/release/bundle/appimage/*.AppImage   # Linux（云端 CI）
```

`Cargo.toml` 的 crate 名决定 exe 文件名，不能含空格，因此产物为 `markdown-looker.exe`（连字符）；需要带空格名字时，复制到目标目录时改名。

### 一键构建（Windows）

`build.bat` 流程：

1. 结束可能占用 `markdown-looker.exe` 的残留进程；
2. 执行 `tauri build`（全局 Tauri CLI，非 `npm run tauri build`）；
3. 编译成功后复制 `src-tauri\target\release\markdown-looker.exe` 到 `D:\software\markdown looker\markdown-looker.exe`（目标目录不存在自动创建）。

前置：全局安装 Tauri CLI（`cargo install tauri-cli` 或 `npm i -g @tauri-apps/cli`）。修改投放位置改 `build.bat` 的 `DEST_DIR`。

## macOS / Linux 构建（GitHub Actions）

Tauri 无法在 Windows 交叉编译 macOS，Linux 也需 WebKitGTK 等系统依赖，两个平台均通过 GitHub Actions 云端构建：macOS 产出 **Ad-hoc 签名 Universal `.dmg`**（兼容 Apple Silicon 与 Intel），Linux 产出 **AppImage**（免安装单文件，绝大多数发行版可直接运行）。

### 两个构建入口

| 入口 | 平台 | 行为 |
|:---|:---|:---|
| `build.bat` | Windows | 本地 `tauri build` → 复制裸 exe 到 `D:\software\markdown looker` |
| `build-desktop.bat` | macOS / Linux | 选择平台 + 输入发行版标签 → 触发 GitHub Actions → 产物自动上传到对应 Release |

### 平台配置：tauri.macos.conf.json

`src-tauri/tauri.macos.conf.json` 是 Tauri v2 平台特定配置，macOS 构建时自动与基础 `tauri.conf.json` 合并，无需 `--config`。覆盖三件事：

- `bundle.active: true`、`targets: ["app", "dmg"]`：基础配置为 Windows 裸 exe 设为 `false`，macOS 重新启用打包。
- `bundle.macOS.signingIdentity: "-"`：Ad-hoc 签名。
- `bundle.fileAssociations`：macOS 双击 `.md` / `.markdown` / `.mdx` / `.txt` 用本应用打开。

### 签名策略：Ad-hoc（免费，无 Apple Developer 账号）

本项目不购买 Apple Developer Program（99 美元/年），使用 **Ad-hoc 签名**（`signingIdentity: "-"`）。不依赖付费证书，也**没有 Apple 公证**，但让 `.app` 拥有合法 bundle 级代码密封，避免 Apple Silicon 上被 Gatekeeper 误判为「已损坏」。

首次打开仍可能提示「无法验证开发者」，但**不会出现「已损坏」**，按下方方案放行即可，门槛低于无签名包。

### 构建流程

1. 推送代码到 GitHub，并用 `upload.py` 创建发行版。
2. 双击 `build-desktop.bat`，脚本会：
   - 选择构建平台（macOS / Linux / 两者）；
   - 输入目标发行版标签（如 `v2.2.0`），校验发行版已存在；
   - 通过 `gh` 触发 `build-desktop.yml`（传入平台参数）；
   - 等待构建完成并下载产物，用 `gh release upload` 上传到对应发行版（已有同名资产先确认是否覆盖）。
3. 也可手动在仓库 **Actions → Build Desktop → Run workflow** 选择平台触发，再到 Actions 页面下载 artifact。

前置：安装 [GitHub CLI](https://cli.github.com/) 并执行 `gh auth login`。

> Linux 首次运行 AppImage 若提示缺少 FUSE，执行 `sudo apt install libfuse2`，或改用 `./xxx.AppImage --appimage-extract-and-run` 直接运行。

### 为什么 CI 要验证签名

Tauri 在 `signingIdentity` 缺失时会静默跳过 codesign，产出的 `.app` 无 bundle 级密封，在 Apple Silicon 上会被 Gatekeeper 直接报「已损坏」，`xattr` 也无法恢复。`build-desktop.yml` 显式执行 `codesign --verify --strict`，签名不合法时 CI 立即失败，不发出坏包。

### macOS 首次打开被拦截的解决方案

Ad-hoc 签名已消除「已损坏」。若仍提示「无法验证开发者」，任选一种：

**方式一：右键打开（最简单）**

1. Finder 中右键点击 `Markdown Looker.app` → 打开。
2. 弹窗再点「打开」。
3. 之后可正常双击启动。

**方式二：系统设置放行**

1. 双击应用 → 弹窗点「完成」。
2. **系统设置 → 隐私与安全性** → 底部被拦截提示 → 点「仍要打开」。
3. 输入密码确认。

**方式三：终端去除隔离属性（备用）**

```bash
xattr -cr /Applications/Markdown\ Looker.app
```

仅在个别系统版本仍拦截时使用；Ad-hoc 签名正常时不需要。提示「已损坏」但 App 实际完好时也可用此命令修复。

**方式四：临时关闭 Gatekeeper（不推荐）**

```bash
sudo spctl --master-disable
```

全局关闭应用来源检查，降低系统安全性，仅在清楚后果时使用。

## 代码高亮与额外语言

代码块高亮基于 [Shiki](https://shiki.style/)，采用 **内置核心 + 按需扩展**：

- **内置语言**：Java、C、C++、Python、Rust、JavaScript、HTML、CSS、Markdown，构建时静态导入，开箱即用。
- **其他语言**：在 exe 同级 `langs/` 放置对应 TextMate 语法文件（`.tmLanguage.json`）。存在则自动加载高亮；缺失、损坏或格式错误时静默回退纯文本，不报错、不崩溃。

### 一、语法文件来源

官方来源：[shikijs/textmate-grammars-themes](https://github.com/shikijs/textmate-grammars-themes)，也可从 npm 包 `tm-grammars` 获取，内容一致。

#### 方式一：npm 包（推荐）

```bash
npm install tm-grammars --no-save
```

安装后在 `node_modules/tm-grammars/grammars/` 找到所有语言 `.json`，如 `go.json`、`ruby.json`、`shellscript.json`、`yaml.json`。`--no-save` 表示临时下载，不写入 `package.json`，仅用于手动提取。

#### 方式二：GitHub 直接下载

实际路径：

```text
https://github.com/shikijs/textmate-grammars-themes/tree/main/packages/tm-grammars/grammars
```

Go 示例 Raw：

```text
https://raw.githubusercontent.com/shikijs/textmate-grammars-themes/main/packages/tm-grammars/grammars/go.json
```

打开 Raw 页面后右键「另存为」。

#### 方式三：VS Code 源码提取

`tm-grammars` 语法多源自 VS Code，也可从 `microsoft/vscode` 对应语言扩展的 `syntaxes/` 获取原始 `.tmLanguage.json`，格式完全兼容。

### 二、放置与命名

放入 **exe 同级 `langs/` 文件夹**，重命名为 `<语言标记>.tmLanguage.json`；`<语言标记>` 必须与 Markdown 代码块中 ` ``` ` 后的语言名一致。

| Markdown 写法 | 源文件名 | 放入 `langs/` 后重命名 |
|:---|:---|:---|
| ` ```go ` | `go.json` | `go.tmLanguage.json` |
| ` ```ruby ` | `ruby.json` | `ruby.tmLanguage.json` |
| ` ```bash ` | `shellscript.json` | `bash.tmLanguage.json` |
| ` ```json ` | `json.json` | `json.tmLanguage.json` |
| ` ```yaml ` | `yaml.json` | `yaml.tmLanguage.json` |

注意：`bash` 在 `tm-grammars` 中原始文件名为 `shellscript.json`，需特别留意重命名。

### 三、常见别名

Shiki 高亮器内置别名映射，以下写法可直接识别，无需重复放置语法文件：

| Markdown 写法 | 实际加载语言 |
|:---|:---|
| `js` | `javascript` |
| `py` | `python` |
| `md` | `markdown` |
| `c++` / `cxx` | `cpp` |
| `h` | `c` |
| `hpp` | `cpp` |
| `sh` / `shell` | `bash` |
| `htm` | `html` |

### 四、行为说明

| 场景 | 行为 |
|:---|:---|
| 内置 9 种语言 | 首帧高亮，零闪烁 |
| 额外语言，`langs/` 存在对应文件 | 首帧纯文本，文件读取完成后替换为高亮 |
| 额外语言，`langs/` 缺失文件 | 永久纯文本，不报错 |
| 额外语言，JSON 损坏或格式不合法 | 永久纯文本，控制台输出警告 |
| 浏览器环境（`npm run dev`） | 仅内置 9 种语言高亮，额外语言全部回退纯文本 |
| 深浅主题切换 | 不重新高亮，仅通过 CSS 变量切换颜色 |

## 致谢

- [Nir-Bhay/markups](https://github.com/Nir-Bhay/markups)：滚动同步解决方案。
- [Shiki](https://shiki.style/) 与 [textmate-grammars-themes](https://github.com/shikijs/textmate-grammars-themes)：语法与主题资源。
- PDF 导出基于 [jsPDF](https://github.com/parallax/jsPDF)（MIT）与 [modern-screenshot](https://github.com/qq15725/modern-screenshot)（MIT）：modern-screenshot 逐页截图，jsPDF 按页面尺寸/边距组装 PDF。
- Word 导出基于 [html-docx-js-typescript](https://github.com/caiyexiang/html-docx-js-typescript)（MIT，打包逻辑已内联改写进 `src/word-export.js`）、[modern-screenshot](https://github.com/qq15725/modern-screenshot)（MIT）与 [docx](https://github.com/dolanmiu/docx)（MIT）：modern-screenshot 负责 Mermaid 透明 PNG 截图，docx 的 `latexToMath` 将 KaTeX 原始 TeX 解析为 Word 原生 OMML，打包层按 MIME 规范组装 altChunk `.docx`。

## License

MIT License