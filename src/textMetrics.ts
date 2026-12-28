import { widthOf } from "./octet/arial";
import type { P } from "./octet/edit";
import type { Face, Ink } from "./octet/render";

export const DRAWING_FONT = "GhostPen Sans";
export const CHINESE_FONT = "GhostPen SC";
const fallback = '"GhostPen SC", Arial, "Liberation Sans", sans-serif';
export function drawingFont(font?: string) {
  return !font || /^(Arial|Liberation Sans)$/i.test(font)
    ? '"' + DRAWING_FONT + '", ' + fallback : JSON.stringify(font) + ', "' + DRAWING_FONT + '", ' + fallback;
}

let embeddedFonts = "";
export const drawingFontCss = () => embeddedFonts;
export const fontRule = (data: string, weight: string, format = "truetype", family = DRAWING_FONT) =>
  '@font-face{font-family:"' + family + '";font-weight:' + weight + ';src:url("' + data + '") format("' + format + '")}';

export const fontFiles = [
  ["DejaVuSans.ttf", "400", DRAWING_FONT],
  ["DejaVuSans-Bold.ttf", "700", DRAWING_FONT],
  ["GhostPenSC-Regular.otf", "400", CHINESE_FONT],
] as const;
export async function loadDrawingFonts(embedded?: (index: number) => Uint8Array<ArrayBuffer>) {
  const fonts = await Promise.all(fontFiles.map(async ([file, weight, family], i) => {
    const bytes = embedded?.(i);
    const format = bytes ? "woff2" : file.endsWith(".otf") ? "opentype" : "truetype";
    const blob = bytes ? new Blob([bytes], {type: format === "woff2" ? "font/woff2" : "font/ttf"}) : await fetch("./fonts/" + file).then(response => {
      if (!response.ok) throw new Error("无法加载绘图字体 " + file);
      return response.blob();
    });
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const face = await new FontFace(family, bytes ?? 'url("' + data + '")', { weight }).load();
    const css = fontRule(data, weight, format, family);
    return { face, css };
  }));
  for (const { face } of fonts) document.fonts.add(face);
  embeddedFonts = fonts.map(({ css }) => css).join("\n");
}

const cache = new Map<string, Ink>();
type Measure = (text: string, size: number, face: Face, outline: boolean) => Ink;
let offline: Measure | undefined;
export function setOfflineMetrics(measure: Measure) {
  cache.clear();
  offline = measure;
}
let canvas: HTMLCanvasElement | undefined;

function rectangle(left: number, top: number, right: number, bottom: number): P[] {
  const points: P[] = [];
  const n = Math.max(1, Math.ceil(right - left)), m = Math.max(1, Math.ceil(bottom - top));
  for (let i = 0; i <= n; i++) {
    const x = left + (right - left) * i / n;
    points.push([x, top], [x, bottom]);
  }
  for (let i = 1; i < m; i++) {
    const y = top + (bottom - top) * i / m;
    points.push([left, y], [right, y]);
  }
  return points;
}

export function measureInk(text: string, size: number, face: Face = {}, outline = true): Ink {
  const font = (face.italic ? "italic " : "") + (face.bold ? "bold " : "") + size + "px " + drawingFont(face.font);
  const key = JSON.stringify([text, font, outline]);
  const hit = cache.get(key);
  if (hit) return hit;
  const result = offline ? offline(text, size, face, outline) : browserInk(text, size, font, outline);
  if (cache.size === 1024) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}

function browserInk(text: string, size: number, font: string, outline: boolean) {
  if (typeof document !== "undefined") canvas ??= document.createElement("canvas");
  const context = canvas?.getContext("2d", { willReadFrequently: true });
  if (!context || !canvas) {
    const width = widthOf(text, size), ascent = .74 * size;
    return { width, ascent, outline: outline && text.trim() ? rectangle(0, -ascent, width, 0) : [] };
  }
  context.font = font;
  const metrics = context.measureText(text);
  const { width } = metrics, ascent = metrics.actualBoundingBoxAscent || .74 * size;
  let points: P[] = [];
  if (outline && text.trim()) {
    const left = -(metrics.actualBoundingBoxLeft ?? 0);
    const right = metrics.actualBoundingBoxRight || width;
    const bottom = metrics.actualBoundingBoxDescent ?? 0;
    const x0 = Math.floor(left) - 2, y0 = Math.floor(-ascent) - 2;
    const scale = 2;
    const w = Math.ceil(right - x0 + 2) * scale, h = Math.ceil(bottom - y0 + 2) * scale;
    if (w > 0 && h > 0 && w * h <= 1_500_000) {
      canvas.width = w;
      canvas.height = h;
      context.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
      context.font = font;
      context.fillText(text, 0, 0);
      const data = context.getImageData(0, 0, w, h).data;
      const ink = (x: number, y: number) => data[4 * (y * w + x) + 3] >= 64;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        if (ink(x, y) && !(ink(x - 1, y) && ink(x + 1, y) && ink(x, y - 1) && ink(x, y + 1))) {
          points.push([x0 + (x + .5) / scale, y0 + (y + .5) / scale]);
        }
      }
    }
    if (!points.length) points = rectangle(left, -ascent, right, bottom);
  }
  return { width, ascent, outline: points };
}
