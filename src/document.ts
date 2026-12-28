import { projectedAtoms, exchangePair, visiblePairKeys } from "./pairMode";
import { visiblePairTail } from "./pairTail";
import { arrowStyle, BOND_PX, drawingView, fromPixels } from "./drawing";
import { readMechanism } from "./cli/mechanismData";
import { nextId } from "./octet/edit";
import { editorData, readEditorData, reconcileEditor } from "./editorState";
import { drawingFontCss } from "./textMetrics";
import { QUICK_STYLE } from "./octet/docstyle";
import { fromCdxml, toCdxml } from "./octet/cdxml";
import { cdxOf, losses, readCdx, within } from "./octet/oct";
import { parse, serialize } from "./octet/file";
import { curved, headsOf, mechanismCurve, scaleOf, type Arrow, type Mol, type Shape } from "./octet/render";
export type Format = "ghostpen" | "cdxml" | "cdx" | "svg";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export const nativeBackup = /\.ghostpen\.bak$/i;
export function formatOf(path: string): Format {
  if (nativeBackup.test(path)) return "ghostpen";
  const suffix = path.split(".").at(-1)?.toLowerCase();
  if (suffix === "cdx" || suffix === "cdxml" || suffix === "ghostpen" || suffix === "svg") return suffix;
  throw new Error("请选择 GhostPen、CDX 或 CDXML 图稿。");
}

export function decodeDrawing(bytes: Uint8Array, format: Format) {
  if (format === "cdx") {
    const result = readCdx(bytes);
    return { mol: reconcileEditor(undefined, result.mol), version: 0, omitted: losses(result.lost) };
  }
  if (format === "cdxml") {
    let xml;
    try { xml = decoder.decode(bytes); }
    catch { throw Error("CDXML 文件的文字编码无效，请使用 UTF-8。"); }
    const result = fromCdxml(xml);
    return { mol: reconcileEditor(undefined, { ...result.mol, style: result.style }), version: 0, omitted: losses(result.lost) };
  }
  if (format !== "ghostpen") throw new Error("SVG 仅用于导出。");
  let record;
  try { record = JSON.parse(decoder.decode(bytes)); }
  catch { throw Error("图稿不是有效的 UTF-8 JSON 文件。"); }
  if (record?.format !== "ghostpen" || ![1, 2, 3, 4].includes(record.version) || !record.drawing ||
      (record.version !== 4 && record.mechanism !== undefined)) {
    throw new Error("不支持此版本的 GhostPen 图稿。");
  }
  const mol = parse(JSON.stringify(record.drawing));
  const legacy = record.version === 1 && Array.isArray(record.drawing.arrows)
    ? { ...mol, arrows: mol.arrows?.map((a, i) => ({ ...a,
      fromMissing: record.drawing.arrows[i]?.fromOn && !a.fromOn ? "unresolved" as const : undefined,
      toMissing: record.drawing.arrows[i]?.toOn && !a.toOn ? "unresolved" as const : undefined })) } : mol;
  const drawing = record.version === 1 ? reconcileEditor(undefined, legacy) : readEditorData(mol, record.editor);
  if (record.version === 4) {
    if (drawing.captions?.length && !record.editor.captions) throw new Error("GhostPen 图稿缺少标注标识。");
    drawing.gpMechanism = readMechanism(record.mechanism);
  }
  return { mol: drawing, version: record.version as number, omitted: {} };
}

const customCurve = (a: Arrow) => !!a.curve && curved(a);
export function drawingVersion(mol: Mol) {
  if (mol.gpMechanism !== undefined) return 4;
  return mol.atoms.some(a => a.gpDots?.length) || mol.arrows?.some(a => customCurve(a) ||
    [a.fromMissing, a.toMissing].some(ref => ref && ref !== "unresolved" && ref.kind === "electron")) ? 3 : 2;
}

// Freeze the actual displayed directions for interchange. Octet otherwise chooses
// the widest gap independently when writing a ChemDraw electron symbol.
function exchangeMarks(mol: Mol, view: ReturnType<typeof drawingView>) {
  // ChemDraw 20 interprets a LonePair beside an unlabeled carbanion as
  // a singlet radical. Let the CDXML writer spell out C and its hydrogens.
  const atoms = projectedAtoms(mol, view.pairKeys).map(({ gpDots, ...atom }) =>
    atom.label === "C" && atom.charge === -1 && atom.pairs && !atom.radical && !atom.text
      ? { ...atom, shown: true as const } : atom);
  const shapes: Shape[] = [...(mol.shapes ?? [])];
  if (!view.molecule.electrons.length) return { atoms, shapes };
  let id = nextId(mol);
  for (const e of view.molecule.electrons) {
    const [x,y] = fromPixels(e.at);
    const atom = atoms[e.atom];
    if (e.key?.startsWith("pair")) {
      const compact = "pair" + view.pairKeys[e.atom].indexOf(e.key);
      if (atom.angles?.[compact] !== undefined) continue;
      const angle = Math.atan2(y - atom.location[1], x - atom.location[0]) * 180 / Math.PI;
      atom.angles = { ...atom.angles, [compact]: Math.round(angle * 1000) / 1000 };
    }
    if (!e.key?.startsWith("dot-")) continue;
    const size = atom.size && view.style.labelPt ? atom.size / view.style.labelPt : 1;
    const r = .1 * view.style.size * size * scaleOf(atom) / BOND_PX;
    shapes.push({ kind: "oval", id: id++, fill: "solid", width: .05, from: [x-r,y+r], to: [x+r,y-r] });
  }
  return { atoms, shapes };
}

