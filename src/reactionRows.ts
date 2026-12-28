import { drawingView, BOND_PX } from "./drawing";
import { followStructure } from "./chemistry";
import { fragments } from "./octet/edit";
import { gapFor } from "./octet/reaction";
import { QUICK_STYLE } from "./octet/docstyle";
import { type Arrow, type Box, type Mol } from "./octet/render";

// Work in document units (y up), including the visible ink of labels and marks.
const world = ([l,t,r,b]: Box): Box => [l/BOND_PX,-b/BOND_PX,r/BOND_PX,-t/BOND_PX];
const x = (b: Box) => (b[0]+b[2])/2;
const y = (b: Box) => (b[1]+b[3])/2;
const width = (b: Box) => b[2]-b[0];
const height = (b: Box) => b[3]-b[1];
const union = (a: Box,b: Box): Box => [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
const shaft = (a: Arrow): Box => [Math.min(a.from[0],a.to[0]),Math.min(a.from[1],a.to[1]),
  Math.max(a.from[0],a.to[0]),Math.max(a.from[1],a.to[1])];

function measure(m: Mol) {
  const { molecule, captions } = drawingView(m);
  const ink = molecule.ink.map(world);
  for (const { atom, at: [u,v] } of molecule.electrons)
    ink[atom] = union(ink[atom],world([u-4,v-4,u+4,v+4]));
  const text = new Map<number,Box>();
  for (const c of captions) text.set(c.id,union(text.get(c.id) ?? world(c.box),world(c.box)));
  return { text, structure: (ids: number[]) => ids.map(i=>ink[i]).reduce(union) };
}

type Part = { box: Box; atoms?: number[]; caption?: number; arrow?: Arrow };
type Row = { level: number; parts: Part[]; notes: Part[]; extras: Map<Part,Part[]> };
const reactionKinds = ["reaction","equilibrium","resonance","retro","nogo","hash","block"];

// Classify before changing any molecule. A nearby row must never acquire
// another row's product as a reagent. Do not infer missing plus signs.
export function readRows(m: Mol, warnings: string[]) {
  const rows: Row[] = [];
  const arrows = (m.arrows ?? []).filter(a=>reactionKinds.includes(a.kind));
  const warn = () => {
    const msg = "部分对象无法归入反应，已保留在原位置。";
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  for (const arrow of arrows.sort((a,b)=>y(shaft(b))-y(shaft(a)))) {
    const box = shaft(arrow), level = y(box);
    if (width(box) < .2 || height(box) > width(box)*.7) { warn(); continue; }
    let row = rows.find(r=>Math.abs(r.level-level) < 1.15);
    if (!row) {
      row = { level, parts:[], notes:[], extras:new Map() };
      rows.push(row);
    }
    row.parts.push({box,arrow});
  }
  if (!arrows.length) return;
  const drawn = measure(m);
  function closest(box: Box, options = rows, reach = 3.6) {
    const d = (r: Row) => Math.abs(r.level-y(box));
    const [a,b] = [...options].sort((a,b)=>d(a)-d(b));
    if (!a || d(a)>reach+height(box)/2 || (b && d(b)-d(a)<.15)) return;
    return a;
  }
  const assigned = new Set<number>();
  const groups = fragments(m,false);
  for (const atoms of groups) {
    const box = drawn.structure(atoms), row = closest(box);
    if (row) {
      row.parts.push({atoms,box});
      atoms.forEach(i=>assigned.add(i));
    }
    else warn();
  }
  for (const c of m.captions ?? []) {
    const box = drawn.text.get(c.id);
    if (!box || c.on || c.under || c.measure || c.cycle) continue;
    const heading = /^\s*\d+[.)]\s/.test(c.text);
    const row = closest(box,heading ? rows.filter(r=>r.level<y(box)) : rows,6);
    if (!row || row.parts.every(p=>p.box[0]>box[2]+3.5 || p.box[2]<box[0]-3.5)) { warn(); continue; }
    const part = {box,caption:c.id};
    const inArrow = row.parts.some(p=>p.arrow && p.box[0]<x(box) && x(box)<p.box[2]);
    if (heading || ((!inArrow || width(box)>8) && Math.abs(y(box)-row.level)>1.35 && width(box)>5)) row.notes.push(part);
    else row.parts.push(part);
  }
  for (const row of rows) {
    const main = row.parts.filter(p=>p.atoms && Math.abs(y(p.box)-row.level) < .85 && p.box[1]<row.level+.12 && p.box[3]>row.level-.12);
    const attached = row.parts.filter(p=>p.arrow);
    row.parts = row.parts.filter(p=>{
      if (p.arrow || Math.abs(y(p.box)-row.level)<.42) return true;
      const owner = attached.find(q=>q.box[0]<x(p.box) && x(p.box)<q.box[2]) ??
        (!main.includes(p) && main.filter(q=>{
          const overlap = Math.min(p.box[2],q.box[2])-Math.max(p.box[0],q.box[0]);
          // Two large reactants sharing only an edge are beside one another,
          // even if the reaction arrow was sketched a little below them.
          return overlap > .25 || (overlap > -.4 && width(p.box)<2 && Math.abs(y(p.box)-row.level)>1);
        })
          .sort((a,b)=>Math.abs(x(a.box)-x(p.box))-Math.abs(x(b.box)-x(p.box)))[0]);
      if (!owner) return true;
      if (!row.extras.has(owner)) row.extras.set(owner,[]);
      row.extras.get(owner)!.push(p);
      return false;
    });
    row.parts.sort((a,b)=>x(a.box)-x(b.box));
  }
  return {rows,assigned};
}

// Measure again after structure cleanup, then place the original participants.
// Row spacing grows when its conditions or the next row's heading need room.
export function placeRows(m: Mol, rows: Row[]) {
  const drawn = measure(m), doc = m.style ?? QUICK_STYLE;
  const gap = gapFor(doc.captionSize,doc.bond);
  const atoms = m.atoms.slice(), arrows = m.arrows!.slice(), captions = m.captions?.slice();
  let ceiling = Infinity;
  for (const row of rows) {
    if (!row.parts.some(p=>p.atoms || p.caption !== undefined) && !row.extras.size) continue;
    const first = row.parts[0];
    const left = Math.min(first.box[0],...(row.extras.get(first) ?? []).map(e=>e.box[0]));
    let cursor = left, top = 0, bottom = 0;
    const placements: {p: Part; box: Box; cx: number; cy: number; span: number}[] = [];
    const boxOf = (p: Part) => p.atoms ? drawn.structure(p.atoms) : p.arrow ? p.box : drawn.text.get(p.caption!)!;
    function locate(p: Part,cx: number,cy: number,span = 0) {
      const box = boxOf(p);
      placements.push({p,box,cx,cy,span});
      top = Math.max(top,cy+height(box)/2);
      bottom = Math.min(bottom,cy-height(box)/2);
    }
    for (const p of row.parts) {
      const box = boxOf(p), extra = row.extras.get(p) ?? [];
      const labels = p.arrow ? (captions ?? []).filter(c=>c.on?.arrow===p.arrow!.id)
        .map(c=>drawn.text.get(c.id)).filter((b): b is Box => !!b) : [];
      const span = p.arrow ? Math.max(2*gap,...labels.map(b=>width(b)+gap),...extra.map(e=>width(boxOf(e))+gap)) : width(box);
      const column = Math.max(span,...extra.map(e=>width(boxOf(e))));
      const cx = cursor+column/2;
      locate(p,cx,0,span);
      for (const sign of [1,-1]) {
        let offset = p.arrow ? Math.max(.12,...labels.map(b=>sign*(b[sign>0?3:1]-y(box)))) : height(box)/2;
        for (const e of extra.filter(q=>sign*(y(q.box)-row.level)>0)
          .sort((a,b)=>sign*(y(a.box)-y(b.box)))) {
          const b = boxOf(e), h = height(b);
          const limit = (column-width(b))/2;
          const dx = p.arrow ? 0 : Math.max(-limit,Math.min(limit,x(e.box)-x(p.box)));
          offset += .38;
          locate(e,cx+dx,sign*(offset+h/2));
          offset += h;
        }
        top = Math.max(top,sign*offset);
        bottom = Math.min(bottom,sign*offset);
      }
      cursor += column+gap;
    }
    for (const p of row.notes.sort((a,b)=>Math.abs(y(a.box)-row.level)-Math.abs(y(b.box)-row.level))) {
      const above = y(p.box)>row.level;
      locate(p,left+width(p.box)/2,above ? top+.5+height(p.box)/2 : bottom-.5-height(p.box)/2);
    }
    const level = Math.min(row.level,ceiling-top);
    ceiling = level+bottom-1;
    for (const {p,box,cx,cy,span} of placements) {
      const dx = cx-x(box), dy = level+cy-y(box);
      if (p.atoms) for (const i of p.atoms) {
        const atom = atoms[i], [u,v,z] = atom.location;
        atoms[i] = { ...atom, location:[u+dx,v+dy,z] };
      }
      if (p.arrow) {
        const a = p.arrow, half = Math.sign(a.to[0]-a.from[0])*span/2;
        arrows[arrows.findIndex(b=>b.id===a.id)] = { ...a,from:[cx-half,level],to:[cx+half,level] };
      }
      if (p.caption !== undefined && captions) {
        const i = captions.findIndex(c=>c.id===p.caption), c = captions[i];
        captions[i] = { ...c,x:c.x+dx,y:c.y+dy };
      }
    }
  }
  return followStructure(m,{...m,atoms,arrows,captions});
}
