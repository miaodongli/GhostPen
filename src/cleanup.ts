import { clean2d } from "./octet/clean2d";
import { handIn } from "./octet/cip";
import { bondedTo, fragments, pos, type P } from "./octet/edit";
import { add, cross, dot, len, mul, orderOf, sub, type Mol } from "./octet/render";
import { followStructure } from "./chemistry";

export function cleanupGroups(mol: Mol, selected: Set<number>) {
  if (!selected.size) return [];
  const groups = fragments(mol, false).filter(f => f.some(i => selected.has(i)));
  return groups.some(f => f.some(i => !selected.has(i))) ? [] : groups.filter(f => f.length > 1);
}

class UnsafeGeometry extends Error {}

export function verifyGeometry(before: Mol, after: Mol, selected: Set<number>) {
  const neighbors = bondedTo(before);
  function side(mol: Mol, i: number, j: number, k: number) {
    const [x,y] = pos(mol,i), [a,b] = pos(mol,j), [c,d] = pos(mol,k);
    const sine = ((a-x)*(d-y) - (b-y)*(c-x)) / (Math.hypot(a-x,b-y) * Math.hypot(c-x,d-y));
    return Math.abs(sine) > .1 ? Math.sign(sine) : 0;
  }
  const uncertain = () => { throw new UnsafeGeometry("无法核实立体化学信息，已保留原结构。"); };
  const centers = new Set<number>();
  for (const bond of before.bonds) {
    const [i,j] = bond.atoms;
    if (!selected.has(i)) continue;
    if (bond.display === "wavy" || (bond.stereo && ![1,6].includes(bond.stereo))) uncertain();
    if (bond.stereo) centers.add(i);
    if (bond.type !== 2) continue;
    const left = neighbors[i].filter(k => k !== j), right = neighbors[j].filter(k => k !== i);
    for (const a of left) for (const b of right) {
      const orientation = (m: Mol) => side(m, i, j, a) * side(m, i, j, b);
      if (!orientation(before) || orientation(before) !== orientation(after)) uncertain();
    }
  }
  for (const i of centers) {
    const near = neighbors[i];
    const order = near.length === 3 ? [...near, -1] : near;
    const hand = handIn(before, i, order);
    if (!hand || hand !== handIn(after, i, order)) uncertain();
  }
}

const mean = (points: P[]): P => mul(points.reduce(add, [0, 0] as P), 1 / points.length);
type Link = { atoms: [number, number]; order: number };

// The angle solver can turn a nearly straight sketch into a run of same-side
// bends. Only regularize extended, unbranched single-bond chains this way.
function zigzag(points: P[], bonds: Link[]) {
  if (points.length < 3 || bonds.length !== points.length - 1 || bonds.some(b => b.order !== 1)) return;
  const near: number[][] = points.map(() => []);
  let length = 0;
  for (const { atoms: [i, j] } of bonds) {
    near[i].push(j);
    near[j].push(i);
    length += len(sub(points[i], points[j]));
  }
  if (near.some(ns => ns.length > 2)) return;
  const ends = points.flatMap((_, i) => near[i].length === 1 ? [i] : []);
  if (ends.length !== 2) return;
  const axis = sub(points[ends[1]], points[ends[0]]);
  // A regular extended chain spans at least cos(30°) of its path length.
  // Leave intentionally folded chains to the local angle solver.
  if (len(axis) < .8 * length) return;
  const path = [ends[0]];
  while (path.length < points.length) {
    const prev = path.at(-1)!;
    const next = near[prev].find(i => i !== path.at(-2))!;
    if (dot(axis, sub(points[next], points[prev])) <= 0) return;
    path.push(next);
  }
  // Choose the phase closest to the sketch, independent of bond storage order.
  const side = path.reduce((sum, i, k) =>
    sum + (k % 2 ? 1 : -1) * cross(axis, sub(points[i], points[path[0]])), 0);
  const layout: P[] = [];
  path.forEach((i, k) => { layout[i] = [k * Math.sqrt(3) / 2, k % 2 ? (side < 0 ? -.5 : .5) : 0]; });
  return { layout, ends };
}

function longestSpan(points: P[], epsilon = 0) {
  let a = 0, b = 1, longest = 0;
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    const dx = points[j][0] - points[i][0], dy = points[j][1] - points[i][1];
    const d2 = dx * dx + dy * dy;
    if (d2 > longest+epsilon) { longest = d2; a = i; b = j; }
  }
  return [a, b];
}

// Keep the original centroid and align the same two atoms without reflection.
// Use the terminal atoms on an extended chain, even if a long, nearly
// perpendicular end bond makes another pair slightly farther apart.
function fitToSketch(points: P[], layout: P[], ends?: number[]): P[] {
  const center = mean(points), origin = mean(layout);
  const [a, b] = ends ?? longestSpan(points);
  const before = sub(points[b], points[a]), after = sub(layout[b], layout[a]);
  const spread = (ps: P[], c: P) => ps.reduce((sum, p) => {
    const delta = sub(p, c);
    return sum + dot(delta, delta);
  }, 0);
  const scale = ends ? len(before) / len(after) : Math.sqrt(spread(points, center) / spread(layout, origin));
  if (!Number.isFinite(scale) || scale <= 0 || len(after) < 1e-6) {
    throw new Error("无法确定结构朝向，已保留原图。");
  }
  const angle = Math.atan2(cross(after, before), dot(after, before));
  const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
  return layout.map(point => {
    const [x, y] = sub(point, origin);
    return add(center, [c*x - s*y, s*x + c*y]);
  });
}

