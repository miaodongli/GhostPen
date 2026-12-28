import test from "node:test";
import assert from "node:assert/strict";
import { routeArrow, refreshRoutes, routeWarnings } from "../src/arrowRoute";
import { reconcileEditor } from "../src/editorState";
import { executeEdit } from "../src/commands";
import { encodeDrawing, decodeDrawing } from "../src/document";
import { reverseArrow } from "../src/chemistry";
import { drawingView, fromPixels, BOND_PX } from "../src/drawing";
import type { Mol, Arrow } from "../src/octet/render";

function oxygen(kind: Arrow["kind"] = "curved") {
  return reconcileEditor(undefined, {
    atoms: [{label:"C", location:[0,-1,0]}, {label:"O", size:6, location:[0,0,0]}],
    bonds:[{type:2, atoms:[0,1]}],
    arrows:[{id:1,gpId:"e",kind,from:[0,-.5],to:[0,0],fromOn:{bond:[0,1]},toOn:{atom:1}}],
  });
}
const a = (m: Mol) => m.arrows![0];
const resized = (m: Mol, size: number) => refreshRoutes({...m, atoms:m.atoms.map((atom,i)=>i ? {...atom,size} : atom)});
const reopen = (m: Mol) => decodeDrawing(encodeDrawing(m,"ghostpen"),"ghostpen").mol;
const near = (x:number,y:number) => assert.ok(Math.abs(x-y)<1e-6, x+" vs "+y);

test("route rests just outside the O and starts on the chosen side of its double bond", () => {
  for (const kind of ["curved","fishhook","double"] as const) {
    const old = oxygen(kind);
    const m = routeArrow(old,"e",{side:"right",curvature:-.4});
    assert.equal(a(m).kind,kind);
    assert.equal(a(m).bend,-.4);
    assert.ok(a(m).to[0] > drawingView(m).molecule.label[1]![2] / BOND_PX);
    near(a(m).to[1],0);
    assert.ok(a(m).from[0] > 0);
    near(a(m).from[1],-.5);
    assert.deepEqual(a(m).fromOn, a(old).fromOn);
    assert.deepEqual(a(m).toOn, a(old).toOn);
    assert.deepEqual(a(old).to,[0,0]);
    assert.equal(refreshRoutes(m),m);
  }
});

test("manual direction persists after reopen and repeated type changes without creeping", () => {
  const m = routeArrow(oxygen(),"e",{side:"right"});
  const manual = executeEdit(m,{command:"arrow.setAnchor", arrowId:"e", end:"to", autoClearance:true,
    target:{anchor:{kind:"atom",atomId:m.atoms[1].gpId!},point:[.08,.08]}}).mol;
  const small = a(manual).to;
  near(small[0],small[1]);
  assert.ok(small[0]>.08);
  let next = reopen(manual);
  for(let i=0;i<4;i++){
    const bigger = resized(next,8);
    assert.ok(a(bigger).to[0]>small[0]);
    near(...a(bigger).to);
    next = resized(reopen(bigger),6);
    near(a(next).to[0],small[0]);
    assert.deepEqual(a(next).toOn,{atom:1});
    assert.deepEqual(a(next).from,a(manual).from);
  }
});

test("explicit coordinate overrides release only that end, undo state is immutable, legacy drawings stay unchanged", () => {
  const legacy = oxygen();
  assert.deepEqual(a(reopen(legacy)).to,[0,0]);
  const m = routeArrow(legacy,"e",{side:"above"});
  const pinned = executeEdit(m,{command:"arrow.setAnchor", arrowId:"e", end:"to",
    target:{anchor:{kind:"atom",atomId:m.atoms[1].gpId!},point:[.3,0]}}).mol;
  assert.deepEqual(a(resized(reopen(pinned),8)).to,[.3,0]);
  assert.equal(a(pinned).gpRoute?.from,"auto");
  assert.equal(a(m).gpRoute?.to,"auto");
  assert.deepEqual(a(reverseArrow(pinned,a(pinned))).gpRoute,{to:"auto"});
});

