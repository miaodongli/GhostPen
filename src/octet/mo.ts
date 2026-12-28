// MO diagrams (the MO diagrams template set): a chart (charts.ts) of orbital levels in columns, each level one short
// bold line for each of its degenerate orbitals, its electrons half-headed arrows on them (Hund's rule), and dashed
// correlation lines between levels. Like the Jablonski diagram, it is one plain group of ordinary lines, arrows and
// captions with a record, so every part selects, colours, moves, saves and prints as any other. A level moved on the
// page takes its electrons, name and correlation lines with it (pageplot.ts settleMo).
import type { Figure } from "./spectrumplot.ts";
import type { TextRun } from "./richtext.ts";
import { widthOf } from "./arial.ts";
import { scripted, type Base } from "./charts.ts";

// A level: its name (σ*_{2p}), its column (its title is under it, and its name on the column's outer side), its centre
// across (x) and height (y), as fractions of the frame, its orbitals (n, 1 to MAX_N) and its electrons (e, 0 to 2n).
export type MoLevel = { name: string; column: number; x: number; y: number; n: number; e: number };
// A correlation line between two levels, and a gap marked between two levels (Δ_o): a line with a head at each end and
// its label.
export type MoGap = { from: number; to: number; label: string };
// An MO diagram. titles: each column's title (N, N₂, N), under it. main: the column whose electrons the diagram's own
// Add an electron and Remove an electron fill by aufbau (the molecule's). spin: how they fill (high: one in each orbital
// first, as a weak-field ion's d electrons; low: each level in turn). same: a column that holds as many electrons as
// main (a free ion's d electrons, beside its crystal field). order: the bond order shown under the diagram. family: the
// molecules its Molecule pick offers (MO_FAMILIES), and molecule the one it shows ("": electrons changed by hand).
export type MoChart = Base & {
  kind: "mo"; levels: MoLevel[]; links: [number, number][]; gaps: MoGap[]; titles: string[]; main: number; spin: "high" | "low"; same?: number;
  axis: boolean; unit: string; order: boolean; family?: string; molecule?: string;
};
export const MAX_MO_LEVELS = 40, MAX_N = 7, MAX_LINKS = 120, MAX_GAPS = 8, MAX_COLUMNS = 5;

// An orbital's line and the gap between two of a level's lines, in em; an electron's half length and its offset from
// the middle of its orbital.
const BOX = 1.5, SPACE = 0.35, HALF = 0.75, SIDE = 0.25;
// An electron's half head: wider than an arrow's, so the spin reads at a glance (line widths).
const SPIN_HEAD = { length: 12, centre: 12, width: 4.5 };
export const levelWidth = (n: number, em: number) => (n * BOX + (n - 1) * SPACE) * em;
// Each orbital's ends across, for a level centred at cx.
export function boxes(cx: number, n: number, em: number): [number, number][] {
  const w = levelWidth(n, em), x0 = cx - w / 2;
  return Array.from({ length: n }, (_, j) => [x0 + j * (BOX + SPACE) * em, x0 + (j * (BOX + SPACE) + BOX) * em]);
}
// Which of a level's orbitals hold an up electron and which a down one (Hund's rule: one in each first, spins alike).
export function spins(n: number, e: number): { up: boolean; down: boolean }[] {
  return Array.from({ length: n }, (_, j) => ({ up: j < Math.min(e, n), down: j < e - n }));
}
// A level's kind by its name, for the bond order: antibonding with a *, nonbonding with nb (π_{nb}), else bonding.
export const bondKind = (name: string): "a" | "n" | "b" => (name.includes("*") ? "a" : /nb|non/i.test(name) ? "n" : "b");
// The bond order of the main column: (bonding − antibonding electrons) / 2.
export function bondOrder(c: Pick<MoChart, "levels" | "main">): number {
  let k = 0;
  for (const l of c.levels) if (l.column === c.main) { const b = bondKind(l.name); k += b === "b" ? l.e : b === "a" ? -l.e : 0; }
  return k / 2;
}
const half = (v: number) => { const w = Math.trunc(v), h = Math.abs(v - w) > 0.25; return v < 0 && !w ? (h ? "−½" : "0") : `${w < 0 ? "−" : ""}${Math.abs(w) || (h ? "" : "0")}${h ? "½" : ""}`; };
export const bondOrderText = (c: Pick<MoChart, "levels" | "main">) => `Bond order ${half(bondOrder(c))}`;

