import { attachment, createResolvedArrow, editBend, setResolvedEnd, shiftSelection, type ArrowTargets, type ResolvedEnd, type Selection } from "./chemistry";
import { anchorRef, cloneIdentity, reconcileEditor, resolveAnchor, type AnchorRef, type Endpoint, type Slot } from "./editorState";
import { anchorMarks, drawingView } from "./drawing";
import { cleanScheme, type CleanScope } from "./scheme";
import { cleanSelection } from "./cleanup";
import { editNode, smoothStroke, type NodeEdit } from "./freehand";
import { editElectron, type ElectronEdit, markPosition } from "./marks";
import { deleteChosen, expandLabel, insertMol, pos, updateArrow, type P } from "./octet/edit";
import { distToPath } from "./octet/hit";
import { arrowPath, curved, type ArrowKind, type Atom, type Bond, type Mol } from "./octet/render";

export type EndInput = { point: P; anchor?: undefined } | { anchor: AnchorRef; point?: P };
export type Replacement = { kind: "nickname"; value: string } | { kind: "selection"; atomIds: string[] };
export const nicknames = ["H", "Me", "Et", "i-Pr", "t-Bu", "Ph", "Bn"] as const;

const reactiveOptions = {
  LG: ["Cl", "Br", "I", "LG"],
  Nu: ["OH", "SH", "CN", "Cl", "Br", "I", "Nu"],
} as const;

function reactiveSlot(id: string): id is keyof typeof reactiveOptions {
  return id === "LG" || id === "Nu";
}
export const groupOptions = (id: string): readonly string[] => reactiveSlot(id) ? reactiveOptions[id] : nicknames;
export const slotLabel = (id: string) => /^R[1-9]$/.test(id) ? "R" + "₀₁₂₃₄₅₆₇₈₉"[Number(id[1])] : id;

type StrokeInput = { samples: P[]; tolerance: number };
export type EditCommand =
  | ElectronEdit
  | { command: "scheme.clean"; selection?: CleanScope }
  | { command: "structure.clean"; atomIds: string[] }
  | ({ command: "arrow.setPath"; arrowId: string } & StrokeInput)
  | ({ command: "arrow.editNode"; arrowId: string } & NodeEdit)
  | { command: "arrow.create"; kind: ArrowKind; from: EndInput; to: EndInput; path?: StrokeInput; autoClearance?: boolean }
  | { command: "arrow.setAnchor"; arrowId: string; end: Endpoint; target: EndInput; autoClearance?: boolean }
  | { command: "arrow.setBend"; arrowId: string; point: P }
  | { command: "arrow.setTangents"; arrowId: string; end: Endpoint; point: P }
  | { command: "arrow.setHead"; arrowId: string; kind: "curved" | "fishhook" | "double" }
  | { command: "selection.move"; atomIds: string[]; arrowIds: string[]; bondIds: string[]; delta: P }
  | { command: "template.insert"; drawing: Mol; offset: P }
  | { command: "group.replace"; instanceId: string; slotId: string; occurrenceId?: string; replacement: Replacement; confirmExpanded?: boolean }
  | { command: "group.expand"; atomId: string }
  | { command: "group.unlink"; atomId: string };

export function pickEnd(mol: Mol, point: P, snap: boolean, targets: ArrowTargets): EndInput {
  const resolved = attachment(mol, point, snap, targets);
  const anchor = anchorRef(mol, resolved.tie);
  return anchor ? { point: resolved.point, anchor } : { point: resolved.point };
}

function resolveEnd(mol: Mol, input: EndInput, marks: () => ReturnType<typeof drawingView>["molecule"]["electrons"]): ResolvedEnd {
  if (input.point && !input.point.every(Number.isFinite)) throw new Error("箭头端点无效。");
  if (!input.anchor) return { point: input.point };
  const tie = resolveAnchor(mol, input.anchor);
  if (!tie) throw new Error("所选锚点已不存在。");
  if ("atom" in tie && tie.pair) {
    // A new arrow can select a stored pair before the first arrow makes it visible.
    const point = markPosition(marks(), tie.atom, tie.pair) ??
      (mol.gpPairMode && markPosition(drawingView({ ...mol, gpPairMode: undefined }).molecule.electrons, tie.atom, tie.pair));
    if (!point) throw new Error("所选孤对电子不可用。");
    return { point, tie };
  }
  if (input.point) return { point: input.point, tie };
  if ("atom" in tie) return { point: pos(mol, tie.atom), tie };
  const [a, b] = tie.bond.map(i => pos(mol, i));
  return { point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], tie };
}

