import { pairMode } from "./pairMode";
import { anchorMarks, drawingView, fromPixels } from "./drawing";
import { followStroke } from "./freehand";
import { readRoute, refreshRoutes, routeAngles } from "./arrowRoute";
import { holds, tieable } from "./octet/arrowlink";
import type { Arrow, ArrowEnd, Atom, Mol } from "./octet/render";

export type AnchorRef =
  | { kind: "atom"; atomId: string }
  | { kind: "bond"; bondId: string }
  | { kind: "electron"; atomId: string; dotId: string }
  | { kind: "lonePair"; atomId: string; pairId: string };

export type Slot = { instanceId: string; templateId: string; revision: number; slotId: string; occurrenceId: string };
export type CurveAdjustment = { start: [number, number]; end: [number, number] };
export type Endpoint = "from" | "to";
export const endpoints = ["from", "to"] as const;
export const newId = () => crypto.randomUUID();

function pairKeys(atom: Atom) {
  const pairs = Array.from({ length: (atom.pairs ?? 0) + (atom.radical === 3 ? 1 : 0) }, (_, i) => "pair" + i);
  if (atom.radical === 1 || atom.radical === 2) pairs.push("radical0");
  if (atom.radical === 2) pairs.push("radical1");
  return pairs;
}

const edge = (m: Mol, [a, b]: [number, number]) => [m.atoms[a]?.gpId, m.atoms[b]?.gpId].sort().join("/");
const equalBond = ([a, b]: [number, number], [c, d]: [number, number]) => (a === c && b === d) || (a === d && b === c);

export function anchorRef(mol: Mol, tie?: ArrowEnd): AnchorRef | undefined {
  if (!tie) return undefined;
  if ("bond" in tie) {
    const bondId = mol.bonds.find(b => equalBond(b.atoms, tie.bond))?.gpId;
    return bondId ? { kind: "bond", bondId } : undefined;
  }
  const atom = mol.atoms[tie.atom], atomId = atom?.gpId;
  if (!atomId) return undefined;
  if (!tie.pair) return { kind: "atom", atomId };
  if (tie.pair.startsWith("dot-")) return { kind: "electron", atomId, dotId: tie.pair.slice(4) };
  const pairId = atom.gpPairs?.[tie.pair];
  return pairId ? { kind: "lonePair", atomId, pairId } : undefined;
}

export function resolveAnchor(mol: Mol, ref: AnchorRef): ArrowEnd | undefined {
  if (ref.kind === "bond") {
    const bond = mol.bonds.find(b => b.gpId === ref.bondId);
    return bond && { bond: bond.atoms };
  }
  const index = mol.atoms.findIndex(a => a.gpId === ref.atomId);
  if (index < 0) return undefined;
  if (ref.kind === "atom") return { atom: index };
  if (ref.kind === "electron") return mol.atoms[index].gpDots?.some(d => d.id === ref.dotId)
    ? { atom: index, pair: "dot-" + ref.dotId } : undefined;
  const pair = Object.entries(mol.atoms[index].gpPairs ?? {}).find(([, id]) => id === ref.pairId)?.[0];
  return pair ? { atom: index, pair } : undefined;
}

// Octet keeps array indices for geometry. Identity travels with objects through its immutable edits.
export function reconcileEditor(before: Mol | undefined, drawing: Mol): Mol {
  if (before === drawing) return drawing;
  const oldBonds = new Map(before?.bonds.map(b => [edge(before, b.atoms), b.gpId]));
  const atoms = drawing.atoms.map(atom => {
    const keys = pairKeys(atom);
    if (atom.gpManualPairs?.some(key => !keys.includes(key)))
      atom = { ...atom, gpManualPairs: atom.gpManualPairs.filter(key => keys.includes(key)) };
    if (atom.gpId && keys.length === Object.keys(atom.gpPairs ?? {}).length && keys.every(key => atom.gpPairs?.[key])) return atom;
    return { ...atom, gpId: atom.gpId ?? newId(), gpPairs: Object.fromEntries(keys.map(key => [key, atom.gpPairs?.[key] ?? newId()])) };
  });
  const mol = { ...drawing, atoms };
  mol.bonds = drawing.bonds.map(b => b.gpId ? b : { ...b, gpId: oldBonds.get(edge(mol, b.atoms)) ?? newId() });
  if (drawing.shapes) mol.shapes = drawing.shapes.map(s => s.gpId ? s : { ...s, gpId: newId() });
  mol.captions = drawing.captions?.map(c => c.gpId ? c : { ...c, gpId: newId() });
  let marks: ReturnType<typeof drawingView>["molecule"]["electrons"] | undefined;
  const refreshMarks = !!drawing.gpPairMode || !before || before.atoms !== drawing.atoms || before.bonds !== drawing.bonds;
  const oldArrows = new Map(before?.arrows?.map(a => [a.gpId, a]));
  mol.arrows = drawing.arrows?.map(a => {
    const arrow = { ...a, gpId: a.gpId ?? newId() };
    const old = oldArrows.get(arrow.gpId);
    for (const end of endpoints) {
      const key = end === "from" ? "fromOn" : "toOn";
      const missing = end === "from" ? "fromMissing" : "toMissing";
      if (!tieable(arrow)) {
        delete arrow[missing];
        continue;
      }
      const tie = arrow[key];
      if (tie && holds(mol, tie)) {
        // Loading with a different font or changing a nearby bond can reflow automatic marks.
        if (refreshMarks && "atom" in tie && tie.pair && (tie.pair.startsWith("dot-") ||
          (tie.pair.startsWith("pair") && (!!mol.gpPairMode || atoms[tie.atom].angles?.[tie.pair] === undefined)))) {
          marks ??= anchorMarks(mol);
          const mark = marks.find(m => m.atom === tie.atom && m.key === tie.pair);
          if (mark) arrow[end] = fromPixels(mark.at);
        }
        delete arrow[missing];
        continue;
      }
      delete arrow[key];
      if (arrow[missing] === null) {
        continue;
      }
      const previous = old && anchorRef(before!, old[key]);
      if (!arrow[missing] && (tie || previous)) arrow[missing] = previous ?? "unresolved";
    }
    if (arrow.curve && tieable(arrow)) arrow.curve = followStroke(arrow.curve, arrow.from, arrow.to);
    return arrow;
  });
  return refreshRoutes(mol);
}

