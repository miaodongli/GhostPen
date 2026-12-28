// Regenerate the built-in library with: npx tsx scripts/seed-mechanisms.ts
import { writeFileSync } from "node:fs";
import { encodeDrawing } from "../src/document";
import type { P } from "../src/octet/edit";
import type { Arrow, ArrowEnd, Atom, Mol } from "../src/octet/render";
import { reconcileEditor, type Slot } from "../src/editorState";
import { drawingView, fromPixels } from "../src/drawing";

const revisionOf = (id: string) => id === "sn2" ? 4 : 3;

function book(id: string) {
  const mol: Mol = { atoms: [], bonds: [], arrows: [], captions: [] };
  let next = 1;
  const caption = (text: string, x: number, y: number, on?: { side: "above" | "below"; arrow: number }) =>
    mol.captions!.push({ id: next++, text, x, y, on, align: on ? "centre" : "left" });
  const atom = (label: string, x: number, y: number, extra: Partial<Atom> = {}) => mol.atoms.push({ label, location: [x, y, 0], ...extra }) - 1;
  const bond = (i: number, j: number, type = 1, stereo?: number) => {
    mol.bonds.push({ atoms: [i, j], type, stereo });
    return { bond: [i, j] } satisfies ArrowEnd;
  };
  const slotFor = (slotId: string): Slot => ({
    instanceId: id, templateId: id, revision: revisionOf(id), slotId, occurrenceId: "site-" + mol.atoms.length,
  });
  const group = (slotId: "R1" | "R2" | "R3", x: number, y: number, parent: number) => {
    const slot = slotFor(slotId);
    const i = atom("C", x, y, { text: "R" + "₀₁₂₃"[Number(slotId[1])], gpSlot: slot });
    bond(parent, i);
    return i;
  };
  const reactionGroup = (slotId: "LG" | "Nu", x: number, y: number, parent?: number, pairAngle = 15) => {
    const free = parent === undefined;
    const i = atom("C", x, y, { text: slotId, chemical: false, gpSlot: slotFor(slotId),
      charge: free ? -1 : undefined,
      ...(free && slotId === "Nu" ? { pairs: 1, angles: { pair0: pairAngle } } : {}),
    });
    if (parent !== undefined) bond(parent, i);
    return i;
  };
  const oxygen = (x: number, y: number, charge = 0, pairs = charge < 0 ? 3 : 2, angles = [50, 130, 180]) =>
    atom("O", x, y, { charge: charge || undefined, pairs, angles: Object.fromEntries(angles.slice(0, pairs).map((a, i) => ["pair" + i, a])) });
  const bromine = (x: number, y: number, free = false) => atom("Br", x, y, free ? { charge: -1, pairs: 4 } : {});
  const at = (tie: ArrowEnd): P => {
    const pos = (i: number) => mol.atoms[i].location;
    if ("bond" in tie) {
      const [a, b] = tie.bond.map(pos);
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
    const mark = tie.pair && drawingView(mol).molecule.electrons.find(p => p.atom === tie.atom && p.key === tie.pair);
    return mark ? fromPixels(mark.at) : [pos(tie.atom)[0], pos(tie.atom)[1]];
  };
  const target = (i: number, pair?: string): ArrowEnd => ({ atom: i, pair });
  const mechanism = (fromOn: ArrowEnd, toOn: ArrowEnd, bend: number, fromOffset: P | { at: P } = [0, 0], toOffset: P = [0, 0]) => {
    const [fx, fy] = at(fromOn), [tx, ty] = at(toOn);
    // Keep previously published arrow tails when regenerating translated
    // labels. These three coordinates predate the new mark layout.
    const from: P = Array.isArray(fromOffset) ? [fx + fromOffset[0], fy + fromOffset[1]] : fromOffset.at;
    mol.arrows!.push({ id: next++, kind: "curved", from, to: [tx + toOffset[0], ty + toOffset[1]], fromOn, toOn, bend });
  };
  const reaction = (x: number, y: number, text: string, kind: Arrow["kind"] = "reaction", below?: string, length = 2.5) => {
    const arrow = next++;
    mol.arrows!.push({ id: arrow, from: [x, y], to: [x + length, y], kind });
    caption(text, x + length / 2, y, { arrow, side: "above" });
    if (below) caption(below, x + length / 2, y, { arrow, side: "below" });
  };
  // Representative base and conjugate acid keep each drawn panel charge-balanced.
  const base = (x: number, y: number, neutral = false, methoxy = true) => {
    const o = oxygen(x, y, neutral ? 0 : -1);
    if (methoxy) bond(o, atom("C", x - .9, y - .5));
    return o;
  };
  const ester = (alpha: number, x: number, y: number) => {
    const c = atom("C", x - 1, y);
    bond(alpha, c);
    bond(c, oxygen(x - 1.4, y + .93), 2);
    bond(c, oxygen(x - 1.5, y - .87));
    bond(mol.atoms.length - 1, atom("C", x - 2.5, y - .87));
  };
  const carbonyl = (x: number, y: number) => {
    const c = atom("C", x, y);
    const o = oxygen(x, y + 1, 0, 2, [40, 140]);
    const co = bond(c, o, 2);
    group("R2", x + .92, y - .52, c);
    group("R3", x - .87, y - .55, c);
    return { c, o, co };
  };
  return { mol, caption, atom, bond, group, reactionGroup, oxygen, bromine, target, mechanism, reaction, base, ester, carbonyl };
}

function darzens() {
  const b = book("darzens");
  const { atom, bond, group, oxygen, bromine, target: t, mechanism: e, reaction, caption } = b;
  function halo(x: number, y: number, anion = false) {
    const a = atom("C", x, y, { charge: anion ? -1 : undefined, pairs: anion ? 1 : undefined, angles: anion ? { pair0: 50 } : undefined });
    b.ester(a, x, y);
    bond(a, bromine(x + .42, y - .93));
    group("R1", x - .03, y + 1.05, a);
    return a;
  }
  caption("1. α-碳脱质子", 0, 2.4);
  const a = halo(3, 0), h = atom("H", 3.96, .47), ch = bond(a, h);
  const base = b.base(5.3, 1.2);
  e(t(base, "pair2"), t(h), .36, [0, 0], [.19, .12]);
  e(ch, t(a), -.4, [0, .07], [.12, .16]);
  reaction(6.3, 0, "碱");
  halo(12, 0, true);
  b.base(14.5, 0, true);
  caption("2. 羰基加成", 0, -2.65);
  const nucleophile = halo(3, -5, true), acceptor = b.carbonyl(5.28, -4.6);
  e(t(nucleophile, "pair0"), t(acceptor.c), .48, [0, 0], [-.16, .12]);
  e(acceptor.co, t(acceptor.o), -.46, [.07, 0], [.18, -.08]);
  reaction(6.8, -5, "加成");
  function alkoxide(x: number, y: number) {
    const c = atom("C", x, y), d = atom("C", x + 1, y + .07);
    const o = oxygen(x + 1.44, y + 1.02, -1, 3, [145, 65, 30]);
    bond(c, d); bond(d, o);
    const br = bromine(x + .16, y - 1);
    const leaving = bond(c, br);
    b.ester(c, x, y);
    group("R1", x - .06, y + 1.03, c);
    group("R2", x + 1.85, y - .48, d);
    group("R3", x + 2, y + .33, d);
    return { c, o, br, leaving };
  }
  alkoxide(12, -5);
  caption("3. 分子内 SN2 关环", 0, -7.8);
  const stage = alkoxide(3, -10.25);
  e(t(stage.o, "pair0"), t(stage.c), .53, [0, 0], [.14, .12]);
  e(stage.leaving, t(stage.br), -.48, [-.09, 0], [-.22, .02]);
  reaction(6.25, -10.25, "关环", "reaction", "− Br⁻");
  const p = atom("C", 12, -10.25), q = atom("C", 13.05, -10.25), o = oxygen(12.52, -9.34);
  bond(p, q); bond(p, o); bond(q, o);
  b.ester(p, 12, -10.25);
  group("R1", 11.7, -11.25, p);
  group("R2", 13.75, -11.02, q);
  group("R3", 14.08, -10.25, q);
  bromine(15.8, -10.25, true);
  return b.mol;
}

function aldol() {
  const b = book("aldol");
  const { atom, bond, group, oxygen, mechanism: e, target: t, reaction, caption } = b;
  function donor(x: number, y: number, anion = false, h = false) {
    const c = atom("C", x, y), a = atom("C", x + 1, y, { charge: anion ? -1 : undefined, pairs: anion ? 1 : undefined, angles: anion ? { pair0: 42 } : undefined });
    bond(c, oxygen(x, y + 1), 2); bond(c, a); group("R1", x - .9, y - .55, c);
    const proton = h ? atom("H", x + 1.7, y + .75) : undefined;
    return { a, proton, ch: proton !== undefined ? bond(a, proton) : undefined };
  }
  caption("1. 生成烯醇负离子", 0, 2.4);
  const d = donor(1.4, 0, false, true), base = b.base(4.25, 1.3, false, false);
  e(t(base, "pair2"), t(d.proton!), .36, [0, 0], [.2, .09]);
  e(d.ch!, t(d.a), -.4, [0, .07], [.13, .15]);
  reaction(6.3, 0, "OH⁻", "equilibrium"); donor(10.7, 0, true);
  caption("2. 羰基加成（烯醇负离子的碳负离子共振式）", 0, -2.6);
  const en = donor(1.4, -5, true), cb = b.carbonyl(4.8, -4.6);
  e(t(en.a, "pair0"), t(cb.c), .43, [0, 0], [-.17, .09]);
  e(cb.co, t(cb.o), -.42, [.1, 0], [.17, -.07]);
  reaction(6.7, -5, "加成");
  function adduct(x: number, y: number, ox = 0, anion = false, h = false, alkene = false) {
    const c = atom("C", x, y);
    bond(c, oxygen(x, y + 1), 2); group("R1", x - .87, y - .5, c);
    const a = atom("C", x + 1, y, { charge: anion ? -1 : undefined, pairs: anion ? 1 : undefined, angles: anion ? { pair0: 70 } : undefined });
    const beta = atom("C", x + 1.86, y - .5);
    bond(c, a);
    const ab = bond(a, beta, alkene ? 2 : 1);
    group("R2", x + 2.75, y, beta);
    group("R3", x + 2.84, y - .88, beta);
    const o = !alkene ? oxygen(x + 1.86, y - 1.55, ox) : undefined;
    const bo = o !== undefined ? bond(beta, o) : undefined;
    const proton = h ? atom("H", x + 1.48, y + .88) : undefined;
    return { a, ab, o, bo, proton, ch: proton !== undefined ? bond(a, proton) : undefined };
  }
  adduct(11, -4.8, -1);
  caption("3. 醇盐质子化", 0, -8);
  const alk = adduct(1.4, -10, -1);
  const water = b.base(4.85, -11.6, true, false), wh = atom("H", 4.12, -12.25), oh = bond(water, wh);
  e(t(alk.o!, "pair0"), t(wh), -.45, { at: [3.7606, -10.9534] }, [-.11, .12]);
  e(oh, t(water), .45, [.04, -.08], [-.12, -.13]);
  reaction(6.7, -10, "H₂O");
  adduct(11, -10);
  caption("4. E1cB 消除（α-碳先脱质子，随后脱去氢氧根）", 0, -14);
  const beta = adduct(1.4, -16.65, 0, false, true);
  const hydroxide = b.base(4.8, -15.4, false, false);
  e(t(hydroxide, "pair2"), t(beta.proton!), .4, [0, 0], [.15, .12]);
  e(beta.ch!, t(beta.a), -.38, [0, .06], [.1, .14]);
  reaction(6, -16.65, "OH⁻", "equilibrium");
  const cbAnion = adduct(10.05, -16.65, 0, true);
  e(t(cbAnion.a, "pair0"), cbAnion.ab, .44, [0, 0], [.06, .12]);
  e(cbAnion.bo!, t(cbAnion.o!), .46, [.06, 0], [.19, .02]);
  reaction(13.9, -16.65, "消除", "reaction", "− OH⁻");
  adduct(18.15, -16.65, 0, false, false, true);
  return b.mol;
}

function substitution(sn1: boolean) {
  const b = book(sn1 ? "sn1" : "sn2");
  const { atom, group, reactionGroup, target: t, mechanism: e, reaction, caption } = b;
  function center(x: number, y: number, orientation: -1 | 0 | 1, attached?: "LG" | "Nu", charge?: number) {
    const c = atom("C", x, y, { charge });
    group("R1", x, y + 1.02, c);
    const r2 = group("R2", x - .84, y - .64, c);
    const r3 = group("R3", x + .84, y - .64, c);
    if (orientation) {
      b.mol.bonds.find(b => b.atoms.includes(r2))!.stereo = orientation > 0 ? 1 : 6;
      b.mol.bonds.find(b => b.atoms.includes(r3))!.stereo = orientation > 0 ? 6 : 1;
    }
    const g = attached ? reactionGroup(attached, x + 1.2, y + .35, c) : undefined;
    return { c, g, cg: g !== undefined ? { bond: [c, g] as [number, number] } : undefined };
  }
  const r = center(sn1 ? 2.1 : 3.35, 0, 1, "LG");
  if (sn1) {
    e(r.cg!, t(r.g!), -.55, [0, -.08], [-.21, .12]);
    caption("1. 电离生成平面碳正离子", 0, 2.2);
    reaction(5.25, 0, "电离");
    center(10, 0, 0, undefined, 1);
    reactionGroup("LG", 13, 0);
    caption("2. 亲核试剂可从两面进攻", 0, -2.05);
    for (const [y, side] of [[-4.4, 1], [-8, -1]] as const) {
      const planar = center(3.6, y, 0, undefined, 1);
      const nu = reactionGroup("Nu", side === 1 ? 1.1 : 5.92, y + .3, undefined, side === 1 ? -15 : 185);
      e(t(nu, "pair0"), t(planar.c), side * .46, side === 1 ? { at: [2.1043, -4.3691] } : [0, 0], [-side * .16, .18]);
      reaction(7.65, y, side === 1 ? "一面" : "另一面");
      center(12.1, y, side, "Nu");
    }
    caption("R₃ 可为 H。两面进攻的选择性可能不同。", 0, -10.3);
    caption("两面等价且产物互为对映体时，", 0, -11.05);
    caption("理想产物比为 1∶1。", 0, -11.8);
  } else {
    // Leave room for the full Nu and LG labels and the condition in the desktop font.
    e(r.cg!, t(r.g!), .38, [0, .08], [-.12, .37]);
    caption("协同取代，背面进攻并发生构型反转", 0, 2.2);
    const nu = reactionGroup("Nu", .25, -.54);
    e(t(nu, "pair0"), t(r.c), .38, { at: [1.3559, -.2437] }, [-.2, .09]);
    reaction(5.95, 0, "背面进攻", "reaction", "一步完成", 5.6);
    center(13.7, 0, -1, "Nu");
    reactionGroup("LG", 17.55, 0);
    caption("反应中心的实楔键和虚楔键交换位置。", 0, -2);
  }
  return b.mol;
}

const entries = [
  ["aldol", "羟醛缩合", "Aldol condensation", "Aldol E1cB 羟醛 醛醇 脱水", "碱催化羟醛加成，随后通过 E1cB 消除脱水。", "https://openstax.org/books/organic-chemistry/pages/23-3-dehydration-of-aldol-products-synthesis-of-enones", aldol()],
  ["darzens", "Darzens 缩合", "Darzens condensation", "Darzens glycidic ester 环氧酯 卤代酯", "α-卤代酯对羰基发生加成，随后关环形成环氧酯。", "https://www.organic-chemistry.org/namedreactions/darzens-reaction.shtm", darzens()],
  ["sn1", "SN1 亲核取代", "SN1 substitution", "SN1 SN₁ carbocation 碳正离子 两面", "底物先电离，阴离子亲核试剂可从平面碳正离子的任一面进攻。", "https://openstax.org/books/organic-chemistry/pages/11-4-the-sn1-reaction", substitution(true)],
  ["sn2", "SN2 亲核取代", "SN2 substitution", "SN2 SN₂ inversion 构型反转 背面进攻", "阴离子亲核试剂从背面进攻，离去基团同步离去，反应中心构型反转。", "https://openstax.org/books/organic-chemistry/pages/11-2-the-sn2-reaction", substitution(false)],
] satisfies [string, string, string, string, string, string, Mol][];
function stableDocument(mol: Mol) {
  const normalized = reconcileEditor(undefined, mol);
  normalized.atoms = normalized.atoms.map((a, i) => ({ ...a, gpId: "atom-" + i, gpPairs: Object.fromEntries(
    Object.keys(a.gpPairs ?? {}).map(key => [key, "atom-" + i + "-" + key])) }));
  normalized.bonds = normalized.bonds.map((b, i) => ({ ...b, gpId: "bond-" + i }));
  normalized.arrows = normalized.arrows?.map((a, i) => ({ ...a, gpId: "arrow-" + i }));
  normalized.captions = normalized.captions?.map((c, i) => ({ ...c, gpId: "caption-" + i }));
  return JSON.parse(new TextDecoder().decode(encodeDrawing(normalized, "ghostpen")));
}

const seeds = entries.map(([id, name, nameEn, keywords, description, sourceNote, mol]) => ({
  id, name, nameEn, keywords, description, sourceNote, revision: revisionOf(id),
  document: stableDocument(mol),
}));
writeFileSync(new URL("../templates/mechanisms.json", import.meta.url), JSON.stringify(seeds, null, 2) + "\n");
