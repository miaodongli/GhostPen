// Display as a 3D model (Atom.model): a structure drawn as balls and sticks, sticks, or space filling, in the CPK
// colours as Jmol gives them, lit from the front. The screen draws it with WebGL (ModelLayer.tsx); a picture that leaves
// Octet (Export, Copy, Print) draws it as shaded vector shapes (modelShapes). The atoms keep their places, so Structure
// Perspective turns the model as it turns a structure. Hydrogens that the drawing leaves implicit are shown as balls
// where their bonds point; they are not added to the drawing.
import { isMetal } from "./metals.ts";
import { hydrogens, valenceOrder, HBOND, type Mol } from "./render.ts";

export type ModelStyle = "ball" | "stick" | "space";
export const MODEL_STYLES: ModelStyle[] = ["ball", "stick", "space"];
type V = [number, number, number];

// Ångströms to a bond length: a drawing's bond is its median bond, about an aromatic C–C bond.
const A = 1.4;
const COLOURS: Record<string, string> = {
  H: "#FFFFFF", He: "#D9FFFF", Li: "#CC80FF", Be: "#C2FF00", B: "#FFB5B5", C: "#909090", N: "#3050F8", O: "#FF0D0D",
  F: "#90E050", Ne: "#B3E3F5", Na: "#AB5CF2", Mg: "#8AFF00", Al: "#BFA6A6", Si: "#F0C8A0", P: "#FF8000",
  S: "#FFFF30", Cl: "#1FF01F", Ar: "#80D1E3", K: "#8F40D4", Ca: "#3DFF00", Sc: "#E6E6E6", Ti: "#BFC2C7",
  V: "#A6A6AB", Cr: "#8A99C7", Mn: "#9C7AC7", Fe: "#E06633", Co: "#F090A0", Ni: "#50D050", Cu: "#C88033",
  Zn: "#7D80B0", Ga: "#C28F8F", Ge: "#668F8F", As: "#BD80E3", Se: "#FFA100", Br: "#A62929", Kr: "#5CB8D1",
  Rb: "#702EB0", Sr: "#00FF00", Y: "#94FFFF", Zr: "#94E0E0", Nb: "#73C2C9", Mo: "#54B5B5", Tc: "#3B9E9E",
  Ru: "#248F8F", Rh: "#0A7D8C", Pd: "#006985", Ag: "#C0C0C0", Cd: "#FFD98F", In: "#A67573", Sn: "#668080",
  Sb: "#9E63B5", Te: "#D47A00", I: "#940094", Xe: "#429EB0", Cs: "#57178F", Ba: "#00C900", La: "#70D4FF",
  Ce: "#FFFFC7", Pr: "#D9FFC7", Nd: "#C7FFC7", Pm: "#A3FFC7", Sm: "#8FFFC7", Eu: "#61FFC7", Gd: "#45FFC7",
  Tb: "#30FFC7", Dy: "#1FFFC7", Ho: "#00FF9C", Er: "#00E675", Tm: "#00D452", Yb: "#00BF38", Lu: "#00AB24",
  Hf: "#4DC2FF", Ta: "#4DA6FF", W: "#2194D6", Re: "#267DAB", Os: "#266696", Ir: "#175487", Pt: "#D0D0E0",
  Au: "#FFD123", Hg: "#B8B8D0", Tl: "#A6544D", Pb: "#575961", Bi: "#9E4FB5", Po: "#AB5C00", At: "#754F45",
  Rn: "#428296", Fr: "#420066", Ra: "#007D00", Ac: "#70ABFA", Th: "#00BAFF", Pa: "#00A1FF", U: "#008FFF",
  Np: "#0080FF", Pu: "#006BFF", Am: "#545CF2", Cm: "#785CE3", Bk: "#8A4FE3", Cf: "#A136D4", Es: "#B31FD4",
  Fm: "#B31FBA", Md: "#B30DA6", No: "#BD0D87", Lr: "#C70066", D: "#FFFFC0",
};
// Covalent radii (Å) for the size of a ball, and van der Waals radii (Å, Bondi; Alvarez where Bondi gives none) for
// space filling.
const COVALENT: Record<string, number> = { H: 0.31, D: 0.31, C: 0.76, N: 0.71, O: 0.66, F: 0.57, P: 1.07, S: 1.05, Cl: 1.02, Br: 1.2, I: 1.39, B: 0.84 };
const VDW: Record<string, number> = {
  H: 1.2, D: 1.2, B: 1.92, C: 1.7, N: 1.55, O: 1.52, F: 1.47, Si: 2.1, P: 1.8, S: 1.8, Cl: 1.75, Br: 1.85, I: 1.98, Se: 1.9, As: 1.85,
  Li: 1.82, Na: 2.27, K: 2.75, Mg: 1.73, Fe: 2.04, Co: 2.0, Ni: 1.63, Cu: 1.4, Zn: 1.39, Pd: 1.63, Ag: 1.72, Pt: 1.75, Au: 1.66, Hg: 1.55,
  Rh: 2.1, Ru: 2.1, Ir: 2.1, Cd: 1.58, Ga: 1.87, In: 1.93, Sn: 2.17, Bi: 2.4, Mn: 2.05, Cr: 2.06, Ti: 2.11, V: 2.07,
};
// A stick's radius (Å) in each style; a dative bond's is 0.6 of it.
const STICK: Record<ModelStyle, number> = { stick: 0.16, ball: 0.11, space: 0 };
// X–H bond lengths (Å) for the hydrogens shown.
const XH: Record<string, number> = { C: 1.08, N: 1.01, O: 0.96, S: 1.34, P: 1.42, B: 1.19, Si: 1.48 };

