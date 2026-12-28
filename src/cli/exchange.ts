import { decodeDrawing, encodeDrawing, exchangeWarnings } from "../document";
import { visiblePairKeys } from "../pairMode";
import type { Mol } from "../octet/render";
import { counts, encode } from "./query";

function signature(m: Mol) {
  const atoms = m.atoms.map((a) => [a.label, a.text ?? "", a.charge ?? 0, a.isotope ?? 0, a.map ?? 0]).sort();
  const bonds = m.bonds.map((b) => [b.type, b.stereo ?? 0]).sort();
  const anchors = m.arrows?.reduce((n, a) => n + Number(!!a.fromOn) + Number(!!a.toOn), 0) ?? 0;
  const pairAnchors = (m.arrows ?? []).flatMap(a => [a.fromOn, a.toOn])
    .filter(t => t && "atom" in t && t.pair?.startsWith("pair")).length;
  return { atoms, bonds, anchors, pairAnchors };
}
export function exchange(m: Mol, format: "cdx" | "cdxml") {
  const bytes = encodeDrawing(m, format);
  const read = decodeDrawing(bytes, format);
  const keys = visiblePairKeys(m);
  const before = signature(m),
    after = signature(read.mol);
  return {
    file: encode(bytes),
    exchange: {
      knownLosses: exchangeWarnings(m),
      affected: {
        arrows: m.arrows
          ?.filter((a) => a.curve || a.tangents || a.fromMissing || a.toMissing || a.fromOn || a.toOn)
          .map((a) => a.gpId),
        atoms: m.atoms.filter((a,i) => a.gpSlot || a.gpDots?.length ||
          keys[i].length !== (a.pairs ?? 0) + Number(a.radical === 3)).map((a) => a.gpId),
        steps: m.gpMechanism?.steps.map((s) => s.id),
      },
      localReadback: {
        counts: counts(read.mol),
        omitted: read.omitted,
        changed: (Object.keys(before) as (keyof typeof before)[]).filter(
          (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])
        ),
        anchors: [before.anchors, after.anchors],
        pairAnchors: [before.pairAnchors, after.pairAnchors],
      },
      chemDraw: "not_checked",
    },
  };
}
