import { test } from "node:test";
import assert from "node:assert/strict";
import { paperSize, setPngDpi, overlap, frameIssues, intersections, objectMetrics } from "../src/cli/visual";
import { drawingView, arrowStyle, fromPixels } from "../src/drawing";
import type { Mol } from "../src/octet/render";

const frame = { x: -10, y: -15, width: 960, height: 480 };
const mol: Mol = {
  atoms: [{ label: "C", gpId: "a", location: [0, 0, 0] }, { label: "O", gpId: "o", location: [1, 0, 0], size: 8 }],
  bonds: [{ atoms: [0, 1], type: 2, gpId: "b", line: 0.5 }],
  arrows: [{ id: 1, gpId: "e", kind: "curved", from: [0, 0], to: [1, 0], width: 1.1 }],
};
test("physical dimensions use the clean viewBox and the final width, not raster density", () => {
  const s = paperSize(frame, { widthMm: 83 });
  assert.equal(s.heightMm, 41.5);
  assert.equal(s.pixelWidth, 980);
  const hi = paperSize(frame, { widthMm: 83, dpi: 600 });
  assert.equal(hi.pixelWidth, 1961);
  assert.equal(hi.ptPerPx, s.ptPerPx);
  assert.equal(paperSize(frame, {}).widthMm, 254);
  for (const bad of [0, -1, NaN, Infinity]) for (const k of ["widthMm", "heightMm", "dpi"])
    assert.throws(() => paperSize(frame, { [k]: bad }));
});
test("local text and bond or arrow widths reflect actual rendering in printed points", () => {
  const view = drawingView(mol);
  const size = paperSize(frame, { widthMm: frame.width * 25.4 / 72 / view.pt });
  const obj = objectMetrics(mol, view, size);
  assert.equal(obj.bonds[0].linePt, 0.5);
  assert.equal(obj.arrows[0].linePt, 1.1);
  assert.equal(obj.atoms[1].fontPt, 8);
  assert.ok(Math.abs(arrowStyle(mol.arrows![0], view.style).line - 1.1 * view.pt) < 1e-12);
  const wide = objectMetrics(mol, view, paperSize(frame, { widthMm: size.widthMm * 2 }));
  assert.equal(wide.atoms[1].fontPt, 16);
});
test("height overflow can locate clipped chemistry and margins do not imply clipped ink", () => {
  const s = paperSize(frame, { widthMm: 83, heightMm: 30 });
  const [issue] = frameIssues(s, [{ id: "a", step: "s2", box: [0, 325, 10, 344] }]);
  assert.equal(issue.code, "VISUAL_HEIGHT_OVERFLOW");
  assert.equal(issue.severity, "error");
  assert.equal(issue.step, "s2");
  assert.deepEqual(issue.ids, ["a"]);
  assert.equal(frameIssues(paperSize(frame, { widthMm: 83 }), []).length, 0);
});
test("ink checks distinguish disjoint glyphs, a crossing stroke, and an obscured glyph", () => {
  const ink = Uint8ClampedArray.from([255, 0, 255, 0]);
  const mask = (...a: number[]) => Uint8ClampedArray.from(a);
  assert.equal(overlap(ink, mask(0, 255, 0, 255)), "clear");
  assert.equal(overlap(ink, mask(255, 255, 0, 0)), "partial");
  assert.equal(overlap(ink, mask(255, 255, 255, 255)), "covered");
  assert.equal(overlap(ink, mask(95, 95, 95, 95)), "partial");
  assert.equal(overlap(mask(65, 125, 234, 0), mask(65, 125, 234, 0)), "covered");
});
test("arrow crossings exclude shared ends and carry IDs", () => {
  const lines: Mol = {
    atoms: [], bonds: [], arrows: [
      { id: 1, gpId: "e1", kind: "curved", from: [-1, -1], to: [1, 1] },
      { id: 2, gpId: "e2", kind: "fishhook", from: [-1, 1], to: [1, -1] },
      { id: 3, gpId: "e3", kind: "reaction", from: [1, 1], to: [3, 3] },
    ]
  };
  const checks = intersections(lines);
  assert.equal(checks.length, 1);
  assert.deepEqual(checks[0].ids, ["e1", "e2"]);
  assert.equal(checks[0].severity, "warning");
});
test("PNG includes a single pHYs at requested density, even on repeated conversion", () => {
  const image = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1kAAAAASUVORK5CYII=", "base64"));
  const at300 = setPngDpi(image, 300);
  const at600 = setPngDpi(at300, 600);
  assert.equal(at300.length, image.length + 21);
  assert.equal(at600.length, at300.length);
  assert.equal(new DataView(at600.buffer).getUint32(41), Math.round(600 / .0254));
  assert.equal(at600[49], 1);
  assert.deepEqual(at600.slice(54), image.slice(33));
});

function pairArrow() {
  const m: Mol = {
    atoms: [{ label: "O", gpId: "oxygen", location: [0, 0, 0], pairs: 1, angles: { pair0: 0 } }],
    bonds: [], arrows: [{ id: 1, gpId: "push", kind: "curved", from: [0, 0], to: [2, 0],
      fromOn: { atom: 0, pair: "pair0" } }],
    gpMechanism: { steps: [{ id: "s1", mode: "define", complete: false, reactants: ["oxygen"],
      products: [], arrows: ["push"], copies: [], mapping: [], changes: [], baseline: [] }] },
  };
  const mark = drawingView(m).molecule.electrons.find(e => e.key === "pair0")!;
  const arrow = m.arrows![0];
  arrow.from = fromPixels(mark.at);
  return { m, arrow, dot: fromPixels(mark.pairDots![0].at) };
}

test("crossings in the gap trimmed from a lone-pair arrow are invisible", () => {
  const { m, arrow } = pairArrow();
  const x = arrow.from[0] + .03;
  m.arrows!.push({ id: 2, gpId: "across", kind: "reaction", from: [x, -1], to: [x, 1] });
  assert.deepEqual(intersections(m), []);
  arrow.fromOn = undefined;
  assert.equal(intersections(m)[0].code, "ARROW_CROSSING");
});

test("short and looping arrows touching their source dots produce one located warning", () => {
  const { m, arrow, dot } = pairArrow();
  const end = arrow.to;
  arrow.to = dot;
  function check() {
    const issues = intersections(m);
    assert.equal(issues.length, 1);
    const [issue] = issues;
    assert.equal(issue.code, "ARROW_PAIR_CONTACT");
    assert.equal(issue.severity, "warning");
    assert.deepEqual(issue.ids, ["push", "oxygen"]);
    assert.equal(issue.step, "s1");
    assert.equal(issue.pair, "pair0");
    assert.deepEqual(issue.point, dot.map(n => Math.round(n * 1e5) / 1e5));
  }
  check();
  arrow.to = end;
  arrow.curve = { points: [{ at: arrow.from }, { at: [1, .4] }, { at: dot }, { at: end }] };
  check();
  m.gpPairMode = "minimal";
  assert.deepEqual(intersections(m), []);
});

test("a short arrow between the two dots that touches neither is not a collision", () => {
  const { m, arrow } = pairArrow();
  arrow.to = [arrow.from[0] + .025, arrow.from[1]];
  assert.deepEqual(intersections(m), []);
});
