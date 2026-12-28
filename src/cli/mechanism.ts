import { standardize } from "../cleanup";
import { cloneIdentity, reconcileEditor } from "../editorState";
import { bounds, fragments, merge, moveAtoms, pickAtoms, type P } from "../octet/edit";
import type { Mol } from "../octet/render";
import { fields, point } from "./editorInput";
import { readMechanism, validId, validateChanges, type Change, type Link, type Step } from "./mechanismData";
import {
  atomIndex,
  changed,
  delta,
  expand,
  fail,
  lookup,
  replay,
  states,
  steps,
  strings,
  synchronize,
} from "./mechanismGraph";
import type { Context, Spec } from "./types";

export { checkDrawing } from "./mechanismChecks";
export { darzensExample } from "./mechanismExample";

export const mechanismSpecs: Spec = {
  "step.define": {
    description:
      "用代表原子定义反应物和产物。mapping 和 copies 分别为 [反应物,产物] 和 [前一步产物,反应物] 的配对，默认按映射编号匹配。complete:true 要求守恒。",
    required: ["id", "reactants", "products"],
    optional: ["from", "mapping", "copies", "arrows", "complete"],
    example: {
      op: "step.define",
      id: "s1",
      reactants: ["r:1"],
      products: ["p:1"],
      mapping: [["r:1", "p:1"]],
      arrows: ["reaction"],
    },
  },
  "step.derive": {
    description:
      "复制反应物，只对产物应用 changes。键级 0 表示断键，1 至 3 表示成键或更改键级。原子可改 charge、pairs、radical、hydrogens（null 恢复自动氢计数）。from 复制上一步产物，carry 选择子集。映射 n 生成 id:n（产物）和 id.in:n（复制的反应物）。names 和 inputNames 将新别名映射到源引用。偏移量为相对值，positions 按反应物引用指定产物原子的绝对坐标，以键长为单位。默认自动排列产物。",
    required: ["id", "changes"],
    optional: [
      "from",
      "reactants",
      "carry",
      "inputOffset",
      "inputNames",
      "names",
      "offset",
      "positions",
      "arrows",
      "complete",
    ],
    example: {
      op: "step.derive",
      id: "s1",
      reactants: ["rx:1", "nu:3"],
      changes: [
        { a: "rx:1", b: "rx:2", order: 0 },
        { a: "nu:3", b: "rx:1", order: 1 },
        { atom: "nu:3", charge: 0 },
        { atom: "rx:2", charge: -1 },
      ],
      arrows: ["reaction"],
      complete: true,
    },
  },
  "step.attach": {
    description:
      "将额外的反应箭头或电子转移箭头关联到指定步骤。所附条件自动跟随。",
    required: ["id", "arrows"],
    example: { op: "step.attach", id: "s1", arrows: ["arrow1"] },
  },
  "step.replay": {
    description:
      "用当前反应物和已存储的变更重算这一步的产物，保留对象标识、位置和锚点。产物被独立编辑或映射不完整时停止。",
    required: ["id"],
    example: { op: "step.replay", id: "s2" },
  },
  "step.sync": {
    description:
      "显式更新后续指定步骤中的关联副本。downstream 也会沿所列路径重新推导产物。目标被编辑或锚点失效时取消整批操作。",
    required: ["from", "to", "scope"],
    example: { op: "step.sync", from: "s1", to: ["s2", "s3"], scope: "downstream" },
  },
};
export const isMechanismOp = (op: string) => Object.hasOwn(mechanismSpecs, op);

function uniqueMaps(mol: Mol, ids: string[]) {
  const index = atomIndex(mol),
    labels = new Map<number, string>();
  for (const id of ids) {
    const a = mol.atoms[index.get(id)!];
    if (!a) fail("找不到映射的原子", undefined, [id]);
    const n = a.map;
    if (!n) continue;
    if (labels.has(n)) fail("重复的映射编号 " + n + " 出现在反应同一侧", undefined, [labels.get(n)!, id]);
    labels.set(n, id);
  }
  return labels;
}
function pairing(mol: Mol, left: string[], right: string[], pairs: unknown, ctx: Context): Link[] {
  const a = uniqueMaps(mol, left),
    b = uniqueMaps(mol, right);
  if (pairs === undefined) return [...a].filter(([n]) => b.has(n)).map(([n, id]) => [id, b.get(n)!]);
  if (!Array.isArray(pairs)) fail("请提供原子引用的配对列表");
  return pairs.map((p) => {
    if (!Array.isArray(p) || p.length !== 2) fail("请提供两个原子引用");
    return [ctx.id(mol, p[0], "atom"), ctx.id(mol, p[1], "atom")];
  });
}
function bind(mol: Mol, prefix: string, links: Link[], names: unknown, ctx: Context) {
  const map = new Map(links);
  for (const [n, id] of uniqueMaps(
    mol,
    links.map(([, id]) => id)
  ))
    ctx.bind(prefix + ":" + n, id);
  if (names === undefined) return;
  if (!names || typeof names !== "object" || Array.isArray(names)) fail("请提供从别名到引用的映射对象");
  for (const [alias, ref] of Object.entries(names)) {
    if (typeof ref !== "string") fail("请指定原子引用 " + alias);
    const target = map.get(ctx.id(mol, ref, "atom"));
    if (!target) fail("别名来源不在当前步骤内 " + ref);
    ctx.bind(alias, target);
  }
}