export function encodeDrawing(mol: Mol, format: Exclude<Format, "svg">) {
  if (format === "ghostpen") {
    const drawing = reconcileEditor(undefined, mol);
    return encoder.encode(within(JSON.stringify({
      format: "ghostpen", version: drawingVersion(drawing), drawing: JSON.parse(serialize(drawing)), editor: editorData(drawing),
      mechanism: drawing.gpMechanism === undefined ? undefined : readMechanism(drawing.gpMechanism),
    }) + "\n"));
  }
  // ChemDraw stores a free Bézier as a Curve and object attachments on native circular Arrows.
  const view = drawingView(mol);
  const {atoms, shapes} = exchangeMarks(mol, view);
  const visible = mol.arrows?.map(a => ({
    ...visiblePairTail(a, arrowStyle(a, view.style), view.molecule),
    fromOn: exchangePair(a.fromOn, view.pairKeys),
    toOn: exchangePair(a.toOn, view.pairKeys),
  }));
  const exchange: Mol = { ...mol, shapes, atoms: atoms.map(a => {
    if (!a.text || !/^R[₁-₉]$/.test(a.text)) return a;
    return { ...a, text: "R" + "₀₁₂₃₄₅₆₇₈₉".indexOf(a.text[1]), runs: undefined };
  }), arrows: visible?.map(a => a.tangents || customCurve(a) ? {
    ...a, kind: "curve", curve: a.curve ?? mechanismCurve(a), ...headsOf(a), bend: undefined,
    fromOn: undefined, toOn: undefined,
  } : { ...a, fromOn: a.fromOn && "atom" in a.fromOn && a.fromOn.pair?.startsWith("dot-") ? undefined : a.fromOn,
    toOn: a.toOn && "atom" in a.toOn && a.toOn.pair?.startsWith("dot-") ? undefined : a.toOn }) };
  // A 4.5 pt box at the default 10 pt label size keeps adjacent lone pairs
  // distinct in ChemDraw 20 without moving their centres or arrow targets.
  const exported = toCdxml(exchange, mol.style ?? QUICK_STYLE, { adjacentPairScale: .6 });
  return format === "cdx" ? cdxOf(exported) : encoder.encode(within(exported));
}

export function exchangeWarnings(mol: Mol) {
  const warnings: string[] = [];
  if (mol.gpPairMode && mol.gpPairMode !== "drawn" && visiblePairKeys(mol).some((keys,i) =>
    keys.length !== (mol.atoms[i].pairs ?? 0) + Number(mol.atoms[i].radical === 3))) warnings.push("仅导出可见的孤对电子，原有标记和显示设置保留在 GhostPen 图稿中。");
  if (mol.gpPairMode === "minimal" && mol.arrows?.some(a => [a.fromOn,a.toOn].some(t => t && "atom" in t && t.pair?.startsWith("pair"))))
    warnings.push("指向隐藏孤对电子的箭头将关联到所属原子。");
  if (mol.gpMechanism?.steps.length) warnings.push("步骤依赖、编辑指令和原子对应关系仅保存在 GhostPen 图稿中。");
  if (mol.atoms.some(a => a.gpDots?.length)) warnings.push("单电子将导出为独立圆点，丢失与原子和箭头的关联。");
  if (mol.arrows?.some(customCurve)) warnings.push("手绘箭头将导出为贝塞尔曲线，丢失化学锚点。");
  if (mol.atoms.some(a => a.gpSlot)) warnings.push("模板基团关联仅保存在 GhostPen 图稿中。");
  if (mol.arrows?.some(a => a.tangents)) warnings.push("精调曲线将导出为贝塞尔曲线，丢失化学锚点和控制方式。");
  if (mol.arrows?.some(a => a.fromMissing || a.toMissing)) warnings.push("部分箭头端点需要重新指定锚点。");
  return warnings;
}

export function basename(path: string) {
  return path.split(/[/\\]/).at(-1) ?? path;
}

// A backup opens without a writable source, like a legacy v1 import. Give Save As
// a fresh file name so that recovery never replaces either the backup or its owner.
export function openTarget(path: string, version: number, revision: string) {
  const backup = nativeBackup.test(path);
  const name = basename(path).replace(nativeBackup, "-recovered.ghostpen");
  return { name, backup, file: !backup && version >= 2 ? { path, version, revision } : undefined };
}

// Use the file's exact bytes, including whitespace and any original numeric
// precision. Re-encoding a decoded Mol can produce a different byte stream.
export async function fileRevision(bytes: Uint8Array) {
  const input = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer : bytes.slice().buffer;
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

export function exportFrame(ink: SVGGElement) {
  const box = ink.getBBox(), margin = 12;
  return { x: box.x - margin, y: box.y - margin, width: box.width + 2 * margin, height: box.height + 2 * margin };
}

export function exportSvg(layer: SVGGElement, paperWidthMm?: number) {
  if (!layer.querySelector("polygon, text, circle, path")) throw new Error("画布为空，请先绘图再导出。");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const ink = layer.cloneNode(true) as SVGGElement;
  svg.append(ink);
  // Measure the detached drawing without its editor's zoom or translation.
  svg.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden";
  document.body.append(svg);
  const box = exportFrame(ink);
  svg.remove();
  svg.removeAttribute("style");
  svg.setAttribute("viewBox", [box.x, box.y, box.width, box.height].join(" "));
  svg.setAttribute("width", paperWidthMm ? paperWidthMm + "mm" : String(box.width));
  svg.setAttribute("height", paperWidthMm ? (paperWidthMm * box.height / box.width) + "mm" : String(box.height));
  const css = drawingFontCss();
  if (css) {
    const style = document.createElementNS(svg.namespaceURI, "style");
    style.textContent = css;
    svg.prepend(style);
  }
  return encoder.encode(new XMLSerializer().serializeToString(svg));
}
