// The shape of the ligands round a metal, set by hand for 3D Clean Up (Geometry in the Actions panel and the right-click
// menu on a metal). Each shape has its ideal directions from the metal. A place is a ligand atom, or one η ligand
// (a multi-centre attachment, or ring atoms bonded to the metal and to each other). ChemDraw keeps an atom's geometry
// in CDX and CDXML as Geometry; cdx is that value, where ChemDraw has a name for the shape.
import type { Mol } from "./render.ts";
import { isMetal } from "./metals.ts";

type V = [number, number, number];
const unit = (v: number[]): V => { const l = Math.hypot(...v); return v.map((t) => t / l) as V; };
const ring = (k: number, z = 0, r = 1, turn = 0): V[] => Array.from({ length: k }, (_, i) => [r * Math.cos(turn + (2 * Math.PI * i) / k), r * Math.sin(turn + (2 * Math.PI * i) / k), z] as V);
const TETRA = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(unit);
const OCTA: V[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const AXES: V[] = [[0, 0, 1], [0, 0, -1]];
const [PS, PC] = [Math.sqrt(4 / 7), Math.sqrt(3 / 7)]; // a trigonal prism with all edges the same
const [AS, AC] = [Math.sqrt(1 / (1 + Math.SQRT2 / 4)), Math.sqrt(Math.SQRT2 / 4 / (1 + Math.SQRT2 / 4))]; // a square antiprism, the same

export type Shape = { id: string; name: string; places: number; cdx?: string; dirs: V[] };
export const SHAPES: Shape[] = [
  { id: "linear", name: "Linear", places: 2, cdx: "Linear", dirs: [[1, 0, 0], [-1, 0, 0]] },
  { id: "bent", name: "Bent", places: 2, cdx: "Bent", dirs: ring(3).slice(0, 2) },
  { id: "trigonal", name: "Trigonal planar", places: 3, cdx: "TrigonalPlanar", dirs: ring(3) },
  { id: "tshaped", name: "T-shaped", places: 3, dirs: OCTA.slice(0, 3) },
  { id: "pyramidal", name: "Trigonal pyramidal", places: 3, cdx: "TrigonalPyramidal", dirs: TETRA.slice(0, 3) },
  { id: "tetrahedral", name: "Tetrahedral", places: 4, cdx: "Tetrahedral", dirs: TETRA },
  { id: "square", name: "Square planar", places: 4, cdx: "SquarePlanar", dirs: OCTA.slice(0, 4) },
  { id: "seesaw", name: "Seesaw", places: 4, dirs: [...AXES, ...ring(3).slice(0, 2)] },
  { id: "tbp", name: "Trigonal bipyramidal", places: 5, cdx: "TrigonalBipyramidal", dirs: [...AXES, ...ring(3)] },
  { id: "sqpyramidal", name: "Square pyramidal", places: 5, cdx: "SquarePyramidal", dirs: OCTA.slice(0, 5) },
  { id: "octahedral", name: "Octahedral", places: 6, cdx: "Octahedral", dirs: OCTA },
  { id: "prism", name: "Trigonal prismatic", places: 6, dirs: [...ring(3, PC, PS), ...ring(3, -PC, PS)] },
  { id: "pbp", name: "Pentagonal bipyramidal", places: 7, dirs: [...AXES, ...ring(5)] },
  { id: "capped", name: "Capped octahedral", places: 7, dirs: [...OCTA, unit([1, 1, 1])] },
  { id: "antiprism", name: "Square antiprismatic", places: 8, dirs: [...ring(4, AC, AS), ...ring(4, -AC, AS, Math.PI / 4)] },
  { id: "cube", name: "Cubic", places: 8, dirs: [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [-1, 1].map((c) => unit([a, b, c])))) },
];
export const shapeOf = (id?: string) => SHAPES.find((s) => s.id === id);

// The places round atom i: each a list of atoms (one for a ligand atom; a ring's atoms for an η ligand).
export function placesAt(m: Mol, i: number): number[][] {
  const nb = (j: number) => m.bonds.flatMap((b) => (b.atoms[0] === j ? [b.atoms[1]] : b.atoms[1] === j ? [b.atoms[0]] : []));
  const mine = nb(i), seen = new Set<number>(), out: number[][] = [];
  for (const x of mine) {
    if (seen.has(x)) continue;
    const centre = m.atoms[x].centre?.atoms;
    if (centre) { seen.add(x); out.push([...centre]); continue; }
    const cl = [x];
    seen.add(x);
    for (let k = 0; k < cl.length; k++) for (const y of nb(cl[k])) if (mine.includes(y) && !seen.has(y) && !m.atoms[y].centre) { seen.add(y); cl.push(y); }
    out.push(cl);
  }
  return out;
}

// The shapes that fit a metal's places (none for an atom that is no metal, or a metal with fewer than two places).
export const shapesFor = (m: Mol, i: number) => {
  const a = m.atoms[i];
  if (!isMetal(a.label) && a.text !== "M") return [];
  const n = placesAt(m, i).length;
  return n < 2 ? [] : SHAPES.filter((s) => s.places === n);
};

// Which ideal direction each place takes: the order whose angles between places come nearest the drawing's.
export function assign(dirs: V[], now: number[][]): number[] {
  const n = now.length, u = now.map(unit), want = (i: number, j: number) => u[i][0] * u[j][0] + u[i][1] * u[j][1] + u[i][2] * u[j][2];
  const ideal = dirs.map((a) => dirs.map((b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  let best: number[] = [...dirs.keys()], least = Infinity;
  const order: number[] = [], used = new Array(n).fill(false);
  const go = (k: number, miss: number) => {
    if (miss >= least) return;
    if (k === n) { least = miss; best = [...order]; return; }
    for (let d = 0; d < n; d++) {
      if (used[d]) continue;
      let add = 0;
      for (let j = 0; j < k; j++) add += (want(k, j) - ideal[d][order[j]]) ** 2;
      used[d] = true; order.push(d);
      go(k + 1, miss + add);
      used[d] = false; order.pop();
    }
  };
  go(0, 0);
  return best;
}

// The Geometry ChemDraw keeps for a shape: its name, or the number of places where ChemDraw has no name for it.
export const geometryAttr = (id?: string) => { const s = shapeOf(id); return !s ? undefined : s.cdx ?? (s.places >= 5 ? String(s.places) : undefined); };
