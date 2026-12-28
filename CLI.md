# GhostPen Agent CLI

0.5.0 的文件命令可用独立 CLI 运行。在 Windows 便携包目录，将下文的 `ghostpen` 换成 `.\cli\ghostpen.exe`。Windows PowerShell 建议使用 7，并将 JSON 保存为 UTF-8。带中文的参数可用文件传入。Ubuntu 桌面包也提供 `ghostpen`，无参数时打开窗口，`--diagnose` 检查 WSLg。独立 CLI 无参数时显示帮助。

CLI 只处理本机保存的文件。先保存桌面修改，再用 `inspect` 读取对象和原稿版本。要与用户共同操作 **SPS 中未保存的画布**，使用[工作台插件](sps-plugin/README.md)。两者的对象引用、版本、保存方式不同。

文件命令内置 QuickJS、Indigo、SVG 绘图层、字体和 resvg。运行时无需 Linux、Node、浏览器、显示服务或联网。首次源码构建需要原生 Node、npm、Rust 和 C 编译器。详见 [README](README.md)。建议在新目录试用，给导出和副本使用新文件名。CLI 的同一份原稿应在相同字体和输出设置下审图。网页和桌面采用浏览器渲染，像素可能有细微区别。

## 按需查询

从 0.4.5 起，`ghostpen help --json` 只返回七个常用入口、版本号和查询方式。新建用 `new`，导入用 `import`，读图用 `inspect`，批改用 `apply`，预览用 `preview`，审图用 `check`，出图用 `export`。先保存桌面上的修改，再从 `inspect` 取对象 ID 和 `revision`。

例如要反转已有的手绘箭头，可以按下表查询。已知操作名就直接查最后一行。同一版本的目录可在当前任务内复用。

| 想知道什么 | 命令 | 返回内容 |
| --- | --- | --- |
| 怎样改已有图稿 | `ghostpen help --json` | 七个入口及用途 |
| 怎样安全试改 | `ghostpen help apply` 或 `ghostpen apply --help` | 参数、版本要求、批次示例和可用分组 |
| 有哪些操作分组 | `ghostpen schema` | `arrow`、`atom`、`step` 等分组名 |
| 箭头能做哪些调整 | `ghostpen schema arrow` | 该组的操作名 |
| 反转箭头要传什么 | `ghostpen schema arrow.reverse` | 仅此操作的说明、字段类型、约束和示例 |

`--version`、`help`、`schema`、`template list` 和 `example darzens` 直接读取构建时生成的内置说明和示例。它们不启动图形进程，也无需打开图稿。文件命令使用同一套绘图引擎，建议把相关编辑合并进一次 `--ops` 批次。

**脚本迁移**　原来从 `help --json` 或无参数 `schema` 读取 `operations`、`capabilities` 或所有命令参数的脚本，改用 `ghostpen help --full --json`。完整清单适用于接口核对或离线索引。旧快捷命令仍可执行，批次格式和图稿版本不变。详见[命令和操作清单](CLI-COVERAGE.md)。

## 从零画一张机理图

~~~sh
ghostpen help --json
ghostpen schema step.derive
ghostpen example darzens --json > build.json
ghostpen new --ops build.json --out reaction.ghostpen
ghostpen check reaction.ghostpen
ghostpen inspect reaction.ghostpen --step 2 --element C --neighbor O --bond-order 2
ghostpen preview reaction.ghostpen --step 2 --labels atoms --out step2.png > step2.json
~~~

`build.json` 是一份可修改的操作列表。将原始分子、电子转移和反应步骤逐一写入同一张图，没有插入模板。也可以用标准输入 `--ops -`。另有四种快速起点。

~~~sh
ghostpen draw --smiles '[CH3:1][C@H:2]([F:3])[Cl:4]' --out stereo.ghostpen
ghostpen template list
ghostpen new --template sn2 --out sn2.ghostpen
ghostpen import reagent.mol --out reagent.ghostpen
echo '{"version":1,"ops":[{"op":"molecule.add","as":"m","atoms":[{"label":"C","map":1},{"label":"O","map":2}],"bonds":[{"atoms":[0,1],"order":2}]}]}' | ghostpen new --ops - --out carbonyl.ghostpen
~~~

MOL 入口读取单个 V2000 或 V3000 结构。也可以把完整文本放入 `molecule.add.molfile`。JSON 键端点索引从 0 起，输入全部原子坐标或全部省略。坐标的单位是一个标准键长，x 向右，y 向上。传 `offset:[0,0]` 时按给出的绝对位置排放。SMILES 的映射号应在单分子内唯一。批内别名 `m:2` 指向别名 m 的映射号 2。下次打开要用 `inspect` 返回的持久 ID。

## 找到对象并安全修改

