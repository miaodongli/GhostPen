import { holds, tieable } from "../octet/arrowlink";
import { problems, valences } from "../octet/check";
import { bondOrders } from "../octet/edit";
import { hydrogens, orderOf, type Atom, type Arrow, type ArrowEnd, type Mol } from "../octet/render";
import { atomIndex, changed, key, states, steps } from "./mechanismGraph";
import type { Step } from "./mechanismData";
import type { Issue } from "./types";

const simple = (a: Atom) =>
  !a.query && !a.inner && !a.text && !a.centre && /^(H|D|B|C|N|O|F|Si|P|S|Cl|Br|I)$/.test(a.label);
function local(m: Mol, issues: Issue[]) {
  const keys = new Set<string>();
  for (const b of m.bonds) {
    const [i, j] = b.atoms;
    const k = key(String(i), String(j));
    if (i === j || !m.atoms[i] || !m.atoms[j] || keys.has(k))
      issues.push({
        code: "INVALID_BOND",
        severity: "error",
        message: "存在悬空键、重复键或自连接键。",
        ids: [b.gpId!],
      });
    keys.add(k);
  }
  if (issues.length) return;
  for (const p of problems(m, undefined, true)) {
    if (p.type === "isolated") continue;
    const atom = m.atoms[p.atom!],
      id = atom?.gpId ?? m.bonds[p.bond!]?.gpId;
    const hard = p.type === "valence" && atom && simple(atom) && /^(H|D|B|C|N|O|F)$/.test(atom.label);
    issues.push({
      code: p.type.toUpperCase(),
      severity: hard ? "error" : "warning",
      message: p.message,
      ids: id ? [id] : [],
    });
  }
  const orders = bondOrders(m),
    unsupported: string[] = [];
  for (const [i, a] of m.atoms.entries()) {
    if (!simple(a)) {
      unsupported.push(a.gpId!);
      continue;
    }
    const max = valences(a.label, a.charge ?? 0)?.at(-1);
    if (
      max !== undefined &&
      a.implicitHCount !== undefined &&
      a.implicitHCount + orders[i] > max &&
      Number.isInteger(orders[i])
    )
      issues.push({
        code: "HYDROGEN_VALENCE",
        severity: "error",
        message: "显式氢数超过可用价态允许的上限。",
        ids: [a.gpId!],
      });
  }
  if (unsupported.length)
    issues.push({
      severity: "unchecked",
      code: "UNSUPPORTED_ATOMS",
      message: "尚未全面检查基团、查询结构、投影或少见元素。",
      ids: unsupported,
    });
  for (const a of m.arrows ?? []) {
    if (!tieable(a)) continue;
    for (const end of ["from", "to"] as const) {
      const tie = a[(end + "On") as "fromOn" | "toOn"];
      if (a[(end + "Missing") as "fromMissing" | "toMissing"] || (tie && !holds(m, tie))) {
        issues.push({
          code: "MISSING_ANCHOR",
          severity: "error",
          message: "电子转移箭头的" + (end === "from" ? "起点" : "终点") + "锚点失效。",
          ids: [a.gpId!],
        });
      } else if (!tie) {
        issues.push({
          code: "FREE_ARROW",
          severity: "unchecked",
          message: "没有锚点，无法追踪" + (end === "from" ? "起点" : "终点") + "。",
          ids: [a.gpId!],
        });
      }
    }
  }
  for (const c of m.captions ?? [])
    if (c.on && !m.arrows?.some((a) => a.id === c.on!.arrow))
      issues.push({
        severity: "error",
        code: "MISSING_CONDITION_ARROW",
        message: "反应条件引用了已删除的箭头。",
        ids: [c.gpId!],
      });
}

