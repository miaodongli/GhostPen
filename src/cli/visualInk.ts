import { BOND_PX } from "../drawing";
import { drawingFontCss } from "../textMetrics";
import type { Box, Mol } from "../octet/render";
import { surface, elements, ns } from "./surface";
import { frameIssues, intersections, members, objectMetrics, overlap, round, type DrawingView, type InkItem, type Paper } from "./visual";
import type { Issue } from "./types";

type Item = InkItem & { element: Element; kind: string; index: number };

// The measured layer is the same one that gets exported, before numbered preview markers.
function inkItems(m: Mol, view: DrawingView, layer: Element) {
  const steps = members(m);
  const arrows = new Map<Element, string | undefined>(Array.from(layer.getElementsByTagName("g")).filter(g => g.hasAttribute("data-arrow")).map((el, i) => [el, m.arrows?.[i].gpId]));
  const captions = new Map(m.captions?.map(c => [String(c.id), c.gpId]));
  let poly = 0, label = 0;
  const { molecule } = view;
  return elements(layer).map((element, index): Item => {
    let id: string | undefined, kind = "shape";
    const box = surface.bounds(element);
    const parent = element.parentNode as Element;
    if (parent.hasAttribute("data-arrow")) {
      id = arrows.get(parent);
      kind = "arrow";
    } else if (parent.hasAttribute("data-caption")) {
      id = captions.get(parent.getAttribute("data-caption")!);
      kind = "caption";
    } else if (element.localName === "text") {
      const i = molecule.labelOwners?.[label++];
      if (i !== undefined) id = m.atoms[i]?.gpId;
      kind = i !== undefined && m.atoms[i]?.charge && /^[0-9]*[+−–-]$/.test(element.textContent ?? "") ? "charge" : "label";
    } else if (element.localName === "polygon" && poly < molecule.polygons.length) {
      const owner = molecule.owners?.[poly++];
      if (owner !== undefined && owner >= 0) {
        id = m.bonds[owner]?.gpId;
        kind = "bond";
      } else if (owner !== undefined && owner <= -200000) {
        const atom = -200000 - owner;
        id = m.atoms[atom]?.gpId;
        const sign = molecule.charges?.[atom];
        kind = sign && touches(box, sign) ? "charge" : "mark";
      }
    }
    return { id, step: steps.get(id!), kind, box, index, element };
  });
}
const touches = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const isText = (a: Item) => a.element.localName === "text";
const isTarget = (a: Item) => isText(a) || a.kind === "charge";

// For nearby objects, draw the actual SVG primitives side by side at identical
// offsets. This includes the embedded font, rotated labels and sub/superscripts.
// A bounding box alone cannot distinguish an arrow grazing the blank corner of O
// from one striking its outline.
type Pair = { target: Item; other: Item; x: number; y: number; w: number; h: number };
const RES = 3;
const typeName: Record<string, string> = { arrow: "箭头", caption: "标注", charge: "电荷", label: "原子标签", bond: "化学键", mark: "电子标记", shape: "图形" };
async function inspectMask(sheet: Element, pairs: Pair[], issues: Issue[]) {
  const width = Number(sheet.getAttribute("width")), height = Number(sheet.getAttribute("height"));
  const mask = await surface.alpha(surface.serialize(sheet), width, height);
  const alpha = (x: number, y: number, w: number, h: number) => {
    const out = new Uint8ClampedArray(w * h);
    for (let row = 0; row < h; row++) {
      const offset = (y + row) * width + x;
      out.set(mask.subarray(offset, offset + w), row * w);
    }
    return out;
  };
  for (const { target: a, other: b, x, y, w, h } of pairs) {
    const first = alpha(x, y, w, h), second = alpha(x + w, y, w, h);
    if (!first.some(c => c >= 80)) {
      issues.push({
        severity: "unchecked", code: "UNMEASURABLE_LABEL", ids: a.id ? [a.id] : [], step: a.step,
        message: "无法将此标注栅格化，未能检查其重叠情况。"
      });
      continue;
    }
    const result = overlap(first, second);
    if (result === "clear") continue;
    const covered = result === "covered" && b.index > a.index;
    const code = covered ? "TEXT_COVERED" : b.kind === "arrow" ? "ARROW_OVER_TEXT" : "INK_OVERLAP";
    const ids = [...new Set([a.id, b.id].filter((id): id is string => !!id))];
    const [x0, y0, x1, y1] = a.box;
    issues.push({
      severity: covered ? "error" : "warning", code, ids, step: a.step ?? b.step,
      point: [round((x0 + x1) / 2 / BOND_PX), round(-(y0 + y1) / 2 / BOND_PX)],
      message: covered ? typeName[a.kind] + "被后绘制的" + typeName[b.kind] + "遮挡。" :
        "请复核" + typeName[a.kind] + "与" + typeName[b.kind] + "重叠的位置。"
    });
  }
}

