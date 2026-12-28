import test from "node:test";
import assert from "node:assert/strict";
import { executeEdit, type EditCommand } from "../src/commands";
import { reconcileEditor, anchorRef } from "../src/editorState";
import { decodeDrawing, drawingVersion, encodeDrawing, exchangeWarnings } from "../src/document";
import { drawingView, BOND_PX } from "../src/drawing";
import { markPosition, placePair, moveAtomMark } from "../src/marks";
import { fitStroke } from "../src/freehand";
import { reverseArrow } from "../src/chemistry";
import { arrowPath, headsOf, shapeInk, curvePath, type Mol } from "../src/octet/render";
import { distToPath } from "../src/octet/hit";
import { fragments, type P } from "../src/octet/edit";
import { handIn } from "../src/octet/cip";
import templates from "../templates/mechanisms.json";

const edit = (m: Mol, c: EditCommand) => executeEdit(m,c).mol;
const reopen = (m: Mol) => decodeDrawing(encodeDrawing(m,"ghostpen"),"ghostpen").mol;
const mark = (m: Mol, name: string) => markPosition(drawingView(m).molecule.electrons,0,name)!;
const identified = (m: Mol) => reconcileEditor(undefined,m);
const base = () => identified({ atoms: [{ label:"O", location:[0,0,0] }, { label:"C", location:[4,0,0] }], bonds:[] });
const near = (a: number,b: number,eps=1e-5) => assert.ok(Math.abs(a-b)<eps, a+" vs "+b);
function sketch() {
  let m = base();
  const atomId = m.atoms[0].gpId!;
  m = edit(m,{command:"electron.add",atomId,point:[0,1]});
  const dotId = m.atoms[0].gpDots![0].id;
  return edit(m,{command:"arrow.create",kind:"fishhook",from:{ anchor:{kind:"electron",atomId,dotId} },
    to:{anchor:{kind:"atom",atomId:m.atoms[1].gpId!}},
    path:{samples:[[.3,1.5],[1,2],[2,1],[3,-1],[3.5,-.8]],tolerance:.03}});
}

test("automatic pairs prefer up, avoid bonds and keep a manual angle",()=>{
  let m = placePair(base(),0);
  const [x,y] = mark(m,"pair0");
  near(x,0);
  assert.ok(y>0);
  m = placePair(m,0);
  near(mark(m,"pair0")[0],0);
  assert.notDeepEqual(mark(m,"pair0"), mark(m,"pair1"));
  const manual = moveAtomMark(m,{atom:0,mark:"pair0"},[-1,0],false);
  near(mark(reopen(manual),"pair0")[1],0);
  assert.ok(mark(manual,"pair0")[0]<0);
  const blocked = placePair({ atoms:[{label:"O",location:[0,0,0]},{label:"C",location:[0,1,0]}],
    bonds:[{type:1,atoms:[0,1]}] },0);
  assert.ok(Math.abs(mark(blocked,"pair0")[0])>.1);
});

test("independent dots do not mutate chemical attributes or steal bindings",()=>{
  let m = sketch();
  const a = m.atoms[0], atomId = a.gpId!, dotId = a.gpDots![0].id;
  assert.equal(a.radical,undefined);
  assert.equal(a.implicitHCount,undefined);
  assert.equal(drawingVersion(base()),2);
  assert.equal(drawingVersion(m),3);
  m = edit(m,{command:"electron.add",atomId});
  const other = m.atoms[0].gpDots![1].id;
  m = edit(m,{command:"electron.move",atomId,dotId,point:[-.7,.5]});
  near(m.arrows![0].from[0],-.7);
  near(m.arrows![0].curve!.points[0].at[1],.5);
  m = reopen(edit(m,{command:"electron.remove",atomId,dotId:other}));
  assert.deepEqual(anchorRef(m,m.arrows![0].fromOn),{kind:"electron",atomId,dotId});
  const removed = reopen(edit(m,{command:"electron.remove",atomId,dotId}));
  const replacement = edit(removed,{command:"electron.add",atomId,point:[-.7,.5]});
  assert.equal(replacement.arrows![0].fromOn,undefined);
  assert.deepEqual(replacement.arrows![0].fromMissing,{kind:"electron",atomId,dotId});
  const radical = identified({atoms:[{label:"C",location:[0,0,0],radical:1,charge:1}],bonds:[]});
  const r = reopen(edit(radical,{command:"electron.add",atomId:radical.atoms[0].gpId!}));
  assert.equal(r.atoms[0].radical,1);
  assert.equal(r.atoms[0].charge,1);
});