// Align the principal span without reflecting the molecule. The zigzag solver
// already returns a horizontal backbone even for an odd number of bonds.
function standardLayout(points: P[], layout: P[], bonds: Link[], labels: string[], ends?: number[]) {
  const center = mean(points), origin = mean(layout);
  const neighbors: number[][] = points.map(()=>[]);
  for (const {atoms:[a,b]} of bonds) { neighbors[a].push(b); neighbors[b].push(a); }
  const backbone = labels.flatMap((l,i)=>l === "C" || neighbors[i].length>1 ? [i] : []);
  const candidates = backbone.length>=2 ? backbone : labels.map((_,i)=>i);
  const [i,j] = ends ?? longestSpan(candidates.map(k=>layout[k]),1e-6).map(k=>candidates[k]);
  const axis = sub(layout[j], layout[i]);
  const scale = bonds.length / bonds.reduce((s,b) => s + len(sub(layout[b.atoms[0]],layout[b.atoms[1]])),0);
  let angle = ends ? 0 : -Math.atan2(axis[1],axis[0]);
  // For an odd run of bonds the end-to-end chord is slightly tilted.
  // Prefer the direction across two consecutive backbone bonds in that case.
  if (!ends && candidates.length>=3) {
    let best = Math.cos(Math.PI/10);
    for (const k of candidates) for (const a of neighbors[k]) for (const b of neighbors[k]) {
      if (a===b || !candidates.includes(a) || !candidates.includes(b)) continue;
      const u = sub(layout[b],layout[a]);
      const agreement = dot(u,axis)/(len(u)*len(axis));
      if (agreement>best+1e-6) { best=agreement; angle=-Math.atan2(u[1],u[0]); }
    }
  }
  if (points[j][0] < points[i][0]-1e-7) angle += Math.PI;
  const c = Math.cos(angle), s = Math.sin(angle);
  return layout.map(p => {
    const [x,y] = sub(p,origin);
    return add(center, [scale*(c*x-s*y),scale*(s*x+c*y)]);
  });
}

export function cleanSelection(mol: Mol, ids: string[]): Mol {
  const requested = new Set(ids);
  const selected = new Set(mol.atoms.flatMap((a,i) => a.gpId && requested.has(a.gpId) ? [i] : []));
  const groups = cleanupGroups(mol, selected);
  if (!groups.length || selected.size !== requested.size) throw new Error("请选中完整分子后再整理。");
  return cleanGroups(mol, groups);
}

// Selection cleanup fails atomically. Whole-drawing cleanup can leave an
// unsafe fragment untouched and report it while still arranging the others.
export function standardize(mol: Mol, groups: number[][], warnings: string[]) {
  return cleanGroups(mol, groups, warnings);
}

function cleanGroups(mol: Mol, groups: number[][], warnings?: string[]): Mol {
  if (!groups.length) return mol;
  const standard = !!warnings;
  const atoms = mol.atoms.slice();
  const next = { ...mol, atoms };
  function arrange(group: number[]) {
    if (group.some(i => atoms[i].centre || atoms[i].location[2] || atoms[i].kept) ||
        mol.atoms.some(a => a.centre?.atoms.some(i => group.includes(i))))
      throw new UnsafeGeometry("无法在保留原有信息的前提下整理此投影或导入的立体构型。");
    const local = new Map(group.map((i,k) => [i,k]));
    const bonds = mol.bonds.filter(b => b.atoms.every(i => local.has(i))).map(b => ({
      atoms: b.atoms.map(i => local.get(i)!) as [number, number], order: orderOf(b.type),
    }));
    const points = group.map(i => pos(mol,i));
    const chain = zigzag(points, bonds);
    const layout = chain?.layout ?? clean2d(points, bonds, 7e6 * Math.min(1, 2/groups.length), 1000);
    const fitted = standard ? standardLayout(points, layout, bonds, group.map(i=>atoms[i].label), chain?.ends) : fitToSketch(points, layout, chain?.ends);
    if (bonds.some(({atoms: [i, j]}) => !(len(sub(fitted[i], fitted[j])) > 1e-6))) {
      throw new UnsafeGeometry("键的两个端点重合，已保留原图。");
    }
    fitted.forEach(([x, y], k) => {
      const i = group[k];
      atoms[i] = { ...atoms[i], location: [x, y, 0] };
    });
    verifyGeometry(mol, next, new Set(group));
  }
  for (const group of groups) {
    try {
      arrange(group);
    } catch (e) {
      if (!warnings || !(e instanceof UnsafeGeometry)) throw e;
      for (const i of group) atoms[i] = mol.atoms[i];
      if (!warnings.includes(e.message)) warnings.push(e.message);
    }
  }
  const followed = followStructure(mol, next);
  if (!standard) return followed;
  // Both ends within one molecule share its turn. For cross-molecule
  // arrows, reconciliation instead carries the two ends independently.
  return { ...followed, arrows: followed.arrows?.map((a,i) => {
    const old = mol.arrows![i];
    if (!a.curve || !a.fromOn || !a.toOn) return a;
    const first = "atom" in a.fromOn ? a.fromOn.atom : a.fromOn.bond[0];
    const last = "atom" in a.toOn ? a.toOn.atom : a.toOn.bond[0];
    if (!groups.some(g=>g.includes(first) && g.includes(last))) return a;
    const u = sub(old.to,old.from), v = sub(a.to,a.from), d = dot(u,u);
    if (d < 1e-8 || len(v) < 1e-4) return a;
    const c = dot(u,v)/d, s = cross(u,v)/d;
    const turn = (p: P) => {
      const [x,y] = sub(p,old.from);
      return add(a.from,[c*x-s*y,s*x+c*y]);
    };
    return { ...a, curve: { ...a.curve, points: a.curve.points.map(p=>({
      at:turn(p.at), c1:p.c1 && turn(p.c1), c2:p.c2 && turn(p.c2),
    })) } };
  }) };
}