export function slotsIn(mol: Mol) {
  const bySlot = new Map<string, { slot: Slot; roots: Atom[]; indices: number[] }>();
  mol.atoms.forEach((a, i) => {
    if (!a.gpSlot) return;
    const key = a.gpSlot.instanceId + "/" + a.gpSlot.slotId;
    const group = bySlot.get(key) ?? { slot: a.gpSlot, roots: [], indices: [] };
    group.roots.push(a);
    group.indices.push(i);
    bySlot.set(key, group);
  });
  return [...bySlot.values()];
}

function literal(labels: string[], links: Bond[], xy: P[]): Mol {
  return { atoms: labels.map((label, i) => ({ label, location: [xy[i][0], xy[i][1], 0] })), bonds: links };
}
const singleBond = (a: number, b: number): Bond => ({ atoms: [a, b], type: 1 });
function builtin(name: string): Mol {
  const chain = (labels: string[], xy: P[], links: [number, number][]) => literal(labels, links.map(([a, b]) => singleBond(a, b)), xy);
  switch (name) {
    case "H": return chain(["H"], [[0, 0]], []);
    case "Me": return chain(["C"], [[0, 0]], []);
    case "Et": return chain(["C", "C"], [[0, 0], [1, 0]], [[0, 1]]);
    case "i-Pr": return chain(["C", "C", "C"], [[0, 0], [.8, .6], [.8, -.6]], [[0, 1], [0, 2]]);
    case "t-Bu": return chain(["C", "C", "C", "C"], [[0, 0], [.5, .87], [1, 0], [.5, -.87]], [[0, 1], [0, 2], [0, 3]]);
    case "Ph":
    case "Bn": {
      const benzyl = name === "Bn", offset = benzyl ? 1 : 0;
      const ring: P[] = Array.from({ length: 6 }, (_, i) => [1 + offset - Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3)]);
      return literal(benzyl ? Array(7).fill("C") : Array(6).fill("C"),
        [...(benzyl ? [singleBond(0, 1)] : []),
          ...ring.map((_, i): Bond => ({ atoms: [i + offset, (i + 1) % 6 + offset], type: i % 2 ? 1 : 2 }))],
        benzyl ? [[0, 0], ...ring] : ring);
    }
    default: throw new Error("未知基团 " + name + "。");
  }
}

function selectedFragment(mol: Mol, ids: string[]): Mol {
  const picked = new Set(mol.atoms.flatMap((a, i) => a.gpId && ids.includes(a.gpId) ? [i] : []));
  const external = mol.bonds.filter(b => picked.has(b.atoms[0]) !== picked.has(b.atoms[1]));
  if (!picked.size || picked.size !== new Set(ids).size || external.length !== 1)
    throw new Error("请选择一个连通片段，且该片段只能通过一根键连接到其余结构。");
  const root = external[0].atoms.find(i => picked.has(i))!;
  const order = [root, ...[...picked].filter(i => i !== root)];
  const axes = mol.bonds.filter(b => b.atoms.every(i => picked.has(i)));
  const reached = new Set([root]), queue = [root];
  for (const i of queue) for (const b of axes) {
    const j = b.atoms.includes(i) ? b.atoms.find(k => k !== i) : undefined;
    if (j !== undefined && !reached.has(j)) { reached.add(j); queue.push(j); }
  }
  if (reached.size !== picked.size || order.some(i => mol.atoms[i].inner || mol.atoms[i].text || mol.atoms[i].centre))
    throw new Error("请选择一个由显式原子组成的连通片段。");
  const reindex = new Map(order.map((i, j) => [i, j]));
  const atoms = order.map(i => {
    const { gpId, gpPairs, gpDots, gpSlot, gpGroupRoot, gpExpanded, ...atom } = mol.atoms[i];
    return atom;
  });
  const bonds = axes.map(({ gpId, ...b }): Bond => ({ ...b, atoms: b.atoms.map(i => reindex.get(i)!) as [number, number] }));
  return { atoms, bonds };
}

