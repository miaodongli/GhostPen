// Cage tools (3D tools): for a structure with metals, its topology (a corner for each metal, a line for each ligand
// that joins two corners), its faces (the solid the corners make, filled and see-through) and its cavity (the largest
// sphere at the metals' centre that touches no atom). Each is drawn over the structure from the atoms as they are now,
// so it turns with Structure Perspective. The settings are on each atom of the structure (Atom.cage), as Show As's
// are, so they follow the atoms through every edit, copy and file.
import { fragments } from "./edit.ts";
import { measureValue } from "./measurement.ts";
import { isMetal } from "./metals.ts";
import type { Mol } from "./render.ts";

// lines, faces, cavity: each one's colour, or unset for off. width: the lines' width in points. dash: unset is dashed.
// opacity: the faces' (unset is FACE_OPACITY).
export type CageLook = { lines?: string; width?: number; dash?: "solid" | "dotted"; faces?: string; opacity?: number; cavity?: string };
export const LINE_WIDTH = 1.5; // pt
export const FACE_OPACITY = 0.25;
export const DEFAULT_LOOK = { lines: "#213C99", faces: "#2F6FED", cavity: "#12A594" };

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const mean = (ps: V[]): V => ps.reduce<V>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((x) => x / ps.length) as V;
const at = (m: Mol, i: number): V => [m.atoms[i].location[0], m.atoms[i].location[1], m.atoms[i].location[2] ?? 0];
const element = (label: string) => (/^[A-Z][a-z]?$/.test(label) ? label : "C");

// The topology of one structure: its corners (the metals of each; two bonded metals, as in a paddlewheel, are one
// corner) and its lines (pairs of corners). A ligand on two corners is a line; a ligand on three or more is a face,
// its corners joined in turn round its centre. Kept for each structure's bonds: moves and turns keep the topology.
export type Topology = { atoms: number[]; corners: number[][]; lines: [number, number][]; faces?: number[][] };
const kept = new WeakMap<Mol["bonds"], Map<number, Topology | null>>();
export function topologyOf(m: Mol, ids: number[]): Topology | null {
  const memo = kept.get(m.bonds) ?? new Map<number, Topology | null>();
  kept.set(m.bonds, memo);
  if (!memo.has(ids[0])) memo.set(ids[0], makeTopology(m, ids));
  return memo.get(ids[0])!;
}
function makeTopology(m: Mol, ids: number[]): Topology | null {
  const set = new Set(ids), metal = (i: number) => isMetal(element(m.atoms[i].label));
  const metals = ids.filter(metal);
  if (metals.length < 2) return null;
  const parent = new Map(ids.map((i) => [i, i]));
  const find = (i: number): number => { while (parent.get(i) !== i) i = parent.get(i)!; return i; };
  const join = (a: number, b: number) => parent.set(find(a), find(b));
  // Metals bonded to metals are one corner; the other atoms joined by bonds that do not touch a metal are one ligand.
  for (const b of m.bonds) {
    const [i, j] = b.atoms;
    if (set.has(i) && set.has(j) && metal(i) === metal(j)) join(i, j);
  }
  const cornerOf = new Map<number, number>(), corners: number[][] = [];
  for (const i of metals) {
    const r = find(i);
    if (!cornerOf.has(r)) { cornerOf.set(r, corners.length); corners.push([]); }
    corners[cornerOf.get(r)!].push(i);
  }
  if (corners.length < 2) return null;
  const touches = new Map<number, Set<number>>();
  for (const b of m.bonds) {
    const [i, j] = b.atoms;
    if (!set.has(i) || !set.has(j) || metal(i) === metal(j)) continue;
    const [lig, met] = metal(i) ? [j, i] : [i, j], k = find(lig);
    if (!touches.has(k)) touches.set(k, new Set());
    touches.get(k)!.add(cornerOf.get(find(met))!);
  }
  const lines = new Set<string>();
  const add = (a: number, b: number) => { if (a !== b) lines.add(a < b ? `${a} ${b}` : `${b} ${a}`); };
  const pts = corners.map((c) => mean(c.map((i) => at(m, i))));
  for (const s of touches.values()) {
    const ks = [...s];
    if (ks.length === 2) add(ks[0], ks[1]);
    if (ks.length < 3) continue;
    const ring = round(ks.map((k) => pts[k])).map((x) => ks[x]);
    ring.forEach((k, x) => add(k, ring[(x + 1) % ring.length]));
  }
  if (!lines.size) return null;
  return { atoms: ids, corners, lines: [...lines].map((l) => l.split(" ").map(Number) as [number, number]) };
}

