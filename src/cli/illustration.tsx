import { surface, elements, ns } from "./surface";
import { drawingFontCss } from "../textMetrics";
import { drawingView, InkLayer, toPixels } from "../drawing";
import { type Mol } from "../octet/render";
import { decode, encode } from "./query";
import { auditLayer } from "./visualInk";
import { paperSize, setPngDpi, type DrawingView, type PaperOptions } from "./visual";

function markers(m: Mol, whole: Mol) {
  const points = m.atoms.map((a) => toPixels([a.location[0], a.location[1]]));
  const index = new Map(whole.atoms.map((a, i) => [a.gpId, i + 1]));
  const obstacles = [...points];
  const segment = (from: number[], to: number[]) => {
    const [x, y] = from,
      dx = to[0] - x,
      dy = to[1] - y;
    const n = Math.min(400, Math.ceil(Math.hypot(dx, dy) / 8));
    for (let j = 0; j <= n; j++) obstacles.push([x + (dx * j) / (n || 1), y + (dy * j) / (n || 1)]);
  };
  for (const b of m.bonds) segment(points[b.atoms[0]], points[b.atoms[1]]);
  for (const a of m.arrows ?? []) segment(toPixels(a.from), toPixels(a.to));
  const used: { x: number; y: number }[] = [];
  return points.map(([cx, cy], i) => {
    // Prefer a short leader, in the largest available space around the atom.
    let best = -Infinity,
      x = cx,
      y = cy;
    for (const radius of [26, 39, 55])
      for (let n = 0; n < 12; n++) {
        const t = (n * Math.PI) / 6 - Math.PI / 2;
        const a = cx + radius * Math.cos(t),
          b = cy + radius * Math.sin(t);
        let clear = 30;
        for (const [u, v] of obstacles) {
          if (Math.abs(u - a) < clear && Math.abs(v - b) < clear) clear = Math.min(clear, Math.hypot(a - u, b - v));
        }
        for (const p of used) clear = Math.min(clear, Math.hypot(a - p.x, b - p.y) - 4);
        const score = clear - 0.2 * radius;
        if (score > best) {
          best = score;
          x = a;
          y = b;
        }
      }
    used.push({ x, y });
    return { id: m.atoms[i].gpId, number: index.get(m.atoms[i].gpId), cx, cy, x, y };
  });
}
async function withLayer<T>(m: Mol, labels: ReturnType<typeof markers>,
  use: (layer: Element, view: DrawingView) => T | Promise<T>) {
  const view = drawingView(m);
  const content = (
    <svg xmlns={ns}>
      <g data-drawing-layer="true">
        <InkLayer mol={m} view={view} />
        {labels.map((p) => (
          <g key={p.id} data-gp-number={p.number}>
            <line x1={p.cx} y1={p.cy} x2={p.x} y2={p.y} stroke="#007660" strokeWidth="1" opacity=".7" />
            <circle cx={p.x} cy={p.y} r="10" stroke="white" fill="#00664e" />
            <text
              x={p.x}
              y={p.y + 3.5}
              fill="white"
              fontSize={p.number! > 99 ? 8 : 10}
              textAnchor="middle"
              fontFamily="GhostPen Sans"
            >
              {p.number}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
  return surface.withLayer(content, layer => use(layer, view));
}

function exportFrame(layer: Element) {
  const [x, y, right, bottom] = surface.bounds(layer);
  const margin = 12;
  return { x: x - margin, y: y - margin, width: right - x + margin * 2, height: bottom - y + margin * 2 };
}

export async function visualCheck(m: Mol, options: PaperOptions = {}) {
  return withLayer(m, [], (layer, view) => {
    if (!elements(layer).length) throw Error("空白图稿无法检查。");
    return auditLayer(m, view, layer, paperSize(exportFrame(layer), options));
  });
}

export async function illustrate(m: Mol, whole: Mol, format: "svg" | "png", numbered: boolean, scale = 2, options: PaperOptions = {}) {
  if (!Number.isFinite(scale) || scale <= 0 || scale > 8) throw Error("PNG 缩放倍数必须大于 0 且不超过 8。");
  if (numbered && m.atoms.length > 1200) throw Error("标注过多。请用 --step 选取步骤，或用 --labels none 隐藏编号。");
  const labels = numbered ? markers(m, whole) : [];
  const { svg, size } = await withLayer(m, labels, layer => {
    if (!elements(layer).length) throw Error("画布为空，请先绘图再导出。");
    const frame = exportFrame(layer);
    const clean = exportFrame(layer.getElementsByTagName("g")[0]);
    // Keep the clean illustration at the requested scale. The numbered review
    // copy may need extra paper around it to contain leaders and numbers.
    const widthMm = options.widthMm === undefined ? undefined : options.widthMm * (frame.width / clean.width);
    const size = paperSize(frame, { ...options, widthMm });
    const box = [frame.x, frame.y, frame.width, frame.height].join(" ");
    const width = widthMm ? widthMm + "mm" : frame.width;
    const height = widthMm ? size.heightMm + "mm" : frame.height;
    const css = format === "svg" ? surface.svgFonts() : drawingFontCss();
    const svg = '<svg xmlns="' + ns + '" viewBox="' + box + '" width="' + width + '" height="' + height + '">' +
      (css ? "<style>" + css + "</style>" : "") + surface.serialize(layer) + "</svg>";
    return { svg, size };
  });
  const physical = options.widthMm !== undefined;
  const dimensions = physical ? { widthMm: size.widthMm, heightMm: size.heightMm } : {};
  if (format === "svg") return { data: encode(new TextEncoder().encode(svg)), labels, ...dimensions };
  const width = physical ? size.pixelWidth : Math.ceil(Math.ceil(size.frame.width) * scale);
  const height = physical ? size.pixelHeight : Math.ceil(Math.ceil(size.frame.height) * scale);
  if (!width || !height || Math.max(width, height) > 16384 || width * height > 32000000)
    throw Error("PNG 尺寸无效。请检查宽度和分辨率，减小 --scale 或改用 SVG。");
  const png = await surface.png(svg, width, height);
  const data = physical ? encode(setPngDpi(decode(png), size.dpi)) : png;
  return { data, width, height, labels, ...dimensions, dpi: physical ? size.dpi : undefined };
}