function copy(mol: Mol, ids: string[]) {
  const index = atomIndex(mol);
  const indices = ids.map((id) => index.get(id) ?? fail("找不到源原子", undefined, [id])).sort((a, b) => a - b);
  const fragment = cloneIdentity(pickAtoms(mol, indices));
  const links: Link[] = indices.map((i, k) => [mol.atoms[i].gpId!, fragment.atoms[k].gpId!]);
  return { fragment, links };
}

function packed(mol: Mol, ctx: Context, id: string) {
  const groups = fragments(mol, false),
    warnings: string[] = [];
  mol = standardize(
    mol,
    groups.filter((g) => g.length > 1),
    warnings
  );
  for (const message of warnings) ctx.issues.push({ severity: "warning", code: "STEP_LAYOUT", step: id, message });
  const atoms = mol.atoms.slice();
  let cursor = 0;
  for (const group of groups) {
    const xs = group.map((i) => atoms[i].location[0]),
      ys = group.map((i) => atoms[i].location[1]);
    const dx = cursor - Math.min(...xs),
      dy = -(Math.max(...ys) + Math.min(...ys)) / 2;
    for (const i of group) {
      const [x, y, z] = atoms[i].location;
      atoms[i] = { ...atoms[i], location: [x + dx, y + dy, z] };
    }
    cursor = Math.max(...xs) + dx + 2;
  }
  return { ...mol, atoms };
}

function derive(mol: Mol, s: Step, op: any, ctx: Context) {
  if (s.from) {
    const previous = lookup(mol, s.from);
    const selected = op.carry === undefined ? previous.products : expand(mol, strings(op.carry, "carry"), ctx);
    if (!selected.length || selected.some((id) => !previous.products.includes(id)))
      fail("carry 必须选择此步骤的完整产物 " + previous.id);
    const expanded = expand(mol, selected, ctx);
    if (expanded.length !== selected.length)
      fail("来源新增了未映射的连接，请先修订步骤", s.from, selected);
    const { fragment, links } = copy(mol, selected);
    const [x0, y0] = bounds(mol)!,
      [x, , , y] = bounds(fragment)!;
    mol = merge(mol, fragment, op.inputOffset === undefined ? [x0 - x, y0 - y - 3] : point(op.inputOffset));
    s.copies = links;
    s.reactants.push(...links.map(([, id]) => id));
    bind(mol, s.id + ".in", links, op.inputNames, ctx);
  } else if (op.carry !== undefined || op.inputNames !== undefined || op.inputOffset !== undefined)
    fail("复制选项需要指定 from");
  if (!s.reactants.length) fail("请提供反应物或前一步骤");
  if (!Array.isArray(op.changes)) fail("请提供 changes 数组");
  const resolve = (ref: string) => ctx.id(mol, ref, "atom");
  s.changes = op.changes.map((c: Change) => {
    if (c && "a" in c) return { ...c, a: resolve(c.a), b: resolve(c.b) };
    if (c && "atom" in c) return { ...c, atom: resolve(c.atom) };
    return fail("请指定键或原子的变更");
  });
  validateChanges(s.changes, new Set(s.reactants));
  const { fragment, links } = copy(mol, s.reactants),
    map = new Map(links);
  let products = delta(fragment, s.changes, map);
  if (op.offset === undefined && op.positions === undefined) {
    products = packed(products, ctx, s.id);
    const [, , x] = bounds(mol)!,
      [, bottom, , top] = bounds(fragment)!;
    mol = merge(mol, products, [x + 5, (bottom + top) / 2]);
  } else {
    const offset: P = op.offset === undefined ? [0, 0] : point(op.offset);
    products = moveAtoms(products, new Set(products.atoms.keys()), offset);
    if (op.positions !== undefined) {
      if (!op.positions || typeof op.positions !== "object" || Array.isArray(op.positions))
        fail("请按原子引用指定 positions");
      const index = atomIndex(products);
      for (const [ref, xy] of Object.entries(op.positions)) {
        const i = index.get(map.get(resolve(ref))!);
        if (i === undefined) fail("位置指向步骤外的原子 " + ref);
        const [x, y] = point(xy),
          atom = products.atoms[i];
        products.atoms[i] = { ...atom, location: [x, y, atom.location[2]] };
      }
    }
    mol = merge(mol, products, [0, 0]);
  }
  s.mapping = links;
  s.products = links.map(([, id]) => id);
  bind(mol, s.id, links, op.names, ctx);
  return mol;
}

