import { readRows, placeRows } from "./reactionRows";
import { BOND_PX, fromPixels } from "./drawing";
import { standardize } from "./cleanup";
import { fragments } from "./octet/edit";
import { smoothStroke } from "./freehand";
import { curvePath, type Mol } from "./octet/render";

export type CleanScope = { atomIds: string[]; arrowIds: string[] };

export function cleanScheme(mol: Mol, selection: CleanScope | undefined, warnings: string[]): Mol {
  const scheme = selection ? undefined : readRows(mol,warnings);
  const arrows = mol.arrows?.map(a => {
    if (!a.curve || a.gpSmooth || !["curved","double","fishhook"].includes(a.kind) ||
        (selection && !selection.arrowIds.includes(a.gpId!))) return a;
    const samples = curvePath(a.curve, BOND_PX).map(fromPixels);
    if (samples.length < 3) return a;
    samples[0] = a.from;
    samples[samples.length-1] = a.to;
    return { ...a, gpSmooth: true, curve: smoothStroke(samples,1.6/BOND_PX) };
  });
  const selected = selection && new Set(selection.atomIds);
  const groups = fragments(mol,false).filter(g=>g.length>1 &&
    (!scheme || scheme.assigned.has(g[0])) && (!selected || g.every(i=>selected.has(mol.atoms[i].gpId!))));
  const next = standardize({ ...mol, arrows },groups,warnings);
  const placed = scheme ? placeRows(next,scheme.rows) : next;
  // The numerical solver can shift a coordinate by a fraction of a pixel.
  // Keep the original history entry when there is no visible edit or new pen fit.
  const same = (x: number, y: number) => Math.abs(x-y)<1e-5;
  const unchanged = placed.atoms.every((a,i)=>same(a.location[0],mol.atoms[i].location[0]) &&
      same(a.location[1],mol.atoms[i].location[1])) &&
    !placed.captions?.some((c,i)=>!same(c.x,mol.captions![i].x) || !same(c.y,mol.captions![i].y)) &&
    !placed.arrows?.some((a,i)=>{
      const old = mol.arrows![i];
      return a.gpSmooth !== old.gpSmooth || a.from.some((v,k)=>!same(v,old.from[k])) ||
        a.to.some((v,k)=>!same(v,old.to[k]));
    });
  return unchanged ? mol : placed;
}