export const modelColour = (el: string) => COLOURS[el] ?? "#DD77FF";
const element = (label: string) => (/^[A-Z][a-z]?$/.test(label) ? label : "C");
// A ball's radius, in bond lengths.
export function ballRadius(style: ModelStyle, label: string): number {
  const el = element(label);
  if (style === "space") return (VDW[el] ?? 2.0) / A;
  if (style === "stick") return (isMetal(el) ? 0.42 : STICK.stick) / A;
  return (0.25 * (COVALENT[el] ?? 1.3) + 0.12) / A;
}

// One ball: an atom, or a hydrogen shown on one (atom: its parent, h: true). at in bond lengths, y up, z to the viewer.
export type Ball = { at: V; r: number; colour: string; atom: number; h?: true };
// Half a stick: from a to the middle of the bond (b), in its atom's colour.
export type Stick = { a: V; b: V; r: number; colour: string; atom: number };
export type Model = { balls: Ball[]; sticks: Stick[] };

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(...a); return l > 1e-9 ? mul(a, 1 / l) : [0, 0, 1]; };
// A unit vector at right angles to u.
const across = (u: V): V => unit(cross(u, Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));

// The directions of n hydrogens on an atom with bonds along ds (unit vectors), for a centre with `around` directions in
// all (4 tetrahedral, 3 trigonal, 2 linear). ref: a direction in the plane of a trigonal centre with one bond.
export function hydrogenDirections(ds: V[], n: number, around: number, ref?: V): V[] {
  if (n <= 0) return [];
  if (!ds.length) {
    const t: V[] = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((v) => unit(v as V));
    return t.slice(0, n);
  }
  const back = unit(mul(ds.reduce(add, [0, 0, 0] as V), -1));
  if (around <= 2) return [mul(ds[0], -1)];
  if (around === 3) {
    if (ds.length >= 2) return [unit(mul(add(ds[0], ds[1]), -1))];
    // One bond: the others at 120° to it, in the plane that ref gives.
    const u = mul(ds[0], -1), p = unit(sub(ref ?? across(u), mul(u, dot(ref ?? across(u), u))));
    const c = Math.cos(Math.PI / 3), s = Math.sin(Math.PI / 3);
    return [add(mul(u, c), mul(p, s)), add(mul(u, c), mul(p, -s))].slice(0, n);
  }
  // Tetrahedral.
  if (ds.length >= 3) return [back];
  if (ds.length === 2) {
    const b = back, p = unit(cross(ds[0], ds[1])), half = (109.47 * Math.PI) / 360;
    return [add(mul(b, Math.cos(half)), mul(p, Math.sin(half))), add(mul(b, Math.cos(half)), mul(p, -Math.sin(half)))].slice(0, n);
  }
  const u = mul(ds[0], -1), p = ref ? unit(sub(ref, mul(u, dot(ref, u)))) : across(u), q = cross(u, p), t = (70.53 * Math.PI) / 180;
  return [0, 1, 2].map((k) => { const f = (2 * Math.PI * k) / 3; return unit(add(mul(u, Math.cos(t)), mul(add(mul(p, Math.cos(f)), mul(q, Math.sin(f))), Math.sin(t)))); }).slice(0, n);
}

