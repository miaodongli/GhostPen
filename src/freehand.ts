import { MAX_CURVE, moveCurvePoint, removeCurvePoint, splitCurve, type P } from "./octet/edit";
import { curvePath, type Curve, type CurvePoint } from "./octet/render";

const distance = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const plus = (p: P, q: P, k: number): P => [p[0] + k * q[0], p[1] + k * q[1]];
const delta = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];

// Filter in arc length, so a pause or a reversal does not overweight one part
// of a stroke. Bound the displacement even where the pen turns sharply.
export function smoothStroke(samples: P[], tolerance: number) {
  const lengths = [0];
  for (let i=1; i<samples.length; i++) lengths.push(lengths[i-1]+distance(samples[i-1],samples[i]));
  const length = lengths.at(-1)!;
  if (!(length > 5*tolerance) || !(tolerance > 0) || !Number.isFinite(length))
    return fitStroke(samples,tolerance);
  const count = Math.min(8192, Math.ceil(length/tolerance));
  let j = 1;
  const path: P[] = [samples[0]];
  for (let i=1; i<count; i++) {
    const d = length*i/count;
    while (lengths[j] < d) j++;
    path.push(plus(samples[j-1], delta(samples[j],samples[j-1]), (d-lengths[j-1])/(lengths[j]-lengths[j-1])));
  }
  path.push(samples.at(-1)!);
  const filtered = path.map((p,i) => {
    const r = Math.min(6,i,count-i);
    if (!r) return p;
    let shift: P = [0,0];
    for (let k=1;k<=r;k++) {
      const w = (r+1-k)/((r+1)**2);
      shift = plus(plus(shift,delta(path[i-k],p),w),delta(path[i+k],p),w);
    }
    return plus(p,shift,Math.min(1,1.6*tolerance/Math.hypot(...shift)));
  });
  return fitStroke(filtered, tolerance);
}

// Parametrize by distance travelled, not x: a stroke can double back on itself.
// Split cubic Hermite spans at the sample with the greatest vector error.
export function fitStroke(samples: P[], tolerance: number): Curve {
  if (!(tolerance > 0) || !Number.isFinite(tolerance) || samples.some(p => !p.every(Number.isFinite)))
    throw new Error("笔迹无效。");
  const pts: P[] = [];
  for (const p of samples) if (!pts.length || distance(p, pts.at(-1)!) > 1e-8) pts.push(p);
  const last = pts.length - 1;
  if (last < 1) throw new Error("请画一条更长的路径。");
  const lengths = new Float64Array(pts.length);
  for (let i = 1; i <= last; i++) lengths[i] = lengths[i - 1] + distance(pts[i], pts[i - 1]);
  const slope = pts.map((_, i) => {
    let a = i, b = i;
    while (a && lengths[i] - lengths[a] < 2 * tolerance) a--;
    while (b < last && lengths[b] - lengths[i] < 2 * tolerance) b++;
    const d = Math.max(1e-8, lengths[b] - lengths[a]);
    return delta(pts[b], pts[a]).map(x => x / d) as P;
  });
  const spans: [number, number][] = [[0, last]];
  const nodes = new Map<number, CurvePoint>();
  function node(i: number) {
    if (!nodes.has(i)) nodes.set(i, { at: pts[i] });
    return nodes.get(i)!;
  }
  while (spans.length) {
    const [a, b] = spans.pop()!, h = lengths[b] - lengths[a];
    const scale = Math.min(h, 1.35 * distance(pts[a], pts[b]));
    let worst = tolerance, split = -1;
    for (let i = a + 1; i < b; i++) {
      const t = (lengths[i] - lengths[a]) / h, u = 1 - t;
      const error = (k: number) => pts[a][k] * u*u*(1+2*t) + pts[b][k] * t*t*(1+2*u)
        + t*u*scale*(u*slope[a][k]-t*slope[b][k]) - pts[i][k];
      const d = Math.hypot(error(0), error(1));
      if (d > worst) { worst = d; split = i; }
    }
    if (split >= 0 && nodes.size + spans.length < MAX_CURVE - 2) {
      spans.push([split, b], [a, split]);
      continue;
    }
    node(a).c2 = plus(pts[a], slope[a], scale / 3);
    node(b).c1 = plus(pts[b], slope[b], -scale / 3);
  }
  return { points: [...nodes.values()] };
}

// Move handles with their own knot. A rigid translation produces no distortion.
export function followStroke(curve: Curve, from: P, to: P): Curve {
  const nodes = curve.points;
  const start = delta(from, nodes[0].at), end = delta(to, nodes.at(-1)!.at);
  if (![...start, ...end].some(Boolean)) return curve;
  let length = 0;
  const offsets = nodes.map((node, i) => {
    if (i) {
      const path = curvePath({ points: [nodes[i - 1], node] }, 1);
      for (let j = 1; j < path.length; j++) length += distance(path[j], path[j-1]);
    }
    return length;
  });
  return { points: nodes.map(({ at, c1, c2 }, i) => {
    const t = length ? offsets[i] / length : i / (nodes.length - 1);
    const shift = plus(start, delta(end, start), t * t * (3 - 2 * t));
    return { at: i === 0 ? from : i === nodes.length - 1 ? to : plus(at, shift, 1),
      c1: c1 && plus(c1, shift, 1), c2: c2 && plus(c2, shift, 1) };
  }) };
}

export type NodeEdit = { index: number } & (
  { part: "remove" } | { part: "split"; t: number; point?: P } |
  { part: "at" | "c1" | "c2"; point: P; free?: boolean }
);

export function editNode(curve: Curve, edit: NodeEdit): Curve {
  const i = edit.index, last = curve.points.length - 1;
  if (!Number.isInteger(i) || i < 0 || i > last ||
    ("point" in edit && edit.point && !edit.point.every(Number.isFinite))) throw new Error("曲线节点无效。");
  if (edit.part === "split") {
    if (i >= last || !(edit.t > 0 && edit.t < 1) || curve.points.length >= MAX_CURVE)
      throw new Error("无法拆分此线段。");
    const split = splitCurve(curve, i, edit.t);
    return edit.point ? moveCurvePoint(split, i + 1, "at", edit.point) : split;
  }
  if ((i === 0 || i === last) && (edit.part === "remove" || edit.part === "at"))
    throw new Error("请使用锚点工具编辑端点。");
  return edit.part === "remove" ? removeCurvePoint(curve, i) :
    moveCurvePoint(curve, i, edit.part, edit.point, edit.free);
}
