import { endpoints } from "./editorState";
import { followArrows, tieAt, withTies } from "./octet/arrowlink";
import { isElement, labelSmiles } from "./octet/labels";
import { MAX_LABEL, setElement, setLabel, withAtom, captionsToAtoms, deleteChosen, addArrow, addCaption, atomAt, bondAt, transformParts, updateArrow, updateCaption, type P } from "./octet/edit";
import { curved, type Arrow, type ArrowEnd, type ArrowKind, type Caption, type Mol } from "./octet/render";
import { cutText, MAX_TEXT, type TextRun } from "./octet/richtext";
import { markPosition, type Marks } from "./marks";
import { fromPixels, anchorMarks } from "./drawing";

export const arrowNames: Record<string, string> = {
  reaction: "反应箭头", equilibrium: "平衡箭头", resonance: "共振箭头", retro: "逆合成箭头",
  nogo: "无反应箭头", hash: "虚线箭头", dipole: "偶极箭头", block: "粗箭头",
  curved: "双电子弯箭头", fishhook: "单电子鱼钩箭头", double: "双头弯箭头",
};
export const arrowGlyphs: Record<string, string> = {
  reaction: "→", equilibrium: "⇌", resonance: "↔", retro: "⇒", nogo: "↛", hash: "⇢",
  dipole: "↦", block: "➜", curved: "⤴", fishhook: "⤻", double: "⤶",
};

export type Selection = { atoms: Set<number>; items: Set<number>; bonds: Set<number> };
export const nothing = (): Selection => ({ atoms: new Set(), items: new Set(), bonds: new Set() });
export const selected = (s: Selection) => s.atoms.size + s.items.size + s.bonds.size > 0;

export function shiftSelection(mol: Mol, selection: Selection, [dx, dy]: P) {
  const atoms = new Set(selection.atoms);
  for (const bond of selection.bonds) mol.bonds[bond]?.atoms.forEach(i => atoms.add(i));
  const moved = transformParts(mol, atoms, selection.items, ([x, y]) => [x + dx, y + dy]);
  return followStructure(mol, moved, selection.items, atoms);
}

export function followStructure(mol: Mol, moved: Mol, items = new Set<number>(), atoms = new Set<number>()) {
  // Moving an arrow by itself detaches its endpoints. A nudge of the molecule keeps its attachments.
  const arrows = moved.arrows?.map(a => {
    if (!items.has(a.id)) return a;
    const moves = (end: Arrow["fromOn"]) => end && ("atom" in end ? atoms.has(end.atom) : end.bond.every(i => atoms.has(i)));
    return withTies({ ...a, ...(a.fromOn && !moves(a.fromOn) ? { fromMissing: null } : {}),
      ...(a.toOn && !moves(a.toOn) ? { toMissing: null } : {}) }, moves(a.fromOn) ? a.fromOn : undefined, moves(a.toOn) ? a.toOn : undefined);
  });
  // A standalone arrow drag should also carry its captions, which are positioned from its new endpoints.
  const followed = followArrows(mol, { ...moved, arrows });
  if (!arrows?.some(a => endpoints.some(end => {
    const tie = a[end === "from" ? "fromOn" : "toOn"];
    return tie && "atom" in tie && tie.pair;
  }))) return followed;
  const before = anchorMarks(mol), after = anchorMarks(followed);
  const originals = new Map(mol.arrows?.map(a => [a.id, a]));
  return { ...followed, arrows: followed.arrows?.map(a => {
    const old = originals.get(a.id);
    if (!old) return a;
    const next = { ...a };
    for (const end of endpoints) {
      const tie = a[end === "from" ? "fromOn" : "toOn"];
      if (!tie || !("atom" in tie) || !tie.pair) continue;
      const prev = markPosition(before, tie.atom, tie.pair), point = markPosition(after, tie.atom, tie.pair);
      // Compute the delta first so an unmoved pair leaves the endpoint bit-identical.
      if (prev && point) next[end] = [old[end][0] + (point[0] - prev[0]), old[end][1] + (point[1] - prev[1])];
    }
    return next;
  }) };
}