// Electrons as a column holds them, by aufbau: the levels from the lowest up. low: each level filled before the next
// (Hund's rule within it); high: one electron in every orbital first, then the second ones, lowest first.
export function fill(levels: MoLevel[], column: number, total: number, spin: "high" | "low"): MoLevel[] {
  const mine = levels.map((_, k) => k).filter((k) => levels[k].column === column).sort((a, b) => levels[a].y - levels[b].y || a - b);
  const room = mine.reduce((s, k) => s + 2 * levels[k].n, 0), e = new Map<number, number>(mine.map((k) => [k, 0]));
  let left = Math.max(0, Math.min(room, Math.round(total)));
  if (spin === "low") for (const k of mine) { const put = Math.min(left, 2 * levels[k].n); e.set(k, put); left -= put; }
  else for (const pass of [0, 1]) for (const k of mine) { const put = Math.min(left, levels[k].n); if (pass || put) e.set(k, e.get(k)! + put); left -= put; }
  return levels.map((l, k) => (e.has(k) ? { ...l, e: e.get(k)! } : l));
}
export const columnElectrons = (c: Pick<MoChart, "levels">, column: number) => c.levels.reduce((s, l) => s + (l.column === column ? l.e : 0), 0);

// Text's width as drawn (em), a script at 0.7 of the size.
const runsWidth = (t: { text: string; runs?: TextRun[] }) => (t.runs ?? [{ text: t.text }]).reduce((w, r) => w + widthOf(r.text, r.script ? 0.7 : 1), 0);
// Which side of its level a name goes: the outer side of an outer column, else the right.
const nameSide = (c: Pick<MoChart, "titles">, column: number) => (c.titles.length > 1 && column === 0 ? "left" : "right");

// The figure, its frame's lower left corner at [0, 0]. em: the caption size in bond lengths.
export function moFigure(c: MoChart, em: number): Figure {
  const fig: Figure = { lines: [], curves: [], texts: [] }, [W, H] = c.frame;
  if (!c.levels.length) return fig;
  const at = c.levels.map((l) => ({ cx: l.x * W, y: l.y * H, w: levelWidth(l.n, em) }));
  const names = c.levels.map((l) => scripted(l.name)), side = c.levels.map((l) => nameSide(c, l.column));
  // How far each level reaches on each side with its name.
  const reach = c.levels.map((_, k) => {
    const x0 = at[k].cx - at[k].w / 2, x1 = at[k].cx + at[k].w / 2, nw = names[k].text.trim() ? runsWidth(names[k]) * em + 0.3 * em : 0;
    return side[k] === "left" ? [x0 - nw, x1] : [x0, x1 + nw];
  });
  // Each orbital a bold line, its electrons on it.
  c.levels.forEach((l, k) => {
    const { cx, y } = at[k];
    boxes(cx, l.n, em).forEach(([x0, x1], j) => {
      fig.lines.push({ from: [x0, y], to: [x1, y], style: "bold", role: `mo:${k}:${j}` });
    });
    let i = 0;
    spins(l.n, l.e).forEach((s, j) => {
      const m = (boxes(cx, l.n, em)[j][0] + boxes(cx, l.n, em)[j][1]) / 2, two = s.down;
      if (s.up) fig.lines.push({ from: [two ? m - SIDE * em : m, y - HALF * em], to: [two ? m - SIDE * em : m, y + HALF * em], end: "left", headSize: SPIN_HEAD, role: `el:${k}:${i++}` });
      if (s.down) fig.lines.push({ from: [m + SIDE * em, y + HALF * em], to: [m + SIDE * em, y - HALF * em], end: "left", headSize: SPIN_HEAD, role: `el:${k}:${i++}` });
    });
    if (names[k].text.trim()) fig.texts.push({ ...names[k], at: [side[k] === "left" ? cx - at[k].w / 2 - 0.3 * em : cx + at[k].w / 2 + 0.3 * em, y - 0.35 * em], align: side[k] === "left" ? "right" : "left", role: `mon:${k}` });
  });
  // Each correlation line dashed, from the end of one level (past its name) to the facing end of the other.
  c.links.forEach(([a, b], i) => {
    if (!c.levels[a] || !c.levels[b]) return;
    const [p, q] = at[a].cx <= at[b].cx ? [a, b] : [b, a];
    fig.lines.push({ from: [reach[p][1] + 0.1 * em, at[p].y], to: [reach[q][0] - 0.1 * em, at[q].y], style: "dashed", role: `cl:${i}` });
  });
  // Each gap: a line with a head at each end, right of both levels, its label right of it.
  c.gaps.forEach((g, i) => {
    if (!c.levels[g.from] || !c.levels[g.to]) return;
    const x = Math.max(reach[g.from][1], reach[g.to][1]) + 0.5 * em, y0 = at[g.from].y, y1 = at[g.to].y;
    fig.lines.push({ from: [x, y0], to: [x, y1], start: "full", end: "full", role: `gap:${i}` });
    if (g.label.trim()) fig.texts.push({ ...scripted(g.label), at: [x + 0.3 * em, (y0 + y1) / 2 - 0.35 * em], align: "left", role: `gapl:${i}` });
  });
  // Each column's title under it (the mean of its levels' middles), all on one line under the lowest electron; the bond
  // order under the main column's.
  const foot = Math.min(...at.map((a) => a.y)) - HALF * em - 1.3 * em;
  const middle = (col: number) => { const ks = c.levels.map((_, k) => k).filter((k) => c.levels[k].column === col); return ks.length ? ks.reduce((s, k) => s + at[k].cx, 0) / ks.length : undefined; };
  c.titles.forEach((t, col) => { const x = middle(col); if (x !== undefined && t.trim()) fig.texts.push({ ...scripted(t), at: [x, foot], align: "centre", role: `col:${col}` }); });
  if (c.order && c.levels.some((l) => l.column === c.main)) fig.texts.push({ text: bondOrderText(c), at: [middle(c.main)!, foot - (c.titles.some((t) => t.trim()) ? 1.4 : 0) * em], align: "centre", role: "bo" });
  // The axis: an arrow up at the left, clear of the names, from the foot to over the top level, its title at its top.
  if (c.axis) {
    const x = Math.min(0, ...reach.map((r) => r[0])) - 0.6 * em, top = Math.max(...at.map((a) => a.y)) + HALF * em + 0.8 * em, bottom = Math.min(...at.map((a) => a.y)) - HALF * em;
    fig.lines.push({ from: [x, bottom], to: [x, top], end: "full", role: "axis" });
    if (c.unit) fig.texts.push({ text: c.unit, at: [x, top + 0.35 * em], align: "centre", role: "axis-title" });
  }
  return fig;
}

