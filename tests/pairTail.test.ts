import assert from "node:assert/strict";
import test from "node:test";
import { ArrowInk, arrowStyle, BOND_PX, drawingView, fromPixels } from "../src/drawing";
import { arrowShapes, len, sub, type Arrow } from "../src/octet/render";
import { distToPath } from "../src/octet/hit";
import { visiblePairTail } from "../src/pairTail";

function fixture() {
  const fromOn = { atom: 0, pair: "pair0" };
  const arrow: Arrow = { id: 1, kind: "curved", from: [0, 0], to: [3, 0], fromOn, bend: 0.23 };
  const { molecule, style } = drawingView({
    atoms: [{ label: "O", location: [0, 0, 0], charge: -1, pairs: 1, angles: { pair0: 0, charge: 80 } }],
    bonds: [], arrows: [arrow],
  });
  const mark = molecule.electrons.find(e => e.key === "pair0")!;
  arrow.from = fromPixels(mark.at);
  return { arrow, molecule, style, mark };
}

test("SVG and preview leave a visible gap at a lone pair while the editor keeps its two anchors", () => {
  const { arrow, molecule, style } = fixture();
  const saved = structuredClone(arrow);
  const props = { arrow, style, molecule };
  const paint = (preview: boolean) => ArrowInk({ ...props, preview }).props.children.map(
    (p: { props: { points: string } }) => p.props.points);
  const paths = paint(false);
  assert.deepEqual(paths, paint(true));
  assert.deepEqual(arrow, saved);
  const original = arrowShapes(arrow, style, BOND_PX);
  assert.notEqual(paths[0], original[0].map(p => p.map(v => v.toFixed(3)).join(",")).join(" "));
});

test("the nearest dot to the actual painted shaft stays 1.5–2 local line widths away", () => {
  const { arrow, mark, molecule, style } = fixture();
  for (const kind of ["curved", "fishhook", "double"] as const) {
    for (const bend of [0, .23, -.35, -.8]) {
      for (const [width, scale] of [[.6, 1], [.5, 1.5], [.9, .8]]) {
        const a = { ...arrow, kind, bend, width, scale };
        const pen = arrowStyle(a, style);
        const painted = visiblePairTail(a, pen, molecule);
        assert.deepEqual(painted.to, a.to);
        assert.equal(painted.fromOn, a.fromOn);
        assert.equal(visiblePairTail(painted, pen, molecule), painted);
        const polygons = arrowShapes(painted, pen, BOND_PX);
        const gap = Math.min(...mark.pairDots!.flatMap(dot =>
          polygons.map(p => distToPath(dot.at, [...p, p[0]]) - dot.r))) / (pen.line * scale);
        assert.ok(gap > 1.49 && gap < 2.01, JSON.stringify({ gap, kind, bend, width, scale }));
        // Same circle after trimming, even for an arc exceeding 180°.
        if (bend) {
          const radius = (arc: Arrow) =>
            len(sub(arc.from, arc.to)) * Math.abs(.5 * arc.bend! + .125 / arc.bend!);
          assert.ok(Math.abs(radius(a) - radius(painted)) < 1e-8);
        }
      }
    }
  }
});

test("trim only the visible part of a hand stroke and preserve its later handles", () => {
  const { arrow, style, molecule } = fixture();
  const [x, y] = arrow.from;
  const a: Arrow = { ...arrow, curve: { points: [
    { at: arrow.from },
    { at: [x + .01, y], c2: [x + .4, y + .3] },
    { at: [1, .45], c1: [.8, .25], c2: [1.2, .65] },
    { at: arrow.to, c1: [2.6, .9] },
  ] } };
  const saved = structuredClone(a);
  const result = visiblePairTail(a, style, molecule);
  assert.deepEqual(saved, a);
  assert.ok(result.from[0] > x + .01 && result.from[1] > y);
  assert.deepEqual(result.curve!.points[0].at, result.from);
  assert.deepEqual(result.curve!.points.at(-1), a.curve!.points.at(-1));
  assert.deepEqual(result.curve!.points[1].c2, [1.2, .65]);
  const custom: Arrow = { ...arrow, tangents: { start: [.3, .12], end: [-.2, .4] } };
  const clipped = visiblePairTail(custom, style, molecule);
  assert.notDeepEqual(clipped.from, arrow.from);
  assert.deepEqual(clipped.curve!.points.at(-1)!.at, custom.to);
  assert.deepEqual(custom.tangents!.end, [-.2, .4]);
});

test("only visible ordinary pair sources get the gap; preserve free starts, other marks and tiny arrows", () => {
  const { arrow, style, molecule } = fixture();
  for (const fromOn of [undefined, { atom: 0 }, { atom: 0, pair: "radical0" },
    { atom: 0, pair: "dot-1" }, { atom: 0, pair: "pair3" }]) {
    const a = { ...arrow, fromOn };
    assert.equal(visiblePairTail(a, style, molecule), a);
  }
  assert.equal(visiblePairTail(arrow, style, { ...molecule, electrons: [] }), arrow);
  const tiny = { ...arrow, to: arrow.from };
  assert.equal(visiblePairTail(tiny, style, molecule), tiny);
});
