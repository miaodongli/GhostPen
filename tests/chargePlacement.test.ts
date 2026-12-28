import test from "node:test";
import assert from "node:assert/strict";
import { BOND_PX } from "../src/drawing";
import { frameStyle, QUICK_STYLE } from "../src/octet/docstyle";
import { render, type Atom, type Box, type Ink, type Mol } from "../src/octet/render";
import type { P } from "../src/octet/edit";

const style = frameStyle(QUICK_STYLE, BOND_PX);
const em = style.size;

// Give the headless renderer a curved O and a thin minus, including the side bearings.
function glyph(text: string): Ink {
  const dash = text === "–";
  const width = (dash ? .5 : text === "Br" ? 1.2 : .8) * em;
  const ascent = (dash ? .35 : .74) * em;
  const outline = Array.from({length: 96}, (_, i): P => {
    const t = i * Math.PI / 48;
    return [width / 2 + (width / 2 - .05 * em) * Math.cos(t),
      em * ((dash ? -.31 : -.37) + (dash ? .04 : .37) * Math.sin(t))];
  });
  return { width, ascent, outline };
}

function draw(atom: Partial<Atom>, adjacent: P[] = [[-.71, -.71]]) {
  const m: Mol = {
    atoms: [{ label: "O", location: [0,0,0], charge: -1, ...atom },
      ...adjacent.map(([x,y]): Atom => ({ label: "C", location: [x,y,0] }))],
    bonds: adjacent.map((_, i) => ({ atoms: [0, i + 1], type: 1 })),
  };
  return render(m, style, glyph, BOND_PX);
}

test("electron pair dot geometry matches the actual pair and is absent on bars", () => {
  const pair = draw({pairs: 1, angles: {pair0: 0}}).electrons.find(e => e.key === "pair0")!;
  const dots = pair.pairDots!;
  assert.equal(dots?.length, 2);
  assert.equal(dots[0].at[0], pair.at[0]);
  assert.ok(Math.abs(dots[0].at[1] + dots[1].at[1] - 2 * pair.at[1]) < 1e-8);
  assert.ok(dots[0].r > 0);
  assert.ok(draw({pairs: 1, bars: true}).electrons.every(e => !e.pairDots));
});

function toBox([x, y]: P, [x0, y0, x1, y1]: Box) {
  return Math.hypot(Math.max(x0 - x, x - x1, 0), Math.max(y0 - y, y - y1, 0));
}
function clearance(d: ReturnType<typeof draw>) {
  const box = d.charges![0]!;
  for (const e of d.electrons) for (const dot of e.pairDots ?? [])
    assert.ok(toBox(dot.at, box) > dot.r + .03 * em, "minus must not run into the lone pair");
  return Math.min(...glyph("O").outline.map(([x,y]) => toBox([x - .4 * em, y + .37 * em], box))) / em;
}

test("the minus is tucked into a clear upper-right corner, away from an explicit pair", () => {
  const d = draw({pairs: 1, angles: {pair0: 0}});
  const [x,y] = d.electrons.find(e => e.key === "charge")!.at;
  assert.ok(x > 0 && y < -.34 * em);
  assert.ok(Math.hypot(x,y) < .65 * em);
  const pair = d.electrons.find(e => e.key === "pair0")!;
  assert.ok(pair.at[0] < .64 * em, "the sign should not push a pair off the atom");
  assert.ok(clearance(d) > .05 && clearance(d) < .12);
});

test("the requested charge angle keeps a compact gap to O at 65, 80 and 90 degrees", () => {
  for (const angle of [65,80,90]) {
    const d = draw({pairs: 1, angles: {charge: angle, pair0: 0}});
    const [x,y] = d.electrons.find(e => e.key === "charge")!.at;
    assert.ok(Math.abs(Math.atan2(-y,x) * 180 / Math.PI - angle) < 1e-7);
    const gap = clearance(d);
    assert.ok(gap > .05 && gap < .12, 'gap ' + gap + ' em');
  }
});

test("a blocked upper right takes another clear side without shifting an explicit pair", () => {
  const d = draw({pairs: 1, angles: {pair0: 90}}, [[.866,.5]]);
  const [x,y] = d.electrons.find(e => e.key === "charge")!.at;
  assert.ok(x < 0, "avoid the upper-right bond");
  assert.ok(Math.abs(d.electrons.find(e => e.key === "pair0")!.at[0]) < 1e-7);
  assert.ok(clearance(d) > .05 && clearance(d) < .12);
});

test("a skeletal charge stays compact without covering the dots or approaching a bond", () => {
  for (const angles of [{pair0:45}, {pair0:55,charge:336}, undefined]) {
    const d = draw({label:"C", pairs:1, angles}, [[-.866,.5], [0,-1]]);
    const [x,y] = d.electrons.find(e => e.key === "charge")!.at;
    assert.ok(Math.hypot(x,y) <= .5 * em);
    assert.ok(x > 0);
    clearance(d);
  }
});

test("explicitly dragged signs remain at the requested coordinates", () => {
  const d = draw({sign:{at:[-.91,-.53]}});
  assert.deepEqual(d.electrons.find(e => e.key === "charge")!.at, [-.91 * BOND_PX, .53 * BOND_PX]);
});

test("a compact superscript remains after both letters in Br⁻", () => {
  const d = draw({ label: "Br" }, []);
  const [x, y] = d.electrons.find(e => e.key === "charge")!.at;
  const end = glyph("Br").width - glyph("B").width / 2;
  assert.ok(x > end && x < end + .25 * em && y < -.28 * em);
});

test("skeletal C⁻ uses the ink centre and clears the 55° attacking pair", () => {
  const d = draw({ label: "C", pairs: 1, angles: { pair0: 55 } }, [[-.866, .5], [0, -1]]);
  const box = d.charges![0]!;
  const [x, y] = d.electrons.find(e => e.key === "charge")!.at;
  const pair = d.electrons.find(e => e.key === "pair0")!;
  for (const dot of pair.pairDots!) assert.ok(toBox(dot.at, box) - dot.r >= .09 * em);
  assert.ok(x > 0 && y > 0 && y < .35 * em);
  assert.ok(Math.abs(x - (box[0] + box[2]) / 2) < 1e-7 && Math.abs(y - (box[1] + box[3]) / 2) < 1e-7);
});

test("the superscript stays to the right of O with a pair at 10°", () => {
  const d = draw({ pairs: 1, angles: { pair0: 10 } });
  const [x, y] = d.electrons.find(e => e.key === "charge")!.at;
  const angle = Math.atan2(-y, x) * 180 / Math.PI;
  assert.ok(angle >= 59.99 && angle <= 65.01, 'angle ' + angle);
  assert.ok(clearance(d) > .05 && clearance(d) < .12);
  assert.ok(Math.hypot(...d.electrons.find(e => e.key === "pair0")!.at) < .64 * em);
});

test("a bond in the preferred corner should move a minus to another corner, not away from O", () => {
  const d = draw({ pairs: 1, angles: { pair0: 235 } }, [[.87,.5]]);
  const [x,y] = d.electrons.find(e => e.key === "charge")!.at;
  assert.ok(x < -.15 * em && y < 0, "use the clear top-left corner");
  assert.ok(clearance(d) < .13);
});
