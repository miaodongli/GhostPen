import { editArrowEnd, followStructure } from "./chemistry";
import { verifyGeometry } from "./cleanup";
import { bondedTo, fragments, bondAt, dragBond, pos, scaleAt, setBondSpec, sprout, type BondSpec, type P } from "./octet/edit";
import type { Arrow, Mol } from "./octet/render";
import { BOND_PX } from "./drawing";

export const isBondDrag = (from: P, to: P, zoom: number) =>
  Math.hypot(to[0] - from[0], to[1] - from[1]) * BOND_PX * zoom > 4 + 1e-8;

export type GridMode = "chemical" | "square";

// The same lattice drives the on-screen pattern and hit testing, including thinning.
export function lattice(mode: GridMode, zoom: number) {
  let pitch = mode === "chemical" ? 1 : .5;
  while (pitch * BOND_PX * zoom < 10 && zoom > 0) pitch *= 2;
  const column = mode === "chemical" ? pitch * Math.sqrt(3)/2 : pitch;
  return { pitch, column, radius: Math.min(6/(BOND_PX*zoom), .35*pitch) };
}

export function gridPoint(point: P, zoom: number, mode?: GridMode): P | undefined {
  if (!mode) return;
  const { pitch, column, radius } = lattice(mode, zoom);
  const i = Math.round(point[0]/column);
  const phase = mode === "chemical" && i % 2 ? .5 : 0;
  const x = i*column || 0, y = (Math.round(point[1]/pitch - phase) + phase)*pitch || 0;
  if (Math.hypot(x-point[0], y-point[1]) <= radius) return [x,y];
}

export function drawBond(mol: Mol, from: P, to: P, zoom: number, spec: BondSpec, a?: number, end?: number,
  grid?: GridMode, highlights?: P[]) {
  const start = a === undefined ? gridPoint(from, zoom, grid) : undefined;
  if (start) highlights?.push(start);
  if (!isBondDrag(from, to, zoom)) {
    const b = bondAt(mol, from, .27 / Math.sqrt(zoom));
    if (a === undefined && b !== undefined) {
      const bond = mol.bonds[b];
      if (spec.stereo && bond.stereo === spec.stereo) {
        const bonds = mol.bonds.slice();
        bonds[b] = { ...bond, atoms: [bond.atoms[1], bond.atoms[0]] };
        return { ...mol, bonds };
      }
      return setBondSpec(mol, b, spec);
    }
    return sprout(mol, a ?? start ?? from, spec);
  }
  if (end !== undefined && end !== a) return dragBond(mol, a ?? start ?? from, pos(mol, end), spec);
  const origin = a === undefined ? start ?? from : pos(mol, a);
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const standard = a === undefined ? 1 : scaleAt(mol, a);
  const factor = Math.max(1, standard / Math.hypot(dx, dy));
  const candidate: P = grid && factor === 1 ? to : [origin[0] + dx * factor, origin[1] + dy * factor];
  const snap = gridPoint(candidate, zoom, grid);
  if (snap && Math.hypot(snap[0]-origin[0], snap[1]-origin[1]) > .1) {
    highlights?.push(snap);
    return dragBond(mol, a ?? origin, snap, spec);
  }
  return dragBond(mol, a ?? origin, candidate, spec);
}

export function terminalPivot(mol: Mol, index: number, neighbors = bondedTo(mol)) {
  const links = neighbors[index];
  if (links?.length !== 1) return;
  const pivot = links[0];
  if ([index, pivot].some(i => {
    const atom = mol.atoms[i];
    return atom.hidden || atom.centre || atom.location[2] || atom.kept;
  })) return;
  return pivot;
}

export function rotateTerminal(mol: Mol, index: number, to: P) {
  const pivot = terminalPivot(mol, index);
  if (pivot === undefined) return mol;
  const [x, y] = pos(mol, pivot), [a, b] = pos(mol, index);
  const dx = to[0] - x, dy = to[1] - y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1e-6) return mol;
  const ratio = Math.hypot(a - x, b - y) / distance;
  const atoms = mol.atoms.slice();
  atoms[index] = { ...atoms[index], location: [x + dx * ratio, y + dy * ratio, 0] };
  const next = { ...mol, atoms };
  const group = fragments(mol, false).find(part => part.includes(index));
  if (!group || group.some(i => mol.atoms[i].kept || mol.atoms[i].location[2] || mol.atoms[i].centre)) return mol;
  try {
    verifyGeometry(mol, next, new Set(group));
  } catch {
    return mol;
  }
  return followStructure(mol, next);
}

const axisSlope = Math.tan(7 * Math.PI / 180);

export function snapAxis(origin: P, to: P, alt: boolean): P {
  if (alt) return to;
  const dx = Math.abs(to[0] - origin[0]), dy = Math.abs(to[1] - origin[1]);
  if (dy <= dx * axisSlope) return [to[0], origin[1]];
  if (dx <= dy * axisSlope) return [origin[0], to[1]];
  return to;
}

export function moveStraightEnd(mol: Mol, arrow: Arrow, end: "from" | "to", point: P, alt: boolean) {
  const fixed = end === "from" ? arrow.to : arrow.from;
  return editArrowEnd(mol, arrow, end, snapAxis(fixed, point, alt), false);
}
