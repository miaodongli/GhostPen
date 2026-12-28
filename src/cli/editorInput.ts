import { standardize } from "../cleanup";
import { textKind } from "../chemistry";
import { fragments, type P } from "../octet/edit";
import { AROMATIC, QUADRUPLE, type Atom, type Bond, type Mol } from "../octet/render";

export function name(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw Error("请提供非空的 " + field + "。");
  return value;
}

export function fields(input: any, keys: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("请提供对象，可用字段为 " + keys.join(", "));
  const unknown = Object.keys(input).filter((k) => !keys.includes(k));
  if (unknown.length) throw Error("未知字段 " + unknown.join(", "));
}

export function point(value: unknown): P {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6))
    throw Error("请用键长为单位提供有限坐标 [x,y]。");
  return [value[0], value[1]];
}

function integer(value: number, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw Error(field + " 必须是整数，范围为 " + min + " 至 " + max + "。");
  return value;
}

export const atomFields = ["charge", "pairs", "radical", "map", "isotope", "implicitHCount", "angles"];
export const atomBounds = {
  charge: [-9, 9], pairs: [0, 4], radical: [0, 3], map: [1, 9999], isotope: [1, 300], implicitHCount: [0, 14],
};
export function updateAtom(atom: Atom, input: any): Atom {
  const next = { ...atom };
  if (input.label !== undefined) {
    const label = name(input.label, "label");
    const kind = textKind(label);
    if (kind === "Text" || label !== label.trim()) throw Error("请提供元素符号或可识别的基团标签。");
    if (atom.inner || atom.gpSlot || atom.gpExpanded)
      throw Error("模板基团或折叠基团请使用 group.replace。");
    next.label = kind === "Atom" ? label : "C";
    next.text = kind === "Group" ? label : undefined;
    delete next.runs;
    delete next.shown;
    delete next.implicitHCount;
  }
  if (input.angles === null) delete next.angles;
  else if (input.angles !== undefined) {
    fields(input.angles, ["charge", "partial", "radical0", "radical1", "pair0", "pair1", "pair2", "pair3"]);
    for (const angle of Object.values(input.angles))
      if (typeof angle !== "number" || !Number.isFinite(angle) || Math.abs(angle) >= 1e6)
        throw Error("请用度数提供有限的角度值。");
    next.angles = { ...next.angles, ...input.angles };
  }
  const bounds = atomBounds;
  for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
    const value = input[key],
      [min, max] = bounds[key];
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = integer(value, key, min, max);
  }
  return next;
}

export function newAtom(input: any, p: P): Atom {
  name(input.label, "label");
  return updateAtom({ label: "C", location: [p[0], p[1], 0] }, input);
}

export function updateBond(bond: Bond, input: any): Bond {
  const next = { ...bond };
  if (input.order !== undefined) {
    if (![1, 1.5, 2, 3, 4].includes(input.order)) throw Error("键级应为 1、1.5（芳香键）、2、3 或 4。");
    next.type = input.order === 1.5 ? AROMATIC : input.order === 4 ? QUADRUPLE : input.order;
  }
  if (input.stereo !== undefined) {
    if (![0, 1, 6].includes(input.stereo)) throw Error("stereo 应为 0（无）、1（实楔键）或 6（虚楔键）。");
    next.stereo = input.stereo || undefined;
  }
  if (next.stereo && next.type !== 1) throw Error("楔形立体标记仅适用于单键。将 stereo 设为 0 可移除标记。");
  return next;
}

function graph(input: any): Mol {
  const { atoms, bonds = [] } = input;
  if (!Array.isArray(atoms) || !atoms.length || atoms.length > 1000 || !Array.isArray(bonds))
    throw Error("请提供 1 至 1000 个原子，可选填 bonds 数组。");
  const auto = atoms.every((a) => a?.point === undefined);
  const drawing: Mol = {
    atoms: atoms.map((a, i) => {
      fields(a, ["as", "label", "point", ...atomFields]);
      return newAtom(a, auto ? [i, i % 2 ? 0.5 : 0] : point(a.point));
    }),
    bonds: [],
  };
  const edges = new Set<string>();
  for (const b of bonds) {
    fields(b, ["as", "atoms", "order", "stereo"]);
    if (!Array.isArray(b.atoms) || b.atoms.length !== 2) throw Error("请提供两个从 0 开始的原子索引。");
    const [i, j] = b.atoms.map((x: number) => integer(x, "原子索引", 0, atoms.length - 1));
    const key = [i, j].sort().join("/");
    if (i === j || edges.has(key)) throw Error("存在重复键或自连接键。");
    edges.add(key);
    drawing.bonds.push(updateBond({ atoms: [i, j], type: 1 }, b));
  }
  if (!auto) return drawing;
  if (drawing.bonds.some((b) => b.stereo)) throw Error("绘制楔形键时请指定坐标。");
  const groups = fragments(drawing, false);
  const warnings: string[] = [];
  const laid = standardize(
    drawing,
    groups.filter((g) => g.length > 1),
    warnings
  );
  if (warnings.length) throw Error(warnings.join(" "));
  let left = 0;
  for (const group of groups) {
    const shift = left - Math.min(...group.map((i) => laid.atoms[i].location[0]));
    for (const i of group) laid.atoms[i].location[0] += shift;
    left = Math.max(...group.map((i) => laid.atoms[i].location[0])) + 3;
  }
  return laid;
}

export async function readMolecule(input: any): Promise<Mol> {
  const { smiles, molfile, atoms, bonds } = input;
  if (
    [smiles, molfile, atoms].filter((x) => x !== undefined).length !== 1 ||
    (bonds !== undefined && atoms === undefined)
  )
    throw Error("请在 smiles、molfile 和 atoms 中选择一种输入，仅 atoms 可附带 bonds。");
  if (atoms !== undefined) return graph(input);
  if (smiles !== undefined) {
    name(smiles, "SMILES");
    if (/[\s<>]/.test(smiles.replace(/->|<-/g, "")) || /^[{<]/.test(smiles))
      throw Error("请输入单个分子的 SMILES，不能包含反应、标题或空白字符。");
  } else {
    name(molfile, "MOL 数据块");
    if (
      !/\bV[23]000\b/.test(molfile) ||
      !/^M  END\s*$/m.test(molfile) ||
      /^\s*\$(?:RXN|RDFILE|\$\$\$)/m.test(molfile) ||
      !/M  END\s*$/.test(molfile) ||
      (molfile.match(/^M  END/gm) ?? []).length !== 1
    )
      throw Error("请提供一份 V2000 或 V3000 格式的 MOL 数据。");
  }
  const chem = await import("../octet/chem");
  await chem.ready;
  let mol: Mol;
  try {
    mol = smiles !== undefined ? chem.parseStructure(smiles) : chem.importStructure(molfile);
  } catch (error) {
    const kind = smiles !== undefined ? "SMILES" : "MOL";
    if (error instanceof RangeError) throw Error(kind + " 超出长度、原子数量或计算时间限制。", { cause: error });
    throw Error("无法解析 " + kind + "，请核对分子结构和格式。", { cause: error });
  }
  if (!mol.atoms.length || mol.arrows?.length) throw Error("输入必须包含分子结构。");
  if (smiles !== undefined) {
    const requested = Array.from((smiles as string).matchAll(/:(\d+)\]/g), (m) => Number(m[1]));
    const maps = new Set(mol.atoms.map((a) => a.map));
    if (requested.some((n) => !maps.has(n)))
      throw Error("未保留 SMILES 原子映射。请使用 1 至 9999 之间互不重复的映射编号。");
  }
  return mol;
}
