import { hydrogens, lonePairs, valenceOrder, type ArrowEnd, type Mol } from "./octet/render";

export const pairModes = ["reaction", "minimal", "lewis", "drawn"] as const;
export type PairMode = typeof pairModes[number];

export function pairMode(value: unknown): PairMode {
  if (!pairModes.some(mode => mode === value)) throw Error("pairMode 应为 reaction、minimal、lewis 或 drawn。");
  return value as PairMode;
}

// The source atoms, gpPairs identities and ties never change with display style.
// Use the same projected order for Octet's dense pair indices and exchange.
export function visiblePairKeys(m: Mol): string[][] {
  const mode = m.gpPairMode ?? "drawn";
  const active = new Map<number, Set<string>>();
  if (mode === "reaction") {
    for (const arrow of m.arrows ?? []) {
      for (const tie of [arrow.fromOn, arrow.toOn]) {
        if (!tie || !("atom" in tie) || !tie.pair?.startsWith("pair")) continue;
        if (!active.has(tie.atom)) active.set(tie.atom, new Set());
        active.get(tie.atom)!.add(tie.pair);
      }
    }
  }
  const used = m.atoms.map(() => 0);
  if (mode === "lewis") {
    for (const b of m.bonds) for (const i of b.atoms) used[i] += valenceOrder(b);
  }
  return m.atoms.map((a, i) => {
    const singlet = Number(a.radical === 3);
    let count = a.pairs ?? 0;
    if (mode === "lewis" && !a.text && !a.query && !a.hidden && !a.gpDots?.length) {
      const charge = a.charge ?? 0;
      const h = a.implicitHCount ?? hydrogens(a.label, charge, used[i], a.radical);
      const n = lonePairs(a.label, charge, used[i], h, a.radical);
      count = Math.max(count, Math.min(4 - singlet, n));
    }
    const keys = singlet ? ["pair0"] : [];
    for (let k = singlet; k < count + singlet; k++) {
      const key = "pair" + k;
      if (mode === "drawn" || mode === "lewis" || active.get(i)?.has(key) || (mode === "reaction" && a.gpManualPairs?.includes(key))) keys.push(key);
    }
    return keys;
  });
}

export function projectedAtoms(m: Mol, keys: string[][]) {
  return m.atoms.map((a,i) => {
    const selected = keys[i];
    const pairs = selected.length - Number(a.radical === 3);
    if (pairs === (a.pairs ?? 0) && selected.every((key,k) => key === "pair" + k)) return a;
    const angles = Object.fromEntries(Object.entries(a.angles ?? {}).filter(([key]) => !key.startsWith("pair")));
    selected.forEach((key,k) => {
      if (a.angles?.[key] !== undefined) angles["pair" + k] = a.angles[key];
    });
    return { ...a, pairs: pairs || undefined, angles };
  });
}

export function exchangePair(tie: ArrowEnd | undefined, keys: string[][]): ArrowEnd | undefined {
  if (!tie || !("atom" in tie) || !tie.pair?.startsWith("pair")) return tie;
  const index = keys[tie.atom].indexOf(tie.pair);
  // Minimal mode exports an atom attachment rather than a dangling pair index.
  return index < 0 ? { atom: tie.atom } : { ...tie, pair: "pair" + index };
}
