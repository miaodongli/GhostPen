import { pairMode } from "../pairMode";
import { followStructure } from "../chemistry";
import { verifyGeometry } from "../cleanup";
import { reconcileEditor } from "../editorState";
import { LIMITS, presetOf, QUICK_STYLE } from "../octet/docstyle";
import { fragments, pos, rotateAtoms, transformParts, type P } from "../octet/edit";
import { add, len, mul, sub, type ArrowEnd, type Mol } from "../octet/render";
import { name, point } from "./editorInput";
import { affectedSteps, stepIds } from "./mechanism";
import { expand, fail, lookup, strings } from "./mechanismGraph";
import type { Context, Spec } from "./types";

const targets = ["atoms", "arrows", "captions", "step"];
const settings = ["pairMode", "labelPt", "captionPt", "linePt", "spacingPct", "bondMm"];
export const styleSpecs: Spec = {
  "style.set": {
    description:
      "pairMode 用于整张图稿。reaction 显示箭头用到和手动放置的孤对电子（CLI 新图默认），minimal 隐藏普通孤对，lewis 估算主族元素孤对，drawn 显示全部存储的标记。省略目标时设置全图默认值，以导出缩放前的磅或毫米为单位。labelPt 用于原子，captionPt 用于标注，linePt 用于键或箭头，spacingPct 用于键。用步骤标识或序号选取对应对象。局部 bondMm 要求一根非环键，固定其首个原子。",
    example: { op: "style.set", labelPt: 7, captionPt: 6, linePt: 0.5, bondMm: 4.3, spacingPct: 20 },
    optional: [...targets, "bonds", ...settings],
  },
  "bond.length": {
    description:
      "设置单根非环键的长度，单位为导出缩放前的毫米。固定 fixed 端点（默认第一个原子），平移另一侧的支链。角度和连接关系保持不变。",
    example: { op: "bond.length", bond: "ab", lengthMm: 4.5, fixed: "a" },
    required: ["bond", "lengthMm"],
    optional: ["fixed"],
  },
  "layout.transform": {
    description:
      "传步骤标识或序号，或以代表原子指定 molecules、完整的 atoms、arrows 或自由标注 captions。围绕 pivot（默认选区中心）逆时针旋转并缩放，再按 delta 移动。角度单位为度，坐标单位为键长，y 向上。所附的反应条件和电子箭头随对象移动。",
    example: { op: "layout.transform", molecules: ["a1"], degrees: 30, delta: [1, -2] },
    optional: [...targets, "molecules", "pivot", "degrees", "delta", "scale"],
  },
};

function range(value: unknown, key: string, [min, max]: number[]) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw Error(`${key} 应为 ${min} 至 ${max} 之间的数值。`);
  return value;
}

const mmToPt = (value: unknown) => range(value, "键长（毫米）", LIMITS.bond.map((n) => (n * 25.4) / 72)) * 72 / 25.4;

// An explicit empty or malformed target must never edit the whole document.
function selection(mol: Mol, op: any, ctx: Context) {
  const explicit = ["atoms", "bonds", "arrows", "captions", "molecules"].some((k) => op[k] !== undefined);
  if (op.step !== undefined) {
    if (explicit) throw Error("请指定步骤或明确的目标，二选一。");
    if (typeof op.step !== "string" && !Number.isInteger(op.step)) throw Error("请提供步骤标识或序号。");
    return new Set(stepIds(mol, String(op.step)));
  }
  if (!explicit) return;
  const ids = new Set<string>();
  for (const kind of ["atom", "bond", "arrow", "caption"] as const) {
    const key = kind + "s";
    if (op[key] === undefined) continue;
    for (const id of strings(op[key], key)) ids.add(ctx.id(mol, id, kind));
  }
  if (op.molecules !== undefined)
    for (const id of expand(mol, strings(op.molecules, "molecules"), ctx)) ids.add(id);
  if (!ids.size) throw Error("请至少选中一个对象。");
  return ids;
}

