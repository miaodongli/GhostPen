import { version } from "../package.json";
import { describeCapabilities } from "../src/cli/capabilities";
import { operations, templatesList } from "../src/cli/protocol";

type Mode = "open" | "action" | "read" | "save" | "export";
function operation(id: string, title: string, mode: Mode, description: string, input: object, returns = "本机摘要、version 和 resultId") {
  return { id, title, mode, description, input, returns };
}

const base = "当前 version 整数或 resultId。编辑时必填，stale 后重新 inspect。";
const paper = { widthMm: "可选，纸面宽度 mm", dpi: "仅 PNG 和可视检查，指定宽度后使用，默认 300" };
const groupTitles: Record<string, string> = {
  atom: "原子、形式电荷与孤对", bond: "化学键与立体方向", molecule: "分子与 SMILES",
  ring: "环结构", electron: "单电子标记", arrow: "箭头、方向、曲线与化学锚点", text: "文字标注",
  condition: "反应条件", selection: "选区的移动与删除", template: "插入机理模板", group: "基团替换与展开",
  style: "显示样式与孤对模式", layout: "排版与变换", structure: "整理分子", scheme: "整理反应图", step: "反应步骤与联动",
};
const details = describeCapabilities({}, operations).operations;
const groups = Object.entries(groupTitles).map(([id, title]) => {
  const entries = Object.entries(operations).filter(([name]) => name.startsWith(id + "."));
  const actions = Object.fromEntries(entries.map(([name, spec]) => [name, { ...spec, ...details[name] }]));
  return operation(id, title, "action",
    "传 base 和一个本组操作的完整字段。多项一起改用 apply。坐标以键长为单位，y 向上。单选对象可用 selected 代替 ID。",
    { base, ...id === "template" && { templates: templatesList }, operations: actions,
      example: id === "arrow" ? { base: 1, op: "arrow.reverse", arrow: "selected" } : { base: 1, ...entries[0][1].example } });
});

export const manifest = {
  id: "ghostpen", name: "GhostPen", version, author: "GhostFamily",
  description: "有机反应机理与化学结构绘图。手动和 Agent 共用未保存画布，可编辑电子转移箭头、检查并导出。先 inspect，再按需查操作分组。",
  protocol: { min: 1, max: 1 }, gui: "index.html", worker: "run", permissions: ["input", "output"],
  operations: [
    operation("new", "新建机理图", "open", "新建空白图，或选择一种内容生成新图。会替换当前工程。",
      { smiles: "单个分子", template: templatesList.map(t => t.id), ops: "操作数组，参见 apply" }),
    operation("open", "打开或导入", "open", "通过 files 提交一个 .ghostpen、.ghostpen.bak、.cdxml、.cdx 或 .mol，替换当前工程。", {}),
    operation("inspect", "查询画布与选区", "read", "取得当前版本和临时对象 ID。默认查选区。翻页必须带相同 resultId，内容或选区更改后重新查询。原稿、坐标和文字留在本机。",
      { kind: ["selected","atom","bond","arrow","caption","shape"], offset: "从 0 开始", limit: "1–100，默认 40", resultId: "续页必填",
        atomFilters: "kind=atom 时可传 element、neighbor、charge、map、bond-order，直接放在 params 中。" },
      "version、resultId、匹配总数 total、rows 中的 id、ordinal、选中状态和 nextOffset"),
    operation("apply", "批量编辑，一次撤销", "action", "先用 plugin_discover 查所需分组（如 arrow）。同一批内 as 可供后续操作引用。单选对象可用 selected。整批检查后提交，不写文件。",
      { base, ops: "非空操作数组", example: { base: 1, ops: [{ op: "arrow.reverse", arrow: "selected" }] } }),
    operation("select", "选择对象", "action", "传当前 inspect 得到的 ID，空数组取消选择。改变选区后使用新版本。", { base, ids: "0–100 个 ID" }),
    operation("history", "撤销或重做", "action", "在同一份工程内撤销或重做一个步骤。", { base, direction: ["undo","redo"] }),
    operation("preview", "本机预览", "action", "只在工作台显示预览，不附图、不保存。", { ...paper, labels: ["atoms","none"] }),
    operation("check", "检查图稿", "action", "检查化学关联和可选的版面。错误阻止导出，警告在本机复核。不能证明机理正确。",
      { visual: "可选布尔值，版面参数需设为 true", ...paper, heightMm: "可选，最大高度 mm" }),
    operation("save", "保存可编辑工程", "save", "仅明确委托时在 output 给项目内 .ghostpen 相对路径，宿主确认写入后才算保存。", { base: "可选，固定当前版本" }),
    operation("export", "导出图像或 ChemDraw 文件", "export", "仅明确委托时在 output 给与 format 一致的相对路径。交换格式可能丢失锚点和隐藏标记，请保留原稿。导出不等于保存。", {
      format: ["svg", "png", "cdx", "cdxml"], ...paper, base: "可选，固定当前版本" }),
    ...groups,
  ],
};
