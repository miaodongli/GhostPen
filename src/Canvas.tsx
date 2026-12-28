import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from "react";
import { addRing, bondedTo, nearestOnCurve, MAX_CURVE, atomAt, bondAt, deleteChosen, fragments, markNear, pos, setElement,
  withAtom, type BondSpec, type P } from "./octet/edit";
import { bendPoint, curved, tangentControls, type Arrow, type ArrowEnd, type ArrowKind, type Mol } from "./octet/render";
import { arrowTrace, nearTrace, shapeTrace } from "./octet/hit";
import { arrowNames, nothing, selected, shiftSelection, type TextDraft, type ArrowTargets, type Selection } from "./chemistry";
import { lattice, gridPoint, type GridMode, drawBond, isBondDrag, rotateTerminal, terminalPivot, snapAxis, moveStraightEnd } from "./gestures";
import { executeEdit, pickEnd, type EndInput } from "./commands";
import { endpoints, reconcileEditor, resolveAnchor, type Endpoint } from "./editorState";
import { ArrowInk, BOND_PX, drawingView, fromPixels, InkLayer, toPixels } from "./drawing";
import { eraseAtomMark, markPosition, moveAtomMark, placeCharge, placePair, type Mark } from "./marks";

export type Tool = { kind: "select" | "pan" | "erase" | "text" | "pair" | "electron" } | { kind: "bond"; spec: BondSpec; name: string } |
  { kind: "ring"; size: number; aromatic?: true } | { kind: "arrow"; arrow: ArrowKind } |
  { kind: "atom"; element: string } | { kind: "charge"; delta: number };
export type Viewport = { x: number; y: number; zoom: number };
export const initialView: Viewport = { x: 48, y: 48, zoom: 1 };
export function zoomView(view: Viewport, factor: number, [x, y]: P): Viewport {
  const zoom = Math.max(.2, Math.min(5, view.zoom * factor));
  return { x: x - (x - view.x) * zoom / view.zoom, y: y - (y - view.y) * zoom / view.zoom, zoom };
}
export function toolName(tool: Tool) {
  switch (tool.kind) {
    case "bond": return tool.name;
    case "ring": return tool.aromatic ? "苯环" : tool.size + " 元环";
    case "arrow": return arrowNames[tool.arrow];
    case "atom": return tool.element;
    case "charge": return tool.delta > 0 ? "正电荷" : "负电荷";
    case "electron": return "单电子";
    case "pair": return "孤对电子";
    case "select": return "选择";
    case "pan": return "平移";
    case "erase": return "橡皮擦";
    case "text": return "文字";
  }
}

type Drag = { from: P; to: P; screen: P; viewport: Viewport; selection: Selection; mode:
  "rotate" | "pan" | "box" | "move" | "draw" | "from" | "to" | "bend" | "tangentFrom" | "tangentTo" | "mark" | "node"; samples?: P[];
  node?: { index: number; part: "at" | "c1" | "c2" } | { index: number; part: "split"; t: number }; arrow?: Arrow; id: number;
  alt: boolean; origin?: EndInput; atom?: number; mark?: Mark & { at: P } };
type Props = { grid?: GridMode; mol: Mol; tool: Tool; viewport: Viewport; setViewport: (view: Viewport) => void;
  selection: Selection; setSelection: (selection: Selection) => void; layer: RefObject<SVGGElement | null>;
  commit: (mol: Mol) => void; fineArrow?: number; pickGroup: (atom: number) => void; text: (draft: TextDraft) => void; report: (message: string) => void };
const distance = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const single = (atom?: number, item?: number, bond?: number): Selection => ({
  atoms: new Set(atom === undefined ? [] : [atom]), items: new Set(item === undefined ? [] : [item]),
  bonds: new Set(bond === undefined ? [] : [bond]),
});
function union(a: Selection, b: Selection): Selection {
  return { atoms: new Set([...a.atoms, ...b.atoms]), items: new Set([...a.items, ...b.items]),
    bonds: new Set([...a.bonds, ...b.bonds]) };
}
function bounds(a: P, b: P) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

function Grid({ mode, view }: { mode: GridMode; view: Viewport }) {
  const { pitch, column } = lattice(mode, view.zoom);
  const h = pitch * BOND_PX * view.zoom, w = column * BOND_PX * view.zoom * 2;
  return <g pointerEvents="none">
    <defs><pattern id="bond-grid" patternUnits="userSpaceOnUse"
      x={view.x-w/4} y={view.y-h/4} width={w} height={h}>
      <g fill="#57776baa">
        <circle cx={w/4} cy={h/4} r={1.35}/>
        <circle cx={3*w/4} cy={mode === "chemical" ? 3*h/4 : h/4} r={1.35}/>
      </g>
    </pattern></defs>
    <rect width="100%" height="100%" fill="url(#bond-grid)"/>
  </g>;
}

