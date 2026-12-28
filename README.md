# GhostPen

GhostPen 0.5.0 用于在本地绘制化学结构和有机反应机理。界面、机理库、命令帮助和常用报错使用简体中文。命令、JSON 字段、化学符号、用户图稿里的文字和文件标识保持原样。

## 从哪里开始

| 使用场景 | 打开方式 | 图稿在哪里 |
| --- | --- | --- |
| Windows 桌面 | 将便携包完整解压，双击 `ghostpen.exe`，保留相邻的 `WebView2Loader.dll`。使用 Windows WebView2 运行时 | 本机选择的文件。机理库使用应用数据目录中的 SQLite |
| 单文件编辑器 | 用现代浏览器打开 `GhostPen.html`，无需启动服务器 | 浏览器内存。保存时选文件或确认浏览器下载成功 |
| SPS 工作台 | 把 `ghostpen-0.5.0.tar.gz` 交给 SPS，由宿主导入、启用和管理工程 | 每个工作台实例一份画布，手动编辑与 Agent 共享选区、历史和未保存的修改 |
| 独立命令行 | Windows 在解压目录运行 `.\cli\ghostpen.exe help`，其他系统使用对应平台的 `ghostpen help` | 只处理指定的本机文件，读取已保存的版本 |
| Ubuntu 桌面 | 安装对应的 `ghost-pen` Debian 包后运行 `ghostpen`。传子命令可使用文件 CLI | 本机文件。桌面窗口使用系统 GTK 和 WebKitGTK |

**Windows、单文件网页、SPS 插件和独立 CLI 都不需要 WSL 或 Linux。** SPS 自身支持哪些系统由宿主决定。单文件网页可以脱离 SPS 单独打开。插件内的 `index.html` 要等宿主建立消息通道，请勿把它当作单文件版。

桌面和网页共用 React 编辑器、SVG 绘图层与本地机理库种子。浏览器里的“指令绘图”支持 SMILES 和 JSON 操作数组，可用“导出”预览或输出 PNG。桌面版可用 CLI 按指定物理尺寸导出 PNG。各端都建议先保存可编辑的 `.ghostpen` 原稿。

## 命令行与 Agent

命令行从七个常用入口开始。要改一个箭头，可以依次查 `ghostpen help apply`、`ghostpen schema arrow` 和 `ghostpen schema arrow.reverse`。知道名字时直接查最后一项。需生成完整索引时用 `ghostpen help --full --json`。

下列命令在新目录中从内置示例生成一张 Darzens 机理图。在 Windows PowerShell 7 中，可把每个 `ghostpen` 换成解压目录内的 `.\cli\ghostpen.exe`。命令行的输入、输出均使用 UTF-8。

```sh
ghostpen help --json
ghostpen example darzens --json > build.json
ghostpen new --ops build.json --out reaction.ghostpen
ghostpen inspect reaction.ghostpen --step 2 --element C --neighbor O --bond-order 2
ghostpen preview reaction.ghostpen --labels none --width-mm 83 --dpi 300 --out proof.png
ghostpen check reaction.ghostpen --visual --strict --width-mm 83 --dpi 300
ghostpen export reaction.ghostpen --visual --strict --width-mm 83 --dpi 300 --out figure.png
```

编辑已有文件先用 `inspect` 取 `revision`，再用同一个 `base` 试改和提交。原位修改会保留一份 `.ghostpen.bak`。单独启动的 CLI 看不到桌面和工作台未保存的选区。需要修改工作台选区时，通过 [SPS 插件协议](sps-plugin/README.md) 操作当前工程。

- [CLI 手册](CLI.md) 包括版本冲突、步骤联动、孤对显示和期刊出图流程。
- [命令与批操作清单](CLI-COVERAGE.md) 列出全部 16 个命令和 49 种批操作。
- [GhostPen Skill](skills/ghostpen/SKILL.md) 供 Agent 按需读取。安装桌面版不会自动注册技能。

## 手动画图

- **文字与原子**　按 T，点击空白处输入 P、Cl、Me、Ph 或 CO2Et，按 Ctrl+Enter 应用。点击已有原子可替换。元素会显示隐式氢，勾选“保留为文字”可作标注。选中文字后可设上下标。选中直箭头可在上方或下方添加条件。
- **化学键与环**　点击自动延伸，拖动超过 4 个屏幕像素决定方向。短笔画伸至一个键长，长笔画保留长度。拖到另一原子可连接或闭环。选择环工具后点击放置。用相同楔形键工具再点一次可互换宽窄端。
- **选择与旋转**　拖动结构可整体移动，按 Alt 拖动可单独移动原子。空白处框选，Shift 扩展选区。拖动末端原子外侧的圆柄可保持键长旋转，Esc 取消。环键和内部原子没有旋转柄。无法保留立体信息的旋转会被拒绝。
- **电荷与孤对**　点击原子或标签自动放置，拖动指定位置。Alt 将方向吸附到 15° 的倍数。用橡皮擦移除标记。单电子只是与原子关联的绘图点，不改变隐式氢或自由基状态。
- **孤对电子显示**　CLI 新图默认只显示箭头用到的孤对。旧图缺少设置时按原图显示。可切换到隐藏或路易斯估算。切换显示会保留原始电子、箭头锚点与手调位置。负号靠近所属原子，箭尾与孤对之间留白。
- **电子箭头**　拖动画手绘弧线、鱼钩或双头曲线。也可先点原子、化学键、孤对或单电子，再点目标原子或键。按 Alt 可自由放置端点，Esc 取消。点击橙色端点重新指定失效锚点。直箭头在水平或竖直 7° 以内自动对齐，Alt 取消吸附。
- **曲线微调**　选择手绘线后拖动节点，拖动线段插入节点，Shift 单击内部节点移除。“编辑切线”显示控制柄。Alt 拖动箭身可单独移动并脱离原锚点。圆弧可拖中间控制点或选择“调整端点方向”。自动平滑保留后续手动微调。
- **网格与整理**　化学网格按标准键长和 120° 转角排列，方形网格按半个键长排列。原子优先吸附，Alt 自由放置。网格不参与导出。Ctrl+Shift+K 会整理全图，包括有选区时，随后适应画布。Ctrl+Z 一并恢复图稿与视图。整理菜单中的“整理选区”仅处理完整选中结构及所选旧手绘箭头。“保留原朝向”保留方向和比例。整理后请复核拥挤处和立体信息。
- **机理库**　搜索并插入羟醛缩合、Darzens 缩合、SN1、SN2 的副本。双击 R 基更换关联位置，选择“展开此基团”可编辑内部原子。两种缩合反应允许调整羰基两侧取代基，其中一侧换成 H 可表示醛。取代反应支持 LG 和 Nu。使用自定义基团时保留面板，选择一块仅通过一根单键连接其余结构的连续显式原子。