test("hand-drawn S, U, and doubled-back strokes stay within two screen pixels",()=>{
  for(const zoom of [.5,1,2,4]) for(const shape of [
    (t:number)=>[5*t,Math.sin(2*Math.PI*t)],
    (t:number)=>[Math.cos(t*Math.PI),-Math.sin(t*Math.PI)],
    (t:number)=>[Math.sin(3*Math.PI*t),t*4],
    (t:number)=>[Math.cos(5*t),Math.sin(5*t)]
  ]){
    const samples = Array.from({length:121},(_,i)=>shape(i/120) as P);
    const k = BOND_PX*zoom, curve = fitStroke(samples,1.6/k);
    assert.ok(curve.points.length < samples.length/2);
    const path = curvePath(curve,k);
    for (const [x,y] of samples) assert.ok(distToPath([x*k,-y*k],path)<=2);
  }
});

test("node edits, reversal, head switch, paste and stretching preserve path and anchors",()=>{
  let m = reopen(sketch());
  const original = m.arrows![0], arrowId = original.gpId!;
  m = edit(m,{command:"arrow.setHead",arrowId,kind:"curved"});
  assert.deepEqual(arrowPath(m.arrows![0],42),arrowPath(original,42));
  m = edit(m,{command:"arrow.editNode",arrowId,index:1,part:"split",t:.5});
  m = edit(m,{command:"arrow.editNode",arrowId,index:2,part:"at",point:[1,1.8]});
  m = edit(m,{command:"arrow.editNode",arrowId,index:2,part:"c2",point:[1.1,1.8]});
  assert.deepEqual(m.arrows![0].curve!.points[2].c2,[1.1,1.8]);
  m = edit(m,{command:"arrow.editNode",arrowId,index:2,part:"remove"});
  assert.deepEqual(m.arrows![0].fromOn,original.fromOn);
  assert.throws(()=>edit(m,{command:"arrow.editNode",arrowId,index:0,part:"remove"}));
  const reversed = reopen(reverseArrow(m,m.arrows![0]));
  assert.deepEqual(reversed.arrows![0].toOn,original.fromOn);
  assert.deepEqual(reversed.arrows![0].curve!.points[0].at,original.to);
  const moved = edit(m,{command:"selection.move",atomIds:[m.atoms[1].gpId!],arrowIds:[],bondIds:[],delta:[1,2]});
  const path = moved.arrows![0].curve!.points;
  assert.deepEqual(path[0].at,original.from);
  assert.deepEqual(path.at(-1)!.at,[5,2]);
  const copy = reopen(edit(m,{command:"template.insert",drawing:m,offset:[5,0]}));
  assert.notEqual(copy.atoms[0].gpDots![0].id,copy.atoms[2].gpDots![0].id);
  assert.deepEqual(copy.arrows![1].fromOn,{atom:2,pair:"dot-"+copy.atoms[2].gpDots![0].id});
  near(copy.arrows![1].curve!.points[1].at[0],5+m.arrows![0].curve!.points[1].at[0]);
});

for(const format of ["cdx","cdxml"] as const) test(format+" converter: independent oval, hand-drawn half-head, no invented radicals",()=>{
  const m=sketch();
  assert.ok(exchangeWarnings(m).length>=2);
  const result=decodeDrawing(encodeDrawing(m,format),format).mol;
  assert.equal(result.atoms[0].radical,undefined);
  assert.equal(result.shapes![0].kind,"oval");
  const ink = shapeInk(result.shapes![0],drawingView(result).style,42);
  assert.equal(ink.length,1);
  assert.ok(ink[0].length>20);
  const oh=placePair(identified({atoms:[{label:"O",location:[0,0,0]},{label:"C",location:[.866,.5,0]}],
    bonds:[{type:1,atoms:[0,1]}]}),0);
  near(mark(oh,"pair0")[0],0);
  const copy=decodeDrawing(encodeDrawing(oh,format),format).mol;
  near(copy.atoms[0].angles!.pair0,90,.1);
  assert.equal(oh.atoms[0].angles,undefined);
  const arrow=result.arrows![0];
  assert.equal(arrow.kind,"curve");
  assert.equal(arrow.curve!.points.length,m.arrows![0].curve!.points.length);
  assert.equal(arrow.fromOn,undefined);
  assert.equal(headsOf(arrow).end,"left");
});

