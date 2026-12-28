import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { renderToStaticMarkup } from "react-dom/server.edge";
import type { Surface } from "../cli/surface";
import { ns } from "../cli/surface";
import { createElement } from "react";
import { drawingFont, fontFiles, fontRule, setOfflineMetrics } from "../textMetrics";
import type { Box } from "../octet/render";

declare const native: {
  bounds(svg: string): string;
  measure(svg: string, outline: boolean): string;
  font(index: number): string;
  raster(svg: string, width: number, height: number, transparent: boolean): Uint8Array;
  base64(bytes: Uint8Array): string;
};

setOfflineMetrics((text, size, face, outline) => {
  const node = createElement("text", {
    fontFamily: drawingFont(face.font), fontSize: size, xmlSpace: "preserve",
    fontWeight: face.bold ? "bold" : undefined, fontStyle: face.italic ? "italic" : undefined,
  }, text);
  const svg = renderToStaticMarkup(createElement("svg", { xmlns: ns, width: 1024, height: 1024 }, node));
  const metrics = JSON.parse(native.measure(svg, outline));
  if (!metrics.ascent) metrics.ascent = size * .74;
  return metrics;
});

const xml = new XMLSerializer();
export const portable: Surface = {
  svgFonts: () => fontFiles.map(([file, weight, family], index) =>
    fontRule("data:font/" + file.slice(-3) + ";base64," + native.font(index),
      weight, file.endsWith(".otf") ? "opentype" : "truetype", family)).join("\n"),
  async withLayer(content, use) {
    const text = renderToStaticMarkup(content);
    const svg = new DOMParser().parseFromString(text, "image/svg+xml");
    // The shared audit only uses XML DOM methods. Layout comes from resvg.
    const layer = svg.getElementsByTagName("g").item(0);
    if (!layer) throw Error("缺少图稿图层。");
    return use(layer as unknown as Element);
  },
  serialize: node => xml.serializeToString(node as unknown as Parameters<typeof xml.serializeToString>[0]),
  bounds(element) {
    const svg = '<svg xmlns="' + ns + '" width="1024" height="1024">' + portable.serialize(element) + '</svg>';
    return JSON.parse(native.bounds(svg)) as Box;
  },
  async png(svg, width, height) {
    return native.base64(native.raster(svg, width, height, false));
  },
  async alpha(svg, width, height) {
    return native.raster(svg, width, height, true);
  },
};