// A record with its levels placed in the page's terms (absolute: bond lengths, x across from the old frame's left and
// y up from its foot), as fractions of a frame that is their middles' box. A side of the frame stays its old length
// when every level is level with the others (one column), and 0.5 bond lengths at least.
export function moFramed(c: MoChart, levels: (Omit<MoLevel, "x" | "y"> & { cx: number; cy: number })[]): MoChart {
  if (!levels.length) return { ...c, levels: [] };
  const left = Math.min(...levels.map((l) => l.cx)), right = Math.max(...levels.map((l) => l.cx)), foot = Math.min(...levels.map((l) => l.cy)), top = Math.max(...levels.map((l) => l.cy));
  const W = right - left > 0.5 ? right - left : Math.max(0.5, c.frame[0]), H = top - foot > 0.5 ? top - foot : Math.max(0.5, c.frame[1]), r = (v: number) => Math.round(v * 1e9) / 1e9;
  return { ...c, origin: [c.origin[0] + left, c.origin[1] + foot], frame: [W, H],
    levels: levels.map(({ cx, cy, ...l }) => ({ ...l, x: r(Math.min(1, Math.max(0, (cx - left) / W))), y: r(Math.min(1, Math.max(0, (cy - foot) / H))) })) };
}

// --- The templates ------------------------------------------------------------------------------------------------
// A template as written: each level [column, x, y (bond lengths), n, e, name], links by level, gaps, titles.
type Spec = { title: string; levels: [number, number, number, number, number, string][]; links: [number, number][]; gaps?: MoGap[]; titles: string[]; main: number; spin?: "high" | "low"; same?: number; order?: boolean; family?: string; molecule?: string };
function make(s: Spec): Omit<MoChart, "origin" | "scale" | "text" | "roles"> {
  const xs = s.levels.map((l) => l[1]), ys = s.levels.map((l) => l[2]), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const W = Math.max(...xs) - x0 || 3, H = Math.max(...ys) - y0 || 3, r = (v: number) => Math.round(v * 1e6) / 1e6;
  return {
    kind: "mo", title: s.title, frame: [W, H], titles: s.titles, main: s.main, spin: s.spin ?? "low", ...(s.same !== undefined ? { same: s.same } : {}), axis: true, unit: "Energy", order: !!s.order,
    ...(s.family ? { family: s.family, molecule: s.molecule } : {}), links: s.links, gaps: s.gaps ?? [],
    levels: s.levels.map(([column, x, y, n, e, name]) => ({ name, column, x: r((x - x0) / W), y: r((y - y0) / H), n, e })),
  };
}
// A molecule a family's template can show: its name (as titles draw it), its atoms' titles, its electrons in each
// column, and for the second-row diatomics whether σ_{2p} is over π_{2p} (s-p mixing, Li₂ to N₂).
type Molecule = { name: string; left: string; right: string; e: number[]; mixed?: boolean };
const SUBS = "₀₁₂₃₄₅₆₇₈₉";
const sub = (s: string) => s.replace(/_(\d)/g, (_, d) => SUBS[+d]).replace(/\^\{?([+−-]+|\d[+−-])\}?/g, (_, q) => q.replace(/\d/g, (d: string) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[+d]).replace(/[−-]/g, "⁻").replace("+", "⁺"));
// The second row: each atom's 2s and 2p electrons.
const ROW2: [string, number][] = [["Li", 1], ["Be", 2], ["B", 3], ["C", 4], ["N", 5], ["O", 6], ["F", 7], ["Ne", 8]];
const valence = (v: number) => [Math.min(2, v), Math.max(0, v - 2)];
function homo(el: string, charge = 0, name?: string): Molecule {
  const v = ROW2.find(([e]) => e === el)![1], [s, p] = valence(v), z = ROW2.findIndex(([e]) => e === el);
  return { name: name ?? `${el}_2`, left: el, right: el, e: [s, p, s, p, 2 * v - charge], mixed: z <= 4 };
}
export const MO_FAMILIES: Record<string, Molecule[]> = {
  h2: [
    { name: "H_2^+", left: "H", right: "H^+", e: [1, 0, 1] }, { name: "H_2", left: "H", right: "H", e: [1, 1, 2] }, { name: "H_2^−", left: "H", right: "H^−", e: [1, 2, 3] },
    { name: "He_2^+", left: "He", right: "He^+", e: [2, 1, 3] }, { name: "He_2", left: "He", right: "He", e: [2, 2, 4] },
  ],
  row2: [
    ...ROW2.map(([el]) => homo(el)),
    homo("C", -2, "C_2^{2−}"), homo("N", 1, "N_2^+"), homo("O", 1, "O_2^+"), homo("O", -1, "O_2^−"), homo("O", -2, "O_2^{2−}"),
  ],
  // C and O, with the isoelectronic CN⁻ and NO⁺, and NO with one π* electron. Each atom's 2s and 2p.
  co: [
    { name: "CO", left: "C", right: "O", e: [2, 2, 2, 4, 10] }, { name: "CN^−", left: "C^−", right: "N", e: [2, 3, 2, 3, 10] },
    { name: "NO^+", left: "N^+", right: "O", e: [2, 2, 2, 4, 10] }, { name: "NO", left: "N", right: "O", e: [2, 3, 2, 4, 11] },
  ],
};
export const moleculeName = (name: string) => sub(name);
// A family's molecule as the template shows it: titles, electrons in each column, and for the second row its order.
export function withMolecule(c: MoChart, name: string): MoChart | undefined {
  const m = c.family ? MO_FAMILIES[c.family]?.find((x) => x.name === name) : undefined;
  if (!m) return undefined;
  const titles = [m.left, m.name, m.right];
  let levels = c.levels;
  if (c.family === "row2") {
    // Levels: 0 2s, 1 2p (left); 2 2s, 3 2p (right); 4 σ2s, 5 σ*2s, 6 π2p, 7 σ2p, 8 π*2p, 9 σ*2p. With mixing σ2p is
    // over π2p.
    const tpl = make(row2Spec(!!m.mixed, m.name));
    if (levels.length !== tpl.levels.length) return undefined;
    levels = levels.map((l, k) => ({ ...l, y: tpl.levels[k].y }));
  }
  // m.e: each atomic level's electrons in the levels' order (the left atom's, then the right's), then the molecule's.
  const atomic = m.e.length - 1;
  levels = levels.map((l, k) => (k < atomic ? { ...l, e: Math.min(2 * l.n, m.e[k]) } : l));
  levels = fill(levels, c.main, m.e[atomic], "low");
  return { ...c, titles, molecule: m.name, levels };
}