function expandAwayFromInk(mol: Mol, index: number, fragment: Mol): Mol {
  const initial = expandLabel(mol, index, fragment);
  if (fragment.atoms.length < 2) return initial;
  const origin = pos(mol, index), root = fragment.atoms[0].location;
  const neighbors = fragment.bonds.filter(b => b.atoms.includes(0)).map(b => fragment.atoms[b.atoms[0] === 0 ? b.atoms[1] : b.atoms[0]].location);
  if (!neighbors.length) return initial;
  const dx = neighbors.reduce((sum, p) => sum + root[0] - p[0], 0), dy = neighbors.reduce((sum, p) => sum + root[1] - p[1], 0);
  const angle = Math.atan2(dy, dx);
  const reach = Math.max(...fragment.atoms.map(a => Math.hypot(a.location[0] - root[0], a.location[1] - root[1]))) + 1;
  const near = (p: P) => Math.hypot(p[0] - origin[0], p[1] - origin[1]) <= reach;
  const atoms = mol.atoms.flatMap((_, i) => i !== index && near(pos(mol, i)) ? [pos(mol, i)] : []);
  const paths = [
    ...(mol.arrows ?? []).map(a => arrowPath(a, 1).map(([x, y]): P => [x, -y])),
    ...mol.bonds.filter(b => !b.atoms.includes(index)).map(b => b.atoms.map(i => pos(mol, i))),
  ].filter(path => Math.min(...path.map(p => p[0])) <= origin[0] + reach &&
    Math.max(...path.map(p => p[0])) >= origin[0] - reach &&
    Math.min(...path.map(p => p[1])) <= origin[1] + reach &&
    Math.max(...path.map(p => p[1])) >= origin[1] - reach);
  function collisions(candidate: Mol) {
    let cost = 0;
    for (const bond of candidate.bonds.slice(mol.bonds.length)) {
      const [a, b] = bond.atoms.map(i => pos(candidate, i));
      for (let j = 0; j <= 8; j++) {
        const t = j / 8, point: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        for (const path of paths) cost += Math.max(0, .24 - distToPath(point, path));
        for (const atom of atoms) cost += Math.max(0, .54 - Math.hypot(point[0] - atom[0], point[1] - atom[1]));
      }
    }
    return cost;
  }
  let best = initial, cost = collisions(best);
  if (!cost) return best;
  for (const turn of [Math.PI / 6, -Math.PI / 6, Math.PI / 3, -Math.PI / 3]) {
    const candidate = expandLabel(mol, index, fragment, [Math.cos(angle + turn), Math.sin(angle + turn)]);
    const score = collisions(candidate) + Math.abs(turn) * .04;
    if (score < cost) { best = candidate; cost = score; }
    if (score < .05) break;
  }
  return best;
}

function groupExpansion(mol: Mol, index: number, fragment: Mol): Mol {
  const atom = mol.atoms[index];
  const next = expandAwayFromInk(mol, index, fragment);
  const root = fragment.atoms[0];
  // The label's connection atom keeps its identity, even after becoming an explicit element.
  next.atoms[index] = { ...root, location: atom.location, gpId: atom.gpId, gpPairs: atom.gpPairs, gpDots: atom.gpDots,
    gpSlot: atom.gpSlot, gpExpanded: true };
  for (let i = mol.atoms.length; i < next.atoms.length; i++) next.atoms[i] = { ...next.atoms[i], gpGroupRoot: atom.gpId };
  return next;
}