export type ArrowTargets = { marks: Marks; atom: typeof atomAt; bond: typeof bondAt; radius?: number };
export function attachment(mol: Mol, point: P, snap: boolean, targets?: ArrowTargets) {
  if (!snap) return { point };
  const marks = targets?.marks ?? [];
  const tie = tieAt(mol, point, marks.map(e => ({ ...e, at: fromPixels(e.at) })),
    targets?.atom ?? atomAt, targets?.bond ?? bondAt, targets?.radius);
  if (!tie) return { point };
  if ("atom" in tie) {
    const electron = tie.pair && markPosition(marks, tie.atom, tie.pair);
    if (electron) return { point: electron, tie };
    const [x, y] = mol.atoms[tie.atom].location;
    const dx = point[0] - x, dy = point[1] - y;
    const distance = Math.hypot(dx, dy);
    return { point: (distance && distance < .12 ? [x + dx * .12 / distance, y + dy * .12 / distance] : point) as P, tie };
  }
  return { point, tie };
}

export function createArrow(mol: Mol, kind: ArrowKind, from: P, to: P, snap: boolean, targets?: ArrowTargets): [Mol, number] {
  const bend = curved({ kind }) ? .26 : undefined;
  const a = attachment(mol, from, snap && bend !== undefined, targets);
  const b = attachment(mol, to, snap && bend !== undefined, targets);
  if (Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) < .2) return [mol, -1];
  return createResolvedArrow(mol, kind, a, b);
}

export type ResolvedEnd = { point: P; tie?: ArrowEnd };
export function createResolvedArrow(mol: Mol, kind: ArrowKind, a: ResolvedEnd, b: ResolvedEnd): [Mol, number] {
  if (Math.hypot(a.point[0] - b.point[0], a.point[1] - b.point[1]) < .2) return [mol, -1];
  if (a.tie && b.tie && JSON.stringify(a.tie) === JSON.stringify(b.tie)) return [mol, -1];
  return addArrow(mol, withTies({ kind, from: a.point, to: b.point, bend: curved({ kind }) ? .26 : undefined }, a.tie, b.tie));
}

export function editArrowEnd(mol: Mol, arrow: Arrow, end: "from" | "to", point: P, snap: boolean, targets?: ArrowTargets) {
  return setResolvedEnd(mol, arrow, end, attachment(mol, point, snap && curved(arrow), targets));
}

export function setResolvedEnd(mol: Mol, arrow: Arrow, end: "from" | "to", attached: ResolvedEnd, autoClearance = false) {
  const other = end === "from" ? arrow.to : arrow.from;
  const otherTie = end === "from" ? arrow.toOn : arrow.fromOn;
  if (attached.tie && JSON.stringify(otherTie) === JSON.stringify(attached.tie)) return mol;
  if (Math.hypot(other[0] - attached.point[0], other[1] - attached.point[1]) < .2) return mol;
  const tied = withTies({ ...arrow, [end]: attached.point },
    end === "from" ? attached.tie : arrow.fromOn, end === "to" ? attached.tie : arrow.toOn);
  const route = { ...arrow.gpRoute };
  if (autoClearance && attached.tie) route[end] = "auto";
  else delete route[end];
  return updateArrow(mol, arrow.id, { ...tied, fromOn: tied.fromOn, toOn: tied.toOn,
    gpRoute: Object.keys(route).length ? route : undefined, [end + "Missing"]: null });
}

export function editBend(mol: Mol, arrow: Arrow, point: P) {
  const dx = arrow.to[0] - arrow.from[0], dy = arrow.to[1] - arrow.from[1];
  const x = point[0] - (arrow.to[0] + arrow.from[0]) / 2;
  const y = point[1] - (arrow.to[1] + arrow.from[1]) / 2;
  const bend = Math.max(-1.2, Math.min(1.2, (y * dx - x * dy) / (dx * dx + dy * dy || 1)));
  const delta = (4 / 3) * (bend - (arrow.bend ?? 0));
  const tangents = arrow.tangents && {
    start: [arrow.tangents.start[0], arrow.tangents.start[1] + delta] as P,
    end: [arrow.tangents.end[0], arrow.tangents.end[1] + delta] as P,
  };
  return updateArrow(mol, arrow.id, { bend, tangents });
}