test("ACS wedges match reference count and width in every orientation",()=>{
  for (const [x,y] of [[1,0],[0,1],[-1,0],[0,-1],[.6,.8]]) {
    for(const stereo of [1,6]){
      const {polygons}=drawingView({atoms:[{label:"C",location:[0,0,0]},{label:"C",location:[x,y,0]}],
        bonds:[{type:1,atoms:[0,1],stereo}]}).molecule;
      assert.equal(polygons.length,stereo===1?1:6);
      const widths=polygons.map(p=>p.map(([u,v])=>u*y+v*x)).map(w=>Math.max(...w)-Math.min(...w));
      if(stereo===1) near(widths[0]/42,.2083,.005);
      else assert.ok(widths.every((w,i)=>!i||w>widths[i-1]));
    }
  }
});

function clean(m:Mol,indices=m.atoms.map((_,i)=>i)) {
  return edit(m,{command:"structure.clean",atomIds:indices.map(i=>m.atoms[i].gpId!)});
}
function distorted(points:P[],edges:number[][]):Mol {
  return identified({atoms:points.map(([x,y],i)=>({label:"C", location:[x+.09*Math.sin(i),y+.12*Math.cos(2*i),0]})),
    bonds:edges.map(([a,b,type=1,stereo])=>({type,atoms:[a,b],stereo}))});
}
function regular(m: Mol){
  const result=clean(m);
  const sum = (m:Mol,k:number) => m.atoms.reduce((s,a)=>s+a.location[k],0);
  for(const k of [0,1]) near(sum(m,k),sum(result,k));
  assert.deepEqual(result.bonds,m.bonds);
  result.atoms.forEach((a,i)=>assert.deepEqual({...a,location:m.atoms[i].location},m.atoms[i]));
  for (const group of fragments(m,false)) {
    const distance = (mol: Mol, i: number, j: number) => {
      const [x,y] = mol.atoms[i].location, [a,b] = mol.atoms[j].location;
      return Math.hypot(x-a,y-b);
    };
    // These examples used to be forced to unit length. Check the spread of
    // the actual sketch independently, using all pairwise distances.
    const spread = (mol: Mol) => Math.sqrt(group.flatMap(i => group.map(j => distance(mol,i,j)**2))
      .reduce((sum,d) => sum+d,0));
    near(spread(result)/spread(m),1,.03);
    const lengths = result.bonds.filter(b=>group.includes(b.atoms[0]))
      .map(({atoms:[i,j]})=>distance(result,i,j));
    const target = lengths.reduce((s,d)=>s+d,0)/lengths.length;
    for(const d of lengths) near(d/target,1,.03);
  }
  return result;
}

test("extended chains keep their own size, direction and center, with alternating 120° bends",()=>{
  const points:P[] = [[0,0],[1,.01],[2.3,.02],[3,-.09],[4,0],[5,.01]];
  for (const [angle,scale] of [[0,1],[.54,2.2],[-Math.PI/2,.65],[2.8,1.5]]) {
    const c = scale*Math.cos(angle), s = scale*Math.sin(angle);
    const m = identified({atoms:points.map(([x,y])=>({label:"C",location:[18+c*x-s*y,-7+s*x+c*y,0]})),
      bonds:[[2,1],[4,5],[1,0],[3,4],[2,3]].map(([i,j])=>({atoms:[i,j],type:1}))});
    const out = clean(m), again = clean(out);
    const p = out.atoms.map(a=>a.location);
    for(const k of [0,1]){
      const a = m.atoms.map(atom=>atom.location[k]);
      near(p[5][k]-p[0][k],a[5]-a[0]);
      near(p.reduce((t,v)=>t+v[k],0),a.reduce((t,v)=>t+v,0));
      p.forEach((v,i)=>near(v[k],again.atoms[i].location[k]));
    }
    let last = 0;
    for(let i=1;i<5;i++) {
      const [x,y]=p[i], a=p[i-1][0]-x, b=p[i-1][1]-y, u=p[i+1][0]-x, v=p[i+1][1]-y;
      const length = Math.hypot(a,b);
      near(Math.hypot(u,v),length);
      near((a*u+b*v)/(length*length),-.5);
      const turn = Math.sign(a*v-b*u);
      if(last) assert.equal(turn,-last);
      last=turn;
    }
  }
});