export function Canvas({ grid, mol, tool, viewport, setViewport, selection, setSelection, layer, commit, fineArrow, pickGroup, text, report }: Props) {
  const root = useRef<SVGSVGElement>(null);
  const pointer = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [locked, lock] = useState<EndInput>();
  const [repair, setRepair] = useState<{ arrowId: string; end: Endpoint }>();
  const [hoverAlt, setHoverAlt] = useState(false);
  useEffect(() => { lock(undefined); setRepair(undefined); }, [tool, mol]);
  const [hover, setHover] = useState<P | null>(null);
  useEffect(() => {
    if (!grid || tool.kind !== "bond") return;
    const modifier = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      setHoverAlt(event.altKey);
      setDrag(state => state ? { ...state, alt: event.altKey } : null);
    };
    window.addEventListener("keydown", modifier);
    window.addEventListener("keyup", modifier);
    return () => {
      window.removeEventListener("keydown", modifier);
      window.removeEventListener("keyup", modifier);
    };
  }, [grid, tool]);
  const base = useMemo(() => drawingView(mol), [mol]);
  const activeArrow = selection.atoms.size || selection.bonds.size ? undefined : mol.arrows?.find(a => selection.items.has(a.id) && selection.items.size === 1);
  const box = drag?.mode === "box" ? bounds(toPixels(drag.from), toPixels(drag.to)) : undefined;
  const reach = .27 / Math.sqrt(viewport.zoom);
  // A Lewis estimate is only ink. It has no persistent ID to edit or bind to.
  const marks = mol.gpPairMode === "lewis" ? base.molecule.electrons.filter(e =>
    !e.key?.startsWith("pair") || mol.atoms[e.atom].gpPairs?.[e.key]) : base.molecule.electrons;
  const arrowTargets: ArrowTargets = { marks,
    atom: (_, point) => hitAtom(point, true), bond: (_, point) => bondAt(mol, point, Math.min(reach, .23)), radius: reach };
  const mechanismTool = tool.kind === "arrow" && curved({ kind: tool.arrow });
  const newArrow = drag?.mode === "draw" && tool.kind === "arrow";
  const stagedArrow = drag ? arrowEdit(drag, drag.to, drag.alt) : mol;
  const pendingArrow = locked && hover && tool.kind === "arrow"
    ? createPreview(tool.arrow, locked, targetAt(hover, !hoverAlt, false)) : undefined;
  const arrowPreview = pendingArrow ?? (newArrow && stagedArrow !== mol ? stagedArrow.arrows?.at(-1) : undefined);
  const highlights: P[] = [];
  if (grid && tool.kind === "bond" && !drag && hover && !hoverAlt && hitAtom(hover) === undefined) {
    const snap = gridPoint(hover, viewport.zoom, grid);
    if (snap) highlights.push(snap);
  }
  const renderDraft = drag?.mode === "draw" && tool.kind === "bond" && isBondDrag(drag.from, drag.to, drag.viewport.zoom)
    ? bondGesture(drag, drag.to, tool.spec, drag.alt, highlights) :
    drag?.mode === "rotate" ? rotateTerminal(mol, drag.atom!, drag.to) :
    drag?.mode === "move" ? moveSelection(drag, drag.to) :
    drag?.mode === "mark" ? moveMark(drag, drag.to, drag.alt) :
    drag?.mode === "draw" && marking() && distance(drag.from, drag.to) > .12 ? placeMark(drag, drag.to, drag.alt) :
    newArrow ? mol : stagedArrow;
  const visible = renderDraft !== mol && renderDraft.arrows?.some(a => a.curve && curved(a))
    ? reconcileEditor(mol, renderDraft) : renderDraft;
  const view = visible === mol ? base : drawingView(visible);
  const shownSelection = drag?.mode === "move" ? drag.selection : selection;
  const highlightedAtom = marking() ? drag?.atom ?? (hover ? hitAtom(hover) : undefined) : undefined;
  const highlightedMark = !drag && hover && (tool.kind === "select" || tool.kind === "erase") ? hitMark(hover) : undefined;
  const changingArrow = drag?.arrow && stagedArrow !== mol ? stagedArrow.arrows?.find(a => a.id === drag.arrow?.id) : undefined;
  const targetArrow = arrowPreview ?? changingArrow;
  const currentTarget = hover && (mechanismTool || repair)
    ? targetAt(hover, !hoverAlt, !locked && !repair).anchor : undefined;
  const activeTarget = currentTarget && resolveAnchor(mol, currentTarget);
  const lockedTarget = locked?.anchor && resolveAnchor(mol, locked.anchor);
  const handlesFor = (arrow: Arrow): [Drag["mode"], P][] => [
    ["from", arrow.from], ["to", arrow.to],
    ...(curved(arrow) && !arrow.curve ? [["bend", bendPoint(arrow)] as const] : []).map(([key, p]): [Drag["mode"], P] => [key, p]),
    ...(curved(arrow) && !arrow.curve && fineArrow === arrow.id ? tangentControls(arrow).map((p, i): [Drag["mode"], P] =>
      [i === 0 ? "tangentFrom" : "tangentTo", p]) : []),
  ];

  function screen(e: { clientX: number; clientY: number }): P {
    const svg = root.current!;
    const matrix = svg.getScreenCTM();
    if (!matrix) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return [p.x, p.y];
  }
  function world(e: { clientX: number; clientY: number }): P {
    const p = screen(e);
    return fromPixels([(p[0] - viewport.x) / viewport.zoom, (p[1] - viewport.y) / viewport.zoom]);
  }
  function hitAtom(point: P, precise = false) {
    const [x, y] = toPixels(point);
    const pad = (precise ? 1 : 4) / viewport.zoom;
    const label = base.molecule.label.findLastIndex(b => b && x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad);
    return label >= 0 ? label : atomAt(mol, point, precise ? Math.min(reach, .18) : reach);
  }
  function hitMark(point: P) {
    const target = markNear(arrowTargets.marks, mol, point, BOND_PX, reach);
    if (!target || (target.mark !== "charge" && !/^(pair[0-3]|dot-.+)$/.test(target.mark))) return undefined;
    const at = markPosition(base.molecule.electrons, target.atom, target.mark);
    return at ? { ...target, at } : undefined;
  }
  function marking() {
    return tool.kind === "charge" || tool.kind === "pair" || tool.kind === "electron";
  }
  function moveSelection(gesture: Drag, at: P) {
    return shiftSelection(mol, gesture.selection, [at[0] - gesture.from[0], at[1] - gesture.from[1]]);
  }
  function moveMark(gesture: Drag, at: P, snap: boolean) {
    const mark = gesture.mark;
    if (!mark || distance(gesture.from, at) < .04) return mol;
    const point: P = [mark.at[0] + at[0] - gesture.from[0], mark.at[1] + at[1] - gesture.from[1]];
    if (mark.mark.startsWith("dot-")) return electron(mark.atom, point, mark.mark);
    return moveAtomMark(mol, mark, point, snap);
  }
  function electron(i: number, point?: P, mark?: string) {
    const atomId = mol.atoms[i].gpId!;
    if (point && point.some((v,k) => Math.abs(v - mol.atoms[i].location[k]) > 5)) return mol;
    if (!mark && (mol.atoms[i].gpDots?.length ?? 0) >= 64) return mol;
    return executeEdit(mol, !mark ? { command: "electron.add", atomId, point } :
      point ? { command: "electron.move", atomId, dotId: mark.slice(4), point } :
        { command: "electron.remove", atomId, dotId: mark.slice(4) }).mol;
  }
  function placeMark(gesture: Drag, at: P, snap: boolean) {
    if (gesture.atom === undefined) return mol;
    const destination = distance(gesture.from, at) > .12 ? at : undefined;
    if (tool.kind === "charge") return placeCharge(mol, gesture.atom, tool.delta, destination, snap);
    if (tool.kind === "electron") return electron(gesture.atom, destination);
    if (tool.kind === "pair") return placePair(mol, gesture.atom, destination, snap);
    return mol;
  }
  function targetAt(point: P, snap: boolean, start: boolean): EndInput {
    // A dot must be close to the pointer to take precedence over a label.
    const radius = Math.max(.065, Math.min(.21, 9 / (BOND_PX * viewport.zoom)));
    const marks = start ? arrowTargets.marks.filter(mark => mark.key && /^(pair[0-3]|dot-.+)$/.test(mark.key) &&
      distance(fromPixels(mark.at), point) <= radius) : [];
    return pickEnd(mol, point, snap, { ...arrowTargets, marks });
  }
  function createPreview(kind: ArrowKind, from: EndInput, to: EndInput) {
    const result = executeEdit(mol, { command: "arrow.create", kind, from, to, autoClearance: true }, () => arrowTargets.marks);
    return result.mol === mol ? undefined : result.mol.arrows?.at(-1);
  }
  function addMechanism(kind: ArrowKind, from: EndInput, to: EndInput) {
    return executeEdit(mol, { command: "arrow.create", kind, from, to, autoClearance: true }, () => arrowTargets.marks).mol;
  }
  function arrowEdit(gesture: Drag, to: P, alt: boolean) {
    if (gesture.mode === "draw" && tool.kind === "arrow" && !locked && distance(gesture.from, to) > .2) {
      if (!curved({ kind: tool.arrow })) {
        return addMechanism(tool.arrow, { point: gesture.from }, { point: snapAxis(gesture.from, to, alt) });
      }
      const snap = !alt;
      const from = gesture.origin ?? targetAt(gesture.from, snap, true), end = targetAt(to, snap, false);
      if (!gesture.samples) return addMechanism(tool.arrow, from, end);
      const tolerance = 1.6 / (BOND_PX * gesture.viewport.zoom);
      const inset = from.point ? distance(gesture.from, from.point) : 0;
      const first = gesture.samples.findIndex(p => distance(p, gesture.from) >= inset);
      const samples = first < 0 ? [] : gesture.samples.slice(first);
      // Trim the little backtrack between the pointer and its snapped target.
      while (samples.length && distance(samples.at(-1)!, to) < Math.max(tolerance / 3, end.point ? distance(to, end.point) : 0)) samples.pop();
      return executeEdit(mol, { command: "arrow.create", kind: tool.arrow, from, to: end, autoClearance: true,
        path: { samples, tolerance } }, () => arrowTargets.marks).mol;
    }
    const arrow = gesture.arrow;
    if (!arrow || distance(gesture.from, to) < .04) return mol;
    if (gesture.mode === "node" && gesture.node) {
      return executeEdit(mol, { command: "arrow.editNode", arrowId: arrow.gpId!, ...gesture.node, point: to }).mol;
    }
    if (gesture.mode === "from" || gesture.mode === "to") {
      if (!curved(arrow)) return moveStraightEnd(mol, arrow, gesture.mode, to, alt);
      let target = targetAt(to, !alt, gesture.mode === "from");
      // The tip itself lives outside the glyph. Keep the previous atom in
      // reach when approaching it from another side of the same label.
      const tie = gesture.mode === "from" ? arrow.fromOn : arrow.toOn;
      if (!target.anchor && !alt && tie && "atom" in tie && !tie.pair) {
        const box = base.molecule.label[tie.atom];
        const [x, y] = toPixels(to);
        const pad = Math.max(6 / viewport.zoom, base.style.margin + 2);
        if (box && x >= box[0] - pad && x <= box[2] + pad && y >= box[1] - pad && y <= box[3] + pad)
          target = { point: to, anchor: { kind: "atom", atomId: mol.atoms[tie.atom].gpId! } };
      }
      if (!target.anchor && !alt) return mol;
      return executeEdit(mol, { command: "arrow.setAnchor", arrowId: arrow.gpId!, end: gesture.mode, target, autoClearance: !alt }, () => arrowTargets.marks).mol;
    }
    if (gesture.mode === "bend") return executeEdit(mol, { command: "arrow.setBend", arrowId: arrow.gpId!, point: to }).mol;
    if (gesture.mode === "tangentFrom" || gesture.mode === "tangentTo") return executeEdit(mol, {
      command: "arrow.setTangents", arrowId: arrow.gpId!, end: gesture.mode === "tangentFrom" ? "from" : "to", point: to,
    }).mol;
    return mol;
  }
  function targetMarker(tie: ArrowEnd, key: string) {
    if ("bond" in tie) {
      const [[x1, y1], [x2, y2]] = tie.bond.map(i => toPixels(pos(mol, i)));
      return <line key={key} data-anchor="bond" className="snap-marker" x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={4 / viewport.zoom}/>;
    }
    const label = !tie.pair && base.molecule.label[tie.atom];
    if (label) return <rect key={key} data-anchor="atom" className="snap-marker" x={label[0]-2} y={label[1]-2}
      width={label[2]-label[0]+4} height={label[3]-label[1]+4} rx={3}/>;
    const [x, y] = tiePoint(tie, [0, 0]);
    return <circle key={key} data-anchor={tie.pair ? "lone-pair" : "atom"} className="snap-marker" cx={x} cy={y} r={(tie.pair ? 6 : 8) / viewport.zoom}/>;
  }
  function tiePoint(end: ArrowEnd, fallback: P) {
    if ("bond" in end) {
      const [a, b] = end.bond.map(i => pos(mol, i));
      return toPixels([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    }
    const mark = end.pair && markPosition(base.molecule.electrons, end.atom, end.pair);
    return toPixels(mark || (mol.atoms[end.atom] ? pos(mol, end.atom) : fallback));
  }
  function itemAt(p: P) {
    const [x, y] = toPixels(p);
    const cap = base.captions.findLast(c => x >= c.box[0] - 2 && x <= c.box[2] + 2 && y >= c.box[1] - 4 && y <= c.box[3] + 2);
    if (cap) return cap.id;
    return mol.arrows?.findLast(a => nearTrace([x, y], arrowTrace(a, BOND_PX), 10 / viewport.zoom))?.id ??
      mol.shapes?.findLast(s => nearTrace([x, y], shapeTrace(s, BOND_PX, BOND_PX), 10 / viewport.zoom))?.id;
  }
  function pick(point: P, whole = true, preferStructure = false) {
    const atom = hitAtom(point, preferStructure), bond = bondAt(mol, point, reach);
    if (preferStructure && (atom !== undefined || bond !== undefined)) return single(atom, undefined, atom === undefined ? bond : undefined);
    const item = itemAt(point);
    if (item !== undefined) return single(undefined, item);
    if (!whole || (atom === undefined && bond === undefined)) return single(atom, undefined, atom === undefined ? bond : undefined);
    const index = atom ?? mol.bonds[bond!].atoms[0];
    return { ...nothing(), atoms: new Set(fragments(mol).find(f => f.includes(index)) ?? [index]) };
  }
  function inBox(area: number[]): Selection {
    const inside = ([x, y]: P) => x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3];
    const overlap = (b: number[]) => b[2] >= area[0] && b[0] <= area[2] && b[3] >= area[1] && b[1] <= area[3];
    const result = nothing();
    mol.atoms.forEach((_, i) => { if (inside(toPixels(pos(mol, i)))) result.atoms.add(i); });
    mol.arrows?.forEach(a => { if (overlap(arrowTrace(a, BOND_PX).box)) result.items.add(a.id); });
    mol.shapes?.forEach(s => { if (overlap(shapeTrace(s, BOND_PX, BOND_PX).box)) result.items.add(s.id); });
    base.captions.forEach(c => { if (overlap(c.box)) result.items.add(c.id); });
    return result;
  }
  function bondGesture(gesture: Drag, to: P, spec: BondSpec, alt: boolean, marks?: P[]) {
    return drawBond(mol, gesture.from, to, gesture.viewport.zoom, spec, hitAtom(gesture.from), hitAtom(to), alt ? undefined : grid, marks);
  }
  function drawing(gesture: Drag, to: P, e: PointerEvent<SVGSVGElement>) {
    const { from } = gesture;
    const a = hitAtom(from), b = bondAt(mol, from, reach);
    if (tool.kind === "erase") {
      const mark = hitMark(from);
      if (mark?.mark.startsWith("dot-")) return electron(mark.atom, undefined, mark.mark);
      if (mark) return eraseAtomMark(mol, mark);
      const target = pick(from, false);
      return selected(target) ? deleteChosen(mol, target.atoms, target.items, target.bonds) : mol;
    }
    if (tool.kind === "atom") return a === undefined ? withAtom(mol, from, tool.element)[0] : setElement(mol, a, tool.element);
    if (marking()) return placeMark(gesture, to, e.altKey);
    if (tool.kind === "ring") return addRing(mol, tool.size, !!tool.aromatic, b !== undefined && a === undefined
      ? { bond: b, toward: distance(from, to) > .08 ? to : from } : a !== undefined ? { atom: a, toward: to } : { point: from });
    if (tool.kind === "bond") return bondGesture(gesture, to, tool.spec, e.altKey);
    if (tool.kind === "arrow") return arrowEdit(gesture, to, e.altKey);
    if (tool.kind === "text") text({ point: from, atom: a, caption: mol.captions?.find(c => c.id === itemAt(from)) });
    return mol;
  }
  function start(e: PointerEvent<SVGSVGElement>) {
    if ((e.button !== 0 && e.button !== 1) || pointer.current) return;
    e.preventDefault();
    e.currentTarget.focus();
    const from = world(e);
    if (repair && e.button === 0) {
      try {
        const point = targetAt(from, !e.altKey, repair.end === "from");
        if (!point.anchor && !e.altKey) { report("请选择锚点。按住 Alt 可自由指定端点。"); return; }
        const next = executeEdit(mol, { command: "arrow.setAnchor", ...repair, target: point, autoClearance: true }, () => arrowTargets.marks);
        if (next.mol === mol) { report("请在另一个位置指定端点。"); return; }
        commit(next.mol);
        setRepair(undefined);
        report("");
      } catch (error) { report(error instanceof Error ? error.message : String(error)); }
      return;
    }
    const terminal = (e.target as Element).closest("[data-terminal]")?.getAttribute("data-terminal");
    const clickedHandle = (e.target as Element).closest("[data-handle]")?.getAttribute("data-handle") as Drag["mode"] | undefined;
    const handle = !(e.target as Element).closest("[data-node]") && activeArrow && (!e.altKey || !curved(activeArrow)) && tool.kind === "select" && (clickedHandle ?? handlesFor(activeArrow)
      .map(([mode, p]) => ({ mode, distance: distance(from, p) }))
      .filter(hit => hit.distance < 7 / (BOND_PX * viewport.zoom))
      .sort((a, b) => a.distance - b.distance)[0]?.mode);
    const mark = !(e.target as Element).closest("[data-node]") && (tool.kind === "select" || marking()) ? hitMark(from) : undefined;
    let mode: Drag["mode"] = "draw", group = selection;
    let node: Drag["node"];
    const path = activeArrow?.curve;
    if (activeArrow && path && curved(activeArrow) && tool.kind === "select" && !handle && !e.altKey && !mark && e.button === 0) {
      const hit = (e.target as Element).closest("[data-node]");
      if (hit) {
        const index = Number(hit.getAttribute("data-node"));
        const part = hit.getAttribute("data-part") as "at" | "c1" | "c2";
        if (e.shiftKey && part === "at") {
          commit(executeEdit(mol, { command: "arrow.editNode", arrowId: activeArrow.gpId!, part: "remove", index }).mol);
          return;
        }
        node = { index, part };
      } else {
        const { seg, t, d } = nearestOnCurve(path, from);
        if (d < 7 / (BOND_PX * viewport.zoom) && path.points.length < MAX_CURVE && t > 0 && t < 1)
          node = { index: seg, part: "split", t };
      }
    }
    if (tool.kind === "pan" || e.button === 1) mode = "pan";
    else if (terminal != null && !e.altKey && tool.kind === "select") mode = "rotate";
    else if (node) mode = "node";
    else if (handle) mode = handle;
    else if (mark && (tool.kind === "select" || (tool.kind === "charge" && mark.mark === "charge") ||
      (tool.kind === "electron" && mark.mark.startsWith("dot-")) || (tool.kind === "pair" && mark.mark.startsWith("pair")))) mode = "mark";
    else if (tool.kind === "select") {
      const target = pick(from, !e.altKey, e.altKey);
      if (selected(target)) {
        const withinSelection = [...target.atoms].some(i => selection.atoms.has(i)) ||
          [...target.items].some(i => selection.items.has(i)) || [...target.bonds].some(i => selection.bonds.has(i));
        group = e.shiftKey ? union(selection, target) : withinSelection && !e.altKey ? selection : target;
        setSelection(group);
        mode = "move";
      } else {
        mode = "box";
        if (!e.shiftKey) setSelection(nothing());
      }
    }
    const state: Drag = { from, to: from, screen: screen(e), viewport, mode, node, selection: group, arrow: activeArrow,
      samples: mechanismTool && !locked && mode === "draw" ? [] : undefined,
      id: e.pointerId, alt: e.altKey, origin: mechanismTool ? targetAt(from, !e.altKey, true) : undefined, atom: mode === "rotate" ? Number(terminal) : marking() ? hitAtom(from) : undefined, mark };
    setHover(null);
    pointer.current = state;
    setDrag(state);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const state = pointer.current;
    if (!state) {
      if ((grid && tool.kind === "bond") || marking() || tool.kind === "select" || tool.kind === "erase" || mechanismTool || repair) { setHover(world(e)); setHoverAlt(e.altKey); }
      return;
    }
    if (state.id !== e.pointerId) return;
    if (state.mode === "pan") {
      const [x, y] = screen(e);
      setViewport({ ...state.viewport, x: state.viewport.x + x - state.screen[0], y: state.viewport.y + y - state.screen[1] });
    } else {
      const to = world(e);
      const samples = state.samples;
      if (samples) {
        const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
        for (const p of [...events.map(world), to]) {
          if (distance(samples.at(-1) ?? state.from, p) * BOND_PX * state.viewport.zoom >= .55) samples.push(p);
        }
      }
      setDrag({ ...state, to, alt: e.altKey });
    }
  }
  function finish(e: PointerEvent<SVGSVGElement>) {
    const state = pointer.current;
    if (!state || state.id !== e.pointerId) return;
    pointer.current = null;
    setDrag(null);
    const to = world(e), ran = distance(state.from, to) > .04;
    try {
      if (state.mode === "box") {
        if (ran) {
          const next = inBox(bounds(toPixels(state.from), toPixels(to)));
          setSelection(e.shiftKey ? union(state.selection, next) : next);
        }
      } else if (state.mode === "rotate" && ran) {
        const next = rotateTerminal(mol, state.atom!, to);
        if (next === mol) report("为保留原结构和立体化学信息，已取消旋转。");
        else { commit(next); report(""); }
      } else if (state.mode === "move" && ran) commit(moveSelection(state, to));
      else if (["from", "to", "bend", "tangentFrom", "tangentTo", "node"].includes(state.mode)) commit(arrowEdit(state, to, e.altKey));
      else if (state.mode === "mark") commit(moveMark(state, to, e.altKey));
      else if (state.mode === "draw") {
        if (tool.kind === "arrow" && mechanismTool && (locked || distance(state.from, to) <= .2)) {
          const target = targetAt(to, !e.altKey, !locked);
          if (!target.anchor && !e.altKey) { report("请选择对象。按住 Alt 可自由指定端点。"); return; }
          if (!locked) { lock(target); setHover(to); report("请指定箭头终点。"); return; }
          const next = addMechanism(tool.arrow, locked, target);
          if (next === mol) { report("请在另一个位置指定端点。"); return; }
          commit(next);
          setSelection(single(undefined, next.arrows?.at(-1)?.id));
          lock(undefined);
          report("");
          return;
        }
        const next = drawing(state, to, e);
        if (next !== mol) {
          commit(next);
          setSelection(nothing());
        } else if (marking()) {
          report(state.atom === undefined ? "请选择要添加标记的原子。" :
            tool.kind === "electron" ? "电子点与所属原子的距离不能超过 5 个键长。" :
            tool.kind === "pair" ? "此原子不能再添加孤对电子。" : "电荷已达到上限。");
        }
      }
    } catch (error) { report(error instanceof Error ? error.message : String(error)); }
  }
  function cancel(e: PointerEvent<SVGSVGElement>) {
    if (pointer.current?.id !== e.pointerId) return;
    pointer.current = null;
    setDrag(null);
  }
  function rotationHandles() {
    if (drag || tool.kind !== "select" || !selection.atoms.size) return null;
    const neighbors = bondedTo(mol);
    return [...selection.atoms].map(i => {
      const pivot = terminalPivot(mol, i, neighbors);
      if (pivot === undefined) return null;
      const [x,y] = toPixels(pos(mol, i)), [a,b] = toPixels(pos(mol, pivot));
      const length = Math.hypot(x-a, y-b);
      if (!length) return null;
      const dx = (x-a)/length, dy = (y-b)/length;
      const box = base.molecule.label[i];
      // Place the handle beyond the label, leaving the atom available for normal selection.
      const edge = box ? Math.min(dx ? (box[dx > 0 ? 2 : 0]-x)/dx : Infinity,
        dy ? (box[dy > 0 ? 3 : 1]-y)/dy : Infinity) : 0;
      const offset = Math.max(0, edge) + 15 / viewport.zoom;
      const cx = x + dx * offset, cy = y + dy * offset;
      return <g key={i}>
        <line className="rotation-guide" x1={cx-dx*10/viewport.zoom} y1={cy-dy*10/viewport.zoom} x2={cx} y2={cy}/>
        <circle data-terminal={i} className="handle rotation-handle" cx={cx} cy={cy} r={5 / viewport.zoom}>
          <title>拖动以旋转此键</title>
        </circle>
      </g>;
    });
  }
  const handles = activeArrow && tool.kind === "select" && !drag ? handlesFor(activeArrow) : [];
  return <svg ref={root} data-editing={drag || locked || repair ? "true" : undefined} className={"canvas tool-" + tool.kind} aria-label="化学绘图画布" tabIndex={0}
    onKeyDown={e => {
      if (e.key === "Escape" && (locked || repair || pointer.current)) {
        e.stopPropagation();
        lock(undefined); setRepair(undefined); pointer.current = null; setDrag(null); report("");
      }
    }}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={() => setHover(null)}
    onDoubleClick={e => {
      if (tool.kind !== "select") return;
      const p = world(e), c = mol.captions?.find(c => c.id === itemAt(p));
      const atom = hitAtom(p);
      if (atom !== undefined && mol.atoms[atom].gpSlot) pickGroup(atom);
      else if (c) text({ point: p, caption: c });
    }}
    onWheel={e => {
      if (e.ctrlKey || e.metaKey) setViewport(zoomView(viewport, Math.exp(-e.deltaY / 340), screen(e)));
      else setViewport({ ...viewport, x: viewport.x - (e.shiftKey ? e.deltaY : e.deltaX), y: viewport.y - (e.shiftKey ? 0 : e.deltaY) });
    }}>
    {grid && <Grid mode={grid} view={viewport}/>}
    <g transform={"translate(" + viewport.x + " " + viewport.y + ") scale(" + viewport.zoom + ")"}>
      {highlights.map((p,i) => <circle key={i} cx={toPixels(p)[0]} cy={toPixels(p)[1]}
        r={5/viewport.zoom} fill="#38bf8266" stroke="#128454" strokeWidth={1.6/viewport.zoom} pointerEvents="none"/>)}
      <g className="selection-ink">
        {[...shownSelection.atoms].filter(i => visible.atoms[i]).map(i => {
          const [x, y] = toPixels(pos(visible, i));
          return <circle key={i} cx={x} cy={y} r={10}/>;
        })}
        {visible.bonds.filter((b, i) => shownSelection.bonds.has(i) || b.atoms.every(i => shownSelection.atoms.has(i))).map((b, i) => {
          const [[x1,y1],[x2,y2]] = b.atoms.map(a => toPixels(pos(visible, a)));
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2}/>;
        })}
        {visible.arrows?.filter(a => shownSelection.items.has(a.id)).map(a =>
          <polyline key={a.id} points={arrowTrace(a, BOND_PX).paths[0].map(p => p.join(",")).join(" ")}/>)}
        {view.captions.filter(c => shownSelection.items.has(c.id)).map(c =>
          <rect key={c.id} x={c.box[0]-3} y={c.box[1]-3} width={c.box[2]-c.box[0]+6} height={c.box[3]-c.box[1]+6} rx={3}/>)}
      </g>
      <g ref={layer} data-drawing-layer><InkLayer mol={visible} view={view}/></g>
      {rotationHandles()}
      {arrowPreview && <ArrowInk arrow={arrowPreview} style={base.style} molecule={base.molecule} preview/>}
      {highlightedAtom !== undefined && (() => {
        const [x, y] = toPixels(pos(mol, highlightedAtom));
        return <circle className="snap-marker" data-mark-target={highlightedAtom} cx={x} cy={y} r={10 / viewport.zoom}/>;
      })()}
      {highlightedMark && <circle className="snap-marker" cx={toPixels(highlightedMark.at)[0]} cy={toPixels(highlightedMark.at)[1]} r={9 / viewport.zoom}/>}
      {lockedTarget && targetMarker(lockedTarget, "locked")}
      {activeTarget && targetMarker(activeTarget, "hover")}
      {targetArrow && !pendingArrow && endpoints.map(end => {
        const tie = end === "from" ? targetArrow.fromOn : targetArrow.toOn;
        return tie && targetMarker(tie, end);
      })}
      {mol.arrows?.flatMap(a => endpoints.flatMap(end => {
        if (!(end === "from" ? a.fromMissing : a.toMissing)) return [];
        const [x, y] = toPixels(a[end]);
        return [<circle key={a.id + end} className="anchor-missing" data-missing-end={end}
          cx={x} cy={y} r={7 / viewport.zoom} role="button" tabIndex={0} aria-label={end === "from" ? "重新指定箭尾" : "重新指定箭尖"}
          onKeyDown={e => { if (e.key === "Enter") { setRepair({ arrowId: a.gpId!, end }); report("请选择新锚点。"); } }}
          onPointerDown={e => { e.stopPropagation(); root.current?.focus(); setRepair({ arrowId: a.gpId!, end }); report("请选择新锚点。"); }}>
          <title>重新指定箭头锚点</title>
        </circle>];
      }))}
      {box && <rect className="marquee" x={box[0]} y={box[1]} width={box[2] - box[0]} height={box[3] - box[1]}/>}
      {activeArrow?.curve && curved(activeArrow) && tool.kind === "select" && !drag &&
        activeArrow.curve.points.map((q, index, nodes) => {
          const [x,y] = toPixels(q.at);
          return <g key={index}>
            {fineArrow === activeArrow.id && (["c1","c2"] as const).map(part => {
              if (!q[part]) return null;
              const [u,v] = toPixels(q[part]);
              return <g key={part}><line className="tangent-guide" x1={x} y1={y} x2={u} y2={v}/>
                <circle className="handle tangent-handle" data-node={index} data-part={part} cx={u} cy={v} r={4/viewport.zoom}/></g>;
            })}
            {index > 0 && index < nodes.length-1 &&
              <circle className="handle" data-node={index} data-part="at" cx={x} cy={y} r={4/viewport.zoom}/>}
          </g>;
        })}
      {handles.map(([key, p]) => {
        const [x, y] = toPixels(p);
        const end = key === "tangentFrom" ? "from" : key === "tangentTo" ? "to" : undefined;
        const origin = end && activeArrow ? toPixels(activeArrow[end]) : undefined;
        return <g key={key}>
          {origin && <line className="tangent-guide" x1={origin[0]} y1={origin[1]} x2={x} y2={y}/>}
          <circle data-handle={key} className={end ? "handle tangent-handle" : "handle"} cx={x} cy={y} r={(end ? 4 : 5) / viewport.zoom}/>
        </g>;
      })}
    </g>
  </svg>;
}