// The model of the atoms ids of m (each with its style, Atom.model), with the hydrogens its atoms have implicit. The
// canvas's drawing and the screen's model ask for the same one on each move of a turn: the last few are kept.
const kept: { atoms: Mol["atoms"]; bonds: Mol["bonds"]; key: string; model: Model }[] = [];
export function modelOf(m: Mol, ids: Iterable<number>): Model {
  const list = [...ids], key = list.join(), hit = kept.find((x) => x.atoms === m.atoms && x.bonds === m.bonds && x.key === key);
  if (hit) return hit.model;
  const model = makeModel(m, list);
  kept.unshift({ atoms: m.atoms, bonds: m.bonds, key, model });
  kept.length = Math.min(kept.length, 4);
  return model;
}
function makeModel(m: Mol, ids: number[]): Model {
  const set = new Set(ids), balls: Ball[] = [], sticks: Stick[] = [];
  const nbrs = new Map<number, { j: number; type: number; dative: boolean }[]>(), used = new Map<number, number>();
  for (const b of m.bonds) {
    const [i, j] = b.atoms;
    for (const [x, y] of [[i, j], [j, i]]) {
      if (!set.has(x)) continue;
      used.set(x, (used.get(x) ?? 0) + valenceOrder(b));
      if (b.type !== HBOND) { const l = nbrs.get(x) ?? []; l.push({ j: y, type: b.type, dative: b.display === "dative" }); nbrs.set(x, l); }
    }
  }
  const at = (i: number) => m.atoms[i].location as V;
  const styleOf = (i: number): ModelStyle => m.atoms[i].model ?? "ball";
  const colourOf = (i: number) => m.atoms[i].colour ?? modelColour(element(m.atoms[i].label));
  for (const i of set) {
    const a = m.atoms[i], style = styleOf(i), el = element(a.label), here = at(i), colour = colourOf(i);
    balls.push({ at: here, r: ballRadius(style, el), colour, atom: i });
    // Implicit hydrogens, where the atom's other bonds leave room for them.
    const list = nbrs.get(i) ?? [];
    const h = isMetal(el) || a.text ? 0 : (a.implicitHCount ?? hydrogens(el, a.charge ?? 0, used.get(i) ?? 0, a.radical === 3 ? 2 : a.radical));
    if (h > 0) {
      const ds = list.filter((x) => !x.dative).map((x) => unit(sub(at(x.j), here)));
      const multiple = list.some((x) => x.type === 2 || x.type === 4), triple = list.some((x) => x.type === 3);
      // Trigonal where a double or aromatic bond makes it so, or where a ring's two bonds and one H lie in a plane.
      const around = triple ? 2 : multiple || (ds.length === 2 && h === 1 && list.some((x) => (nbrs.get(x.j) ?? []).some((y) => y.type === 2 || y.type === 4))) ? 3 : 4;
      // For one bond, the plane of the neighbour's other bonds.
      const far = list[0] && (nbrs.get(list[0].j) ?? []).find((y) => y.j !== i);
      const ref = far ? sub(at(far.j), at(list[0].j)) : undefined;
      const d = (XH[el] ?? 1.09) / A, hr = ballRadius(style, "H");
      for (const u of hydrogenDirections(ds, h, around, ref)) {
        const p = add(here, mul(u, d));
        balls.push({ at: p, r: hr, colour: modelColour("H"), atom: i, h: true });
        const r = STICK[style] / A;
        if (r) { const mid = add(here, mul(u, d / 2)); sticks.push({ a: here, b: mid, r, colour, atom: i }, { a: p, b: mid, r, colour: modelColour("H"), atom: i }); }
      }
    }
  }
  for (const b of m.bonds) {
    const [i, j] = b.atoms;
    if (b.type === HBOND || !set.has(i) || !set.has(j)) continue;
    const si = styleOf(i), sj = styleOf(j), mid = mul(add(at(i), at(j)), 0.5), k = b.display === "dative" ? 0.6 : 1;
    for (const [x, s, o] of [[i, si, sj], [j, sj, si]] as const) {
      if (s === "space") continue;
      const r = (k * (o === "space" ? STICK[s] : Math.min(STICK[s], STICK[o] || STICK[s]))) / A;
      sticks.push({ a: at(x), b: mid, r, colour: colourOf(x), atom: x });
    }
  }
  return { balls, sticks };
}

