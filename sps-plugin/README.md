# GhostPen 接入 SPS 工作台

插件 ID 为 `ghostpen`，版本随根目录 `package.json`，使用 SPS 协议 v1 和 `appearance/1`。GhostPen 自己维护绘图界面，宿主负责加载、切换、关闭、授权和写文件。插件与独立桌面共用 [App](../src/App.tsx)、[画布会话](../src/session.ts) 和[编辑操作](../src/cli/batch.ts)。每个工作台实例各有一份内存中的图稿。

## 交给宿主的文件

在本仓库根目录运行 `npm ci`、`npm run build:plugin` 和 `npm run test:plugin`。产物写入 `sps-plugin/dist/`。

| 文件 | 用途 |
| --- | --- |
| `ghostpen-0.5.0.tar.gz` | 交给 SPS 的插件包。SPS 可从本地包导入。安装、启用由宿主控制 |
| `catalog.json` | 仅含 GhostPen 的目录条目、版本、大小及 SHA-256。维护多插件目录时合并该条目，保留其他插件 |
| `sps.json` | 包内清单，列出协议、权限、操作、输入及示例。由 [manifest.ts](manifest.ts) 从共享编辑能力表生成 |
| `index.html` | 包内工作台页面，等待来自父窗口的 `sps/1` 握手和专属 MessagePort |
| `GhostPen.html` | 另行生成的单文件编辑器，无宿主连接，可在浏览器直接打开 |

交付包只请求 `input` 和 `output`。它不请求 `compute`，不启动本地 CLI、Shell 或守护进程。协议 v1 校验包根的可执行 `run`，因此保留一个无功能的占位文件，未授权计算，工作台不会调用它。源码构建使用 Node 和 npm。图稿解析、Indigo、模板、字体、检查和导出都在页面内本地运行。插件不指定宿主安装路径、不更改 SPS 目录或启用状态。

工作台资源采用和当前 SPS 相同的策略，脚本、样式和绘图字体内嵌。页面不需要联网、动态执行代码或运行时编译 WebAssembly。构建时用 Binaryen 转换锁定版本的 Indigo，将静态数据压缩。构建会校验 `v1.js` 摘要和 16 MiB 单页限制。升级 SDK 或 Indigo 时要重跑沙箱和分子解析对照测试。

## Agent 按需调用

先通过 `plugin_discover` 查插件，再查某个分组。查目录时无需创建画布或打开用户文件。

```json
{"plugin":"ghostpen"}
```

```json
{"plugin":"ghostpen","operation":"arrow"}
```

操作目录含 10 个常用入口和 16 个细分编辑组。分组定义与独立 CLI 的 49 项编辑操作共用。查询一个分组只读取该组的字段和示例。

| 入口 | 行为 |
| --- | --- |
| `new`、`open` | 切换工程。SPS 先处理运行中的操作和未保存修改。新建可从空白、`smiles`、`template` 或一批 `ops` 开始。打开只收一份不超过 64 MiB 的文件 |
| `inspect`、`select` | 默认查看选区。可按 atom、bond、arrow、caption、shape 查询，按需筛选原子。每页 1 到 100 条，后续页带相同的 `resultId` 和 `offset`。选择使用本次查询到的临时 `ids` |
| `apply`、`history` | 一批操作先在草稿中执行并回读检查，再一次提交。传 `direction` 为 `undo` 或 `redo` 可撤销或重做 |
| `preview`、`check` | 预览显示在本机画布中，可设 `labels` 为 `none`。版面检查用 `visual: true`，可附 `widthMm`、`heightMm`、`dpi`。结构和版面检查都不能证明机理正确 |
| `save`、`export` | 保存原稿或导出 svg、png、cdx、cdxml。Agent 仅在明确委托时附上顶层 `output`。宿主确认保存当前版本后才清除未保存标记。导出不会清除该标记 |

单项操作的分组有 `atom`、`bond`、`molecule`、`ring`、`electron`、`arrow`、`text`、`condition`、`selection`、`template`、`group`、`style`、`layout`、`structure`、`scheme` 和 `step`。例如，用户选中了工作台里的一支箭头，先执行这条 `plugin_call`。

```json
{"plugin":"ghostpen","operation":"inspect","params":{"kind":"selected"}}
```

确认选中了一个目标，采用返回的实际 `version` 或 `resultId`。假设当前版本是 7，接着调用下面的操作。

```json
{"plugin":"ghostpen","operation":"arrow","params":{"base":7,"op":"arrow.reverse","arrow":"selected"}}
```

单项和批量修改、选择、撤销或重做均需 `base`。更改选区或图稿会更新版本，返回 `stale` 时先重新查询。翻页、外观、缩放和平移不改动图稿。批内可用 `as` 让后续操作引用新对象。坐标以键长为单位，y 轴向上。版本与文件 CLI 的 `revision` 不能互换。

打开与导出时，文件参数放在调用顶层。宿主负责把委托的相对路径转换成本机文件，把插件返回的 Blob 写入项目，必要时提示覆盖冲突。

```json
{"plugin":"ghostpen","operation":"open","files":["草稿.ghostpen"],"params":{}}
```

```json
{"plugin":"ghostpen","operation":"export","output":"插图.png","params":{"format":"png","widthMm":83,"dpi":300}}
```

**信息边界**　查询回执只含本轮匹配数、页码、临时 ID、顺序和是否选中等字段。图稿中的原始 ID、文字、坐标、键表和图像不作为读取结果返回。预览只在本机显示。文件操作通过宿主委托。关闭工程会释放页面中的图稿和选区。插件没有后台进程需要另行清理。

## 本地验收

- `npm run test:plugin` 核对 tar 成员、权限、目录大小、摘要、SDK、清单和操作覆盖。设置 `SPS_REPO` 后还会比对该目录中的 SDK，并调用本地 Agent 合约和回执过滤函数。
- `npm run test:browser` 使用本机 Chrome 和合成图稿，模拟 SPS 的受限 iframe，测试手绘选区、Agent 修改、撤销、版本冲突、取消、文件往返、明暗主题和离线网页。设 `GHOSTPEN_EXE` 指向待测 CLI 的绝对路径，用其生成示例。可通过 `GHOSTPEN_BROWSER` 指定 Playwright 浏览器通道。
- `SPS_REPO` 指向本机 Specelys 源码根目录时，`npm run test:desk` 直接构建该目录的 `web/src/desk.ts`，在独立 Chrome 上下文中替换注册表和保存接口，检查发现、挂载、未保存保护和释放。全程不涉及日常 SPS 服务、账户或模型。
- `npm run test:chemistry -- PATH_TO_GHOSTPEN` 以原版 Indigo WASM 为参照，逐一比较合成 SMILES、V2000 和 V3000 的原子、键、立体信息与坐标。

所有测试均可在合成材料上执行。测试通过不代表用户的 SPS 已启用插件，也不代表真实模型已自动选中它。