async function inkIssues(items: Item[]): Promise<Issue[]> {
  const issues: Issue[] = [];
  let x = 0, y = 0, row = 0, maxX = 0;
  const pairs: Pair[] = [];
  if (!items.length) return issues;
  const document = items[0].element.ownerDocument;
  const sheet = document.createElementNS(ns, "svg");
  const style = document.createElementNS(ns, "style");
  style.textContent = drawingFontCss();
  sheet.appendChild(style);
  const finish = async () => {
    if (!pairs.length) return;
    sheet.setAttribute("width", String(maxX));
    sheet.setAttribute("height", String(y + row));
    await inspectMask(sheet, pairs, issues);
    while (sheet.lastChild && sheet.lastChild !== style) sheet.removeChild(sheet.lastChild);
    pairs.length = 0;
    x = y = row = maxX = 0;
  };
  let comparisons = 0;
  for (const target of items) {
    if (!isTarget(target) || (isText(target) && !target.element.textContent?.trim())) continue;
    const masks = new Map<string, Item[]>();
    for (const other of items) {
      if (target === other || !touches(target.box, other.box)) continue;
      if (isTarget(other) && other.index < target.index) continue;
      if (target.id && target.id === other.id && !isText(other)) continue;
      // All polygons from one arrow (shaft, head, dashes) obscure a label together.
      const key = other.id && !isTarget(other) ? other.kind + ":" + other.id : String(other.index);
      if (!masks.has(key)) masks.set(key, []);
      masks.get(key)!.push(other);
    }
    for (const parts of masks.values()) {
      if (++comparisons > 10000) {
        issues.push({ severity: "unchecked", code: "INK_CHECK_LIMIT", message: "可能重叠的对象过多，无法全部检查。" });
        return issues;
      }
      const other = parts[0];
      const [left, top, right, bottom] = target.box;
      const w = Math.ceil((right - left) * RES) + 4, h = Math.ceil((bottom - top) * RES) + 4;
      if (w * 2 > 8192 || h > 4096 || w * h > 2000000) {
        issues.push({ severity: "unchecked", code: "INK_TOO_LARGE", message: "标注过大，无法检查。", ids: target.id ? [target.id] : [] });
        break;
      }
      if (x + w * 2 > 2048) { x = 0; y += row; row = 0; }
      if (y + h > 2048 || Math.max(maxX, x + 2 * w) * (y + Math.max(row, h)) > 8000000) await finish();
      pairs.push({ target, other, x, y, w, h });
      for (const elements of [[target], parts]) {
        const tile = document.createElementNS(ns, "svg");
        tile.setAttribute("x", String(x));
        tile.setAttribute("y", String(y));
        tile.setAttribute("width", String(w));
        tile.setAttribute("height", String(h));
        tile.setAttribute("overflow", "hidden");
        tile.setAttribute("viewBox", [left - 2 / RES, top - 2 / RES, w / RES, h / RES].join(" "));
        for (const el of elements) tile.appendChild(el.element.cloneNode(true));
        sheet.appendChild(tile);
        x += w;
      }
      maxX = Math.max(maxX, x);
      row = Math.max(row, h);
    }
  }
  await finish();
  return issues;
}

export async function auditLayer(m: Mol, view: DrawingView, layer: Element, size: Paper) {
  const items = inkItems(m, view, layer);
  const labels = items.filter(isText).map(({ element, id, step, kind, box }) => {
    const px = parseFloat(element.getAttribute("font-size")!);
    const family = element.getAttribute("font-family");
    return {
      id, step, kind, text: element.textContent, boxPx: box, fontPt: round(px * size.ptPerPx), family,
      runs: Array.from(element.getElementsByTagName("tspan")).map(r => ({
        text: r.textContent, fontPt: round(parseFloat(r.getAttribute("font-size") ?? String(px)) * size.ptPerPx),
        family: r.getAttribute("font-family") ?? family,
      }))
    };
  });
  const metrics = { ...objectMetrics(m, view, size), labels };
  const issues = [...frameIssues(size, items), ...intersections(m, view), ...await inkIssues(items)];
  // Only warn for raster output that cannot give even three pixels to a label.
  // Journal-specific minimum type sizes belong in the Skill.
  for (const label of labels) {
    if (label.fontPt * size.dpi / 72 >= 3) continue;
    issues.push({
      severity: "warning", code: "LOW_TEXT_RESOLUTION", ids: label.id ? [label.id] : [], step: label.step,
      message: "按当前印刷分辨率，每个 em 不足 3 像素。请以最终尺寸检查 PNG。"
    });
  }
  return { metrics, issues };
}