`inspect` 返回原文件字节的 SHA-256 版本号 `revision`，`documentVersion` 是原稿格式版本，批操作的 `version` 是协议版本。三者用途各异。按 `--step` 查询时，`counts` 和 `steps` 仍然描述全图，`scope.matches` 是筛选后的数量。化学筛选可以组合元素、电荷、映射号、相邻元素和键级。查询箭头、说明时去掉原子筛选。预览的编号与 `atoms[].number` 对应，编号仅用于看图。旧文件如果提示 `unstableIds`，先用 import 生成独立新版原稿，再获取 ID。

下面的 Python 3 示例只负责编排进程和读取 JSON。它从第 2 步现有反应箭头上取条件文字的 ID，预演、写入并读回。实际编辑都由安装版完成。

~~~python
import json, subprocess
def gp(*args, batch=None):
    p = subprocess.run(["ghostpen", *args], text=True, capture_output=True,
                       input=json.dumps(batch) if batch else None)
    result = json.loads(p.stdout)
    if p.returncode:
        raise RuntimeError(result)
    return result

path = "reaction.ghostpen"
row = gp("inspect", path, "--step", "2")
caption, = row["captions"]
batch = {"version": 1, "base": row["revision"], "requestId": "edit-condition-01",
         "ops": [{"op": "text.set", "caption": caption["id"], "text": "C–C formation"}]}
gp("apply", path, "--ops", "-", "--dry-run", "--preview", "review.png", batch=batch)
# 检查 review.png 和变更对象后再提交同一批
saved = gp("apply", path, "--ops", "-", batch=batch)
for ext in ["svg", "png", "cdx", "cdxml"]:
    gp("export", path, "--base", saved["revision"], "--out", "figure." + ext)
~~~

- inspect 与 check 不写入。preview 默认带原子编号，可用 `--labels none`。正式 SVG 和 PNG 不含编号和网格。PNG 默认 2 倍，可用 `--scale` 指定。
- apply 默认原地更新。传 `--out` 可保留源文件另存。短命令 `group replace FILE --id ID --with Ph --base REV`、`arrow edit FILE --id ID --to atom:ID --base REV` 和 `clean FILE --base REV` 进入相同的批处理流程。
- 提交前按文件版本检查，在同一目录加锁并暂存。原地更新保留一个 `reaction.ghostpen.bak`。恢复可用 `ghostpen import reaction.ghostpen.bak --out recovered.ghostpen`，或在桌面“打开”里选择备份过滤器另存副本。旧版软件及外部程序不会遵循这个锁。
- 复用最近成功的同一请求 ID 和原批次可识别重试。另一次写入后按旧版本重试会被拒绝。预演、报错、冲突、无实质变化都不轮换备份。预演结果含拟议变更和临时 PNG，可指定 `--preview` 路径。新建对象的 ID 只在正式写入后确定。
- 返回码 0 表示成功，1 表示绘图或校验失败，2 表示参数、存储或工作进程出错。除原有 --diagnose 外，子命令标准输出是 JSON。检查 `error.code`、`error.ids`、`error.step`、`error.operation`（从 1 起）及可用的 `preview`。冲突时整批停写，重新检查目标，保留独立修改。不要只改 base 强行重试。

## 孤对电子和负电荷（0.4.2）

新建 CLI 图默认采用 `reaction`。一对电子参与反应就画一对。同一步两根箭头用到不同的两对就画两对。箭头要指定实际电子来源，例如 `"from":{"atom":"nu","pair":"pair2"}`。只把箭头放在氧的附近，程序无法知道你指的是哪一对。

`{"op":"style.set","pairMode":"reaction"}` 对整份文档生效，不能和局部目标合用。`inspect` 返回 `style.pairMode`、`atoms[].visiblePairs`（实际显示的键名）、`pairs`（原稿里的键名与持久 ID）和可选的 `manualPairs`。切换模式不改原子的形式电荷、原始电子对数或箭头的化学指向。

| pairMode | 显示规则 |
|---|---|
| `reaction` | 箭尾或箭尖关联的孤对，以及桌面手工补画的对。相同的一对只画一次 |
| `drawn` | 画出原稿显式记录的所有孤对。旧稿没有模式时沿用此行为 |
| `minimal` | 隐藏普通孤对，保留电荷、自由基、单重态标志和单独的电子点 |
| `lewis` | 对支持的主族原子估算并补显孤对。估算的点没有持久 ID，要绑箭头须先在原稿里明确添加 |

桌面左侧的 **孤对电子显示** 菜单也能切换。紧凑模式下手动放置孤对会优先使用该原子上隐藏的对。负号自动靠近字形，保留指定方向和手动位置。箭尾只在绘制和导出时留白。极短弧或回弯压到电子点时，`check --visual` 会报告 `ARROW_PAIR_CONTACT`。

CDX 和 CDXML 只交换可见的对，编号会重新连续排列。隐藏的孤对锚点降为原子锚点。查看 `exchange.affected.atoms` 和 `exchange.localReadback.pairAnchors`，保留含完整信息的 .ghostpen 原稿。

