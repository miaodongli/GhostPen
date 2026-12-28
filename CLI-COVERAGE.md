# GhostPen 0.5.0 · 文件命令和批操作

以下是跨平台文件 CLI。独立版无参数时显示帮助。桌面版无参数时打开窗口。Linux 桌面版的 `--diagnose` 可检查 WSLg。文件命令无法访问窗口、当前选区或系统剪贴板。编辑前请保存需要保留的更改。原稿与导出文件的使用方法见 [CLI 手册](CLI.md)。工作台插件复用批操作，操作当前画布时见 [SPS 指南](sps-plugin/README.md)。

## 七个常用入口

`ghostpen help --json` 列出 `new`、`import`、`inspect`、`apply`、`preview`、`check`、`export`。用 `ghostpen help apply` 获取单个命令的参数和示例。执行批操作时按分组查说明，例如先查 `ghostpen schema arrow`，再查 `ghostpen schema arrow.reverse`。

## 全部 16 个命令

| 入口 | 命令 | 输入、影响和验证 |
| --- | --- | --- |
| 说明与模板 | `version`、`help`、`schema`、`template list`、`example` | 查询版本、命令、公开操作示例和内置模板 |
| 新建和导入 | `new`、`draw`、`import` | 用 JSON 操作、SMILES、模板或外部文件生成新原稿 |
| 批改和快捷编辑 | `apply`、`clean`、`group replace`、`arrow edit` | 绑定原稿版本，支持试改。传新路径另存，原地更新会保留上个版本 |
| 查询与核验 | `inspect`、`check` | 读取已保存原稿，检查几何、化学及可选的最终视觉效果 |
| 预览与导出 | `preview`、`export` | 预览支持 SVG、PNG，正式导出另支持 CDX、CDXML |

`draw` 与 `new` 共用新建逻辑。`clean`、`group replace` 和 `arrow edit` 是单项编辑的快捷入口。通过 `apply` 可以一次完成多项编辑。传入从 `inspect` 获取的版本号，先用 `--dry-run` 核对差异，再按需另存或更新原稿。

## 49 种批操作

`ghostpen schema arrow.reverse` 返回单项说明、示例和字段列表。`ghostpen help --full --json` 返回整个接口的说明，含参数类型、文件格式和读写影响。`protocol` 和 `capabilities.schemaVersion` 均为 1。复杂的化学和几何约束在实际执行时检查。

| 操作组 | 已注册并通过合成批次的操作 |
| --- | --- |
| 新建、模板和加环 | `molecule.add`、`template.insert`、`ring.add` |
| 原子和键 | `atom.add`、`atom.set`、`atom.delete`、`atom.mark`、`bond.add`、`bond.draw`、`bond.set`、`bond.delete`、`bond.length`、`bond.reverse`、`bond.rotate` |
| 电子标记 | `electron.add`、`electron.move`、`electron.remove` |
| 箭头、曲线和锚点 | `arrow.create`、`arrow.delete`、`arrow.reverse`、`arrow.detach`、`arrow.style`、`arrow.setRoute`、`arrow.setAnchor`、`arrow.setHead`、`arrow.setBend`、`arrow.setTangents`、`arrow.editNode`、`arrow.setPath` |
| 文字和条件 | `text.add`、`text.set`、`text.delete`、`condition.add` |
| 选区、基团和清理 | `selection.move`、`selection.delete`、`selection.erase`、`selection.duplicate`、`group.replace`、`group.expand`、`group.unlink`、`scheme.clean`、`structure.clean` |
| 样式和版面 | `style.set`、`layout.transform` |
| 反应步骤 | `step.define`、`step.derive`、`step.attach`、`step.replay`、`step.sync` |

- `selection.*` 使用原稿中的对象 ID。`selection.duplicate` 为副本分配新 ID 并重建内部引用。`selection.erase` 会像桌面橡皮一样修剪隐式末端碳，限定删除范围时用 `selection.delete`。
- 反转手绘箭头并保留挂接用 `arrow.reverse`。改变箭头类型可能清除挂接。`arrow.detach` 显式解除挂接。
- `atom.mark` 移动或擦除孤对时保留其他孤对的身份，并重排已挂接箭头。`bond.rotate` 用于定长旋转末端原子，内层原子、环键和会破坏立体构型的操作会被拒绝。

## 本地复验

在仓库根目录运行以下检查。Python 脚本用合成图稿，默认调用已安装的程序，也可传入待测程序的绝对路径。Windows 使用本机 Python，并将命令中的 `python3` 改为 `python -X utf8`。仅进程采样脚本依赖 Linux 的 `/proc`。

~~~sh
ghostpen --version
python3 scripts/cli-capabilities-smoke.py
python3 scripts/cli-smoke.py
python3 scripts/cli-publication-smoke.py
python3 scripts/cli-footprint.py  # 仅 Linux，选测
~~~

| 脚本 | 检查范围 |
| --- | --- |
| `cli-capabilities-smoke.py` | 核对目录、分组、单项和全量清单，禁用工作目录创建时复验静态查询，执行所有命令和批操作 |
| `cli-smoke.py` | 试改、并发写入、重试、备份、导出以及 CDX 和 CDXML 的本地回读 |
| `cli-publication-smoke.py` | 83 mm SVG、300 和 600 dpi PNG、过期版本、画幅超限与文字遮挡 |
| `cli-footprint.py` | 仅 Linux。静态查询五次耗时中位数及输出字节数，新建与严格导出的耗时、进程树 RSS、正常退出和取消后的资源清理。共享页会重复计入 RSS |

下面两项在 Windows 和 Ubuntu 都可运行，参数为目标可执行文件的路径。第一项清空外部程序搜索路径，在没有显示会话的环境下验证文件读写、字体和图像导出。第二项用桌面原版 Indigo WASM 对照立体标记、坐标、同位素和两版 MOL 导入。

~~~sh
node scripts/portable-smoke.mjs PATH_TO_GHOSTPEN
npm run test:chemistry -- PATH_TO_GHOSTPEN
~~~

这些检查覆盖代表性输入，不能穷举参数组合或证明反应机理正确。交换文件还需用目标软件核验。