export function cloneIdentity(drawing: Mol): Mol {
  const ids = new Map<string, string>();
  const clone = (id: string) => {
    if (!ids.has(id)) ids.set(id, newId());
    return ids.get(id)!;
  };
  const cloneRef = (ref: AnchorRef | "unresolved" | null | undefined) => {
    if (!ref || ref === "unresolved") return ref;
    if (ref.kind === "bond") return { ...ref, bondId: clone(ref.bondId) };
    if (ref.kind === "atom") return { ...ref, atomId: clone(ref.atomId) };
    if (ref.kind === "electron") return { ...ref, atomId: clone(ref.atomId), dotId: clone(ref.dotId) };
    return { ...ref, atomId: clone(ref.atomId), pairId: clone(ref.pairId) };
  };
  const cloneTie = (tie?: ArrowEnd) => tie && "atom" in tie && tie.pair?.startsWith("dot-")
    ? { ...tie, pair: "dot-" + clone(tie.pair.slice(4)) } : tie;
  return {
    ...drawing,
    atoms: drawing.atoms.map(atom => ({ ...atom, gpId: clone(atom.gpId!), gpDots: atom.gpDots?.map(d => ({ ...d, id: clone(d.id) })),
      gpPairs: Object.fromEntries(Object.entries(atom.gpPairs ?? {}).map(([mark, id]) => [mark, clone(id)])),
      gpGroupRoot: atom.gpGroupRoot ? clone(atom.gpGroupRoot) : undefined,
      gpSlot: atom.gpSlot ? { ...atom.gpSlot, instanceId: clone(atom.gpSlot.instanceId), occurrenceId: clone(atom.gpSlot.occurrenceId) } : undefined })),
    bonds: drawing.bonds.map(b => ({ ...b, gpId: clone(b.gpId!) })),
    shapes: drawing.shapes?.map(s => ({ ...s, gpId: s.gpId ? clone(s.gpId) : newId() })),
    captions: drawing.captions?.map(c => ({ ...c, gpId: c.gpId ? clone(c.gpId) : newId() })),
    arrows: drawing.arrows?.map(a => ({ ...a, gpId: clone(a.gpId!), fromOn: cloneTie(a.fromOn), toOn: cloneTie(a.toOn), fromMissing: cloneRef(a.fromMissing), toMissing: cloneRef(a.toMissing) })),
  };
}

export function editorData(mol: Mol) {
  return {
    pairMode: mol.gpPairMode,
    atoms: mol.atoms.map(a => ({ id: a.gpId, dots: a.gpDots, pairs: a.gpPairs, manualPairs: a.gpManualPairs, slot: a.gpSlot, root: a.gpGroupRoot, expanded: a.gpExpanded })),
    bonds: mol.bonds.map(b => b.gpId),
    // The native format writes shapes in list order.
    ...(mol.shapes?.length ? { shapes: mol.shapes.map(s => s.gpId) } : {}),
    // Octet serializes captions in numeric ID order and renumbers them on read.
    captions: [...(mol.captions ?? [])].sort((a,b) => a.id - b.id).map(c => c.gpId),
    arrows: mol.arrows?.map(a => ({ id: a.gpId, smooth: a.gpSmooth, tangents: a.tangents,
      route: a.gpRoute, routeAngles: routeAngles(mol,a), fromMissing: a.fromMissing, toMissing: a.toMissing })) ?? [],
  };
}

