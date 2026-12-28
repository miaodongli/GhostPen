import { tieable } from "./octet/arrowlink";
import { splitCurve, type P } from "./octet/edit";
import { add, len, mechanismCurve, mul, scaleOf, sub, type Arrow, type Drawing, type Style } from "./octet/render";

// Take the first exit, even when a loop later returns to the same atom.
function firstExit(point: (t: number) => P, clear: (p: P) => boolean) {
  for (let i = 1; i <= 24; i++) {
    let lo = (i - 1) / 24, hi = i / 24;
    if (!clear(point(hi))) continue;
    for (let j = 0; j < 18; j++) {
      const mid = (lo + hi) / 2;
      if (clear(point(mid))) hi = mid;
      else lo = mid;
    }
    return hi;
  }
}

// Keep the native anchor and editable handles at the electron pair. Trim only
// the copy used to paint the shaft or write an exchange file.
export function visiblePairTail(a: Arrow, style: Style, drawing: Drawing): Arrow {
  const tie = a.fromOn;
  if (!tieable(a) || !tie || !("atom" in tie) || !tie.pair?.startsWith("pair")) return a;
  const mark = drawing.electrons.find(e => e.atom === tie.atom && e.key === tie.pair);
  const dots = mark?.pairDots;
  if (!mark || !dots?.length) return a;
  const { scale } = drawing;
  const width = (a.style === "bold" ? style.bold : style.line) * scaleOf(a);
  // Two line widths to the centreline leaves at least one and a half
  // to the shaft's edge. Keep a small gap between widely spaced dots too.
  const clear = ([x, y]: P) => {
    const px: P = [x * scale, -y * scale];
    return len(sub(px, mark.at)) >= 1.5 * width &&
      dots.every(dot => len(sub(px, dot.at)) >= dot.r + 2 * width);
  };
  if (clear(a.from)) return a;
  const curve = a.curve ?? (a.tangents && mechanismCurve(a));
  if (curve) {
    const pts = curve.points;
    for (let i = 1; i < pts.length; i++) {
      const segment = { points: [pts[i - 1], pts[i]] };
      const split = (t: number) => splitCurve(segment, 0, t).points;
      const cut = firstExit(t => split(t)[1].at, clear);
      if (cut === undefined) continue;
      const [, start, next] = split(cut);
      if (i === pts.length - 1 && len(sub(start.at, a.to)) * scale < width) return a;
      return { ...a, from: start.at, tangents: undefined,
        curve: { points: [{ at: start.at, c2: start.c2 }, next, ...pts.slice(i + 1)] } };
    }
    return a;
  }
  // For circular arcs the partial chord is shorter by the ratio of the
  // half-angle sines. Preserve the original circle and tangent at the tip.
  const chord = sub(a.to, a.from), half = 2 * Math.atan(2 * (a.bend ?? 0));
  const point = (t: number): P => {
    if (!half) return add(a.from, mul(chord, t));
    const angle = half * (1 - t), c = Math.cos(angle), s = Math.sin(angle);
    const [x, y] = mul(chord, Math.sin(half * t) / Math.sin(half));
    return add(a.from, [c * x - s * y, s * x + c * y]);
  };
  const cut = firstExit(point, clear);
  if (cut === undefined || len(sub(point(cut), a.to)) * scale < width) return a;
  return { ...a, from: point(cut), bend: half ? Math.tan(half * (1 - cut) / 2) / 2 : a.bend };
}
