import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Box } from "../octet/render";
import { drawingFontCss } from "../textMetrics";
import { encode } from "./query";

export const ns = "http://www.w3.org/2000/svg";

// The workbench measures a mounted SVG. The standalone CLI uses the same
// React layer with a local XML document and resvg, without a display server.
export interface Surface {
  svgFonts(): string;
  withLayer<T>(content: ReactElement, use: (layer: Element) => T | Promise<T>): Promise<T>;
  serialize(node: Element): string;
  bounds(node: Element): Box;
  png(svg: string, width: number, height: number): Promise<string>;
  alpha(svg: string, width: number, height: number): Promise<Uint8Array>;
}

async function raster(svg: string, width: number, height: number, white: boolean) {
  const image = new Image();
  await new Promise<void>((ok, fail) => {
    image.onload = () => ok();
    image.onerror = () => fail(Error("无法将 SVG 图稿栅格化。"));
    image.src = "data:image/svg+xml;base64," + encode(new TextEncoder().encode(svg));
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: !white });
  if (!ctx) throw Error("无法创建用于版面检查的画布。");
  if (white) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(image, 0, 0, width, height);
  return ctx;
}

export const surface: Surface = {
  svgFonts: drawingFontCss,
  async withLayer(content, use) {
    const container = document.createElement("div");
    container.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden";
    document.body.append(container);
    const root = createRoot(container);
    try {
      flushSync(() => root.render(content));
      return await use(container.querySelector("g[data-drawing-layer]")!);
    } finally {
      root.unmount();
      container.remove();
    }
  },
  serialize: node => new XMLSerializer().serializeToString(node),
  bounds(element) {
    const node = element as SVGGraphicsElement;
    const { x, y, width, height } = node.getBBox();
    const transform = node.transform.baseVal;
    if (!transform.numberOfItems) return [x, y, x + width, y + height];
    const t = transform.getItem(0).matrix;
    const points = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]];
    const xs = points.map(([i, j]) => t.a * i + t.c * j + t.e);
    const ys = points.map(([i, j]) => t.b * i + t.d * j + t.f);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  },
  async png(svg, width, height) {
    const ctx = await raster(svg, width, height, true);
    const url = ctx.canvas.toDataURL("image/png");
    if (!url.startsWith("data:image/png;base64,")) throw Error("PNG 编码失败。");
    return url.slice(url.indexOf(",") + 1);
  },
  async alpha(svg, width, height) {
    const ctx = await raster(svg, width, height, false);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = rgba[4 * i + 3];
    return mask;
  },
};

export function elements(layer: Element) {
  return Array.from(layer.getElementsByTagName("*")).filter(node =>
    ["text", "circle", "polygon", "path"].includes(node.localName));
}
