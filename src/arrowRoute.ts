import { BOND_PX, arrowStyle, drawingView, fromPixels, toPixels } from "./drawing";
import { followStroke } from "./freehand";
import { holds, tieable } from "./octet/arrowlink";
import { distToPath } from "./octet/hit";
import type { P } from "./octet/edit";
import type { Arrow, ArrowEnd, Box, Mol } from "./octet/render";

export type ArrowRoute = {
  side?: "right" | "left" | "above" | "below";
  approach?: number; // degrees from +x towards the visible tip, counterclockwise
  curvature?: number; // signed sagitta in chord lengths, as in Arrow.bend
  clearance?: "auto" | number; // in bond lengths
};
type Settings = NonNullable<Arrow["gpRoute"]>;
type End = keyof Settings;
type View = ReturnType<typeof drawingView>;
const ends = ["from", "to"] as const;
const sides = { right: 0, above: 90, left: 180, below: 270 };
const tieAt = (a: Arrow, end: End) => end === "from" ? a.fromOn : a.toOn;
const diff = (p: P, q: P): P => [p[0] - q[0], p[1] - q[1]];
const step = (p: P, u: P, t: number): P => [p[0] + t * u[0], p[1] + t * u[1]];
const unit = (p: P): P => {
  const length = Math.hypot(...p);
  return length > 1e-9 ? [p[0] / length, p[1] / length] : [1, 0];
};
const radial = (angle: number): P => [Math.cos(angle), Math.sin(angle)];
const gapOK = (gap: unknown) => gap === "auto" || (typeof gap === "number" && gap >= 0 && gap <= 1);
const centre = (m: Mol, tie: ArrowEnd): P => {
  const at = (i: number): P => [m.atoms[i].location[0], m.atoms[i].location[1]];
  return "atom" in tie ? at(tie.atom) :
    step(at(tie.bond[0]), diff(at(tie.bond[1]), at(tie.bond[0])), .5);
};

// Live directions are carried by the endpoints themselves. This works with
// Octet's existing translation, rotation, reflection and atom renumbering.
// Persist the angles too: Octet rounds positions to four decimal places.
export function routeAngles(m: Mol, a: Arrow) {
  if (!a.gpRoute) return undefined;
  const angles: Partial<Record<End, number>> = {};
  for (const end of ends) {
    const tie = tieAt(a, end);
    if (a.gpRoute[end] === undefined || !tie || ("atom" in tie && tie.pair)) continue;
    const [x, y] = diff(a[end], centre(m, tie));
    angles[end] = Math.atan2(y, x);
  }
  return angles;
}

export function readRoute(m: Mol, a: Arrow, settings?: Settings, angles?: ReturnType<typeof routeAngles>) {
  if (settings === undefined && angles === undefined) return a;
  const bad = () => { throw Error("保存的箭头路径无效。"); };
  if (!settings || !tieable(a) || !Object.keys(settings).length ||
      [settings, angles].some(obj => obj !== undefined && (!obj || typeof obj !== "object" ||
        Array.isArray(obj) || Object.keys(obj).some(k => k !== "from" && k !== "to")))) return bad();
  const out = { ...a, gpRoute: settings };
  for (const end of ends) {
    const tie = tieAt(a, end), gap = settings[end], angle = angles?.[end];
    if (gap === undefined && angle === undefined) continue;
    if (!gapOK(gap) || !tie || !holds(m, tie)) return bad();
    if (angle === undefined) continue;
    if (!Number.isFinite(angle) || Math.abs(angle) > Math.PI || ("atom" in tie && tie.pair)) return bad();
    const origin = centre(m, tie);
    out[end] = step(origin, radial(angle), Math.hypot(...diff(a[end], origin)));
  }
  return out;
}

// Cut a ray where it leaves the glyph and its margin. The outline coordinates
// are in screen pixels, y down. The stored chemical coordinates are y up.
function cut(outline: P[], origin: P, u: P, margin: number) {
  let extent = 0;
  for (const q of outline) {
    const dx = q[0] - origin[0], dy = q[1] - origin[1];
    const across = dx * u[1] + dy * u[0];
    if (Math.abs(across) > margin) continue;
    extent = Math.max(extent, dx * u[0] - dy * u[1] + Math.sqrt(Math.max(0, margin ** 2 - across ** 2)));
  }
  return extent;
}

function placed(m: Mol, a: Arrow, end: End, tie: ArrowEnd, view: View, gap: "auto" | number): P {
  const { molecule, style } = view;
  if ("atom" in tie && tie.pair) {
    const mark = molecule.electrons.find(e => e.atom === tie.atom && e.key === tie.pair);
    return mark ? fromPixels(mark.at) : a[end];
  }
  const origin = centre(m, tie);
  const aim = diff(a[end], origin);
  const other = end === "from" ? a.to : a.from;
  const u = unit(Math.hypot(...aim) > 1e-9 ? aim : diff(other, origin));
  const width = arrowStyle(a, style).line * (a.scale ?? 1);
  const margin = gap === "auto" ? Math.max(2, width * 1.5, style.margin) : gap * BOND_PX;
  if ("atom" in tie) {
    const points = molecule.routeInk?.get(tie.atom) ?? [];
    const reach = cut(points, toPixels(origin), u, Math.max(1, margin));
    return step(origin, u, Math.max(reach, width / 2 + margin) / BOND_PX);
  }
  // Project the actual drawn bond polygons, including both lines of a double
  // bond, on the normal. Always keep the chemical contact at bond centre.
  const [i, j] = tie.bond;
  const axis = diff([m.atoms[j].location[0],m.atoms[j].location[1]],[m.atoms[i].location[0],m.atoms[i].location[1]]);
  const n = unit([-axis[1], axis[0]]);
  const sign = n[0] * u[0] + n[1] * u[1] < 0 ? -1 : 1;
  const bond = m.bonds.findIndex(b => b.atoms.includes(i) && b.atoms.includes(j));
  let offset = style.line / 2;
  const [cx, cy] = toPixels(origin);
  molecule.owners?.forEach((owner, k) => {
    if (owner !== bond) return;
    for (const [x, y] of molecule.polygons[k])
      offset = Math.max(offset, sign * ((x - cx) * n[0] - (y - cy) * n[1]));
  });
  return step(origin, n, sign * (offset + margin) / BOND_PX);
}