function reactiveFragment(role: keyof typeof reactiveOptions, choice: string, free: boolean, original: Atom): Mol {
  const charge = free ? -1 : undefined;
  const location: Atom["location"] = [0, 0, 0];
  const pairAngle = original.angles?.pair0 ?? 15;
  if (choice === role) {
    const donor = role === "Nu" && free;
    return { atoms: [{ label: "C", text: role, chemical: false, location, charge,
      pairs: donor ? 1 : undefined, angles: donor ? { pair0: pairAngle } : undefined }], bonds: [] };
  }
  if (choice === "CN") return {
    atoms: [{ label: "C", location, charge, implicitHCount: 0,
      pairs: free ? 1 : undefined, angles: free ? { pair0: pairAngle } : undefined },
    { label: "N", location: [1, 0, 0], implicitHCount: 0, pairs: 1 }],
    bonds: [{ atoms: [0, 1], type: 3 }],
  };
  const hydrogen = choice === "OH" || choice === "SH";
  const pairs = hydrogen ? (free ? 3 : 2) : (free ? 4 : 3);
  return { atoms: [{ label: hydrogen ? choice[0] : choice, location, charge, pairs,
    implicitHCount: hydrogen ? 1 : 0, angles: { pair0: pairAngle } }], bonds: [] };
}

function placeReactiveArrowEnds(mol: Mol, roots: Set<string | undefined>): Mol {
  if (!mol.arrows?.some(a => [a.fromOn, a.toOn].some(tie =>
    tie && "atom" in tie && tie.pair && roots.has(mol.atoms[tie.atom]?.gpId)))) return mol;
  const marks = anchorMarks(mol);
  return { ...mol, arrows: mol.arrows.map(arrow => {
    const next = { ...arrow };
    for (const end of ["from", "to"] as const) {
      const tie = end === "from" ? arrow.fromOn : arrow.toOn;
      if (!tie || !("atom" in tie) || !tie.pair || !roots.has(mol.atoms[tie.atom]?.gpId)) continue;
      const point = markPosition(marks, tie.atom, tie.pair);
      if (point) next[end] = point;
    }
    return next;
  }) };
}