const isId = (x: unknown): x is string => typeof x === "string" && /^[\w-]{1,96}$/.test(x);
const isPoint = (x: unknown): x is [number, number] => Array.isArray(x) && x.length === 2 &&
  x.every(v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 5);

export function readEditorData(mol: Mol, value: unknown): Mol {
  const data = value as ReturnType<typeof editorData> | undefined;
  const bad = () => { throw new Error("GhostPen 编辑数据无效。"); };
  if (!data || ![data.atoms, data.bonds, data.arrows].every(Array.isArray) || data.atoms.length !== mol.atoms.length ||
      data.bonds.length !== mol.bonds.length || data.arrows.length !== (mol.arrows?.length ?? 0) ||
      (data.shapes !== undefined && (!Array.isArray(data.shapes) || data.shapes.length !== (mol.shapes?.length ?? 0))) ||
      (data.captions !== undefined && (!Array.isArray(data.captions) || data.captions.length !== (mol.captions?.length ?? 0)))) return bad();

  const seen = new Set<string>();
  function readId(id: unknown) {
    if (!isId(id) || seen.has(id)) return bad() as never;
    seen.add(id);
    return id;
  }
  function readMissing(ref: Arrow["fromMissing"]) {
    if (!ref || ref === "unresolved") return ref;
    if (ref.kind === "bond" && isId(ref.bondId)) return ref;
    if (ref.kind === "atom" && isId(ref.atomId)) return ref;
    if (ref.kind === "electron" && isId(ref.atomId) && isId(ref.dotId)) return ref;
    if (ref.kind === "lonePair" && isId(ref.atomId) && isId(ref.pairId)) return ref;
    return bad() as never;
  }

  // Earlier v2/v3 documents did not store caption identities. Independent
  // inspect and edit calls reading the same bytes must see the same IDs.
  let legacyIndex = 0;
  function legacyCaptionId() {
    let id: string;
    do { id = "legacy-caption-" + ++legacyIndex; } while (seen.has(id));
    return id;
  }

  const atoms = mol.atoms.map((atom, i) => {
      const meta = data.atoms[i], slot = meta?.slot;
      if (!meta || (slot && (![slot.instanceId, slot.templateId, slot.slotId, slot.occurrenceId].every(isId)
        || !Number.isSafeInteger(slot.revision) || slot.revision < 1)) || (meta.root !== undefined && !isId(meta.root))) return bad() as never;
      if (meta.dots !== undefined && (!Array.isArray(meta.dots) || meta.dots.length > 64)) return bad() as never;
      const manual = meta.manualPairs;
      if (manual !== undefined && (!Array.isArray(manual) || manual.length > 4 ||
          manual.some(key => typeof key !== "string" || !/^pair[0-3]$/.test(key) || !pairKeys(atom).includes(key)))) return bad() as never;
      const gpDots = meta.dots?.map(d => {
        if (!d || (d.offset !== undefined && !isPoint(d.offset))) return bad() as never;
        return { id: readId(d.id), offset: d.offset };
      });
      return { ...atom, gpDots, gpManualPairs: manual, gpId: readId(meta.id), gpPairs: Object.fromEntries(pairKeys(atom).flatMap(key =>
        meta.pairs && key in meta.pairs ? [[key, readId(meta.pairs[key])]] : [])),
        gpSlot: slot, gpGroupRoot: meta.root, gpExpanded: meta.expanded === true || undefined };
    });
  const restored = { ...mol, atoms, gpPairMode: data.pairMode === undefined ? undefined : pairMode(data.pairMode) };
  return reconcileEditor(undefined, {
    ...restored,
    bonds: mol.bonds.map((b, i) => ({ ...b, gpId: readId(data.bonds[i]) })),
    arrows: mol.arrows?.map((arrow, i) => {
      const a = data.arrows[i];
      if (arrow.curve && tieable(arrow) && (arrow.curve.closed || arrow.curve.points.length < 2 || a?.tangents)) return bad() as never;
      if (!a || (a.tangents && (!isPoint(a.tangents.start) || !isPoint(a.tangents.end)))) return bad() as never;
      return readRoute(restored, { ...arrow, gpId: readId(a.id), gpSmooth: a.smooth === true || undefined,
        tangents: a.tangents, fromMissing: readMissing(a.fromMissing), toMissing: readMissing(a.toMissing) }, a.route, a.routeAngles);
    }),
    shapes: mol.shapes?.map((s,i) => {
      let legacy = "legacy-shape-" + (i + 1);
      while (seen.has(legacy)) legacy += "_";
      return { ...s, gpId: readId(data.shapes ? data.shapes[i] : legacy) };
    }),
    captions: mol.captions?.map((c,i) => ({
      ...c, gpId: readId(data.captions ? data.captions[i] : legacyCaptionId()),
    })),
  });
}