// Points in turn round their centre, seen along their mean plane's normal: their order, as indices.
function round(ps: V[]): number[] {
  const c = mean(ps);
  let n: V = [0, 0, 0];
  for (let x = 0; x < ps.length; x++) { const q = cross(sub(ps[x], c), sub(ps[(x + 1) % ps.length], c)); n = [n[0] + q[0], n[1] + q[1], n[2] + q[2]]; }
  if (len(n) < 1e-9) n = cross(sub(ps[0], c), sub(ps[1], c));
  const e1 = sub(ps[0], c), l1 = len(e1) || 1, u: V = [e1[0] / l1, e1[1] / l1, e1[2] / l1], nl = len(n) || 1, w = cross([n[0] / nl, n[1] / nl, n[2] / nl], u);
  return ps.map((p, x) => ({ x, a: Math.atan2(dot(sub(p, c), w), dot(sub(p, c), u)) })).sort((p, q) => p.a - q.a).map((o) => o.x);
}

// The faces of the convex solid of the points, each as its corners in turn; coplanar corners make one face. The solid
// grows one point at a time: the faces a point sees go, and new ones join it to the edge round them. Kept with the
// topology: a turn or a move keeps the solid's faces.
export function hullFaces(ps: V[], edges?: [number, number][]): number[][] {
  const n = ps.length;
  if (n < 4) return [];
  const size = Math.max(...ps.map((p) => len(sub(p, ps[0])))), eps = 1e-7 * Math.max(1, size);
  const normal = (f: number[]): V => cross(sub(ps[f[1]], ps[f[0]]), sub(ps[f[2]], ps[f[0]]));
  const side = (f: number[], p: number) => { const q = normal(f), l = len(q) || 1; return dot(q, sub(ps[p], ps[f[0]])) / l; };
  // A first solid of four points not in one plane.
  const a = 0, b = ps.findIndex((p) => len(sub(p, ps[a])) > eps * 1e3);
  if (b < 0) return [];
  const c = ps.findIndex((p) => len(cross(sub(ps[b], ps[a]), sub(p, ps[a]))) > eps * size * 1e3);
  if (c < 0) return [];
  const d = ps.findIndex((_, x) => Math.abs(side([a, b, c], x)) > eps * 1e3);
  if (d < 0) return [];
  let faces = side([a, b, c], d) > 0 ? [[a, c, b], [a, b, d], [b, c, d], [c, a, d]] : [[a, b, c], [a, d, b], [b, d, c], [c, d, a]];
  for (let p = 0; p < n; p++) {
    if (p === a || p === b || p === c || p === d) continue;
    const seen = faces.filter((f) => side(f, p) > eps * 10);
    if (!seen.length) continue;
    const edges = new Set(seen.flatMap((f) => [`${f[0]} ${f[1]}`, `${f[1]} ${f[2]}`, `${f[2]} ${f[0]}`]));
    const rim = [...edges].map((e) => e.split(" ").map(Number)).filter(([x, y]) => !edges.has(`${y} ${x}`));
    faces = [...faces.filter((f) => !seen.includes(f)), ...rim.map(([x, y]) => [x, y, p])];
  }
  // Triangles that meet at an edge are one face when that edge is not one of the topology's lines (it runs across a
  // face), or, with no lines given, when they lie within 10° of one plane. A real cage's corners are not quite in one
  // plane, and a pentagon drawn as three triangles shows seams and uneven shade.
  const lines = edges && new Set(edges.map(([a, b]) => (a < b ? `${a} ${b}` : `${b} ${a}`)));
  const nrm = faces.map((f) => { const q = normal(f), l = len(q) || 1; return q.map((x) => x / l) as V; });
  const up = faces.map((_, k) => k), find = (k: number): number => { while (up[k] !== k) k = up[k] = up[up[k]]; return k; };
  const byEdge = new Map<string, number>();
  faces.forEach((f, k) => f.forEach((a, x) => {
    const b = f[(x + 1) % 3], other = byEdge.get(`${b} ${a}`);
    if (other !== undefined && (lines ? !lines.has(a < b ? `${a} ${b}` : `${b} ${a}`) : dot(nrm[k], nrm[other]) > Math.cos((10 * Math.PI) / 180))) up[find(k)] = find(other);
    byEdge.set(`${a} ${b}`, k);
  }));
  const groups = new Map<number, Set<number>>();
  faces.forEach((f, k) => { const g = groups.get(find(k)) ?? new Set<number>(); f.forEach((x) => g.add(x)); groups.set(find(k), g); });
  return [...groups.values()].map((g) => { const on = [...g]; return round(on.map((x) => ps[x])).map((x) => on[x]); });
}

