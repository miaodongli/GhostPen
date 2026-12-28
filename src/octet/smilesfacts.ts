// What a SMILES states that Indigo's reading drops:
// - a dative bond written -> or <- (RDKit and OpenSMILES extensions: [NH3]->[Pt], [Pt]<-[NH3]). Indigo refuses the
//   arrow, so the bond is given to Indigo as a single bond and made dative after, pointing from the donor (the atom at
//   the arrow's tail) to the acceptor;
// - a bracket atom's hydrogens: [Bi] has none and [CH2] two, whatever the element's usual valence gives.
// Atoms are counted in the SMILES order, as Indigo keeps them (chem.ts smilesAtoms counts them the same way).
import { NONMETAL } from "./render.ts";

export type SmilesFacts = {
  /** The SMILES for Indigo: each dative arrow written as a single bond. */
  text: string;
  /** Dative bonds as [donor, acceptor], by atom number in the SMILES order. */
  dative: [number, number][];
  /** For each atom: the hydrogens its bracket states, or undefined for an atom of the organic subset. */
  hydrogens: (number | undefined)[];
  /** A metal atom lies in a ring (a chelate): Indigo's own layout of such a structure can take minutes (a ring of six
   * Zn(terpyridine)2 nodes, 400 atoms), and its ring templates take under a second. */
  metalRing: boolean;
};

const ATOM = /^(?:\[[^\]]*\]|Br|Cl|[BCNOPSFIbcnops*])/, RING = /^(?:%\d\d|\d)/;

/** The facts of one SMILES (up to its first space, as CXSMILES and names come after it), or undefined when it is not
 * one Octet can follow (an arrow before a branch or at the end is left for Indigo to refuse). A ring bond can be an
 * arrow too ([Cu+]1<-n2ccccc2-c2ccccn->12), written where the ring opens or where it closes. */
