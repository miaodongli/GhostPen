import { reconcileEditor, newId } from "../editorState";
import type { Atom, Bond, Mol } from "../octet/render";
import { fragments } from "../octet/edit";
import type { Change, Link, Step } from "./mechanismData";
import type { Context } from "./types";

export const atomIndex = (mol: Mol) => new Map(mol.atoms.map((a, i) => [a.gpId!, i]));
export const key = (a: string, b: string) => [a, b].sort().join("/");
export function fail(message: string, step?: string, ids?: string[], code = "INVALID_STEP"): never {
  throw Object.assign(new Error(message), { code, step, ids });
}
export const steps = (mol: Mol) => mol.gpMechanism?.steps ?? [];
export function lookup(mol: Mol, id: string) {
  const list = steps(mol);
  return (
    list.find((s) => s.id === id) ??
    (/^[1-9]\d*$/.test(id) ? list[Number(id) - 1] : undefined) ??
    fail("未知步骤 " + id, id)
  );
}
export function strings(v: unknown, name: string): string[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x)) fail(name + " 必须为引用数组");
  return v;
}
export function expand(mol: Mol, refs: string[], ctx: Context): string[] {
  const ids = new Set(refs.map((r) => ctx.id(mol, r, "atom")));
  return fragments(mol, false).flatMap((group) => {
    const all = group.map((i) => mol.atoms[i].gpId!);
    return all.some((id) => ids.has(id)) ? all : [];
  });
}

// A baseline covers the attributes that propagation can replace and the identities
// of incident bonds. Sorting by identity survives desktop index renumbering.
export function states(mol: Mol): Map<string, string> {
  const edges: string[][] = mol.atoms.map(() => []);
  for (const b of mol.bonds) {
    const [i, j] = b.atoms;
    for (const [a, c] of [
      [i, j],
      [j, i],
    ])
      edges[a]?.push(
        JSON.stringify([
          mol.atoms[c]?.gpId,
          b.gpId,
          b.type,
          b.stereo || 0,
          b.stereo ? a === i : null,
          b.display,
          b.query,
        ])
      );
  }
  return new Map(
    mol.atoms.map((a, i) => [
      a.gpId!,
      JSON.stringify([
        a.label,
        a.text,
        a.charge || 0,
        a.isotope,
        a.pairs || 0,
        a.radical || 0,
        a.implicitHCount,
        a.map,
        a.enhanced,
        a.gpDots?.map((d) => d.id) ?? [],
        a.gpExpanded || false,
        edges[i].sort(),
      ]),
    ])
  );
}
export function changed(s: Step, state: Map<string, string>, ids: string[]) {
  const baseline = new Map(s.baseline);
  return ids.filter((id) => !state.has(id) || state.get(id) !== baseline.get(id));
}

export function delta(mol: Mol, changes: Change[], map: Map<string, string>): Mol {
  const ids = atomIndex(mol),
    atoms = mol.atoms.slice(),
    bonds = mol.bonds.slice();
  const index = (id: string) => ids.get(map.get(id)!) ?? fail("变更引用了未映射的原子", undefined, [id]);
  for (const c of changes) {
    if ("atom" in c) {
      const i = index(c.atom);
      const a = { ...atoms[i] };
      if (c.charge !== undefined) a.charge = c.charge || undefined;
      if (c.pairs !== undefined) a.pairs = c.pairs || undefined;
      if (c.radical !== undefined) a.radical = c.radical || undefined;
      if (c.hydrogens !== undefined) a.implicitHCount = c.hydrogens ?? undefined;
      atoms[i] = a;
    } else {
      const i = index(c.a),
        j = index(c.b);
      const k = bonds.findIndex((b) => b.atoms.includes(i) && b.atoms.includes(j));
      if (k < 0) {
        if (!c.order) fail("无法断开不存在的键", undefined, [c.a, c.b]);
        bonds.push({ gpId: newId(), type: c.order, atoms: [i, j] });
      } else if (!c.order) {
        bonds.splice(k, 1);
      } else if (bonds[k].type !== c.order) {
        bonds[k] = { ...bonds[k], type: c.order, display: undefined, stereo: undefined, position: undefined };
      }
    }
  }
  return { ...mol, atoms, bonds };
}

function conflict(s: Step, msg: string, ids: string[]): never {
  return fail("步骤 " + s.id + " 发生冲突， " + msg, s.id, ids, "STEP_CONFLICT");
}