test("an extended chain uses its terminals even when a skewed interior atom is farther away",()=>{
  const points:P[] = [[0,0],[.1,1],[4,1],[8,1],[8.01,0]];
  const m = identified({atoms:points.map(([x,y])=>({label:"C",location:[x,y,0]})),
    bonds:points.slice(1).map((_,i)=>({atoms:[i,i+1],type:1}))});
  const p = clean(m).atoms.map(a=>a.location);
  near(p[4][0]-p[0][0],8.01);
  near(p[4][1]-p[0][1],0);
});

test("cleanup keeps a tilted ring's axis and size beside a differently sized fragment",()=>{
  const points:P[] = [[-3,-1],[-.7,-2.8],[1.9,-1.5],[3.2,1.1],[.7,2.5],[-2,1.6]];
  const m = identified({atoms:[...points,[12,3],[12.4,3.6]].map(([x,y])=>({label:"C",location:[x,y,0]})),
    bonds:[...points.map((_,i)=>[i,(i+1)%6]),[6,7]].map(([i,j])=>({atoms:[i,j],type:1}))});
  const out = regular(m);
  const p = out.atoms.map(a=>a.location);
  near(Math.atan2(p[3][1]-p[0][1],p[3][0]-p[0][0]),Math.atan2(2.1,6.2));
  for(const k of [0,1]){
    near(p[6][k],m.atoms[6].location[k]);
    near(p[7][k],m.atoms[7].location[k]);
  }
  const again = clean(out);
  p.forEach((v,i)=>{for(const k of [0,1]) near(v[k],again.atoms[i].location[k]);});
});

test("clean up a zigzag, triple, aromatic ring, cyclohexane and fused rings",()=>{
  const chain=distorted([[0,0],[.9,.5],[1.8,0],[2.6,.5]],[[0,1],[1,2],[2,3]]);
  const result=regular(chain);
  const [[x,y],[u,v],[a,b]]=result.atoms.map(a=>a.location);
  near((x-u)*(a-u)+(y-v)*(b-v),-.5,.01);
  regular(distorted([[0,0],[1,0],[2,0],[3,0]],[[0,1],[1,2,3],[2,3]]));
  const ring=Array.from({length:6},(_,i)=>[Math.cos(i*Math.PI/3),Math.sin(i*Math.PI/3)] as P);
  for(const aromatic of [true,false]) {
    const edges=ring.map((_,i)=>[i,(i+1)%6,aromatic && i%2 ? 2 : 1]);
    regular(distorted(ring,edges));
    const h=Math.sqrt(3)/2;
    regular(distorted([...ring,[.5,3*h],[-.5,3*h],[-1,2*h],[1,2*h]],
      [...edges,[1,9],[9,6,2],[6,7],[7,8,2],[8,2]]));
  }
});

test("cleanup is selection-scoped, checks stereo, and rejects unsafe edits atomically",()=>{
  const m=distorted([[0,0],[1,.5],[1,-.5],[-1,.5],[-1,-.5]],[[0,1,1,1],[0,2,1,6],[0,3],[0,4]]);
  m.atoms[1].label="Br"; m.atoms[2].label="F"; m.atoms[3].label="Cl"; m.atoms[4].isotope=13;
  const before=handIn(m,0,[1,2,3,4]);
  assert.ok(before);
  const cleanM=regular(m);
  assert.equal(handIn(cleanM,0,[1,2,3,4]),before);
  const two=edit(m,{command:"template.insert",drawing:m,offset:[6,0]});
  assert.throws(()=>clean(two,[]));
  assert.throws(()=>clean(two,[0,1]));
  const one=clean(two,[0,1,2,3,4]);
  assert.deepEqual(one.atoms.slice(5),two.atoms.slice(5));
  regular(two);
  const projected=structuredClone(m);
  projected.atoms[0].location[2]=1;
  assert.throws(()=>clean(projected));
  const ambiguous=distorted([[0,0],[1,0],[2,0],[3,0]],[[0,1],[1,2,2],[2,3]]);
  ambiguous.atoms.forEach(a=>a.location[1]=0);
  const snapshot=structuredClone(ambiguous);
  assert.throws(()=>clean(ambiguous),/立体化学/);
  assert.deepEqual(ambiguous,snapshot);
});