function row2Spec(mixed: boolean, molecule: string): Spec {
  const m = MO_FAMILIES.row2.find((x) => x.name === molecule)!, [ls, lp, rs, rp] = m.e;
  return {
    title: "MO diagram", main: 1, order: true, family: "row2", molecule, titles: [m.left, m.name, m.right],
    levels: [
      [0, 0, 1.4, 1, ls, "2s"], [0, 0, mixed ? 7.8 : 8.4, 3, lp, "2p"], [2, 13, 1.4, 1, rs, "2s"], [2, 13, mixed ? 7.8 : 8.4, 3, rp, "2p"],
      [1, 6.5, 0, 1, 0, "σ_{2s}"], [1, 6.5, 2.8, 1, 0, "σ*_{2s}"], [1, 6.5, mixed ? 6 : 7.2, 2, 0, "π_{2p}"], [1, 6.5, mixed ? 7.4 : 5.9, 1, 0, "σ_{2p}"],
      [1, 6.5, mixed ? 9.4 : 9.7, 2, 0, "π*_{2p}"], [1, 6.5, 11.2, 1, 0, "σ*_{2p}"],
    ],
    links: [[0, 4], [0, 5], [2, 4], [2, 5], [1, 6], [1, 7], [1, 8], [1, 9], [3, 6], [3, 7], [3, 8], [3, 9]],
  };
}
const row2 = (molecule: string) => { const t = make(row2Spec(!!MO_FAMILIES.row2.find((x) => x.name === molecule)!.mixed, molecule)); return { ...t, levels: fill(t.levels, 1, MO_FAMILIES.row2.find((x) => x.name === molecule)!.e[4], "low") }; };

