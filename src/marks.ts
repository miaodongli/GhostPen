import { visiblePairKeys } from "./pairMode";
import { newId } from "./editorState";
import { addCharge, addSymbol, dropCharge, moveMark, moveSign, type P } from "./octet/edit";
import type { ArrowEnd, Drawing, Mol } from "./octet/render";
import { anchorMarks, fromPixels } from "./drawing";

export type Marks = Drawing["electrons"];
export type Mark = { atom: number; mark: string };
const pairIndex = (mark: string) => /^pair[0-3]$/.test(mark) ? Number(mark.slice(4)) : undefined;

export function markPosition(marks: Marks, atom: number, key: string): P | undefined {
  const at = marks.find(p => p.atom === atom && p.key === key)?.at;
  return at && fromPixels(at);
}

function keepPairArrows(before: Mol, after: Mol, atom: number, removed?: number): Mol {
  const applies = (end?: ArrowEnd): end is { atom: number; pair: string } =>
    !!end && "atom" in end && end.atom === atom && !!end.pair && (pairIndex(end.pair) !== undefined || end.pair.startsWith("dot-"));
  if (before === after || !after.arrows?.some(a => applies(a.fromOn) || applies(a.toOn))) return after;

  const old = anchorMarks(before);
  // Compact pair keys on the attachment before filtering the visible keys.
  function shift(tie?: ArrowEnd) {
    if (!applies(tie) || removed === undefined) return tie;
    const index = pairIndex(tie.pair) ?? -1;
    if (index === removed) return undefined;
    return index > removed ? { atom, pair: "pair" + (index - 1) } : tie;
  }
  const fresh = anchorMarks(removed === undefined ? after : { ...after, arrows: after.arrows.map(a =>
    ({ ...a, fromOn: shift(a.fromOn), toOn: shift(a.toOn) })) });
  return { ...after, arrows: after.arrows.map(arrow => {
    const result = { ...arrow };
    for (const end of ["from", "to"] as const) {
      const key = end === "from" ? "fromOn" : "toOn";
      const attached = arrow[key];
      if (!applies(attached)) continue;
      const index = pairIndex(attached.pair) ?? -1;
      const nextKey = removed !== undefined && index > removed ? "pair" + (index - 1) : attached.pair;
      const to = index === removed ? undefined : markPosition(fresh, atom, nextKey);
      const from = markPosition(old, atom, attached.pair);
      if (!from || !to) {
        delete result[key];
      } else {
        result[key] = { atom, pair: nextKey };
        result[end] = [arrow[end][0] + to[0] - from[0], arrow[end][1] + to[1] - from[1]];
      }
    }
    return result;
  }) };
}

export type ElectronEdit = { atomId: string } & (
  { command: "electron.add"; point?: P } | { command: "electron.move"; dotId: string; point: P } |
  { command: "electron.remove"; dotId: string }
);

export function editElectron(mol: Mol, edit: ElectronEdit): Mol {
  const atom = mol.atoms.findIndex(a => a.gpId === edit.atomId);
  if (atom < 0) throw new Error("请选择一个原子。");
  const current = mol.atoms[atom], dots = [...(current.gpDots ?? [])];
  const p = "point" in edit && edit.point;
  const offset: P | undefined = p ? [p[0] - current.location[0], p[1] - current.location[1]] : undefined;
  if (offset && !offset.every(v => Number.isFinite(v) && Math.abs(v) <= 5))
    throw new Error("电子点与所属原子的距离不能超过 5 个键长。");
  if (edit.command === "electron.add") {
    if (dots.length >= 64) throw new Error("此原子上的标记过多。");
    dots.push({ id: newId(), offset });
  } else {
    const index = dots.findIndex(d => d.id === edit.dotId);
    if (index < 0) throw new Error("该电子已不存在。");
    if (edit.command === "electron.remove") dots.splice(index, 1);
    else dots[index] = { ...dots[index], offset };
  }
  const atoms = mol.atoms.slice();
  atoms[atom] = { ...current, gpDots: dots.length ? dots : undefined };
  return keepPairArrows(mol, { ...mol, atoms }, atom);
}

export function placeCharge(mol: Mol, atom: number, delta: number, at?: P, snap = false) {
  const next = addCharge(mol, atom, delta, !!mol.atoms[atom].circled);
  const placed = at && next.atoms[atom].charge ? moveSign(next, atom, at, snap) : next;
  return keepPairArrows(mol, placed, atom);
}

export function placePair(mol: Mol, atom: number, at?: P, snap = false) {
  const before = mol.atoms[atom];
  const count = before.pairs ?? 0;
  const compact = mol.gpPairMode === "reaction" || mol.gpPairMode === "minimal";
  const offset = Number(before.radical === 3);
  const visible = compact ? visiblePairKeys({ ...mol, gpPairMode: "reaction" })[atom] : [];
  // Reuse an available stored pair before adding another one. Preserve every other atom's visibility.
  const hidden = compact && Array.from({ length: count }, (_, i) => "pair" + (i + offset)).find(k => !visible.includes(k));
  if (!hidden && count + offset >= 4) return mol;
  const next = hidden ? mol : addSymbol(mol, atom, "pair");
  if (!hidden && (next.atoms[atom].pairs !== count + 1 || next.atoms[atom].radical !== before.radical)) return mol;
  const key = hidden || "pair" + (count + offset);
  const marked = at ? moveMark(next, atom, key, at, snap) : next;
  if (!compact) return keepPairArrows(mol, marked, atom);
  const atoms = marked.atoms.slice();
  atoms[atom] = { ...atoms[atom], gpManualPairs: [...(before.gpManualPairs ?? []), key] };
  return keepPairArrows(mol, { ...marked, atoms, gpPairMode: "reaction" }, atom);
}

export function moveAtomMark(mol: Mol, target: Mark, at: P, snap: boolean) {
  const { atom, mark } = target;
  const next = mark === "charge" ? moveSign(mol, atom, at, snap) : moveMark(mol, atom, mark, at, snap);
  return keepPairArrows(mol, next, atom);
}

export function eraseAtomMark(mol: Mol, target: Mark) {
  const { atom, mark } = target;
  if (mark === "charge") return keepPairArrows(mol, dropCharge(mol, atom), atom);
  const removed = pairIndex(mark);
  if (removed === undefined) return mol;
  const current = mol.atoms[atom];
  const singlet = current.radical === 3;
  const pairs = current.pairs ?? 0;
  if (removed >= pairs + (singlet ? 1 : 0)) return mol;

  const remapped = Object.entries(current.angles ?? {}).flatMap(([key, angle]) => {
    const index = pairIndex(key);
    return index === removed ? [] : [[index !== undefined && index > removed ? "pair" + (index - 1) : key, angle]];
  });
  const atoms = mol.atoms.slice();
  atoms[atom] = {
    ...current,
    ...(singlet && removed === 0 ? { radical: undefined } : { pairs: pairs > 1 ? pairs - 1 : undefined }),
    gpManualPairs: current.gpManualPairs?.filter(key => key !== mark).map(key =>
      Number(key.slice(4)) > removed ? "pair" + (Number(key.slice(4)) - 1) : key),
    gpPairs: Object.fromEntries(Object.entries(current.gpPairs ?? {}).flatMap(([key, id]) => {
      const index = pairIndex(key);
      return index === removed ? [] : [[index !== undefined && index > removed ? "pair" + (index - 1) : key, id]];
    })),
    angles: remapped.length ? Object.fromEntries(remapped) : undefined,
  };
  return keepPairArrows(mol, { ...mol, atoms }, atom, removed);
}