export function smilesFacts(smiles: string): SmilesFacts | undefined {
  const cut = smiles.search(/\s/), s = cut < 0 ? smiles : smiles.slice(0, cut), rest = cut < 0 ? "" : smiles.slice(cut);
  const dative: [number, number][] = [], hydrogens: (number | undefined)[] = [], stack: (number | undefined)[] = [];
  const rings = new Map<string, { at: number; arrow?: ">" | "<" }>();
  const bonds: [number, number][] = [], metals: number[] = [];
  let out = "", prev: number | undefined, arrow: ">" | "<" | undefined, n = 0;
  for (let i = 0; i < s.length;) {
    const t = s.slice(i), a = ATOM.exec(t);
    if (a) {
      if (arrow !== undefined && prev !== undefined) dative.push(arrow === ">" ? [prev, n] : [n, prev]);
      arrow = undefined;
      hydrogens.push(a[0][0] === "[" ? bracketH(a[0]) : undefined);
      if (a[0][0] === "[" && !NONMETAL.has(/^\[\d*([A-Z][a-z]?)/.exec(a[0])?.[1] ?? "C")) metals.push(n);
      if (prev !== undefined) bonds.push([prev, n]);
      prev = n++; out += a[0]; i += a[0].length; continue;
    }
    if (t.startsWith("->") || t.startsWith("<-")) {
      // An arrow must join two atoms: before a branch or the end it is left for Indigo to refuse.
      if (prev === undefined || !(ATOM.test(s.slice(i + 2)) || RING.test(s.slice(i + 2)))) return undefined;
      arrow = t[0] === "-" ? ">" : "<"; out += "-"; i += 2; continue;
    }
    const r = RING.exec(t);
    if (r && prev !== undefined) {
      // A ring bond's arrow points from the atom it is written after: at the closing atom, or kept from the opening one.
      const open = rings.get(r[0]);
      if (!open) rings.set(r[0], { at: prev, arrow });
      else {
        rings.delete(r[0]);
        bonds.push([open.at, prev]);
        if (arrow) dative.push(arrow === ">" ? [prev, open.at] : [open.at, prev]);
        else if (open.arrow) dative.push(open.arrow === ">" ? [open.at, prev] : [prev, open.at]);
      }
      arrow = undefined; out += r[0]; i += r[0].length; continue;
    }
    if (arrow !== undefined) return undefined;
    const c = s[i];
    if (c === "(") stack.push(prev);
    else if (c === ")") prev = stack.pop();
    else if (c === "." || c === ">") prev = undefined; // ">": a reaction SMILES's parts
    else if (!RING.test(t) && !"-=#$:/\\~".includes(c)) return undefined;
    out += c; i++;
  }
  return arrow !== undefined ? undefined : { text: out + rest, dative, hydrogens, metalRing: metals.some((m) => inRing(m, n, bonds)) };
}

// Whether atom m is in a ring: two of its neighbours are still joined without it.
function inRing(m: number, n: number, bonds: [number, number][]): boolean {
  const up = Array.from({ length: n }, (_, i) => i), root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
  const near: number[] = [];
  for (const [p, q] of bonds) if (p === m || q === m) near.push(p === m ? q : p); else up[root(p)] = root(q);
  return near.some((p, k) => near.slice(k + 1).some((q) => root(p) === root(q)));
}

// The hydrogens a bracket atom states: none, H (one) or Hn. An isotope or a chirality mark comes before them.
function bracketH(b: string): number {
  const m = /^\[\d*(?:[A-Z][a-z]?|[a-z][a-z]?|\*)(?:@+|@[A-Z]{2}\d*)?(H(\d*))?/.exec(b);
  return m?.[1] ? (m[2] ? Number(m[2]) : 1) : 0;
}

/** A SMILES (one line, as Indigo writes it; a reaction SMILES too) with its dative bonds written as arrows from the
 * donor, as RDKit writes them ([NH3]->[Cu+]), which smilesFacts reads back. Indigo writes no arrows, so it writes the
 * SMILES again with each atom numbered (its isotope, 1 up), which says which atom each one is. donorOf: each dative
 * bond's donor, keyed by its two atoms' numbers ("p q", the smaller first). hydrogens: an atom's hydrogens by its
 * number, where the drawing sets them. A ring bond's arrow goes at its closing digit. The SMILES comes back as it was
 * when the two do not match bond for bond. markH false: an E/Z mark the arrow takes is left out, not given to a
 * hydrogen (for a double bond with no E/Z, such as HN=CMe2's, which Indigo can still mark). */
export function withArrows(smiles: string, numbered: string, donorOf: Map<string, number>, hydrogens = new Map<number, number>(), markH = true): string {
  const cut = smiles.search(/\s/), s = cut < 0 ? smiles : smiles.slice(0, cut), rest = cut < 0 ? "" : smiles.slice(cut);
  const plain = written(s), mapped = written(numbered.split(/\s/)[0]), num = mapped.atoms.map((a) => Number(/^\[(\d+)/.exec(a)?.[1]));
  if (plain.skeleton !== mapped.skeleton) return smiles;
  const marks = (b: (typeof plain.bonds)[number]) => s.slice(b.at, b.to) + (b.open ? s.slice(...b.open) : "");
  // An atom of the organic subset gets its hydrogens from its bonds, and the arrow is not one: an atom on an arrow goes
  // in brackets with its hydrogens (C1=CC=CN1->[Cu+] would read as pyrrole's NH), the drawing's or else the numbered
  // SMILES's.
  const bracket = (x: number) => {
    if (plain.atoms[x].startsWith("[") || plain.atoms[x] === "*") return plain.atoms[x];
    const h = hydrogens.get(num[x]);
    return h === undefined ? mapped.atoms[x].replace(/^\[\d+/, "[") : `[${plain.atoms[x]}${h ? `H${h > 1 ? h : ""}` : ""}]`;
  };
  const edits: [number, number, string][] = [], atoms = new Map<number, string>();
  for (const b of plain.bonds) {
    const p = num[b.p], q = num[b.q], donor = donorOf.get(p < q ? `${p} ${q}` : `${q} ${p}`);
    const sym = b.open && b.at === b.to ? s.slice(...b.open) : s.slice(b.at, b.to);
    if (donor === undefined) continue;
    // Indigo can put a double bond's E/Z mark (/ or \) on the dative bond. An end of the dative bond needs it when it
    // has a double bond whose other atom is marked too (so not M=O). The arrow takes the mark's place when that atom
    // keeps a mark on another bond, which is enough for E/Z. Otherwise one of its hydrogens takes the mark
    // ([Cu+]/[NH]=C(/C)CC is [Cu+]<-[N](/[H])=C(/C)CC): written after the atom, it is on the other side from the metal.
    if (/^[/\\]$/.test(sym)) {
      const on = (x: number) => plain.bonds.filter((o) => o.p === x || o.q === x), marked = (o: (typeof plain.bonds)[number]) => /[/\\]/.test(marks(o));
      const needs = [b.p, b.q].filter((x) => on(x).some((o) => marks(o).includes("=") && on(o.p === x ? o.q : o.p).some((f) => f !== o && marked(f))) && !on(x).some((o) => o !== b && marked(o)));
      const given = (markH ? needs : []).map((x) => {
        const t = b.open ? undefined : /^\[(\d*[A-Za-z][a-z]?@*)H(\d*)(.*)\]$/.exec(atoms.get(x) ?? bracket(x)), h = Number(t?.[2] || 1) - 1;
        return t && ([x, `[${t[1]}${h ? `H${h > 1 ? h : ""}` : ""}${t[3]}](${x === b.q ? sym : sym === "/" ? "\\" : "/"}[H])`] as const);
      });
      if (!given.every(Boolean)) continue;
      for (const g of given) if (g) atoms.set(...g);
    } else if (!/^-?$/.test(sym)) continue;
    // Along the chain an arrow points from the atom written first; at a ring's closing digit, from the closing atom.
    edits.push([b.at, b.to, donor === (b.open ? q : p) ? "->" : "<-"]);
    if (b.open && /^[-/\\]$/.test(s.slice(...b.open))) edits.push([...b.open, ""]);
    for (const x of [b.p, b.q]) if (!atoms.has(x)) atoms.set(x, bracket(x));
  }
  for (const [x, put] of atoms) if (put !== plain.atoms[x]) edits.push([...plain.places[x], put]);
  // From the end, and an atom before an arrow that is put in at its start.
  return edits.sort((x, y) => y[0] - x[0] || y[1] - x[1]).reduce((t, [at, to, put]) => t.slice(0, at) + put + t.slice(to), s) + rest;
}

// A SMILES's atoms (and where each is), its bonds in the order written and its shape (each atom written A). A bond
// joins two atoms (by place in the SMILES) and has its bond symbol at at..to (empty when it has none); a ring bond is at
// its closing digit, with the symbol at its opening digit (open).
function written(s: string) {
  const atoms: string[] = [], places: [number, number][] = [], bonds: { p: number; q: number; at: number; to: number; open?: [number, number] }[] = [];
  const stack: (number | undefined)[] = [], rings = new Map<string, { at: number; open: [number, number] }>();
  let prev: number | undefined, sym: number | undefined, skeleton = "";
  for (let i = 0; i < s.length;) {
    const t = s.slice(i), a = ATOM.exec(t), r = a ? null : RING.exec(t), from = sym ?? i;
    if (a || (r && prev !== undefined)) {
      const it = (a ?? r)![0];
      if (a) {
        if (prev !== undefined) bonds.push({ p: prev, q: atoms.length, at: from, to: i });
        prev = atoms.length; atoms.push(it); places.push([i, i + it.length]); skeleton += "A";
      } else {
        const open = rings.get(it);
        if (open) { rings.delete(it); bonds.push({ p: open.at, q: prev!, at: from, to: i, open: open.open }); } else rings.set(it, { at: prev!, open: [from, i] });
        skeleton += it;
      }
      sym = undefined; i += it.length; continue;
    }
    const c = s[i];
    if ("-=#$:/\\~".includes(c)) sym ??= i;
    else {
      sym = undefined;
      if (c === "(") stack.push(prev);
      else if (c === ")") prev = stack.pop();
      else if (c === "." || c === ">") prev = undefined;
    }
    skeleton += c; i++;
  }
  return { atoms, places, bonds, skeleton };
}