// The faces the topology's lines bound, for a cage shaped as a closed shell: round each corner its lines in turn (seen
// from outside, from the centre of the corners), and each face the walk that takes the next line round at each corner.
// Undefined when the walk does not close the shell (Euler: corners − lines + faces = 2), as for a ring or a helicate.
export function shellFaces(ps: V[], lines: [number, number][]): number[][] | undefined {
  const c = mean(ps), near = ps.map(() => [] as number[]);
  for (const [a, b] of lines) { near[a].push(b); near[b].push(a); }
  const turn = near.map((ns, v) => {
    const n = sub(ps[v], c), l = len(n) || 1, u: V = [n[0] / l, n[1] / l, n[2] / l];
    const flat = (w: number): V => { const d = sub(ps[w], ps[v]), k = dot(d, u); return [d[0] - u[0] * k, d[1] - u[1] * k, d[2] - u[2] * k]; };
    const e1 = flat(ns[0] ?? v), l1 = len(e1) || 1, x: V = [e1[0] / l1, e1[1] / l1, e1[2] / l1], y = cross(u, x);
    return [...ns].sort((p, q) => Math.atan2(dot(flat(p), y), dot(flat(p), x)) - Math.atan2(dot(flat(q), y), dot(flat(q), x)));
  });
  const used = new Set<string>(), faces: number[][] = [];
  for (const [a0, b0] of lines.flatMap(([a, b]) => [[a, b], [b, a]])) {
    if (used.has(`${a0} ${b0}`)) continue;
    const face: number[] = [];
    let a = a0, b = b0;
    while (!used.has(`${a} ${b}`) && face.length <= ps.length) {
      used.add(`${a} ${b}`);
      face.push(a);
      const r = turn[b], k = r.indexOf(a);
      [a, b] = [b, r[(k - 1 + r.length) % r.length]];
    }
    faces.push(face);
  }
  return ps.length - lines.length + faces.length === 2 && faces.every((f) => f.length >= 3 && new Set(f).size === f.length) ? faces : undefined;
}

// A structure's corners where they are now.
export const cornerPoints = (m: Mol, t: Topology): V[] => t.corners.map((c) => mean(c.map((i) => at(m, i))));
export function facesOf(m: Mol, t: Topology): number[][] {
  const pts = cornerPoints(m, t);
  return (t.faces ??= shellFaces(pts, t.lines) ?? hullFaces(pts, t.lines));
}