// The templates, by their names in the library (the MO diagrams set), in its order.
export const MO_TEMPLATES: { name: string; also: string; chart: Omit<MoChart, "origin" | "scale" | "text" | "roles"> }[] = [
  { name: "H₂ MO diagram", also: "molecular orbital, hydrogen, sigma, bonding, antibonding, He2, bond order", chart: make({
    title: "MO diagram", main: 1, order: true, family: "h2", molecule: "H_2", titles: ["H", "H_2", "H"],
    levels: [[0, 0, 1.6, 1, 1, "1s"], [2, 8, 1.6, 1, 1, "1s"], [1, 4, 0, 1, 2, "σ_{1s}"], [1, 4, 3.4, 1, 0, "σ*_{1s}"]],
    links: [[0, 2], [0, 3], [1, 2], [1, 3]],
  }) },
  { name: "N₂ MO diagram", also: "molecular orbital, nitrogen, s-p mixing, Li2, Be2, B2, C2, diatomic, sigma, pi, bond order, HOMO, LUMO", chart: row2("N_2") },
  { name: "O₂ MO diagram", also: "molecular orbital, oxygen, paramagnetic, triplet, F2, Ne2, superoxide, peroxide, diatomic, sigma, pi, bond order", chart: row2("O_2") },
  { name: "CO MO diagram", also: "molecular orbital, carbon monoxide, heteronuclear diatomic, CN-, NO+, NO, HOMO, LUMO, sigma, pi, bond order", chart: make({
    title: "MO diagram", main: 1, order: true, family: "co", molecule: "CO", titles: ["C", "CO", "O"],
    levels: [
      [0, 0, 3.4, 1, 2, "2s"], [0, 0, 9.0, 3, 2, "2p"], [2, 13, 1.2, 1, 2, "2s"], [2, 13, 7.0, 3, 4, "2p"],
      [1, 6.5, 0, 1, 2, "σ_{2s}"], [1, 6.5, 4.6, 1, 2, "σ*_{2s}"], [1, 6.5, 6.2, 2, 4, "π_{2p}"], [1, 6.5, 7.8, 1, 2, "σ_{2p}"], [1, 6.5, 10.4, 2, 0, "π*_{2p}"], [1, 6.5, 12.4, 1, 0, "σ*_{2p}"],
    ],
    links: [[0, 4], [0, 5], [2, 4], [2, 5], [1, 6], [1, 7], [1, 8], [1, 9], [3, 6], [3, 7], [3, 8], [3, 9]],
  }) },
  { name: "HF MO diagram", also: "molecular orbital, hydrogen fluoride, heteronuclear diatomic, nonbonding, lone pairs, sigma, bond order", chart: make({
    title: "MO diagram", main: 1, order: true, titles: ["H", "HF", "F"],
    levels: [[0, 0, 8.2, 1, 1, "1s"], [2, 12, 0, 1, 2, "2s"], [2, 12, 5.2, 3, 5, "2p"], [1, 6, 0, 1, 2, "σ_{nb}"], [1, 6, 3.8, 1, 2, "σ"], [1, 6, 5.2, 2, 4, "π_{nb}"], [1, 6, 10.2, 1, 0, "σ*"]],
    links: [[1, 3], [0, 4], [0, 6], [2, 4], [2, 5], [2, 6]],
  }) },
  { name: "Octahedral ML₆ MO diagram", also: "molecular orbital, octahedral complex, ligand field, sigma donor, t2g, eg, a1g, t1u, 18 electron, crystal field splitting, delta o", chart: make({
    title: "MO diagram", main: 1, spin: "low", titles: ["M", "ML_6", "6 L"],
    levels: [
      [0, 0, 6.4, 5, 6, "3d"], [0, 0, 9.0, 1, 0, "4s"], [0, 0, 10.6, 3, 0, "4p"], [2, 19, 3.6, 6, 12, "σ"],
      [1, 9.5, 0, 1, 2, "a_{1g}"], [1, 9.5, 1.4, 3, 6, "t_{1u}"], [1, 9.5, 2.9, 2, 4, "e_g"], [1, 9.5, 6.4, 3, 6, "t_{2g}"], [1, 9.5, 8.8, 2, 0, "e_g*"], [1, 9.5, 11.6, 1, 0, "a_{1g}*"], [1, 9.5, 13.0, 3, 0, "t_{1u}*"],
    ],
    links: [[1, 4], [1, 9], [2, 5], [2, 10], [0, 6], [0, 8], [0, 7], [3, 4], [3, 5], [3, 6], [3, 8], [3, 9], [3, 10]],
    gaps: [{ from: 7, to: 8, label: "Δ_o" }],
  }) },
  { name: "Octahedral crystal field", also: "crystal field splitting, ligand field, d orbitals, t2g, eg, delta o, high spin, low spin, octahedral complex", chart: make({
    title: "MO diagram", main: 1, spin: "high", same: 0, titles: ["Free ion", "Octahedral"],
    levels: [[0, 0, 1.6, 5, 4, "d"], [1, 10, 0, 3, 3, "t_{2g}"], [1, 10, 4, 2, 1, "e_g"]],
    links: [[0, 1], [0, 2]], gaps: [{ from: 1, to: 2, label: "Δ_o" }],
  }) },
  { name: "Tetrahedral crystal field", also: "crystal field splitting, ligand field, d orbitals, e, t2, delta t, tetrahedral complex", chart: make({
    title: "MO diagram", main: 1, spin: "high", same: 0, titles: ["Free ion", "Tetrahedral"],
    levels: [[0, 0, 1.56, 5, 4, "d"], [1, 10, 0, 2, 2, "e"], [1, 10, 2.6, 3, 2, "t_2"]],
    links: [[0, 1], [0, 2]], gaps: [{ from: 1, to: 2, label: "Δ_t" }],
  }) },
  { name: "Square planar crystal field", also: "crystal field splitting, ligand field, d orbitals, d8, b1g, b2g, a1g, eg, square planar complex", chart: make({
    title: "MO diagram", main: 1, spin: "low", same: 0, titles: ["Free ion", "Square planar"],
    levels: [[0, 0, 2.56, 5, 8, "d"], [1, 10, 0, 2, 4, "e_g"], [1, 10, 1.6, 1, 2, "a_{1g}"], [1, 10, 3.2, 1, 2, "b_{2g}"], [1, 10, 8, 1, 0, "b_{1g}"]],
    links: [[0, 1], [0, 2], [0, 3], [0, 4]], gaps: [{ from: 3, to: 4, label: "Δ" }],
  }) },
  { name: "Ethene π MOs", also: "Hückel, pi molecular orbitals, HOMO, LUMO, alkene", chart: make({
    title: "MO diagram", main: 0, titles: [""], levels: [[0, 0, 0, 1, 2, "π"], [0, 0, 3, 1, 0, "π*"]], links: [],
  }) },
  { name: "Allyl π MOs", also: "Hückel, pi molecular orbitals, nonbonding, allyl cation, radical, anion, psi", chart: make({
    title: "MO diagram", main: 0, titles: [""], levels: [[0, 0, 0, 1, 2, "ψ_1"], [0, 0, 2.2, 1, 0, "ψ_2"], [0, 0, 4.4, 1, 0, "ψ_3*"]], links: [],
  }) },
  { name: "Butadiene π MOs", also: "Hückel, pi molecular orbitals, diene, HOMO, LUMO, psi, frontier orbitals, Diels-Alder", chart: make({
    title: "MO diagram", main: 0, titles: [""], levels: [[0, 0, 0, 1, 2, "ψ_1"], [0, 0, 1.6, 1, 2, "ψ_2"], [0, 0, 3.6, 1, 0, "ψ_3*"], [0, 0, 5.2, 1, 0, "ψ_4*"]], links: [],
  }) },
  { name: "Benzene π MOs", also: "Hückel, pi molecular orbitals, aromatic, Frost circle, a2u, e1g, e2u, b2g, HOMO, LUMO", chart: make({
    title: "MO diagram", main: 0, titles: [""], levels: [[0, 0, 0, 1, 2, "a_{2u}"], [0, 0, 1.6, 2, 4, "e_{1g}"], [0, 0, 4.8, 2, 0, "e_{2u}*"], [0, 0, 6.4, 1, 0, "b_{2g}*"]], links: [],
  }) },
];
export const moTemplate = (name: string) => MO_TEMPLATES.find((t) => t.name === name)?.chart;