test("Darzens, SN2 cleanup keeps template slots, electronic anchors and unselected steps",()=>{
  for(const id of ["darzens","sn2"]){
    const template=templates.find(x=>x.id===id)!;
    const m=decodeDrawing(new TextEncoder().encode(JSON.stringify(template.document)),"ghostpen").mol;
    const groups=fragments(m,false).filter(g=>g.length>=3);
    assert.ok(groups.length>=2);
    for(const group of groups){
      const out=clean(m,group);
      assert.deepEqual(out.atoms.map(a=>a.gpSlot),m.atoms.map(a=>a.gpSlot));
      assert.deepEqual(out.atoms.filter((_,i)=>!group.includes(i)),m.atoms.filter((_,i)=>!group.includes(i)));
      assert.deepEqual(out.captions,m.captions);
      assert.deepEqual(out.arrows!.map(a=>[a.fromOn,a.toOn]),m.arrows!.map(a=>[a.fromOn,a.toOn]));
      assert.ok(out.arrows!.every(a=>!a.fromMissing&&!a.toMissing));
    }
  }
});

test("automatic dots follow a newly occupied sector without changing the hydrogen model",()=>{
  let m=base();
  const atomId=m.atoms[0].gpId!;
  m=edit(m,{command:"electron.add",atomId});
  const dotId=m.atoms[0].gpDots![0].id;
  m=edit(m,{command:"arrow.create",kind:"fishhook",from:{anchor:{kind:"electron",atomId,dotId}},to:{point:[3,2]}});
  const arrowId=m.arrows![0].gpId!;
  m=edit(m,{command:"arrow.setPath",arrowId,samples:[[0,2],[1,2],[2,1]],tolerance:.025});
  const blocked=reconcileEditor(m,{...m,atoms:[m.atoms[0],{...m.atoms[1],location:[0,1,0]}],bonds:[{atoms:[0,1],type:1}]});
  const at=mark(blocked,"dot-"+dotId);
  assert.notDeepEqual(at,m.arrows![0].from);
  assert.deepEqual(blocked.arrows![0].curve!.points[0].at,at);
  const moved=edit(blocked,{command:"selection.move",atomIds:[atomId,blocked.atoms[1].gpId!],arrowIds:[],bondIds:[],delta:[2,-1]});
  assert.deepEqual(moved.arrows![0].curve!.points.at(-1)!.at,[3,2]);
  near(moved.arrows![0].from[0],at[0]+2);
  near(moved.arrows![0].from[1],at[1]-1);
});

test("preserve both alkene configurations and inward/outward stereo despite a tilted chain",()=>{
  for(const sign of [-1,1]){
    const alkene=distorted([[-.5,.8],[0,0],[1,.1],[1.55,.9*sign]],[[0,1],[1,2,2],[2,3]]);
    const out=regular(alkene);
    const [[x,y],[a,b],[c,d],[u,v]]=out.atoms.map(o=>o.location);
    const side=(p:number,q:number)=>(c-a)*(q-b)-(d-b)*(p-a);
    assert.equal(Math.sign(side(x,y)*side(u,v)),sign);
  }
});

test("a shaky S stroke loses jitter but keeps both lobes, exact endpoints and arrowhead",()=>{
  for(const kind of ["curved","fishhook","double"] as const) {
    const samples:P[] = Array.from({length:119},(_,k)=>[(k+1)/42,(30*Math.sin((k+1)*Math.PI/60)+2*Math.sin((k+1)*Math.PI/3))/42]);
    const a = edit(base(),{command:"arrow.create",kind,from:{point:[0,0]},to:{point:[120/42,0]},path:{samples,tolerance:1.6/42}}).arrows![0];
    assert.equal(a.kind,kind);
    assert.ok(a.curve!.points.length < 20, String(a.curve!.points.length));
    assert.deepEqual(a.curve!.points[0].at,a.from);
    assert.deepEqual(a.curve!.points.at(-1)!.at,a.to);
    const ys = curvePath(a.curve!,42).map(p=>p[1]);
    assert.ok(Math.max(...ys)>26 && Math.min(...ys)<-26);
  }
});

test("new hand strokes retain a U-turn and a long return at every working zoom",()=>{
  for(const zoom of [.58,1,2]) {
    const k=42*zoom;
    const samples:P[]=Array.from({length:161},(_,i)=>{
      const t=i*Math.PI/160;
      return [2*Math.cos(t),-4*Math.sin(t)+Math.sin(i*1.6)/k];
    });
    const a=edit(base(),{command:"arrow.create",kind:"double",from:{point:samples[0]},to:{point:samples.at(-1)!},
      path:{samples:samples.slice(1,-1),tolerance:1.6/k}}).arrows![0];
    const trace=curvePath(a.curve!,k);
    for(const [x,y] of samples) assert.ok(distToPath([x*k,-y*k],trace)<3.5);
    assert.deepEqual(a.from,samples[0]);
    assert.deepEqual(a.to,samples.at(-1));
  }
});