// Å for one drawing unit in this structure: Measure's own scale (measurement.ts), from one of its bonds. Kept for each
// structure's bonds, as a turn keeps it.
const scales = new WeakMap<Mol["bonds"], Map<number, number>>();
function angstrom(m: Mol, ids: number[]): number {
  const memo = scales.get(m.bonds) ?? new Map<number, number>();
  scales.set(m.bonds, memo);
  if (!memo.has(ids[0])) memo.set(ids[0], scaleOf(m, ids));
  return memo.get(ids[0])!;
}
function scaleOf(m: Mol, ids: number[]): number {
  const set = new Set(ids), b = m.bonds.find((x) => set.has(x.atoms[0]) && set.has(x.atoms[1]));
  if (!b) return 1.52;
  const d = len(sub(at(m, b.atoms[0]), at(m, b.atoms[1])));
  return d > 1e-9 ? (measureValue(m, [b.atoms[0], b.atoms[1]]) ?? 1.52) / d : 1.52;
}
// Van der Waals radii (Å, Bondi; Alvarez where Bondi gives none).
const VDW: Record<string, number> = {
  H: 1.2, D: 1.2, B: 1.92, C: 1.7, N: 1.55, O: 1.52, F: 1.47, Si: 2.1, P: 1.8, S: 1.8, Cl: 1.75, Br: 1.85, I: 1.98, Se: 1.9, As: 1.85,
  Li: 1.82, Na: 2.27, K: 2.75, Mg: 1.73, Fe: 2.04, Co: 2.0, Ni: 1.63, Cu: 1.4, Zn: 1.39, Pd: 1.63, Ag: 1.72, Pt: 1.75, Au: 1.66, Hg: 1.55,
  Rh: 2.1, Ru: 2.1, Ir: 2.1, Cd: 1.58, Ga: 1.87, In: 1.93, Sn: 2.17, Bi: 2.4, Mn: 2.05, Cr: 2.06, Ti: 2.11, V: 2.07,
};
const vdw = (label: string) => VDW[element(label)] ?? 2.0;

// The cavity: the largest sphere at the centre of the structure's metals that touches no atom's van der Waals
// surface. r in drawing units, radius in Å. Null when it is smaller than 1 Å (no cage round the centre).
export type Cavity = { centre: V; r: number; radius: number; scale: number };
export function cavityOf(m: Mol, ids: number[]): Cavity | null {
  const metals = ids.filter((i) => isMetal(element(m.atoms[i].label)));
  if (metals.length < 2) return null;
  const centre = mean(metals.map((i) => at(m, i))), scale = angstrom(m, ids);
  const radius = Math.min(...ids.map((i) => len(sub(at(m, i), centre)) * scale - vdw(m.atoms[i].label)));
  return radius > 1 ? { centre, r: radius / scale, radius, scale } : null;
}

// The cavity's volume (Å³): 6000 lines from the centre, evenly over the sphere; along each, the distance to the first
// atom surface (van der Waals) it meets. A line that leaves through a window takes the median distance. The space is
// 4π/3 · mean(r³).
export function cavityVolume(m: Mol, ids: number[], c: Cavity, rays = 6000): number {
  const P = ids.map((i) => at(m, i).map((x, k) => (x - c.centre[k]) * c.scale) as V), R = ids.map((i) => vdw(m.atoms[i].label));
  const hits: number[] = [], turn = Math.PI * (1 + Math.sqrt(5));
  for (let k = 0; k < rays; k++) {
    const phi = Math.acos(1 - (2 * (k + 0.5)) / rays), th = turn * (k + 0.5), d: V = [Math.cos(th) * Math.sin(phi), Math.sin(th) * Math.sin(phi), Math.cos(phi)];
    let best = Infinity;
    for (let i = 0; i < P.length; i++) {
      const t = dot(d, P[i]);
      if (t <= 0) continue;
      const q = dot(P[i], P[i]) - t * t;
      if (q < R[i] * R[i]) best = Math.min(best, t - Math.sqrt(R[i] * R[i] - q));
    }
    hits.push(best);
  }
  const walls = hits.filter(Number.isFinite).sort((a, b) => a - b), wall = walls.length ? walls[walls.length >> 1] : c.radius;
  return ((4 * Math.PI) / 3) * (hits.reduce((s, h) => s + Math.max(0, Number.isFinite(h) ? h : wall) ** 3, 0) / rays);
}