/** Shared by the style picker and the batch editor. An electron arrow keeps
 * its drawn curve when only the type of its head changes. */
export function arrowKindPatch(arrow: Arrow, kind: ArrowKind): Partial<Arrow> {
  if (kind === "curved" || kind === "fishhook" || kind === "double") {
    if (curved(arrow)) return { kind, start: undefined, end: undefined, bend: arrow.bend ?? 0 };
    return { kind, bend: arrow.bend ?? .26, curve: undefined, start: undefined, end: undefined, style: undefined };
  }
  return { kind, start: undefined, end: undefined, style: undefined, bend: undefined, curve: undefined,
    tangents: undefined, fromOn: undefined, toOn: undefined, gpRoute: undefined };
}

export function reverseArrow(mol: Mol, arrow: Arrow) {
  const negate = ([x, y]: P): P => [-x, -y];
  return updateArrow(mol, arrow.id, { from: arrow.to, to: arrow.from, fromOn: arrow.toOn, toOn: arrow.fromOn,
    gpRoute: arrow.gpRoute && {
      ...(arrow.gpRoute.to !== undefined ? { from: arrow.gpRoute.to } : {}),
      ...(arrow.gpRoute.from !== undefined ? { to: arrow.gpRoute.from } : {}),
    },
    fromMissing: arrow.toMissing ?? null, toMissing: arrow.fromMissing ?? null,
    curve: arrow.curve && { ...arrow.curve, points: [...arrow.curve.points].reverse().map(q => ({ at: q.at, c1: q.c2, c2: q.c1 })) },
    tangents: arrow.tangents && { start: negate(arrow.tangents.end), end: negate(arrow.tangents.start) },
    bend: arrow.bend === undefined ? undefined : -arrow.bend, start: arrow.end, end: arrow.start });
}

export function richText(markup: string) {
  const runs: TextRun[] = [];
  let i = 0;
  for (const match of cutText(markup, MAX_TEXT).matchAll(/([_^])\{([^{}]+)\}/g)) {
    const preceding = markup.slice(i, match.index);
    if (preceding) runs.push({ text: preceding });
    runs.push({ text: match[2], script: match[1] === "_" ? "sub" : "super" });
    i = match.index + match[0].length;
  }
  const last = cutText(markup, MAX_TEXT).slice(i);
  if (last) runs.push({ text: last });
  return { runs, text: runs.map(r => r.text).join("") };
}

export const markupOf = (caption: Caption) => caption.runs?.map(r =>
  r.script ? (r.script === "sub" ? "_" : "^") + "{" + r.text + "}" : r.text).join("") ?? caption.text;

export function putText(mol: Mol, draft: string, point: P, caption?: Caption, on?: Caption["on"]) {
  const value = richText(draft.trim());
  if (!value.text) return mol;
  if (caption) return updateCaption(mol, caption.id, value);
  return addCaption(mol, { ...value, x: point[0], y: point[1],
    align: on ? "centre" : "left", on })[0];
}

export type TextDraft = { point: P; atom?: number; caption?: Caption; on?: Caption["on"] };

export function textKind(value: string) {
  const text = value.trim();
  if (isElement(text)) return "Atom";
  if (text && text.length <= MAX_LABEL && !/[\s_^{}<>]/.test(text) && labelSmiles(text)) return "Group";
  return "Text";
}

export function applyText(mol: Mol, draft: TextDraft, value: string, plain = false) {
  const { caption, point, on } = draft;
  const text = value.trim();
  if (!text) return caption ? deleteChosen(mol, new Set(), new Set([caption.id])) : mol;
  const kind = plain || on || caption?.on ? "Text" : textKind(text);
  if (kind === "Text") return putText(mol, text, point, caption, on);
  if (draft.atom !== undefined && !caption) {
    return kind === "Atom" ? setElement(mol, draft.atom, text) : setLabel(mol, draft.atom, text);
  }
  const at: P = caption ? [caption.x, caption.y] : point;
  const [created, index] = withAtom(mol, at, kind === "Atom" ? text : "C");
  const next = kind === "Atom" ? created : setLabel(created, index, text);
  return caption ? captionsToAtoms(mol, [{ id: caption.id, atom: next.atoms[index] }]) : next;
}
