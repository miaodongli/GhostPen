import { BOND_PX, arrowStyle, drawingView, fromPixels } from "../drawing";
import { tieable } from "../octet/arrowlink";
import type { P } from "../octet/edit";
import { visiblePairTail } from "../pairTail";
import { arrowPath, arrowShapes, scaleOf, type Box, type Mol } from "../octet/render";
import { DRAWING_FONT } from "../textMetrics";
import type { Issue } from "./types";

export type PaperOptions = { widthMm?: number; dpi?: number; heightMm?: number };
export type DrawingView = ReturnType<typeof drawingView>;
export type Frame = { x: number; y: number; width: number; height: number };
export type Paper = ReturnType<typeof paperSize>;
export type InkItem = { box: Box; id?: string; step?: string };

export function paperSize(frame: Frame, options: PaperOptions) {
  const widthMm = options.widthMm ?? frame.width * 25.4 / 96;
  const heightMm = widthMm * frame.height / frame.width;
  // Without a requested publication width, report the intrinsic SVG scale.
  // The CLI defaults to a 2x preview; SVG itself is resolution-independent.
  const dpi = options.dpi ?? (options.widthMm === undefined ? 192 : 300);
  const maxHeightMm = options.heightMm;
  if (![widthMm, heightMm, dpi, maxHeightMm ?? 1].every(n => Number.isFinite(n) && n > 0) ||
    dpi > 100000 || dpi < 1 || widthMm > 1e6 || heightMm > 1e6)
    throw Error("请用毫米指定有限正数尺寸，分辨率须在 1 至 100000 dpi 之间。");
  const mmPerPx = widthMm / frame.width;
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) throw Error("图稿边界无效。");
  return {
    frame, widthMm, heightMm, maxHeightMm, dpi, mmPerPx, ptPerPx: mmPerPx * 72 / 25.4,
    pixelWidth: Math.round(widthMm * dpi / 25.4), pixelHeight: Math.round(heightMm * dpi / 25.4),
  };
}

export function members(m: Mol) {
  const steps = new Map<string, string>();
  for (const s of m.gpMechanism?.steps ?? []) {
    for (const id of [...s.reactants, ...s.products, ...s.arrows]) steps.set(id, s.id);
  }
  for (const b of m.bonds) {
    const step = steps.get(m.atoms[b.atoms[0]].gpId!);
    if (b.gpId && step) steps.set(b.gpId, step);
  }
  const arrows = new Map(m.arrows?.map(a => [a.id, a.gpId]));
  for (const c of m.captions ?? []) {
    const step = c.on && steps.get(arrows.get(c.on.arrow)!);
    if (step && c.gpId) steps.set(c.gpId, step);
  }
  return steps;
}

export const round = (n: number) => Math.round(n * 1e5) / 1e5;
export function objectMetrics(m: Mol, view: DrawingView, size: Paper) {
  const { ptPerPx, mmPerPx } = size;
  const points = (px: number) => round(px * ptPerPx);
  const steps = members(m);
  const identity = (id?: string) => ({ id, step: steps.get(id!) });
  return {
    ...size,
    font: DRAWING_FONT + "（内嵌 DejaVu Sans 和 GhostPen SC 中文子集）",
    bondLengthMm: round(BOND_PX * mmPerPx),
    linePt: points(view.style.line),
    labelPt: points(view.style.size),
    atoms: m.atoms.map((a, i) => ({
      ...identity(a.gpId),
      fontPt: view.molecule.label[i] ? points((a.size ? a.size * view.pt : view.style.size) * scaleOf(a)) : undefined,
    })),
    bonds: m.bonds.map(b => {
      const [a, c] = b.atoms.map(i => m.atoms[i]);
      const [p, q] = [a.location, c.location];
      return {
        ...identity(b.gpId),
        lengthMm: round(Math.hypot(p[0] - q[0], p[1] - q[1]) * BOND_PX * mmPerPx),
        linePt: points((b.line ? b.line * view.pt : view.style.line) * (scaleOf(a) + scaleOf(c)) / 2),
      };
    }),
    arrows: (m.arrows ?? []).map(a => ({
      ...identity(a.gpId), linePt: points(arrowStyle(a, view.style).line * scaleOf(a)),
    })),
  };
}

export function frameIssues(size: Paper, items: InkItem[]): Issue[] {
  if (!size.maxHeightMm || size.heightMm <= size.maxHeightMm + 1e-8) return [];
  const bottom = size.frame.y + size.maxHeightMm / size.mmPerPx;
  const clipped = items.filter(i => i.box[3] > bottom);
  return [{
    severity: "error", code: "VISUAL_HEIGHT_OVERFLOW",
    message: "图稿超过允许的高度。排版前请重新布局或调整尺寸。",
    step: clipped[0]?.step, ids: [...new Set(clipped.flatMap(i => i.id ? [i.id] : []))],
    heightMm: size.heightMm, maxHeightMm: size.maxHeightMm, bottomPx: bottom,
  }];
}