function replaceGroup(mol: Mol, command: Extract<EditCommand, { command: "group.replace" }>): Mol {
  const group = slotsIn(mol).find(g => g.slot.instanceId === command.instanceId && g.slot.slotId === command.slotId);
  if (!group) throw new Error("模板基团已不存在。");
  if (command.occurrenceId !== undefined) {
    const indices = group.indices.filter(i => mol.atoms[i].gpSlot!.occurrenceId === command.occurrenceId);
    if (indices.length !== 1) throw new Error("请指定模板基团的一处位置。");
    group.indices = indices;
    group.roots = [mol.atoms[indices[0]]];
  }
  const { replacement } = command;
  const role = reactiveSlot(command.slotId) ? command.slotId : undefined;
  if (role && (replacement.kind !== "nickname" || !groupOptions(role).includes(replacement.value))) {
    throw new Error("请为以下位置选择支持的替换基团 " + role + "。");
  }
  const frag = role ? undefined : replacement.kind === "nickname" ? builtin(replacement.value) : selectedFragment(mol, replacement.atomIds);
  const roots = new Set(group.roots.map(a => a.gpId));
  const internals = new Set(mol.atoms.flatMap((a, i) => a.gpGroupRoot && roots.has(a.gpGroupRoot) ? [i] : []));
  if (group.roots.some(a => a.gpExpanded) && !command.confirmExpanded)
    throw new Error("关联的基团中有已展开的结构。请确认替换该结构，或先解除此处的关联。");
  const freeRoots = new Set<string | undefined>();
  for (const i of group.indices) {
    const edges = mol.bonds.filter(b => b.atoms.includes(i) && !b.atoms.some(j => internals.has(j)));
    if (edges.length === 0 && role) freeRoots.add(mol.atoms[i].gpId);
    else if (edges.length !== 1) throw new Error("每个连接到主体结构的基团只能有一个连接点。");
  }
  if (mol.bonds.some(b => b.atoms.some(i => internals.has(i)) &&
      b.atoms.some(i => !internals.has(i) && !roots.has(mol.atoms[i].gpId)))) {
    throw new Error("展开的基团还有其他外部连接，请先解除此处的关联再替换其他位置。");
  }
  let next = internals.size ? deleteChosen(mol, internals, new Set()) : mol;
  for (const id of roots) {
    const index = next.atoms.findIndex(a => a.gpId === id);
    const current = next.atoms[index];
    const root = { location: current.location, gpId: current.gpId, gpSlot: current.gpSlot, gpDots: current.gpDots };
    const atoms = next.atoms.slice();
    if (role && replacement.kind === "nickname") {
      const fragment = reactiveFragment(role, replacement.value, freeRoots.has(id), current);
      const [rootAtom] = fragment.atoms;
      if (fragment.atoms.length === 1) {
        atoms[index] = { ...rootAtom, ...root, gpPairs: current.gpPairs };
        next = { ...next, atoms };
      } else {
        const attached = next.arrows?.find(a => a.fromOn && "atom" in a.fromOn && a.fromOn.atom === index);
        next = groupExpansion(next, index, fragment);
        if (replacement.value === "CN" && freeRoots.has(id) && attached) {
          // Keep the carbon end of the free nucleophile facing the attacked object.
          const [x, y, z] = next.atoms[index].location;
          const dx = x - attached.to[0], dy = y - attached.to[1], norm = Math.hypot(dx, dy) || 1;
          const nitrogen = next.atoms.at(-1)!;
          next.atoms[next.atoms.length - 1] = { ...nitrogen, location: [x + dx / norm, y + dy / norm, z] };
        }
      }
    } else if (replacement.kind === "nickname" && replacement.value !== "H") {
      atoms[index] = { ...root, label: "C", text: replacement.value, inner: frag! };
      next = { ...next, atoms };
    } else {
      // A selected fragment preserves its chemistry as explicit atoms; an H is already a complete element.
      atoms[index] = { ...root, label: "C" };
      next = groupExpansion({ ...next, atoms }, index, frag!);
      if (replacement.kind === "nickname") next.atoms[index] = { ...next.atoms[index], gpExpanded: undefined };
    }
  }
  return role ? placeReactiveArrowEnds(next, roots) : next;
}

export function placementAfter(mol: Mol, drawing: Mol): P {
  if (!mol.atoms.length) return [0, 0];
  const right = Math.max(...mol.atoms.map(a => a.location[0]));
  const left = Math.min(...drawing.atoms.map(a => a.location[0]));
  return [right - left + 5, 0];
}