// Replay onto an isolated graph, then update only the mapped part of the destination.
// Keep existing IDs for matching bonds, atom positions, arrow ties and the user's ink.
function transfer(mol: Mol, step: Step, links: Link[], changes: Change[]) {
  const indices = atomIndex(mol),
    map = new Map(links),
    dst = new Set(map.values());
  const missing = links.flat().filter((id) => !indices.has(id));
  if (missing.length) conflict(step, "映射原子已删除", missing);
  const targets = [...dst];
  const dirty = changed(step, states(mol), targets);
  if (dirty.length) conflict(step, "目标已被独立编辑", dirty);
  const incoming = new Map(links.map(([src, id]) => [id, mol.atoms[indices.get(src)!]]));
  const replace = (target: Atom): Atom => {
    const source = incoming.get(target.gpId!);
    if (!source) return target;
    if (source.centre || target.centre || source.inner || target.inner || source.gpExpanded !== target.gpExpanded)
      conflict(step, "不支持此投影或折叠基团，请修订映射", [target.gpId!]);
    return {
      ...target,
      label: source.label,
      text: source.text,
      charge: source.charge,
      isotope: source.isotope,
      radical: source.radical,
      pairs: source.pairs,
      implicitHCount: source.implicitHCount,
      enhanced: source.enhanced,
    };
  };
  const atoms = mol.atoms.map(replace);
  const keep: Bond[] = [],
    destination = new Map<string, Bond>(),
    inherited: Bond[] = [];
  for (const b of mol.bonds) {
    const [a, c] = b.atoms.map((i) => mol.atoms[i].gpId!);
    if (dst.has(a) !== dst.has(c)) conflict(step, "目标映射不完整", [a, c]);
    if (dst.has(a) && dst.has(c)) destination.set(key(a, c), b);
    else keep.push(b);
    if (map.has(a) !== map.has(c)) conflict(step, "来源新增了未映射的连接", [a, c]);
    if (map.has(a) && map.has(c)) {
      inherited.push({ ...b, atoms: [indices.get(map.get(a)!)!, indices.get(map.get(c)!)!] });
    }
  }
  let result: Mol;
  try {
    result = delta({ atoms, bonds: inherited }, changes, map);
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "INVALID_STEP")
      conflict(step, e.message, "ids" in e && Array.isArray(e.ids) ? e.ids : targets);
    throw e;
  }
  const bonds = result.bonds.map((b) => {
    const [a, c] = b.atoms.map((i) => mol.atoms[i].gpId!);
    const old = destination.get(key(a, c));
    if (!old) return { ...b, gpId: newId() };
    return { ...old, atoms: b.atoms, type: b.type, stereo: b.stereo, display: b.display, query: b.query };
  });
  // Leave unchanged bond positions in the drawing's array intact. Index-based
  // desktop selections and drawing order must not change on an idempotent sync.
  const updated = new Map([...keep, ...bonds].map((b) => [b.gpId, b]));
  const ordered: Bond[] = [];
  for (const old of mol.bonds) {
    const b = updated.get(old.gpId);
    if (b) ordered.push(b);
    updated.delete(old.gpId);
  }
  const next = reconcileEditor(mol, { ...mol, atoms: result.atoms, bonds: [...ordered, ...updated.values()] });
  for (const [i, a] of (next.arrows ?? []).entries()) {
    const before = mol.arrows![i];
    if ((before.fromOn && !a.fromOn) || (before.toOn && !a.toOn))
      conflict(step, "继续同步会使电子转移箭头脱离锚点", [a.gpId!]);
  }
  return next;
}

function refresh(mol: Mol, s: Step, touched: Set<string>): Step {
  const now = states(mol);
  return { ...s, baseline: s.baseline.map(([id, old]) => [id, touched.has(id) ? now.get(id)! : old]) };
}
function replayProducts(mol: Mol, s: Step) {
  if (s.mode !== "derive") conflict(s, "显式指定的产物没有可重放的变更", s.products);
  return transfer(mol, s, s.mapping, s.changes);
}
export function replay(mol: Mol, id: string) {
  const s = lookup(mol, id);
  const next = replayProducts(mol, s);
  const refreshed = refresh(next, s, new Set(s.products));
  return { ...next, gpMechanism: { steps: steps(mol).map((old) => (old === s ? refreshed : old)) } };
}

export function synchronize(mol: Mol, op: { from: string; to: string[]; scope: "copies" | "downstream" }) {
  if (!["copies", "downstream"].includes(op.scope)) fail("scope 应为 copies 或 downstream");
  const source = lookup(mol, op.from);
  const targets = new Set(strings(op.to, "to").map((id) => lookup(mol, id).id));
  if (!targets.size || targets.has(source.id)) fail("请指定至少一个后续步骤");
  const updated = new Set([source.id]),
    plan: Step[] = [];
  for (const s of steps(mol)) {
    if (!targets.has(s.id)) {
      plan.push(s);
      continue;
    }
    if (!s.from || !updated.has(s.from) || !s.copies.length)
      conflict(s, "指定步骤之间没有关联路径", []);
    mol = transfer(mol, s, s.copies, []);
    const touched = new Set(s.copies.map(([, id]) => id));
    if (op.scope === "downstream") {
      mol = replayProducts(mol, s);
      s.products.forEach((id) => touched.add(id));
      updated.add(s.id);
    }
    plan.push(refresh(mol, s, touched));
  }
  return { ...mol, gpMechanism: { steps: plan } };
}