// The box round a model's ink, in bond lengths [x0, y0, x1, y1] (y up), for each atom of it: its ball and its
// hydrogens.
export function modelInk(model: Model): Map<number, [number, number, number, number]> {
  const out = new Map<number, [number, number, number, number]>();
  for (const b of model.balls) {
    const box = out.get(b.atom), x0 = b.at[0] - b.r, y0 = b.at[1] - b.r, x1 = b.at[0] + b.r, y1 = b.at[1] + b.r;
    out.set(b.atom, box ? [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)] : [x0, y0, x1, y1]);
  }
  return out;
}

// The model as vector shapes for a picture (px, y down, scale px to a bond length), back to front: a ball is a circle
// filled with a radial gradient lit from the top left (gradientId), a half stick three strips along it, dark at its
// edges and light on its side to the light.
export type Shape = { kind: "ball"; cx: number; cy: number; r: number; colour: string } | { kind: "stick"; points: [number, number][]; colour: string } | { kind: "face"; points: [number, number][]; colour: string; opacity: number };
// faces: a cage's faces (cage.ts), each at the depth of its middle.
export function modelShapes(model: Model, scale: number, faces: { points: [number, number, number][]; colour: string; opacity: number; z: number }[] = []): Shape[] {
  const items: { z: number; shapes: Shape[] }[] = [];
  for (const s of model.sticks) {
    const [ax, ay] = [s.a[0] * scale, -s.a[1] * scale], [bx, by] = [s.b[0] * scale, -s.b[1] * scale], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    // n: across the stick, toward the light (up and to the left on the page).
    let nx = -dy / l, ny = dx / l;
    if (nx + ny > 0) { nx = -nx; ny = -ny; }
    const r = s.r * scale, strip = (from: number, to: number, colour: string): Shape => ({ kind: "stick", colour,
      points: [[ax + nx * from, ay + ny * from], [bx + nx * from, by + ny * from], [bx + nx * to, by + ny * to], [ax + nx * to, ay + ny * to]] });
    // A stick is behind the balls at its ends: its depth is taken a little further back.
    items.push({ z: (s.a[2] + s.b[2]) / 2 - 0.01, shapes: [strip(-r, r, tint(s.colour, -0.45)), strip(-0.55 * r, 0.8 * r, s.colour), strip(0.2 * r, 0.6 * r, tint(s.colour, 0.4))] });
  }
  for (const b of model.balls) items.push({ z: b.at[2], shapes: [{ kind: "ball", cx: b.at[0] * scale, cy: -b.at[1] * scale, r: b.r * scale, colour: b.colour }] });
  for (const f of faces) items.push({ z: f.z, shapes: [{ kind: "face", points: f.points.map((q) => [q[0] * scale, -q[1] * scale]), colour: f.colour, opacity: f.opacity }] });
  return items.sort((p, q) => p.z - q.z).flatMap((x) => x.shapes);
}
export const gradientId = (colour: string) => `model-ball-${colour.slice(1).toLowerCase()}`;
// A colour lighter (k > 0, toward white) or darker (k < 0, toward black).
export function tint(colour: string, k: number): string {
  const n = parseInt(colour.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => Math.round(k > 0 ? x + (255 - x) * k : x * (1 + k)));
  return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

// The camera's bounds (bond lengths, y up) that put a drawing point where the canvas draws it: the world group's
// transform in the canvas (ctm: a zoom in progress included) and the model canvas's top left (left, top) in the
// canvas and its size, in CSS px. The world group draws a point at x·L, −y·L.
export function cameraBounds(ctm: { a: number; e: number; f: number }, left: number, top: number, width: number, height: number, L: number) {
  const k = ctm.a * L, e = ctm.e - left, f = ctm.f - top;
  return { left: -e / k, right: (width - e) / k, top: f / k, bottom: (f - height) / k };
}