export function executeEdit(drawing: Mol, command: EditCommand, measure = () => drawingView(drawing).molecule.electrons) {
  const mol = drawing;
  let result: Mol;
  let selection: Selection | undefined;
  const warnings: string[] = [];
  switch (command.command) {
    case "scheme.clean": result = cleanScheme(mol, command.selection, warnings); break;
    case "structure.clean": result = cleanSelection(mol, command.atomIds); break;
    case "electron.add": case "electron.move": case "electron.remove":
      result = editElectron(mol, command); break;
    case "template.insert": {
      const inserted = insertMol(mol, cloneIdentity(reconcileEditor(undefined, command.drawing)), command.offset);
      result = inserted.mol;
      selection = { atoms: inserted.atoms, items: inserted.items, bonds: new Set() };
      break;
    }
    case "group.replace": result = replaceGroup(mol, command); break;
    case "group.expand": {
      const i = mol.atoms.findIndex(a => a.gpId === command.atomId);
      const atom = mol.atoms[i];
      if (!atom?.inner || atom.gpExpanded) throw new Error("请选择一个折叠的基团。");
      result = groupExpansion(mol, i, atom.inner);
      break;
    }
    case "group.unlink": {
      if (!mol.atoms.some(a => a.gpId === command.atomId && a.gpSlot)) throw new Error("请选择一个关联基团。");
      result = { ...mol, atoms: mol.atoms.map(a => a.gpId === command.atomId ? { ...a, gpSlot: undefined } :
        a.gpGroupRoot === command.atomId ? { ...a, gpGroupRoot: undefined } : a) };
      break;
    }
    case "selection.move": {
      const indices = (objects: { gpId?: string }[], ids: string[]) => new Set(objects.flatMap((a, i) => a.gpId && ids.includes(a.gpId) ? [i] : []));
      result = shiftSelection(mol, { atoms: indices(mol.atoms, command.atomIds), bonds: indices(mol.bonds, command.bondIds),
        items: new Set(mol.arrows?.filter(a => a.gpId && command.arrowIds.includes(a.gpId)).map(a => a.id)) }, command.delta);
      break;
    }
    case "arrow.create": {
      const [next] = createResolvedArrow(mol, command.kind, resolveEnd(mol, command.from, measure), resolveEnd(mol, command.to, measure));
      const arrow = next.arrows?.at(-1);
      result = next;
      if (next === mol || !arrow || !curved(arrow)) break;
      if (command.path) result = updateArrow(next, arrow.id, {
        gpSmooth: true, curve: smoothStroke([arrow.from, ...command.path.samples, arrow.to], command.path.tolerance), bend: undefined,
      });
      if (command.autoClearance && (command.from.anchor?.kind === "atom" || command.to.anchor?.kind === "atom")) {
        result = updateArrow(result, arrow.id, { gpRoute: {
          ...(command.from.anchor?.kind === "atom" ? { from: "auto" } : {}),
          ...(command.to.anchor?.kind === "atom" ? { to: "auto" } : {}),
        } });
      }
      break;
    }
    default: {
      const arrow = mol.arrows?.find(a => a.gpId === command.arrowId);
      if (!arrow) throw new Error("所选箭头已不存在。");
      if (command.command === "arrow.setPath") {
        if (!curved(arrow)) throw new Error("请选择机理箭头。");
        result = updateArrow(mol, arrow.id, { gpSmooth: true, curve: smoothStroke([arrow.from, ...command.samples, arrow.to], command.tolerance),
          bend: undefined, tangents: undefined });
      } else if (command.command === "arrow.editNode") {
        if (!arrow.curve || !curved(arrow)) throw new Error("请选择手绘箭头。");
        result = updateArrow(mol, arrow.id, { gpSmooth: true, curve: editNode(arrow.curve, command) });
      } else if (arrow.curve && (command.command === "arrow.setBend" || command.command === "arrow.setTangents")) {
        throw new Error("请拖动路径节点来调整手绘箭头的形状。");
      } else if (command.command === "arrow.setAnchor") result = setResolvedEnd(mol, arrow, command.end, resolveEnd(mol, command.target, measure), command.autoClearance);
      else if (command.command === "arrow.setBend") result = editBend(mol, arrow, command.point);
      else if (command.command === "arrow.setHead") result = updateArrow(mol, arrow.id,
        { kind: command.kind, start: undefined, end: undefined, bend: arrow.bend ?? (curved(arrow) ? 0 : .26) });
      else {
        const [dx, dy] = [arrow.to[0] - arrow.from[0], arrow.to[1] - arrow.from[1]];
        const [x, y] = [command.point[0] - arrow[command.end][0], command.point[1] - arrow[command.end][1]];
        const d = dx * dx + dy * dy;
        if (!d || !curved(arrow)) throw new Error("请选取起点和终点不同的弯箭头。");
        const clamp = (v: number) => Math.max(-2, Math.min(2, v));
        const point: P = [clamp((x * dx + y * dy) / d), clamp((y * dx - x * dy) / d)];
        const bend = (4 / 3) * (arrow.bend ?? 0);
        const tangents = arrow.tangents ?? { start: [1 / 3, bend] as P, end: [-1 / 3, bend] as P };
        result = updateArrow(mol, arrow.id, { tangents: { ...tangents, [command.end === "from" ? "start" : "end"]: point } });
      }
    }
  }
  const next = reconcileEditor(mol, result);
  if (next.arrows?.some(a => a.fromMissing || a.toMissing)) warnings.push("箭头端点需要重新指定锚点。");
  return { mol: next, selection, warnings };
}