## 成图与审图

按题目决定成图宽度。以下示例在 Bash 里运行，宽度 83 mm，PNG 为 300 DPI。检查和导出都锁定同一份原稿。输出用新路径，检查未通过时先看错误和涉及的对象。

~~~bash
REV=$(ghostpen inspect reaction.ghostpen | python3 -c 'import sys,json;print(json.load(sys.stdin)["revision"])')
ghostpen preview reaction.ghostpen --base "$REV" --width-mm 83 --labels none --dpi 300 --out proof.png
ghostpen check reaction.ghostpen --base "$REV" --visual --strict --width-mm 83 --dpi 300
ghostpen export reaction.ghostpen --base "$REV" --visual --strict --width-mm 83 --dpi 300 --out print.png
ghostpen export reaction.ghostpen --base "$REV" --visual --strict --width-mm 83 --out print.svg
~~~

- 用 `--height-mm` 设最大高度，超出会提示，无裁剪。用 `--dpi` 改变位图像素密度。按物理尺寸导出时不要同时指定 `--scale`。带原子编号的预览可能向外扩边。实际交付请看无编号图。
- 化学检查和视觉检查分开报告。看 `visual.metrics` 核对成图后的字号、线宽和键长。严格模式拦截明确错误或检查未完成的情况，局部穿插等警告需要看图判断。旧的普通导出仍能保存草稿。更换原稿或导出设置后要重新审图。
- 批操作通过 `ghostpen schema style.set` 等查看字段。下列片段各自是一条操作，放在 ops 数组内。替换示例中的对象 ID 或批内别名。调整已有文件前用 `apply --dry-run --labels none --preview trial.png`，核对 changes 和受影响步骤。

~~~json
[
  {"op":"style.set","bondMm":4.3,"labelPt":7,"captionPt":6,"linePt":0.5,"spacingPct":20},
  {"op":"style.set","atoms":["oxygen"],"labelPt":7.5},
  {"op":"style.set","arrows":["e"],"linePt":0.55},
  {"op":"bond.length","bond":"co","fixed":"carbon","lengthMm":4.6},
  {"op":"layout.transform","step":"s2","delta":[0,-1]},
  {"op":"arrow.setRoute","arrow":"e","route":{"side":"right","curvature":-0.35,"clearance":"auto"}}
]
~~~

全局样式是原稿尺寸。指定 atoms、bonds、captions、arrows 或单个 step 后只改局部。改键长会平移未固定的一侧，环键不适用。布局按键长计，y 朝上。也能用 molecules 指定各分子中的代表原子。

在 arrow.create 或 arrow.setRoute 上用 route 指定方向。side 可选 left、right、above、below，也可用 approach 指定从目标中心往外的角度，从右侧开始逆时针计。curvature 为正时向行进方向左侧弯，为负时向右弯。建议用真实化学锚点和自动间隙。修改字号后，程序保留选好的方向，重新计算与标签的距离。具体期刊和构图建议见 [Skill 的审图清单](skills/ghostpen/references/review.md)。

## 连续步骤与化学检查

- 用 `step.derive` 复制上一步产物，通过 `changes` 明确断键（order 0）、成键、改键级、电荷、孤对和氢的变化。按需用 `carry` 选择要沿用的组分。用 `step.define` 记录两侧已画好的完整结构。用 `step.attach` 关联反应箭头和电子箭头。
- 每一步都有独立对象。步骤内部的 `mapping` 和跨步的 `copies` 保存化学对应。编辑只作用于点名的对象。需要时才用 `step.replay` 重算本步产物，或用 `step.sync` 指定 from、to 和范围 copies 或 downstream。手动调整弧度会保留，若目标化学属性被手改、复制不全或箭头失去锚点，检查冲突并重新规划。
- 图稿版本 v4 保存来源、变化与化学状态基准。手画旧图及内置模板若没有步骤关系，按 `component` 和对象 ID 定位，用 `step.define` 明确建立关系。不能从画面距离推断步骤依赖。
- 只有列全参与物时才标记 `complete:true`。明确价态错误和可确认的完整步骤守恒错误会拦截。警告列出可疑的电子流或已分歧的副本。未核验项涵盖缺失映射、部分自由基及缩写等情形。检查通过仍需核查反应机理本身。
- 交换 CDX、CDXML 时读取 `exchange.knownLosses`、`affected` 和 `localReadback`。跨步关系和模板槽只在原稿里保留。精调或手绘箭头可能变成无锚点的曲线。ChemDraw 可能对 Nu、LG 占位符提示警告。外部软件验证独立进行。原稿、出图和交换文件分开保管。

[独立 Agent Skill](skills/ghostpen/SKILL.md) 可以按需复制到 Agent 的技能目录。桌面安装包不会替你启用它。