// The cavity's size as text: "Cavity 7,263 Å³, radius 11.6 Å". The volume is kept while the structure only moves or
// turns (its bonds, its radius and its corners' spread stay the same), so a turn does not work it out again.
const sizes = new WeakMap<Mol["bonds"], Map<number, { key: string; text: string }>>();
export function cavityText(m: Mol, ids: number[], c: Cavity): string {
  const memo = sizes.get(m.bonds) ?? new Map<number, { key: string; text: string }>();
  sizes.set(m.bonds, memo);
  const t = topologyOf(m, ids), pts = t ? cornerPoints(m, t) : [];
  const key = `${c.radius.toFixed(3)} ${pts.length > 1 ? len(sub(pts[0], pts[1])).toFixed(3) : ""}`, had = memo.get(ids[0]);
  if (had?.key === key) return had.text;
  const text = `Cavity ${Math.round(cavityVolume(m, ids, c)).toLocaleString("en-GB")}\u00a0Å³, radius ${c.radius.toFixed(1)}\u00a0Å`;
  memo.set(ids[0], { key, text });
  return text;
}

// The face of a cage under a point of the page (the nearest to the viewer, of every structure that is a cage), as its
// corners' first metals in turn, for the Fill tool; undefined when the point is in none.
export function faceAt(m: Mol, p: [number, number]): number[] | undefined {
  let best: { atoms: number[]; z: number } | undefined;
  for (const ids of cageParts(m)) {
    const t = topologyOf(m, ids);
    if (!t) continue;
    const pts = cornerPoints(m, t);
    for (const f of facesOf(m, t)) {
      let inside = false;
      for (let a = 0, b = f.length - 1; a < f.length; b = a++) {
        const [xa, ya] = pts[f[a]], [xb, yb] = pts[f[b]];
        if (ya > p[1] !== yb > p[1] && p[0] < ((xb - xa) * (p[1] - ya)) / (yb - ya) + xa) inside = !inside;
      }
      const z = f.reduce((s, k) => s + pts[k][2], 0) / f.length;
      if (inside && (!best || z > best.z)) best = { atoms: f.map((k) => t.corners[k][0]), z };
    }
  }
  return best?.atoms;
}
// The faces filled with the Fill tool (Mol.fills with face), each as its corners where they are now. A fill whose
// metals are no longer corners of one cage is not drawn.
export function faceFills(m: Mol): { points: V[]; colour: string; ids: number[]; atoms: number[] }[] {
  const fills = m.fills?.filter((f) => f.face);
  if (!fills?.length) return [];
  const out: { points: V[]; colour: string; ids: number[]; atoms: number[] }[] = [];
  for (const ids of cageParts(m)) {
    const t = topologyOf(m, ids);
    if (!t) continue;
    const pts = cornerPoints(m, t), corner = new Map(t.corners.flatMap((c, k) => c.map((i) => [i, k] as const)));
    for (const f of fills) if (f.atoms.every((i) => corner.has(i))) out.push({ points: f.atoms.map((i) => pts[corner.get(i)!]), colour: f.colour, ids, atoms: f.atoms });
  }
  return out;
}
export const sameFace = (a: number[], b: number[]) => a.length === b.length && a.every((i) => b.includes(i));

// Every face to fill (each cage's faces when its look fills them, and the faces the Fill tool filled), each with its
// corners where they are now, colour, opacity and whether it faces the viewer; models: only those of structures shown
// as a 3D model (Atom.model), which the model draws with depth, or only the others.
export type FaceShape = { points: V[]; colour: string; opacity: number; front: boolean; z: number };
export function faceShapes(m: Mol, models: boolean): FaceShape[] {
  const out: FaceShape[] = [], cages = cagesIn(m);
  const shape = (points: V[], colour: string, opacity: number, middle: V): FaceShape => {
    const c = mean(points);
    let n: V = [0, 0, 0];
    points.forEach((p, k) => { const q = cross(p, points[(k + 1) % points.length]); n = [n[0] + q[0], n[1] + q[1], n[2] + q[2]]; });
    if (dot(n, sub(c, middle)) < 0) n = [-n[0], -n[1], -n[2]];
    return { points, colour, opacity, front: n[2] > 0, z: c[2] };
  };
  const isModel = (ids: number[]) => ids.every((i) => m.atoms[i].model);
  for (const { ids, look, topology: t } of cages) {
    if (!look.faces || !t || isModel(ids) !== models) continue;
    const pts = cornerPoints(m, t), middle = mean(pts);
    for (const f of facesOf(m, t)) out.push(shape(f.map((k) => pts[k]), look.faces, look.opacity ?? FACE_OPACITY, middle));
  }
  for (const f of faceFills(m)) {
    if (isModel(f.ids) !== models) continue;
    const t = topologyOf(m, f.ids)!, look = cages.find((c) => c.ids === f.ids)?.look;
    out.push(shape(f.points, f.colour, look?.opacity ?? FACE_OPACITY, mean(cornerPoints(m, t))));
  }
  return out.sort((a, b) => a.z - b.z);
}

