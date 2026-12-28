import test from "node:test";
import assert from "node:assert/strict";
import { executeEdit } from "../src/commands";
import { reconcileEditor } from "../src/editorState";
import { decodeDrawing, encodeDrawing } from "../src/document";
import { fitStroke } from "../src/freehand";
import { drawingView } from "../src/drawing";
import { fragments, pos, type P } from "../src/octet/edit";
import { type Mol, straightArrow } from "../src/octet/render";
import templates from "../templates/mechanisms.json";

const clean = (m: Mol) => executeEdit(m,{command:"scheme.clean"}).mol;
const reopen = (m: Mol) => decodeDrawing(encodeDrawing(m,"ghostpen"),"ghostpen").mol;
const seed = (id: string) => decodeDrawing(new TextEncoder().encode(JSON.stringify(templates.find(t=>t.id===id)!.document)), "ghostpen").mol;
const near = (a: number,b: number,eps=1e-6) => assert.ok(Math.abs(a-b)<eps,a+" vs "+b);

test("only selected old pen paths are smoothed, once even after a save",()=>{
  const samples:P[]=Array.from({length:121},(_,i)=>[i/42,(30*Math.sin(i*Math.PI/60)+2*Math.sin(i*Math.PI/3))/42]);
  const m=reconcileEditor(undefined,{atoms:[],bonds:[],arrows:[1,2].map(id=>({
    id,kind:"fishhook",from:samples[0],to:samples.at(-1)!,curve:fitStroke(samples,1.6/42)
  }))});
  const a=executeEdit(m,{command:"scheme.clean",selection:{atomIds:[],arrowIds:[m.arrows![0].gpId!]}}).mol;
  assert.ok(a.arrows![0].curve!.points.length<20);
  assert.deepEqual(a.arrows![1],m.arrows![1]);
  const b=reopen(a);
  assert.deepEqual(clean(b).arrows![0].curve,b.arrows![0].curve);
});

test("horizontal standard chains rotate an attached stroke and preserve other selections",()=>{
  const m=reconcileEditor(undefined,{
    atoms:[0,1,2,3,4,5].map(i=>({label:"C",location:[0,2*i,0]})),
    bonds:[0,1,2,4].map(i=>({type:1,atoms:[i,i+1]})),
    arrows:[{id:1,kind:"curved",fromOn:{atom:0},toOn:{atom:3},from:[0,0],to:[0,6],
      curve:fitStroke([[0,0],[-1,3],[0,6]],.02),gpSmooth:true}]
  });
  const n=executeEdit(m,{command:"scheme.clean",selection:{atomIds:m.atoms.slice(0,4).map(a=>a.gpId!),arrowIds:[]}}).mol;
  near(pos(n,0)[1],pos(n,2)[1]);
  near(Math.abs(pos(n,0)[0]-pos(n,2)[0]),Math.sqrt(3));
  near(Math.abs(pos(n,0)[1]-pos(n,1)[1]),.5);
  assert.deepEqual(n.atoms.slice(4),m.atoms.slice(4));
  assert.deepEqual(n.bonds,m.bonds);
  const a=n.arrows![0];
  assert.deepEqual(a.fromOn,{atom:0});
  assert.deepEqual(a.curve!.points.at(-1)!.at,a.to);
  assert.ok(Math.abs(a.curve!.points[1].at[1]-3)>.35);
  const again=clean(clean(m));
  clean(m).atoms.forEach((a,i)=>a.location.forEach((x,k)=>near(x,again.atoms[i].location[k])));
});

test("each template row aligns to its own arrows without new plus signs or lost chemistry",()=>{
  for(const {id} of templates) {
    const m=seed(id), n=clean(m);
    assert.deepEqual(n.bonds,m.bonds);
    assert.deepEqual(n.atoms.map(({location,...a})=>a),m.atoms.map(({location,...a})=>a));
    assert.deepEqual(n.captions?.map(c=>[c.id,c.text,c.on]),m.captions?.map(c=>[c.id,c.text,c.on]));
    assert.deepEqual(n.arrows?.map(a=>[a.id,a.kind,a.fromOn,a.toOn]),m.arrows?.map(a=>[a.id,a.kind,a.fromOn,a.toOn]));
    const rows = {aldol:[0,10,26,44,54],darzens:[0,19,41],sn1:[0,10,20],sn2:[0,6]}[id]!;
    const straight=n.arrows!.filter(straightArrow);
    const view=drawingView(n).molecule;
    rows.forEach((i,k)=>{
      const group=fragments(n,false).find(g=>g.includes(i))!;
      const boxes=group.map(j=>view.ink[j]);
      const center=-(Math.min(...boxes.map(b=>b[1]))+Math.max(...boxes.map(b=>b[3])))/84;
      near(center,straight[Math.min(k,straight.length-1)].from[1],.01);
    });
    const again=clean(n);
    n.atoms.forEach((a,i)=>a.location.forEach((v,j)=>near(v,again.atoms[i].location[j],.005)));
    const native=reopen(n);
    assert.equal(native.atoms.length,n.atoms.length);
    for(const format of ["cdx","cdxml"] as const) {
      const imported=decodeDrawing(encodeDrawing(n,format),format).mol;
      assert.equal(imported.atoms.length,n.atoms.length);
      assert.equal(imported.bonds.length,n.bonds.length);
    }
  }
});

