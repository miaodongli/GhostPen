---
name: ghostpen
description: 用 GhostPen 的本地 CLI 或已启用的 SPS 工作台插件离线绘制、修改和审查有机反应机理图。适用于 .ghostpen 原稿、SMILES、MOL、多步机理、电子转移箭头、期刊排版、SVG/PNG 和 CDX/CDXML 交换。
---

# GhostPen 制图

原稿、预览、坐标和可还原的数据保留在本机。先确定用户要编辑的是哪一份图稿。

- **已保存的本机文件**　使用带子命令的 `ghostpen`。Windows 便携包在 PowerShell 下用 `.\cli\ghostpen.exe`。文件 CLI 看不到未保存的画布或选区。以下文件命令和严格出图步骤适用于此入口。
- **SPS 当前画布**　仅在用户要求使用该插件、宿主已接入时，查 `plugin_discover` 的 `ghostpen` 目录和必要分组。用 `plugin_call` 的 `inspect` 取当前 `version` 或 `resultId`，编辑时传 `base`。单选可引用 `selected`，如 `{"base":3,"op":"arrow.reverse","arrow":"selected"}` 传给 `arrow`。版本、选区变化或返回 `stale` 后重新查。批次用 `apply` 的 `ops`，整批可撤销。需要本机预览和检查时用 `preview` 和 `check`。仅在明确委托后用 `save` 或 `export` 并在顶层传 `output`。宿主确认前不得声称已保存，不能把工作台版本当作磁盘文件的 `revision`。


## 1　先看题和工具

先看 `ghostpen help --json` 的七个入口和版本号。同一任务内复用同版本的目录。新建或导入用 `new`、`import`，读图和批改用 `inspect`、`apply`，审图和交付用 `preview`、`check`、`export`。

- 确认命令参数时只查对应页，例如 `ghostpen help apply`。
- 不知道操作名时用 `ghostpen schema` 查分组，再用 `ghostpen schema arrow` 查组内名称。已知操作名就直接用 `ghostpen schema arrow.reverse` 或 `ghostpen schema step.derive` 查字段、约束和示例。
- 只有核对整个接口或生成离线索引时才用 `ghostpen help --full --json`。普通绘图和纠错只查相关条目。0.4.4 及更早版的默认帮助会返回完整清单，先用已知的单项 `schema` 查询。

每条命令读 stdout JSON 并检查退出码。旧版没有的能力必须如实说明。可用旧指令制作草稿和评测旧版，严格检查不可用时不能把草稿当通过验收的成品。

明确要画的底物、试剂、条件、各步连接变化、电荷、立体信息和电子转移。机理有歧义时核对依据，标出推测，不能为通过检查捏造缺失组分。可以从 SMILES、MOL、显式原子键或合适的模板开始。面对新反应直接组合通用指令，禁止为它修改程序、添加专用指令或把现成答案当作独立作图。

## 2　决定画幅和构图

读 [布局](references/layout.md) 和 [比例](references/typography.md)。有目标刊物时只读对应条目。支持 [JACS](references/journals/jacs.md)、[Organic Letters](references/journals/organic-letters.md)、[Nature Chemistry](references/journals/nature-chemistry.md)、[Chemical Science](references/journals/chemical-science.md)、[Angewandte Chemie](references/journals/angewandte.md)。没有指定时，根据复杂程度自己决定单栏、双栏、折行或分支。给读者一条清晰的阅读路线。

## 3　画图和安全编辑

- 新建用 `ghostpen new --ops plan.json --out new.ghostpen`。批次为 `{"version":1,"ops":[...]}`。优先 step.derive 增量生成产物。已经画好的两侧用 step.define。列清所有参与者才用 complete:true。按 [电子箭头](references/electron-arrows.md) 处理孤对电子、鱼钩和留白。
- 机理图默认只画这一步用到的孤对。氧上只有一对进攻就只画那一对，旁观的对保留在原稿。用真实孤对作箭尾，给点和箭尾留一小段白。负号靠近所属原子，优先让程序自动放置。用户要求完整 Lewis 图时再换模式。
- 已有原稿先 inspect，记下 revision。用带编号预览找到目标，再核对所属步骤、邻居、元素和电荷。预览编号、原子映射号、批内别名和持久 ID 不通用。查询箭头与条件时去掉原子过滤。旧稿 ID 不稳定时先 import 到新文件。
- 修改批次加 base 和唯一 requestId。保持局部修改。仅在用户明确要求时用 step.replay、step.sync 或整图清理。尊重手调方向、切线、间距和相邻步骤。
- 先 `ghostpen apply file.ghostpen --ops edit.json --dry-run --labels none --preview trial.png`，查看图和 changes、affectedSteps、别名、警告、箭头目标，再用相同批次去掉试运行参数写入。旧版试改只支持编号预览。原地修改保留一份 .ghostpen.bak。用 import 恢复到新路径。STALE_REVISION 或 STEP_CONFLICT 时重新读取，禁止只换 base 强行覆盖。响应丢失时用同一请求 ID 和完全相同的批次重试。

## 4　交付前必做

按 [审图清单](references/review.md) 做严格检查，并实际打开与成品同宽的无编号图。发现问题先修再看，检查失败或无法执行时只能标明草稿和原因。交付可编辑原稿、用户要的成图和未解决的问题。CDX/CDXML 的本地读回与真实 ChemDraw 打开结果分开报告。