test("route follows a moving molecule without stealing a lone pair",()=>{
  let m = oxygen();
  m.atoms[0]={...m.atoms[0],label:"O",pairs:1};
  a(m).fromOn={atom:0,pair:"pair0"};
  m=routeArrow(reconcileEditor(undefined,m),"e",{approach:135,clearance:.08});
  assert.deepEqual(a(m).from,fromPixels(drawingView(m).molecule.electrons.find(x=>x.key==="pair0")!.at));
  const moved = executeEdit(m,{command:"selection.move",atomIds:m.atoms.map(x=>x.gpId!),bondIds:[],arrowIds:[],delta:[3,-2]}).mol;
  near(a(moved).to[0],a(m).to[0]+3);
  near(a(moved).to[1],a(m).to[1]-2);
  assert.deepEqual(a(moved).fromOn,a(m).fromOn);
});

test("bad routes and malformed persisted clearances are rejected",()=>{
  for(const invalid of [{side:"west"},{clearance:-1},{curvature:42},{approach:NaN},{typo:true},null]) {
    assert.throws(()=>routeArrow(oxygen(),"e",invalid as any));
  }
  assert.throws(()=>routeArrow(oxygen("reaction"),"e",{}));
  const doc=JSON.parse(new TextDecoder().decode(encodeDrawing(oxygen(),"ghostpen")));
  doc.editor.arrows[0].route={to:{bad:true}};
  assert.throws(()=>decodeDrawing(new TextEncoder().encode(JSON.stringify(doc)),"ghostpen"));
});

test("a blocked approach is reported without switching the intended side or atom",()=>{
  const m=routeArrow(oxygen(),"e",{side:"right",curvature:-.4});
  assert.deepEqual(routeWarnings(m),[]);
  const [x,y]=a(m).to;
  const crowded=reconcileEditor(m,{...m,atoms:[...m.atoms,{label:"Cl",location:[x,y,0]}]});
  assert.deepEqual(a(crowded).to,[x,y]);
  assert.equal(routeWarnings(crowded)[0].ids[1],crowded.atoms[2].gpId);
  const onBond=routeArrow(oxygen(),"e",{side:"below"});
  assert.ok(routeWarnings(onBond).some(i=>i.ids.includes(onBond.bonds[0].gpId!)));
});

test("arbitrary manual direction survives rounding in Octet, cloned and moved with the structure",()=>{
  let m=routeArrow(oxygen(),"e",{approach:37,curvature:-.3});
  const [x,y]=a(m).to;
  for(let i=0;i<4;i++) m=reopen(resized(reopen(resized(m,8)),6));
  near(a(m).to[0],x);
  near(a(m).to[1],y);
  const moved=executeEdit(m,{command:"selection.move",atomIds:m.atoms.map(t=>t.gpId!),bondIds:[],arrowIds:[],delta:[-4,5]}).mol;
  near(a(moved).to[0],x-4);
  near(a(moved).to[1],y+5);
});

test("desktop snapped ends remember a side, free ends and the old coordinate API stay exact",()=>{
  const m = oxygen();
  const draw = (autoClearance:boolean) => executeEdit(m, {
    command:"arrow.create", kind:"curved", autoClearance,
    from:{point:[2,-1]}, to:{point:[.08,.04],anchor:{kind:"atom", atomId:m.atoms[1].gpId!}},
    path:{samples:[[1.8,-.3],[1.1,.5],[.6,.6]],tolerance:.01},
  }).mol;
  const placed=draw(true), tip=placed.arrows![1];
  assert.ok(tip.to[0]>.08);
  near(tip.to[0],2*tip.to[1]);
  assert.deepEqual(tip.from,[2,-1]);
  assert.deepEqual(tip.gpRoute,{to:"auto"});
  const fresh=reopen(resized(placed,10)).arrows![1];
  assert.ok(fresh.to[0]>tip.to[0]);
  assert.deepEqual(fresh.curve!.points.at(-1)!.at,fresh.to);
  assert.deepEqual(draw(false).arrows![1].to,[.08,.04]);
});