test("a carbonyl branch does not tilt a four-carbon backbone",()=>{
  const m=reconcileEditor(undefined,{atoms:[[0,0],[.8,.6],[1.7,.1],[2.6,.6],[.8,1.6]].map(([u,v],i)=>({
    label:i===4?"O":"C",location:[-v,u,0]
  })),bonds:[0,1,2,3].map(i=>({type:i===3?2:1,atoms:[i===3?1:i,i+1]}))});
  const n=clean(m);
  near(pos(n,0)[1],pos(n,2)[1],.005);
  near(pos(n,1)[0],pos(n,4)[0],.005);
  near(Math.abs(pos(n,1)[1]-pos(n,4)[1]),1,.005);
});

test("disconnected notes and an ambiguous structure between reaction rows stay put",()=>{
  const m=reconcileEditor(undefined,{
    atoms:[[0,0],[1,0],[5,0],[6,0],[0,-6],[1,-6],[5,-6],[6,-6],[0,-2],[0,-4]]
      .map(([x,y])=>({label:"C",location:[x,y,0]})),
    bonds:[0,2,4,6,8].map(i=>({type:1,atoms:[i,i+1]})),
    captions:[{id:3,x:3,y:30,text:"Unrelated"}],
    arrows:[0,-6].map((y,i)=>({id:i+1,kind:"reaction",from:[2,y],to:[4,y]}))
  });
  const out=executeEdit(m,{command:"scheme.clean"});
  assert.ok(out.warnings.length);
  assert.deepEqual(out.mol.captions,m.captions);
  assert.deepEqual(out.mol.atoms.slice(8),m.atoms.slice(8));
});

test("a horizontal multi-step scheme keeps reaction direction, detached conditions and cross-fragment anchors",()=>{
  const points:P[]=[[0,0],[1.4,0],[6,-1],[6,1],[12,0],[13.8,.12],[.5,2]];
  const m=reconcileEditor(undefined,{
    atoms:points.map(([x,y],i)=>({label:i===6?"O":"C",location:[x,y,0]})),
    bonds:[0,2,4].map(i=>({type:1,atoms:[i,i+1]})),
    arrows:[
      {id:1,kind:"reaction",from:[2,0],to:[5,.3]},
      {id:2,kind:"equilibrium",from:[10,-.2],to:[7,-.4]},
      {id:3,kind:"fishhook",from:points[6],to:points[0],fromOn:{atom:6},toOn:{atom:0},
        curve:fitStroke([points[6],[-.4,1],points[0]],.04)}
    ],
    captions:[{id:4,text:"cold",x:3,y:1,align:"centre"},{id:5,text:"a very long condition",x:8,y:1,on:{arrow:2,side:"below"}}]
  });
  const n=clean(m), [a,b,c]=n.arrows!;
  near(a.from[1],b.to[1]);
  near(b.from[1],b.to[1]);
  assert.ok(b.from[0]-b.to[0]>4);
  assert.ok(pos(n,6)[1]>a.from[1]);
  near(n.captions![0].x,(a.from[0]+a.to[0])/2);
  assert.deepEqual(c.fromOn,{atom:6});
  assert.deepEqual(c.toOn,{atom:0});
  assert.deepEqual(c.curve!.points[0].at,c.from);
  assert.deepEqual(c.curve!.points.at(-1)!.at,c.to);
  const again=clean(n);
  n.atoms.forEach((a,i)=>a.location.forEach((v,j)=>near(v,again.atoms[i].location[j],.005)));
  near(n.captions![0].x,again.captions![0].x);
});

test("slightly offset reaction arrows do not stack adjacent reactants on top of each other",()=>{
  const m=seed("darzens");
  const n=clean({...m,arrows:m.arrows!.map(a=>a.id!==13?a:{...a,from:[a.from[0],a.from[1]-.45],to:[a.to[0],a.to[1]-.4]})});
  const {molecule:d}=drawingView(n);
  const bounds=(i:number)=>fragments(n,false).find(g=>g.includes(i))!.map(j=>d.ink[j]);
  assert.ok(Math.min(...bounds(26).map(b=>b[0]))>Math.max(...bounds(19).map(b=>b[2])));
  assert.ok(pos(n,8)[0]>pos(n,0)[0]);
});

test("tilted benzene stabilizes at unit bond lengths without reflecting",()=>{
  const atoms=Array.from({length:6},(_,i)=>{
    const a=i*Math.PI/3+.3;
    return {label:"C",location:[2*Math.cos(a),2*Math.sin(a),0] as [number,number,number]};
  });
  const m=reconcileEditor(undefined,{atoms,bonds:atoms.map((_,i)=>({type:i%2?2:1,atoms:[i,(i+1)%6]}))});
  const n=clean(m);
  for (const {atoms:[a,b]} of n.bonds) {
    const [x,y]=pos(n,a),[u,v]=pos(n,b);
    near(Math.hypot(u-x,v-y),1,.001);
  }
  near(pos(n,0)[1],pos(n,3)[1]);
  const twice=clean(n);
  n.atoms.forEach((a,i)=>a.location.forEach((v,j)=>near(v,twice.atoms[i].location[j],.001)));
});

test("repeating Clean Up on an already clean diagram does not add a phantom undo step",()=>{
  const once=clean(seed("darzens"));
  assert.equal(clean(once)===once,true);
});

test("SN2 seed leaves separate room for the nucleophile, wedge labels and reaction condition", () => {
  const m = seed("sn2");
  const { molecule, captions } = drawingView(m);
  const condition = captions.find(c => c.lines[0].text === "背面进攻")!.box;
  const [r2, lg, nu, r2product] = [2, 4, 5, 8].map(i => molecule.ink[i]);
  assert.ok(nu[2] + 8 < r2[0]);
  assert.ok(lg[2] + 8 < condition[0]);
  assert.ok(condition[2] + 8 < r2product[0]);
});