export function applyMechanism(before: Mol, op: any, ctx: Context): Mol {
  if (!isMechanismOp(op.op)) fail("未知的机理操作");
  const { required = [], optional = [] } = mechanismSpecs[op.op];
  fields(op, ["op", ...required, ...optional]);
  for (const field of required) if (op[field] === undefined) fail("缺少 " + field);
  if (op.op === "step.sync") return synchronize(before, op);
  if (op.op === "step.replay") return replay(before, op.id);
  const list = steps(before);
  const arrows = strings(op.arrows === undefined ? [] : op.arrows, "arrows").map((ref) => ctx.id(before, ref, "arrow"));
  if (op.op === "step.attach") {
    const step = lookup(before, op.id);
    return {
      ...before,
      gpMechanism: {
        steps: list.map((s) => (s === step ? { ...s, arrows: [...new Set([...s.arrows, ...arrows])] } : s)),
      },
    };
  }
  if (!validId(op.id) || /^\d+$/.test(op.id) || list.some((s) => s.id === op.id))
    fail("步骤 id 须唯一，不能是纯数字，只允许字母、数字、下划线和连字符");
  if (op.complete !== undefined && typeof op.complete !== "boolean") fail("complete 须为布尔值");
  const step: Step = {
    id: op.id,
    mode: op.op === "step.define" ? "define" : "derive",
    complete: op.complete === true,
    reactants: expand(before, strings(op.reactants === undefined ? [] : op.reactants, "reactants"), ctx),
    products: [],
    mapping: [],
    copies: [],
    changes: [],
    arrows,
    baseline: [],
  };
  if (op.from !== undefined) step.from = lookup(before, op.from).id;
  let mol = before;
  if (step.mode === "define") {
    step.products = expand(before, strings(op.products, "products"), ctx);
    step.mapping = pairing(mol, step.reactants, step.products, op.mapping, ctx);
    if (step.from) step.copies = pairing(mol, lookup(mol, step.from).products, step.reactants, op.copies, ctx);
    else if (op.copies !== undefined) fail("使用 copies 时请指定 from");
  } else {
    mol = reconcileEditor(before, derive(before, step, op, ctx));
  }
  const current = states(mol);
  step.baseline = [...step.reactants, ...step.products].map((id) => [id, current.get(id)!]);
  return { ...mol, gpMechanism: readMechanism({ steps: [...list, step] }) };
}

export function stepIds(mol: Mol, step: string): string[] {
  const s = lookup(mol, String(step)),
    ids = new Set([...s.reactants, ...s.products, ...s.arrows]);
  for (const b of mol.bonds) if (b.atoms.every((i) => ids.has(mol.atoms[i].gpId!))) ids.add(b.gpId!);
  const arrows = new Set(mol.arrows?.filter((a) => ids.has(a.gpId!)).map((a) => a.id));
  for (const c of mol.captions ?? []) if (c.on && arrows.has(c.on.arrow)) ids.add(c.gpId!);
  return [...ids];
}
export function describeSteps(mol: Mol) {
  const now = states(mol);
  return steps(mol).map(({ baseline, ...s }, i) => ({
    ...s,
    number: i + 1,
    edited: changed({ ...s, baseline }, now, [...s.reactants, ...s.products]),
  }));
}
export function affectedSteps(before: Mol, after: Mol): string[] {
  const old = states(before),
    now = states(after),
    affected = new Set<string>();
  const chemistry = new Set<string>();
  const positions = new Map(before.atoms.map((a) => [a.gpId, JSON.stringify([a.location, a.angles, a.gpDots, a.size, a.scale])]));
  const moved = new Set(
    after.atoms
      .filter((a) => JSON.stringify([a.location, a.angles, a.gpDots, a.size, a.scale]) !== positions.get(a.gpId))
      .map((a) => a.gpId)
  );
  const globalStyleChanged = before.gpPairMode !== after.gpPairMode || JSON.stringify(before.style) !== JSON.stringify(after.style);
  const line = (b: Mol["bonds"][number]) => JSON.stringify([b.line, b.bold, b.spacing]);
  const widths = new Map(before.bonds.map(b => [b.gpId, line(b)]));
  for (const b of after.bonds) {
    if (widths.has(b.gpId) && line(b) !== widths.get(b.gpId))
      for (const i of b.atoms) moved.add(after.atoms[i].gpId);
  }
  const prior = new Map(steps(before).map((s) => [s.id, s]));
  const marks = (m: Mol, s: Step) => {
    const ids = new Set(s.arrows),
      arrows = m.arrows?.filter((a) => ids.has(a.gpId!));
    const numbers = new Set(arrows?.map((a) => a.id));
    return JSON.stringify([arrows, m.captions?.filter((c) => c.on && numbers.has(c.on.arrow))]);
  };
  for (const s of steps(after)) {
    const prev = prior.get(s.id);
    const members = [...s.reactants, ...s.products];
    // Only chemical changes can affect later copies. A bend, caption or a
    // repositioning belongs to the current step's independent drawing.
    if (!prev || (s.from && chemistry.has(s.from)) || members.some((id) => old.get(id) !== now.get(id)))
      chemistry.add(s.id);
    if (
      globalStyleChanged || chemistry.has(s.id) ||
      JSON.stringify(prev) !== JSON.stringify(s) ||
      members.some((id) => moved.has(id)) ||
      marks(before, s) !== marks(after, s)
    )
      affected.add(s.id);
  }
  return [...affected];
}