## 文件兼容性

图稿可以读取旧版 v1。普通图稿使用 v2，手绘机理、绘图电子点等使用 v3，包含步骤依赖的图稿使用 v4。需要与旧安装版协作时另存副本。

SVG 适合插图，PNG 可按指定毫米宽度与 dpi 导出。各平台 CLI 使用同一套内置拉丁、化学符号及中文常用字形。超出子集的文字、指定其他字体时会查本机字体。浏览器与原生渲染器的字形边缘、文字度量可能略有差别，请在最终导出的环境中审图。

CDX 和 CDXML 可用于 ChemDraw 交换。普通圆弧可保留部分原生关联，手绘和精调箭头可能变为贝塞尔曲线，单电子变为独立圆点。隐藏孤对、基团联动和跨步对应可能丢失。远离原子的单电荷会调整到可关联范围并记录原位置。未被移动的标记在 GhostPen 回读时恢复原位，外部编辑器移动后的标记优先保留新位置。始终保留原稿。本地回读和外部 ChemDraw 验证是两项独立检查。

## 从源码构建

在目标系统使用原生 Node.js 24、npm 和本机工具链，分别安装各系统的 `node_modules`。桌面与 CLI 构建还需要稳定版 Rust、Cargo 和 C 编译器。浏览器与插件包的构建只需要 Node 工具链。首次构建会用 Binaryen 转换锁定的 Indigo 模块，耗时数分钟。结果按输入内容缓存在 `node_modules/.cache/ghostpen/`。

```sh
npm ci
npm test
npm run build
npm run build:plugin
npm run test:plugin
npm run build:cli
```

- 独立 CLI 在 `src-tauri/target/release/ghostpen`，Windows 带 `.exe`。保存一份到单独的目录再构建桌面版，Cargo 默认会复用相同的可执行文件路径。启动静态帮助只读内置目录。文件工作在本进程的 QuickJS 与 resvg 里完成，运行时不寻找 Node、Bash、浏览器或虚拟显示器。
- 浏览器版、插件归档及目录在 `sps-plugin/dist/`。测试和对接细节见[工作台说明](sps-plugin/README.md)。
- 桌面开发使用 `npm run tauri dev`。Windows 使用 MSVC C++ 构建工具和 WebView2，安装器目标为 `npm run tauri build -- --bundles nsis`。macOS 使用本机工具链和 `--bundles dmg`。配置了[手动构建工作流](.github/workflows/desktop.yml)，本地可用的平台见当次验收记录。
- 仅构建 Ubuntu 桌面包时需要本机开发库。可用 `sudo apt-get install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`，然后运行 `npm run tauri build -- --bundles deb`。若 WSLg 窗口不可见，先在桌面安装版运行 `ghostpen --diagnose`，保存诊断和窗口内容。程序不会自动重启 WSL。

## 许可

GhostPen 自有代码和文档采用 [Apache License 2.0](LICENSE)。再分发时请附上许可全文，保留适用的版权和署名声明，并在改动过的文件中标明修改。第三方代码和字体保留各自的许可，详见 [NOTICE](NOTICE)。

| 组件 | 许可与来源 |
| --- | --- |
| [Octet Draw 绘图引擎](src/octet/) | [Apache-2.0](licenses/Apache-2.0.txt)。沿用上游署名，GhostPen 改过的文件在开头有说明 |
| [Specelys SDK v1](sps-plugin/v1.js)、Indigo、ReShiki 相关代码 | [Apache-2.0](licenses/Apache-2.0.txt) |
| OPSIN 立体化学参考顺序 | [MIT，Daniel Lowe](licenses/OPSIN.txt) |
| 字体 | [DejaVu](public/fonts/LICENSE-DejaVu.txt) 和 [GhostPen SC](public/fonts/LICENSE-GhostPenSC.txt) 各自的字体许可 |

## 绘图引擎

`src/octet` 来自 Octet Draw，固定版本可在[保留该提交的副本](https://github.com/EstravenX/Octet-Draw/tree/d5b9500fef97890bce0e5977b60a7e5f06162bb5)中查看。GhostPen 扩展对象标识、标签下标顺序、标记放置与锚点校验、楔形几何、自由曲线和端点切线。结构整理沿用 Octet 移植的 Indigo clean2d 并增加选区与立体检查。

`scripts/seed-mechanisms.ts` 生成内置模板 `templates/mechanisms.json`。中文常用字形从 Noto Sans CJK SC Regular 子集化并重命名，维护脚本为 `scripts/subset-ui-font.py`。