export function refreshRoutes(m: Mol): Mol {
  if (!m.arrows?.some(a => a.gpRoute)) return m;
  const view = drawingView(m);
  let changed = false;
  const arrows = m.arrows.map(a => {
    if (!a.gpRoute) return a;
    const out = { ...a };
    const keep: Settings = {};
    let moved = false;
    for (const end of ends) {
      const tie = tieAt(a, end), gap = a.gpRoute[end];
      if (gap === undefined) continue;
      if (!tieable(a) || !tie || !holds(m, tie)) { moved = true; continue; }
      keep[end] = gap;
      const p = placed(m, a, end, tie, view, gap);
      if (Math.hypot(...diff(a[end], p)) > 1e-10) {
        out[end] = p;
        moved = true;
      }
    }
    if (!moved) return a;
    changed = true;
    out.gpRoute = Object.keys(keep).length ? keep : undefined;
    if (out.curve) out.curve = followStroke(out.curve, out.from, out.to);
    return out;
  });
  return changed ? { ...m, arrows } : m;
}

export function routeArrow(m: Mol, arrowId: string, route: ArrowRoute): Mol {
  if (!route || typeof route !== "object" || Array.isArray(route) ||
      Object.keys(route).some(k => !["side","approach","curvature","clearance"].includes(k)) ||
      (route.side !== undefined && (typeof route.side !== "string" || !Object.hasOwn(sides, route.side))) ||
      (route.approach !== undefined && !Number.isFinite(route.approach)) ||
      (route.curvature !== undefined && (!Number.isFinite(route.curvature) || Math.abs(route.curvature) > 1.2)) ||
      (route.clearance !== undefined && !gapOK(route.clearance))) throw Error("箭头路径无效。");
  const arrow = m.arrows?.find(a => a.gpId === arrowId);
  if (!arrow || !tieable(arrow) || !(arrow.fromOn || arrow.toOn))
    throw Error("自动规划路径需要已关联锚点的机理箭头。");
  if (route.curvature !== undefined && (arrow.curve || arrow.tangents))
    throw Error("请用已有的路径节点或切线调整这支箭头。");
  const next: Arrow = { ...arrow, gpRoute: {} };
  if (route.curvature !== undefined) next.bend = route.curvature;
  const angle = route.approach ?? (route.side && sides[route.side]);
  for (const end of ends) {
    const tie = tieAt(arrow, end);
    if (!tie) continue;
    if (!holds(m,tie)) throw Error("路径锚点已不存在。");
    next.gpRoute![end] = route.clearance ?? arrow.gpRoute?.[end] ?? "auto";
    if (angle !== undefined && (end === "to" || "bond" in tie)) {
      next[end] = step(centre(m, tie), radial((angle % 360) * Math.PI / 180), 1);
    }
  }
  return refreshRoutes({ ...m, arrows: m.arrows!.map(a => a === arrow ? next : a) });
}

export function routeWarnings(m: Mol) {
  const issues: { code: "ROUTE_CROWDED"; ids: string[]; step?: string; message: string }[] = [];
  if (!m.arrows?.some(a => a.gpRoute)) return issues;
  const { molecule, style } = drawingView(m);
  const centres = m.atoms.map(({location: [x,y]}) => toPixels([x,y]));
  for (const a of m.arrows) {
    if (!a.gpRoute) continue;
    const ids = new Set<string>();
    for (const end of ends) {
      if (a.gpRoute[end] === undefined) continue;
      const [x,y] = toPixels(a[end]);
      const contains = (box?: Box) => !!box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
      const tie = tieAt(a, end);
      m.atoms.forEach((atom, i) => {
        if ((!tie || !("atom" in tie) || tie.atom !== i) && atom.gpId &&
            (contains(molecule.label[i]) || contains(molecule.charges?.[i]))) ids.add(atom.gpId);
      });
      // A tip in the middle of a double bond can be ambiguous even when it
      // falls in the white gap between the two strokes.
      if (tie && "atom" in tie && !tie.pair) {
        for (const bond of m.bonds) {
          if (!bond.gpId || !bond.atoms.includes(tie.atom)) continue;
          const line = bond.atoms.map(i => centres[i]);
          if (distToPath([x,y], line) <= style.line) ids.add(bond.gpId);
        }
      }
    }
    if (ids.size || Math.hypot(...diff(a.from,a.to)) < .2) {
      const step = m.gpMechanism?.steps.find(s => s.arrows.includes(a.gpId!))?.id;
      issues.push({code:"ROUTE_CROWDED", ids:[a.gpId!, ...ids], step,
        message:"箭头端点附近空间不足，请检查入射方向、邻近标注和化学键。"});
    }
  }
  return issues;
}
