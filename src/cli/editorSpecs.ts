import { styleSpecs } from "./styleOps";
import { atomFields } from "./editorInput";
import { ARROW_KINDS } from "../octet/render";
import type { Spec } from "./types";

const spec = (description: string, example: Record<string, unknown>, required: string[], optional: string[] = []) => ({
  description,
  example,
  required,
  optional,
});
const anchor = ["atom", "bond", "pair", "dot", "point"];
const objects = ["atoms", "bonds", "arrows", "captions", "shapes"];

const routeHelp = "route 可包含 side（left/right/above/below）、approach（从目标指向箭尖的逆时针角度）、curvature（带符号弯曲度，−1.2 至 1.2）和 clearance（auto 或 0 至 1 个键长）。使用指定锚点，不可同时传入 samples。";
export const editSpecs: Spec = {
  ...styleSpecs,
  "atom.mark": spec(
    "放置孤对电子或电荷（delta 为 -1 或 1）。可移动或擦除可见的 pair0 至 pair3 或 charge。用 point 定位，snap 按 15° 吸附。保留关联箭头并更新孤对引用。",
    { op: "atom.mark", atom: "a1", action: "place", mark: "pair", point: [0, 1] },
    ["atom", "action", "mark"], ["delta", "point", "snap"]
  ),
  "bond.draw": spec(
    "按桌面画键规则传入原子引用或坐标。省略 to 时自动延伸。grid 按指定缩放倍数吸附。",
    { op: "bond.draw", from: "a1", to: [1, 0], grid: "chemical" },
    ["from"], ["to", "order", "stereo", "grid", "zoom"]
  ),
  "arrow.detach": spec(
    "单独拖动箭头，解除化学锚点。传入 delta 平移路径，省略时在原位解除关联。",
    { op: "arrow.detach", arrow: "e", delta: [1, 0] }, ["arrow"], ["delta"]
  ),
  "selection.erase": spec(
    "按桌面橡皮擦规则处理，包括清理末端隐式碳和关联的反应条件。只删除指定对象请用 selection.delete。",
    { op: "selection.erase", bonds: ["b1"] }, [], objects
  ),
  "arrow.reverse": spec(
    "反转同一支箭头的整条路径，同时交换锚点、控制手柄和路径设置。",
    { op: "arrow.reverse", arrow: "e" }, ["arrow"]
  ),
  "arrow.style": spec(
    "修改 kind、箭头两端的样式（none/full/left/right）、线型（solid/dashed/bold/wavy）或平衡箭头的长度比。改为直箭头会解除化学锚点。",
    { op: "arrow.style", arrow: "r", end: "full", style: "bold" },
    ["arrow"], ["kind", "start", "end", "style", "ratio"]
  ),
  "ring.add": spec(
    "在指定坐标或原子上添加 3 至 8 元环，也可与指定键稠合。toward 用于选择键的一侧。",
    { op: "ring.add", size: 6, aromatic: true, point: [0, 0] },
    ["size"], ["point", "atom", "bond", "toward", "aromatic"]
  ),
  "bond.reverse": spec(
    "反转实楔键或虚楔键的两端，保留原标识。",
    { op: "bond.reverse", bond: "b1" }, ["bond"]
  ),
  "bond.rotate": spec(
    "将末端原子旋转至朝向指定绝对坐标，保留键长、几何关系和关联箭头。",
    { op: "bond.rotate", atom: "a2", toward: [1, 1] }, ["atom", "toward"]
  ),
  "selection.duplicate": spec(
    "复制选中的绘图对象，生成新标识并重建锚点关联。不访问系统剪贴板。",
    { op: "selection.duplicate", atoms: ["a1", "a2"], delta: [2, 0] },
    [], [...objects, "delta"]
  ),
  "arrow.setRoute": spec(
    "设置电子转移箭头的方向和自动避让间距。" + routeHelp,
    { op: "arrow.setRoute", arrow: "e", route: { side: "right", curvature: -0.35, clearance: "auto" } },
    ["arrow", "route"]
  ),
  "molecule.add": spec(
    "三选一，传入 smiles、molfile（单个 MOL 数据块），或 atoms:[{label,point?,as?,charge?,pairs?,map?,radical?,isotope?,implicitHCount?,angles?}] 和可选 bonds:[{atoms:[i,j],order?,stereo?,as?}]。索引从 0 开始。所有原子要么都给坐标，要么都省略。默认追加到右侧。使用 offset:[0,0] 保留原坐标，as:map 引用映射原子。",
    { op: "molecule.add", as: "ketone", smiles: "[CH3:1][C:2](=[O:3])[CH3:4]" },
    [],
    ["as", "smiles", "molfile", "atoms", "bonds", "offset"]
  ),
  "template.insert": spec(
    "插入一份新的关联模板。as:slot:n 表示第 n 处基团位置，从 1 开始，例如 sn:R1:1。",
    { op: "template.insert", template: "sn1", as: "sn" },
    ["template"],
    ["as", "offset"]
  ),
  "atom.add": spec(
    "在 [x,y] 处添加元素或常用基团。坐标以键长为单位，y 向上。",
    { op: "atom.add", label: "O", charge: -1, pairs: 3, point: [0, 0], as: "o" },
    ["label", "point"],
    ["as", ...atomFields]
  ),
  "atom.set": spec(
    "只更新指定字段，null 清除数值覆盖。pairs 是存储的孤对数，pairMode 控制显示，radical 取 0 至 3。angles:{pair0:90} 表示从右侧逆时针 90°。可设置 charge、partial、radical0–1、pair0–3。angles:null 重置位置。",
    { op: "atom.set", atom: "ketone:3", pairs: 2 },
    ["atom"],
    ["label", ...atomFields]
  ),
  "atom.delete": spec(
    "删除一个原子及其相连的键，保留失去连接的邻近原子。",
    { op: "atom.delete", atom: "a1" },
    ["atom"]
  ),
  "bond.add": spec(
    "连接两个原子。order 取 1（默认）、1.5（芳香键）、2、3 或 4。stereo 取 1 或 6 时，楔形键从第一个原子出发。",
    { op: "bond.add", from: "a1", to: "a2", order: 1, as: "link" },
    ["from", "to"],
    ["order", "stereo", "as"]
  ),
  "bond.set": spec(
    "修改键级或立体标记。stereo:0 移除楔形。bond 可传入键标识或两个原子引用。",
    { op: "bond.set", bond: ["ketone:2", "ketone:3"], order: 1 },
    ["bond"],
    ["order", "stereo"]
  ),
  "bond.delete": spec("断开一根键，保留两端原子。", { op: "bond.delete", bond: "b1" }, ["bond"]),
  "electron.add": spec(
    "添加一个可见的单电子点。孤对电子请用 atom.set。",
    { op: "electron.add", atom: "o", as: "d" },
    ["atom"],
    ["as", "point"]
  ),
  "electron.move": spec(
    "将电子点移动到指定的绝对坐标。",
    { op: "electron.move", atom: "o", dot: "d", point: [0, 0.5] },
    ["atom", "dot", "point"]
  ),
  "electron.remove": spec("移除一个可见的电子点。", { op: "electron.remove", atom: "o", dot: "d" }, ["atom", "dot"]),
  "arrow.create": spec(
    "可选类型 " +
      ARROW_KINDS.join(", ") +
      "。端点坐标为 [x,y]，机理箭头还支持 {atom,pair?}、{atom,dot}、{bond}。pair 可用 pair0、pair1 等或孤对标识。samples 可传路径内部的 [x,y] 采样点。{atom,point} 和 {bond,point} 保留精确锚点。" + routeHelp,
    { op: "arrow.create", kind: "curved", from: { atom: "ketone:3", pair: "pair0" }, to: { atom: "a1" }, as: "e" },
    ["kind", "from", "to"],
    ["as", "samples", "route"]
  ),
  "arrow.setAnchor": spec(
    "修改一个端点（from/to）。只传 point 时解除锚点。",
    { op: "arrow.setAnchor", arrow: "e", end: "to", atom: "a17" },
    ["arrow", "end"],
    anchor
  ),
  "arrow.setHead": spec(
    "把机理箭头改为 curved、double 或 fishhook。",
    { op: "arrow.setHead", arrow: "e", kind: "fishhook" },
    ["arrow", "kind"]
  ),
  "arrow.setBend": spec(
    "用控制点调整弯箭头的形状。",
    { op: "arrow.setBend", arrow: "e", point: [1, 1] },
    ["arrow", "point"]
  ),
  "arrow.setTangents": spec(
    "定位一端（from/to）的控制手柄。",
    { op: "arrow.setTangents", arrow: "e", end: "from", point: [1, 1] },
    ["arrow", "end", "point"]
  ),
  "arrow.editNode": spec(
    "按从 0 开始的索引编辑手绘节点。part 取 at、c1 或 c2 时提供 point，可选 free。split 要求 0<t<1，remove 删除内部节点。",
    { op: "arrow.editNode", arrow: "e", index: 0, part: "split", t: 0.5 },
    ["arrow", "index", "part"],
    ["point", "free", "t"]
  ),
  "arrow.setPath": spec(
    "将内部采样点平滑成可编辑曲线，保留两端。",
    {
      op: "arrow.setPath",
      arrow: "e",
      samples: [
        [1, 1],
        [2, 1],
      ],
    },
    ["arrow", "samples"]
  ),
  "arrow.delete": spec("删除一支箭头。请先移除关联的反应条件。", { op: "arrow.delete", arrow: "e" }, ["arrow"]),
  "text.add": spec(
    "添加普通标注。用 _{…} 表示下标，用 ^{…} 表示上标。",
    { op: "text.add", text: "H_{2}O", point: [0, 0], as: "note" },
    ["text", "point"],
    ["as"]
  ),
  "condition.add": spec(
    "在反应箭头上方（默认）或下方添加文字。",
    { op: "condition.add", text: "NaOH", arrow: "r", side: "above", as: "cond" },
    ["text", "arrow"],
    ["as", "side"]
  ),
  "text.set": spec(
    "修改标注或反应条件的文字，保留位置。",
    { op: "text.set", caption: "cond", text: "KOH" },
    ["text", "caption"]
  ),
  "text.delete": spec("移除一条标注或反应条件。", { op: "text.delete", caption: "note" }, ["caption"]),
  "selection.move": spec(
    "将非空选区平移 [dx,dy]。选中一根键时两端原子一起移动。",
    { op: "selection.move", atoms: ["a1", "a2"], delta: [1, 0] },
    ["delta"],
    objects
  ),
  "selection.delete": spec(
    "只删除列出的对象及关联的键。",
    { op: "selection.delete", atoms: ["a1"], arrows: ["e"] },
    [],
    objects
  ),
  "group.replace": spec(
    "用位置或根原子的标识指定目标。scope 取 local（默认）或 slot（模板副本内的所有关联位置）。传入基团缩写 value 或片段 atoms，替换已展开的基团需 confirmExpanded:true。",
    { op: "group.replace", target: "g7", value: "Ph" },
    ["target"],
    ["scope", "value", "atoms", "confirmExpanded"]
  ),
  "group.expand": spec("展开一个折叠基团。", { op: "group.expand", target: "g7" }, ["target"]),
  "group.unlink": spec("解除一处基团与模板的关联。", { op: "group.unlink", target: "g7" }, ["target"]),
  "scheme.clean": spec(
    "整理整张图，或只整理明确列出的完整结构和手绘箭头。",
    { op: "scheme.clean" },
    [],
    ["atoms", "arrows"]
  ),
  "structure.clean": spec(
    "整理选中的完整结构，保留朝向和大致占用范围。",
    { op: "structure.clean", atoms: ["a1", "a2"] },
    ["atoms"]
  ),
};