// --- Reading ------------------------------------------------------------------------------------------------------
// A record from a file, if it is sound (charts.ts readChart gives the base and the checks).
export function readMo(o: Record<string, unknown>, base: Base, str: (v: unknown, most?: number) => v is string, fin: (v: unknown, lo?: number, hi?: number) => v is number): MoChart | undefined {
  const whole = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && fin(v, lo, hi), levels = o.levels as Record<string, unknown>[], titles = o.titles, n = Array.isArray(levels) ? levels.length : 0;
  if (!Array.isArray(titles) || !titles.length || titles.length > MAX_COLUMNS || !titles.every((t) => str(t))) return undefined;
  const cols = titles.length;
  if (!n || n > MAX_MO_LEVELS || !levels.every((l) => l && str(l.name) && whole(l.column, 0, cols - 1) && fin(l.x, 0, 1) && fin(l.y, 0, 1) && whole(l.n, 1, MAX_N) && whole(l.e, 0, 2 * (l.n as number)))) return undefined;
  const links = o.links as unknown[], gaps = o.gaps as Record<string, unknown>[];
  if (!Array.isArray(links) || links.length > MAX_LINKS || !links.every((p) => Array.isArray(p) && p.length === 2 && p.every((k) => whole(k, 0, n - 1)) && p[0] !== p[1])) return undefined;
  if (!Array.isArray(gaps) || gaps.length > MAX_GAPS || !gaps.every((g) => g && whole(g.from, 0, n - 1) && whole(g.to, 0, n - 1) && g.from !== g.to && str(g.label))) return undefined;
  if (!whole(o.main, 0, cols - 1) || (o.spin !== "high" && o.spin !== "low") || (o.same !== undefined && !whole(o.same, 0, cols - 1)) || typeof o.axis !== "boolean" || !str(o.unit) || typeof o.order !== "boolean") return undefined;
  if (o.family !== undefined && !(typeof o.family === "string" && o.family in MO_FAMILIES && (o.molecule === "" || MO_FAMILIES[o.family].some((m) => m.name === o.molecule)))) return undefined;
  return {
    ...base, kind: "mo", titles: [...titles] as string[], main: o.main as number, spin: o.spin, ...(o.same !== undefined ? { same: o.same as number } : {}), axis: o.axis, unit: o.unit as string, order: o.order,
    ...(o.family !== undefined ? { family: o.family as string, molecule: o.molecule as string } : {}),
    levels: levels.map((l) => ({ name: l.name as string, column: l.column as number, x: l.x as number, y: l.y as number, n: l.n as number, e: l.e as number })),
    links: links.map((p) => [(p as number[])[0], (p as number[])[1]] as [number, number]), gaps: gaps.map((g) => ({ from: g.from as number, to: g.to as number, label: g.label as string })),
  };
}