function balance(m: Mol, s: Step, orders: number[], index: Map<string, number>, issues: Issue[]) {
  const counts = new Map<string, number>();
  let charge = 0,
    unsupported = false;
  const add = (el: string, n: number) => counts.set(el, (counts.get(el) ?? 0) + n);
  function side(ids: string[], sign: number) {
    for (const id of ids) {
      const i = index.get(id)!,
        a = m.atoms[i];
      if (!simple(a)) unsupported = true;
      add((a.isotope ?? "") + a.label, sign);
      charge += sign * (a.charge ?? 0);
      add("H", sign * (a.implicitHCount ?? hydrogens(a.label, a.charge ?? 0, orders[i], a.radical)));
    }
  }
  side(s.reactants, -1);
  side(s.products, 1);
  const severity = unsupported ? "unchecked" : s.complete ? "error" : "warning";
  const ids = [...s.reactants, ...s.products];
  const delta = Object.fromEntries([...counts].filter(([, n]) => n));
  if (Object.keys(delta).length)
    issues.push({
      severity,
      code: "ATOM_BALANCE",
      message: "反应前后的元素总数不一致，已计入隐式氢。",
      step: s.id,
      delta,
      ids,
    });
  if (charge)
    issues.push({
      severity,
      code: "CHARGE_BALANCE",
      message: "产物总电荷减去反应物总电荷为 " + charge + "。",
      step: s.id,
      delta: charge,
      ids,
    });
  if (s.mapping.length !== s.reactants.length || s.mapping.length !== s.products.length)
    issues.push({
      severity: "unchecked",
      code: "PARTIAL_MAPPING",
      message: "部分原子没有映射，无法完整核对对应关系。",
      step: s.id,
    });
  for (const [a, b] of s.mapping) {
    const left = m.atoms[index.get(a)!],
      right = m.atoms[index.get(b)!];
    if (
      left.label !== right.label ||
      left.isotope !== right.isotope ||
      (left.map && right.map && left.map !== right.map)
    )
      issues.push({
        severity,
        code: "ATOM_IDENTITY",
        message: "对应原子的元素、同位素或映射编号不一致。",
        step: s.id,
        ids: [a, b],
      });
  }
}

// Cross-check electron paths with the specified chemistry, without inferring mechanisms
// from proximity. These are diagnostics only, never new bonds or automatic charges.
function arrows(
  m: Mol,
  s: Step,
  assigned: Arrow[],
  edges: Map<string, number>,
  issues: Issue[],
  index: Map<string, number>,
  orders: number[]
) {
  const product = new Map(s.mapping),
    source = new Map(s.mapping.map(([l, r]) => [r, l])),
    inputs = new Set(s.reactants);
  const refs = (e: ArrowEnd) => ("bond" in e ? e.bond : [e.atom]).map((i) => m.atoms[i]?.gpId!);
  const flow = assigned.filter(tieable);
  if (!flow.length) {
    issues.push({
      severity: "unchecked",
      code: "NO_ELECTRON_PATH",
      step: s.id,
      message: "未指定可用于比较的电子转移路径。",
    });
    return;
  }
  const order = (a: string, b: string) => edges.get(key(a, b)) ?? 0;
  const change = (a: string, b: string) => order(product.get(a)!, product.get(b)!) - order(a, b);
  const claims = new Map<string, number>(),
    charges = new Map<string, number>();
  const addCharge = (id: string, n: number) => charges.set(id, (charges.get(id) ?? 0) + n);
  let complete = product.size === inputs.size && source.size === s.products.length;
  function claim(a: string, b: string, amount: number) {
    const k = key(a, b),
      total = (claims.get(k) ?? 0) + amount;
    if (change(a, b) * amount < Math.abs(total) || total === 0) return false;
    claims.set(k, total);
    // Formal charge = valence electrons - unshared electrons - bond orders.
    addCharge(a, -amount);
    addCharge(b, -amount);
    return true;
  }
  for (const a of flow) {
    if (!a.fromOn || !a.toOn) {
      complete = false;
      continue;
    }
    const from = refs(a.fromOn),
      to = refs(a.toOn),
      all = [...from, ...to];
    if (all.some((id) => !inputs.has(id))) {
      complete = false;
      issues.push({
        severity: "warning",
        code: "ARROW_SIDE",
        step: s.id,
        ids: [a.gpId!, ...all],
        message: "电子转移箭头超出指定反应物范围。",
      });
      continue;
    }
    if (a.kind !== "curved" || all.some((id) => !product.has(id))) {
      complete = false;
      issues.push({
        severity: "unchecked",
        code: "ELECTRON_PATH",
        step: s.id,
        ids: [a.gpId!],
        message: "此路径并非映射完整的双电子转移。",
      });
      continue;
    }
    let matches = true;
    if (from.length === 2) matches = claim(from[0], from[1], -1);
    else addCharge(from[0], 2);
    if (to.length === 2) {
      // An arrow ending on a growing bond must originate at one of its ends
      // or a neighbouring bond. An unrelated increase is not evidence.
      matches = matches && from.some((id) => to.includes(id)) && claim(to[0], to[1], 1);
    } else if (from.length === 2 && from.includes(to[0])) {
      addCharge(to[0], -2);
    } else {
      const partners = from.filter((id) => change(id, to[0]) > 0);
      if (partners.length > 1) {
        complete = false;
        continue;
      }
      matches = matches && partners.length === 1 && claim(partners[0], to[0], 1);
    }
    if (!matches) {
      complete = false;
      issues.push({
        severity: "warning",
        code: "ARROW_DELTA",
        step: s.id,
        ids: [a.gpId!, ...all],
        message: "电子转移路径没有对应的、可明确区分的相邻键级变化。",
      });
    }
  }
  for (const b of m.bonds) {
    let [a, c] = b.atoms.map((i) => m.atoms[i].gpId!);
    if (source.has(a)) {
      a = source.get(a)!;
      c = source.get(c)!;
    }
    if (!inputs.has(a) && !inputs.has(c)) continue;
    if (!product.has(a) || !product.has(c) || (claims.get(key(a, c)) ?? 0) !== change(a, c)) complete = false;
  }
  const h = (a: Atom, id: string) =>
    a.implicitHCount ?? hydrogens(a.label, a.charge ?? 0, orders[index.get(id)!], a.radical);
  const mismatches: string[] = [];
  for (const [l, r] of product) {
    const a = m.atoms[index.get(l)!],
      b = m.atoms[index.get(r)!];
    if (!simple(a) || !simple(b) || a.radical || b.radical || a.label !== b.label || h(a, l) !== h(b, r))
      complete = false;
    if ((charges.get(l) ?? 0) !== (b.charge ?? 0) - (a.charge ?? 0)) mismatches.push(l, r);
  }
  if (!complete)
    issues.push({
      severity: "unchecked",
      code: "PARTIAL_FLOW",
      step: s.id,
      message:
        "追踪形式电荷需要完整的原子映射、覆盖各处键级变化的普通双电子箭头，以及显式标出的转移氢。",
    });
  else if (mismatches.length)
    issues.push({
      severity: "warning",
      code: "FLOW_CHARGE",
      step: s.id,
      ids: mismatches,
      message: "按电子路径推算的形式电荷与这些映射原子的形式电荷不一致。",
    });
}

