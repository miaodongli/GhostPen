import { projectedAtoms, visiblePairKeys } from "./pairMode";
import { memo } from "react";
import { visiblePairTail } from "./pairTail";
import { drawingFont, measureInk } from "./textMetrics";
import { frameStyle, QUICK_STYLE } from "./octet/docstyle";
import { arrowShapes, labelTurn, placeCaptions, render, shapeInk, type Arrow, type Mol, type Placed, type Style } from "./octet/render";
import { runsFor } from "./octet/richtext";
import type { P } from "./octet/edit";

export const BOND_PX = 42;
const INK = "#182425";

export const toPixels = ([x, y]: P): P => [x * BOND_PX, -y * BOND_PX];
export const fromPixels = ([x, y]: P): P => [x / BOND_PX, -y / BOND_PX];

export function drawingView(mol: Mol) {
  const doc = mol.style ?? QUICK_STYLE;
  const pt = BOND_PX / doc.bond;
  const style = frameStyle(doc, BOND_PX);
  const keys = visiblePairKeys(mol);
  const display = mol.gpPairMode ? { ...mol, atoms: projectedAtoms(mol, keys) } : mol;
  const molecule = render(display, style, (text, face) => measureInk(text, style.size, face), BOND_PX);
  for (const mark of molecule.electrons) {
    if (mark.key?.startsWith("pair")) mark.key = keys[mark.atom][Number(mark.key.slice(4))];
  }
  const captions = placeCaptions(mol, molecule, (text, c) => measureInk(text, (c.size ?? doc.captionSize) * pt, c, false).width,
    mol.arrows, pt, doc.captionSize);
  return { style, molecule, captions, pt, pairKeys: keys };
}

// Minimal hides the dots, but their chemical endpoints still follow the atom.
export function anchorMarks(m: Mol) {
  return drawingView(m.gpPairMode === "minimal" ? { ...m, gpPairMode: "reaction" } : m).molecule.electrons;
}

export function TextLine({ placed, line, pt }: { placed: Placed; line: Placed["lines"][number]; pt: number }) {
  return <text x={line.x} y={line.y} textAnchor={placed.anchor} fontSize={placed.size}
    fontFamily={drawingFont(placed.font)} fill={placed.colour ?? INK} fontWeight={placed.bold ? "bold" : undefined}
    fontStyle={placed.italic ? "italic" : undefined} textDecoration={placed.underline ? "underline" : undefined}
    transform={placed.angle && placed.pivot ? "rotate(" + [-placed.angle, ...placed.pivot].join(" ") + ")" : undefined}
    xmlSpace="preserve">
    {(runsFor(line.runs, line.text) ?? [{ text: line.text }]).map((run, index) => <tspan key={index}
      fill={run.colour} fontFamily={run.font ? drawingFont(run.font) : undefined} fontWeight={run.bold ? "bold" : undefined} fontStyle={run.italic ? "italic" : undefined}
      textDecoration={run.underline ? "underline" : undefined}
      baselineShift={run.script === "sub" ? "sub" : run.script === "super" ? "super" : undefined}
      fontSize={run.size || run.script ? (run.size ? run.size * pt : placed.size) * (run.script ? .75 : 1) : undefined}>{run.text}</tspan>)}
  </text>;
}

const polygon = (points: P[]) => points.map(([x, y]) => x.toFixed(3) + "," + y.toFixed(3)).join(" ");
// Like bond overrides, an arrow width is specified in document points before local scaling.
export function arrowStyle(arrow: Arrow, style: Style) {
  if (!arrow.width || !style.labelPt) return style;
  return { ...style, line: arrow.width * (style.size / style.labelPt) };
}

export function ArrowInk({ arrow, style, molecule, preview }: {
  arrow: Arrow; style: Style; molecule: ReturnType<typeof drawingView>["molecule"]; preview?: boolean;
}) {
  const pen = arrowStyle(arrow, style);
  const visible = visiblePairTail(arrow, pen, molecule);
  return <g data-arrow={arrow.kind} data-arrow-preview={preview || undefined} opacity={preview ? .72 : undefined}>
    {arrowShapes(visible, pen, BOND_PX).map((points, i) =>
      <polygon key={i} points={polygon(points)} fill={preview ? "#278167" : arrow.colour ?? INK}/>)}
  </g>;
}

export const InkLayer = memo(function InkLayer({ mol, view }: { mol: Mol; view: ReturnType<typeof drawingView> }) {
  const { molecule, captions, style, pt } = view;
  return <g fontFamily={drawingFont()} fill={INK}>
    {molecule.polygons.map((points, i) => <polygon key={i} points={polygon(points)} fill={molecule.colours[i] ?? INK} opacity={molecule.alphas[i]}/>)}
    {molecule.labels.map((label, i) => <text key={i} x={label.x} y={label.y} fontSize={label.size}
      fill={label.colour ?? INK} opacity={label.alpha} fontFamily={drawingFont(label.font)}
      fontWeight={label.bold ? "bold" : undefined} fontStyle={label.italic ? "italic" : undefined}
      textDecoration={label.underline ? "underline" : undefined} transform={labelTurn(label)}>{label.text}</text>)}
    {molecule.beads.map(({ at, r }, i) => <circle key={i} cx={at[0]} cy={at[1]} r={r}/>)}
    {mol.shapes?.map(shape => <g key={shape.id}>{shapeInk(shape, style, BOND_PX).map((points, i) =>
      <polygon key={i} points={polygon(points)} fill={shape.colour ?? INK}/>)}</g>)}
    {mol.arrows?.map(arrow => <ArrowInk key={arrow.id} arrow={arrow} style={style} molecule={molecule}/>)}
    {captions.map(placed => <g key={placed.id} data-caption={placed.id}>
      {placed.lines.map((line, index) => <TextLine key={index} line={line} placed={placed} pt={pt}/>)}
    </g>)}
  </g>;
});
