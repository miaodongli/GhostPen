import { visiblePairKeys } from "../pairMode";
import { QUICK_STYLE } from "../octet/docstyle";
import { anchorRef } from "../editorState";
import { orderOf, type Mol } from "../octet/render";
import { fragments, subset } from "../octet/edit";

// The interpreter supplies direct byte codecs for large SVG/PNG payloads.
export const byteCodec: { encode?: (bytes: Uint8Array) => string; decode?: (s: string) => Uint8Array } = {};
export function encode(bytes: Uint8Array) {
  if (byteCodec.encode) return byteCodec.encode(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i += 16384) s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
}
export function decode(data: string) {
  if (byteCodec.decode) return byteCodec.decode(data);
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
export const objects = (mol: Mol) => ({
  atom: mol.atoms,
  bond: mol.bonds,
  arrow: mol.arrows ?? [],
  caption: mol.captions ?? [],
  shape: mol.shapes ?? [],
});
export const counts = (mol: Mol) => ({
  atoms: mol.atoms.length,
  bonds: mol.bonds.length,
  arrows: mol.arrows?.length ?? 0,
  captions: mol.captions?.length ?? 0,
  shapes: mol.shapes?.length ?? 0,
  steps: mol.gpMechanism?.steps.length ?? 0,
});
export function section(mol: Mol, ids: string[]) {
  const keep = new Set(ids);
  const part = subset(
    {
      ...mol,
      shapes: [],
      gpMechanism: undefined,
      arrows: mol.arrows?.filter((a) => keep.has(a.gpId!)),
      captions: mol.captions?.filter((c) => keep.has(c.gpId!)),
    },
    new Set(mol.atoms.flatMap((a, i) => (keep.has(a.gpId!) ? [i] : [])))
  );
  return part;
}
export function documentStyle(m: Mol) {
  const s = m.style ?? QUICK_STYLE;
  return { pairMode: m.gpPairMode ?? "drawn", bondMm: s.bond * 25.4 / 72, linePt: s.line, labelPt: s.labelSize, captionPt: s.captionSize,
    spacingPct: s.spacing, labelFont: s.labelFont, captionFont: s.captionFont };
}
export type Options = Record<string, string | undefined>;
export function inspect(m: Mol, f: Options, ids?: string[]) {
  const displayed = visiblePairKeys(m);
  const visible = ids && new Set(ids);
  const show = (id?: string) => !visible || visible.has(id!);
  const component = new Map<number, number>();
  fragments(m, false).forEach((group, i) => group.forEach((j) => component.set(j, i + 1)));
  const adj = m.atoms.map(() => [] as { id: string; element: string; bond: string; order: number }[]);
  for (const {
    atoms: [a, b],
    gpId,
    type,
  } of m.bonds) {
    for (const [i, j] of [
      [a, b],
      [b, a],
    ])
      adj[i].push({ id: m.atoms[j].gpId!, element: m.atoms[j].label, bond: gpId!, order: orderOf(type) });
  }
  for (const k of ["charge", "bond-order", "map"])
    if (f[k] !== undefined && !Number.isFinite(Number(f[k]))) throw Error("无效参数 --" + k);
  const atoms = m.atoms.flatMap((a, i) =>
    !show(a.gpId) ||
    (f.id && f.id !== a.gpId && f.id !== a.gpSlot?.occurrenceId) ||
    (f.element && a.label !== f.element) ||
    (f.charge !== undefined && (a.charge ?? 0) !== Number(f.charge)) ||
    (f.map !== undefined && a.map !== Number(f.map)) ||
    ((f.neighbor || f["bond-order"]) &&
      !adj[i].some(
        (n) =>
          (!f.neighbor || n.element === f.neighbor || n.id === f.neighbor) &&
          (!f["bond-order"] || n.order === Number(f["bond-order"]))
      ))
      ? []
      : [
          {
            number: i + 1,
            component: component.get(i),
            id: a.gpId,
            element: a.label,
            labelPt: a.size,
            scale: a.scale,
            text: a.text,
            point: a.location.slice(0, 2),
            charge: a.charge ?? 0,
            map: a.map,
            angles: a.angles,
            implicitHCount: a.implicitHCount,
            isotope: a.isotope,
            radical: a.radical,
            pairs: a.gpPairs,
            visiblePairs: displayed[i],
            manualPairs: a.gpManualPairs,
            dots: a.gpDots,
            slot: a.gpSlot,
            group: a.gpGroupRoot,
            expanded: a.gpExpanded,
            neighbors: adj[i],
          },
        ]
  );
  const byAtom = f.element || f.neighbor || f.map || f.charge || f["bond-order"];
  const selected = new Set(atoms.map((a) => a.id));
  const bonds = m.bonds
    .filter(
      (b) =>
        show(b.gpId) &&
        (!f.id || b.gpId === f.id) &&
        (!byAtom || b.atoms.some((i) => selected.has(m.atoms[i].gpId))) &&
        (!f["bond-order"] || orderOf(b.type) === Number(f["bond-order"]))
    )
    .map((b) => ({
      id: b.gpId,
      atoms: b.atoms.map((i) => m.atoms[i].gpId),
      order: orderOf(b.type),
      stereo: b.stereo,
      display: b.display,
      linePt: b.line,
      spacingPct: b.spacing,
    }));
  const arrows = byAtom
    ? []
    : m.arrows
        ?.filter((a) => show(a.gpId) && (!f.id || f.id === a.gpId))
        .map((a) => ({
          id: a.gpId,
          kind: a.kind,
          from: a.from,
          to: a.to,
          fromOn: anchorRef(m, a.fromOn),
          toOn: anchorRef(m, a.toOn),
          fromMissing: a.fromMissing,
          toMissing: a.toMissing,
          bend: a.bend,
          curve: a.curve,
          tangents: a.tangents,
          linePt: a.width,
          scale: a.scale,
          route: a.gpRoute,
        }));
  const captions = byAtom
    ? []
    : m.captions
        ?.filter((c) => show(c.gpId) && (!f.id || f.id === c.gpId))
        .map((c) => ({
          id: c.gpId,
          text: c.text,
          captionPt: c.size,
          point: [c.x, c.y],
          arrow: m.arrows?.find((a) => a.id === c.on?.arrow)?.gpId,
          side: c.on?.side,
        }));
  const shapes = byAtom ? [] : m.shapes?.filter(shape => show(shape.gpId) && (!f.id || f.id === shape.gpId))
    .map(({ gpId: id, kind, from, to }) => ({ id, kind, from, to }));
  return { atoms, bonds, arrows: arrows ?? [], captions: captions ?? [], shapes: shapes ?? [] };
}

// Changes list uses persistent references. Reindexing after a deletion is not a bond change.
export function difference(before: Mol, after: Mol) {
  function records(m: Mol) {
    const r = inspect(m, {});
    return new Map(
      [...r.atoms.map(({ number, component, ...a }) => a), ...r.bonds, ...r.arrows, ...r.captions, ...r.shapes].map((a) => [
        a.id,
        JSON.stringify(a),
      ])
    );
  }
  const a = records(before),
    b = records(after);
  return {
    ...(JSON.stringify(documentStyle(before)) === JSON.stringify(documentStyle(after)) ? {} :
      { style: { before: documentStyle(before), after: documentStyle(after) } }),
    added: [...b.keys()].filter((id) => !a.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
    modified: [...a.keys()].filter((id) => b.has(id) && a.get(id) !== b.get(id)),
  };
}