function setStyle(mol: Mol, op: any, ctx: Context): Mol {
  const ids = selection(mol, op, ctx);
  if (!settings.some((k) => op[k] !== undefined)) throw Error("请至少指定一项样式。");
  const { labelPt, captionPt, linePt, spacingPct, bondMm } = op;
  if (labelPt !== undefined) range(labelPt, "labelPt", LIMITS.labelSize);
  if (captionPt !== undefined) range(captionPt, "captionPt", LIMITS.captionSize);
  if (linePt !== undefined) range(linePt, "linePt", LIMITS.line);
  if (spacingPct !== undefined) range(spacingPct, "spacingPct", ids ? [0, 100] : [5, 40]);
  if (op.pairMode !== undefined) {
    if (ids) throw Error("pairMode 作用于整张图稿。");
    const mode = pairMode(op.pairMode);
    if (mode !== (mol.gpPairMode ?? "drawn")) mol = { ...mol, gpPairMode: mode };
    if (!settings.some(k => k !== "pairMode" && op[k] !== undefined)) return mol;
  }
  if (!ids) {
    const style = { ...(mol.style ?? QUICK_STYLE) };
    if (labelPt !== undefined) style.labelSize = labelPt;
    if (captionPt !== undefined) style.captionSize = captionPt;
    if (linePt !== undefined) style.line = linePt;
    if (spacingPct !== undefined) style.spacing = spacingPct;
    if (bondMm !== undefined) style.bond = mmToPt(bondMm);
    style.preset = presetOf(style);
    return followStructure(mol, { ...mol, style });
  }
  const chosen = (o: { gpId?: string }) => ids.has(o.gpId!);
  if (labelPt !== undefined && !mol.atoms.some(chosen)) throw Error("labelPt 需要指定原子。");
  if (captionPt !== undefined && !mol.captions?.some(chosen)) throw Error("captionPt 需要指定标注。");
  if (linePt !== undefined && !mol.bonds.some(chosen) && !mol.arrows?.some(chosen))
    throw Error("linePt 需要指定键或箭头。");
  if (spacingPct !== undefined && !mol.bonds.some(chosen)) throw Error("spacingPct 需要指定键。");
  if (bondMm !== undefined && op.bonds?.length !== 1) throw Error("局部调整 bondMm 时只能指定一根键。");
  const next: Mol = {
    ...mol,
    atoms: mol.atoms.map((a) => (chosen(a) && labelPt !== undefined ? { ...a, size: labelPt } : a)),
    captions: mol.captions?.map((c) => (chosen(c) && captionPt !== undefined ? { ...c, size: captionPt } : c)),
    arrows: mol.arrows?.map((a) => (chosen(a) && linePt !== undefined ? { ...a, width: linePt } : a)),
    bonds: mol.bonds.map((b) =>
      chosen(b) ? { ...b, line: linePt ?? b.line, spacing: spacingPct ?? b.spacing } : b
    ),
  };
  // Resizing a label moves even a lone pair with a user-defined angle.
  const styled = followStructure(mol, next);
  return bondMm === undefined ? styled : setLength(styled, ctx.id(mol, op.bonds[0], "bond"), bondMm);
}

// Carry a whole, doubly anchored curve (including hand-drawn control points)
// with its structure. Cross-component ends follow their own anchors separately.
function transform(mol: Mol, atoms: Set<number>, items: Set<number>, pivot: P, degrees: number, scale: number, delta: P) {
  const moves = (tie: ArrowEnd) => "atom" in tie ? atoms.has(tie.atom) : tie.bond.every((i) => atoms.has(i));
  for (const a of mol.arrows ?? []) {
    if (a.fromOn && a.toOn && moves(a.fromOn) && moves(a.toOn)) items.add(a.id);
    if (items.has(a.id) && ((a.fromOn && !moves(a.fromOn)) || (a.toOn && !moves(a.toOn))))
      throw Error("请将箭头所关联的锚点一起纳入变换。");
  }
  const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const rotate = ([x, y]: P): P => [x * c - y * s, x * s + y * c];
  const target = add(pivot, delta);
  const next = transformParts(mol, atoms, items, (p) => point(add(target, mul(rotate(sub(p, pivot)), scale))));
  if (degrees) {
    const rotated = rotateAtoms(mol, atoms, degrees);
    for (const i of atoms) {
      const a = rotated.atoms[i];
      next.atoms[i] = { ...a, location: next.atoms[i].location, gpDots: a.gpDots?.map((d) => {
        if (!d.offset) return d;
        const offset = rotate(d.offset);
        if (offset.some((n) => Math.abs(n) > 5)) throw Error("旋转后电子位置会超出支持范围。");
        return { ...d, offset };
      }) };
    }
  }
  return followStructure(mol, next, items, atoms);
}