// Compare ink, not bounding rectangles. Tiny antialiased edges do not establish occlusion.
export function overlap(target: Uint8ClampedArray, mask: Uint8ClampedArray) {
  let total = 0, touched = 0, opaque = 0, identical = true;
  for (let k = 0; k < target.length; ++k) {
    if (target[k] !== mask[k]) identical = false;
    if (target[k] < 80) continue;
    total++;
    if (mask[k] > 64) touched++;
    if (mask[k] >= 220) opaque++;
  }
  if (!total || !touched) return "clear";
  return opaque === total || identical ? "covered" : "partial";
}

// Test filled arrow ink, including the head and any returning loops. The gap
// between a pair of dots is empty, even when the arrow starts inside their box.
function touchesDot(poly: P[], { at: [x, y], r }: { at: P; r: number }) {
  if (poly.length < 3) return false;
  let winding = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [u, v] = poly[j], [a, b] = poly[i], dx = a - u, dy = b - v;
    const t = Math.min(1, Math.max(0, ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy || 1)));
    if ((x - u - t * dx) ** 2 + (y - v - t * dy) ** 2 <= r * r) return true;
    // SVG polygons use a nonzero fill rule. A thick stroke may enclose the entire dot.
    const side = dx * (y - v) - dy * (x - u);
    if (v <= y && b > y && side > 0) winding++;
    if (v > y && b <= y && side < 0) winding--;
  }
  return winding !== 0;
}

export function intersections(m: Mol, view = drawingView(m)): Issue[] {
  const steps = members(m);
  const out: Issue[] = [];
  const lines = (m.arrows ?? []).map(a => {
    const pen = arrowStyle(a, view.style);
    const visible = visiblePairTail(a, pen, view.molecule);
    const tie = a.fromOn;
    if (tieable(a) && tie && "atom" in tie && tie.pair?.startsWith("pair")) {
      const dots = view.molecule.electrons.find(e => e.atom === tie.atom && e.key === tie.pair)?.pairDots;
      if (dots?.length) {
        const ink = arrowShapes(visible, pen, BOND_PX);
        const contact = dots.find(dot => ink.some(poly => touchesDot(poly, dot)));
        if (contact) {
          const atom = m.atoms[tie.atom].gpId;
          out.push({
            severity: "warning", code: "ARROW_PAIR_CONTACT",
            message: "箭尾碰到了来源孤对电子，请延长或调整路径以留出间隔。",
            ids: [a.gpId, atom].filter((id): id is string => !!id), pair: tie.pair,
            step: steps.get(a.gpId!) ?? steps.get(atom!), point: fromPixels(contact.at).map(round),
          });
        }
      }
    }
    return { id: a.gpId, pts: arrowPath(visible, BOND_PX) };
  });
  let remaining = 8_000_000;
  for (const [i, a] of lines.entries()) {
    others: for (let j = i + 1; j < lines.length; j++) {
      const b = lines[j];
      remaining -= (a.pts.length - 1) * (b.pts.length - 1);
      if (remaining < 0) {
        out.push({ severity: "unchecked", code: "ARROW_CHECK_LIMIT", message: "路径线段过多，无法检查所有交叉位置。" });
        return out;
      }
      for (let k = 1; k < a.pts.length; k++) {
        const [x, y] = a.pts[k - 1], dx = a.pts[k][0] - x, dy = a.pts[k][1] - y;
        for (let l = 1; l < b.pts.length; l++) {
          const [u, v] = b.pts[l - 1], du = b.pts[l][0] - u, dv = b.pts[l][1] - v;
          const det = dx * dv - dy * du;
          if (Math.abs(det) < 1e-9) continue;
          const t = ((u - x) * dv - (v - y) * du) / det, s = ((u - x) * dy - (v - y) * dx) / det;
          if (t < 0 || s < 0 || t >= 1 || s >= 1 || (t === 0 && k === 1) || (s === 0 && l === 1)) continue;
          out.push({
            severity: "warning", code: "ARROW_CROSSING", message: "请复核相交的箭头路径。",
            step: steps.get(a.id!), ids: [a.id!, b.id!], point: [(x + t * dx) / BOND_PX, -(y + t * dy) / BOND_PX],
          });
          continue others;
        }
      }
    }
  }
  return out;
}

// The browser's canvas encoder usually records 96 DPI. Replace any pHYs so print
// software can recover the same paper dimensions as the SVG, subject to pixel rounding.
export function setPngDpi(bytes: Uint8Array, dpi: number) {
  const chunk = new Uint8Array(21), v = new DataView(chunk.buffer);
  v.setUint32(0, 9);
  chunk.set([112, 72, 89, 115], 4);
  v.setUint32(8, Math.round(dpi / 0.0254));
  v.setUint32(12, v.getUint32(8));
  chunk[16] = 1;
  let crc = -1;
  for (let i = 4; i < 17; i++) {
    crc ^= chunk[i];
    for (let bit = 0; bit < 8; ++bit) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  v.setUint32(17, ~crc);
  const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 33; // 8-byte signature + IHDR
  while (at + 12 <= bytes.length && input.getUint32(at + 4) !== 0x70485973) {
    at += input.getUint32(at) + 12;
  }
  const replacing = at + 21 <= bytes.length;
  const result = new Uint8Array(bytes.length + (replacing ? 0 : chunk.length));
  if (!replacing) at = 33;
  result.set(bytes.subarray(0, at));
  result.set(chunk, at);
  result.set(bytes.subarray(at + (replacing ? chunk.length : 0)), at + chunk.length);
  return result;
}