// A part of a cage that a click picks on its own (Select tool): its topology lines, one filled face, or its cavity.
// cage: the structure's first atom.
export type CagePart = { kind: "lines" | "cavity"; cage: number } | { kind: "face"; cage: number; atoms: number[] };
// The part under a point of the page, within r (drawing units) of a line or of the cavity's edge, or inside a filled
// face (the one nearest the viewer). Lines come first, then the cavity, then faces.
export function cagePartAt(m: Mol, p: [number, number], r: number): (CagePart & { z?: number }) | undefined {
  const cages = cagesIn(m), near = (a: V, b: V) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) <= r;
  };
  for (const { ids, look, topology: t } of cages) {
    if (!look.lines || !t) continue;
    const pts = cornerPoints(m, t);
    if (t.lines.some(([a, b]) => near(pts[a], pts[b]))) return { kind: "lines", cage: ids[0] };
  }
  for (const { ids, look } of cages) {
    const c = look.cavity ? cavityOf(m, ids) : null;
    if (c && Math.abs(Math.hypot(p[0] - c.centre[0], p[1] - c.centre[1]) - c.r) <= r) return { kind: "cavity", cage: ids[0] };
  }
  let best: { part: CagePart; z: number } | undefined;
  const filled = [...faceFills(m),
    ...cages.flatMap(({ ids, look, topology: t }) => (look.faces && t ? facesOf(m, t).map((f) => ({ ids, points: f.map((k) => cornerPoints(m, t)[k]), atoms: f.map((k) => t.corners[k][0]) })) : []))];
  for (const f of filled) {
    let inside = false;
    for (let a = 0, b = f.points.length - 1; a < f.points.length; b = a++) {
      const [xa, ya] = f.points[a], [xb, yb] = f.points[b];
      if (ya > p[1] !== yb > p[1] && p[0] < ((xb - xa) * (p[1] - ya)) / (yb - ya) + xa) inside = !inside;
    }
    if (!inside) continue;
    // The face's depth under the point, on the plane of its first three corners.
    const [a, b, c] = f.points, n = cross(sub(b, a), sub(c, a));
    const z = Math.abs(n[2]) > 1e-9 ? a[2] - (n[0] * (p[0] - a[0]) + n[1] * (p[1] - a[1])) / n[2] : f.points.reduce((s, q) => s + q[2], 0) / f.points.length;
    if (!best || z > best.z) best = { part: { kind: "face", cage: f.ids[0], atoms: f.atoms }, z };
  }
  return best && { ...best.part, z: best.z };
}
// The structure a part belongs to, as its atoms (undefined when the part's cage is gone).
export const cageOf = (m: Mol, part: CagePart) => cageParts(m).find((ids) => ids.includes(part.cage));

// The structures with a cage look: each one's atoms, look and topology.
export type CageView = { ids: number[]; look: CageLook; topology: Topology | null };
// The structures, kept for each drawing's bonds (a turn or a move keeps them): only those that are cages, or have a look.
const parts = new WeakMap<Mol["bonds"], { n: number; list: number[][] }>();
function cageParts(m: Mol): number[][] {
  let groups = parts.get(m.bonds);
  if (!groups || groups.n !== m.atoms.length) parts.set(m.bonds, (groups = { n: m.atoms.length, list: fragments(m).filter((g) => topologyOf(m, g) || g.some((i) => m.atoms[i].cage)) }));
  return groups.list;
}
export function cagesIn(m: Mol): CageView[] {
  if (!m.atoms.some((a) => a.cage)) return [];
  return cageParts(m).flatMap((ids) => {
    const look = m.atoms[ids.find((i) => m.atoms[i].cage) ?? -1]?.cage;
    return look ? [{ ids, look, topology: topologyOf(m, ids) }] : [];
  });
}