function setLength(mol: Mol, bondId: string, mm: number, fixed?: string) {
  const bond = mol.bonds.find((b) => b.gpId === bondId)!;
  let [i, j] = bond.atoms;
  if (fixed === mol.atoms[j].gpId) [i, j] = [j, i];
  if (fixed && fixed !== mol.atoms[i].gpId) throw Error("fixed 必须是键的端点。");
  const branch = fragments({ ...mol, bonds: mol.bonds.filter((b) => b !== bond) }).find((f) => f.includes(j))!;
  if (branch.includes(i)) throw Error("环上的键不能单独调整长度。");
  const group = new Set(fragments(mol).find((f) => f.includes(i))!);
  for (const k of group) {
    const a = mol.atoms[k];
    if (a.centre || a.location[2] || a.kept) throw Error("无法在保留导入的投影或立体构型的前提下调整长度。");
  }
  const vector = sub(pos(mol, j), pos(mol, i));
  if (len(vector) < 1e-6) throw Error("键的两个端点重合。");
  const wanted = mmToPt(mm) / (mol.style ?? QUICK_STYLE).bond;
  const next = transform(mol, new Set(branch), new Set(), [0, 0], 0, 1, mul(vector, wanted / len(vector) - 1));
  verifyGeometry(mol, next, group);
  return next;
}

function layout(mol: Mol, op: any, ctx: Context) {
  const selected = selection(mol, op, ctx);
  if (!selected) throw Error("请选择完整分子、箭头、标注或一个步骤。");
  if (op.degrees === undefined && op.scale === undefined && op.delta === undefined)
    throw Error("请指定 degrees、scale 或 delta。");
  const degrees = op.degrees === undefined ? 0 : range(op.degrees, "degrees", [-1e6, 1e6]);
  const scale = op.scale === undefined ? 1 : range(op.scale, "scale", [0.01, 100]);
  const delta: P = op.delta === undefined ? [0, 0] : point(op.delta);
  const atoms = new Set<number>(), items = new Set<number>(), points: P[] = [];
  for (const group of fragments(mol)) {
    const inside = group.filter((i) => selected.has(mol.atoms[i].gpId!));
    if (!inside.length) continue;
    if (inside.length !== group.length) throw Error("请选择完整结构，或用 molecules 指定代表原子。");
    for (const i of group) {
      atoms.add(i);
      points.push(pos(mol, i));
    }
  }
  for (const arrow of mol.arrows ?? []) if (selected.has(arrow.gpId!)) {
    items.add(arrow.id);
    points.push(arrow.from, arrow.to);
  }
  for (const caption of mol.captions ?? []) if (selected.has(caption.gpId!)) {
    if (caption.on && items.has(caption.on.arrow)) continue;
    if (caption.on || caption.cycle || caption.under) throw Error("请变换该标注所依附的主体对象。");
    items.add(caption.id);
    points.push([caption.x, caption.y]);
  }
  if (!points.length) throw Error("没有可变换的对象。");
  const middle = (axis: 0 | 1) => {
    const values = points.map((p) => p[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  const pivot: P = op.pivot === undefined ? [middle(0), middle(1)] : point(op.pivot);
  return transform(mol, atoms, items, pivot, degrees, scale, delta);
}

export function applyStyle(mol: Mol, op: any, ctx: Context): Mol {
  let next: Mol;
  switch (op.op) {
    case "style.set":
      next = setStyle(mol, op, ctx);
      break;
    case "bond.length":
      next = setLength(mol, ctx.id(mol, name(op.bond, "bond"), "bond"), op.lengthMm,
        op.fixed === undefined ? undefined : ctx.id(mol, name(op.fixed, "atom"), "atom"));
      break;
    case "layout.transform":
      next = layout(mol, op, ctx);
      break;
    default:
      throw Error("未知的样式操作。");
  }
  const result = reconcileEditor(mol, next);
  if (op.step !== undefined) {
    const id = lookup(mol, String(op.step)).id;
    const other = affectedSteps(mol, result).filter((key) => key !== id);
    if (other.length)
      fail("修改会影响以下步骤的共享对象 " + other.join(", ") + "。请明确指定对象标识。", id, [], "STEP_CONFLICT");
  }
  return result;
}