export function checkDrawing(m: Mol): Issue[] {
  const issues: Issue[] = [];
  local(m, issues);
  if (!steps(m).length || issues.some((i) => i.code === "INVALID_BOND")) return issues;
  const now = states(m),
    index = atomIndex(m),
    orders = bondOrders(m);
  const edges = new Map(
    m.bonds.map((b) => [key(m.atoms[b.atoms[0]].gpId!, m.atoms[b.atoms[1]].gpId!), orderOf(b.type)])
  );
  const arrowsById = new Map(m.arrows?.map((a) => [a.gpId!, a]));
  for (const s of steps(m)) {
    const ids = [...s.reactants, ...s.products];
    const missing = [...ids.filter((id) => !index.has(id)), ...s.arrows.filter((id) => !arrowsById.has(id))];
    if (missing.length) {
      issues.push({
        severity: "error",
        code: "STEP_REFERENCE",
        step: s.id,
        ids: missing,
        message: "步骤中的部分对象已删除，请重新建立映射。",
      });
      continue;
    }
    const dirty = changed(s, now, ids);
    if (dirty.length)
      issues.push({
        severity: "warning",
        code: "STEP_EDITED",
        step: s.id,
        ids: dirty,
        message: "局部结构与保存的推导结果不同。同步前请复核关联副本。",
      });
    balance(m, s, orders, index, issues);
    arrows(
      m,
      s,
      s.arrows.map((id) => arrowsById.get(id)!),
      edges,
      issues,
      index,
      orders
    );
    const links = new Map(s.copies),
      inverse = new Map(s.copies.map(([a, b]) => [b, a]));
    const diverged = new Set<string>();
    for (const [from, to] of s.copies) {
      const a = m.atoms[index.get(from)!],
        b = m.atoms[index.get(to)!];
      if (
        !a ||
        !b ||
        a.label !== b.label ||
        a.text !== b.text ||
        a.isotope !== b.isotope ||
        a.implicitHCount !== b.implicitHCount ||
        (a.radical || 0) !== (b.radical || 0) ||
        (a.charge || 0) !== (b.charge || 0)
      ) {
        diverged.add(from);
        diverged.add(to);
      }
    }
    if (links.size)
      for (const bond of m.bonds) {
        const [a, b] = bond.atoms.map((i) => m.atoms[i].gpId!);
        const map = links.has(a) || links.has(b) ? links : inverse;
        if (!map.has(a) && !map.has(b)) continue;
        const x = map.get(a),
          y = map.get(b);
        if (!x || !y || edges.get(key(x, y)) !== orderOf(bond.type))
          for (const id of [a, b, x, y]) if (id) diverged.add(id);
      }
    if (diverged.size)
      issues.push({
        severity: "warning",
        code: "COPY_DIVERGED",
        step: s.id,
        ids: [...diverged],
        message: "关联的中间体副本不一致。",
      });
  }
  return issues;
}
