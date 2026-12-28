import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../src/cli";
import { decode, inspect } from "../src/cli/query";
import { encodeDrawing, decodeDrawing } from "../src/document";
import { drawingView, fromPixels } from "../src/drawing";
import { reconcileEditor } from "../src/editorState";
import { exchange } from "../src/cli/exchange";
import { eraseAtomMark, placePair } from "../src/marks";
import { type Mol } from "../src/octet/render";

const ops = [
  {op:"atom.add", label:"O", charge:-1, as:"base", pairs:3, angles:{pair0:90,pair1:280,pair2:0}, point:[0,0]},
  {op:"atom.add", label:"C", as:"c", point:[2,0]},
  {op:"arrow.create", kind:"curved", from:{atom:"base",pair:"pair2"}, to:{atom:"c"}},
];
const batch = (items:object[]) => run({cmd:"new", version:"test", args:[],flags:{ops:"-",out:"a.ghostpen"},batch:{version:1,ops:items}});
async function make(items = ops as object[]) {
  const result=await batch(items);
  assert.ok(result.file, JSON.stringify(result.report));
  return decodeDrawing(decode(result.file),"ghostpen").mol;
}
function pairs(m:Mol) {
  return drawingView(m).molecule.electrons.filter(e=>e.key?.startsWith("pair"));
}
test("CLI keeps a nonconsecutive source and hides unused lone pairs without losing IDs",async()=>{
  const m=await make();
  assert.equal(m.gpPairMode,"reaction");
  assert.equal(m.atoms[0].pairs,3);
  assert.deepEqual(pairs(m).map(e=>e.key),["pair2"]);
  assert.deepEqual(m.arrows![0].fromOn,{atom:0,pair:"pair2"});
  assert.deepEqual(m.arrows![0].from,fromPixels(pairs(m)[0].at));
  assert.deepEqual(inspect(m,{}).atoms[0].visiblePairs,["pair2"]);
  assert.equal(pairs({...m,arrows:[]}).length,0);
  assert.equal(pairs({...m,gpPairMode:undefined}).length,3);
  const a=m.arrows![0];
  assert.equal(pairs({...m,arrows:[a,{...a,id:20}]}).length,1);
  const erased=eraseAtomMark(m,{atom:0,mark:"pair0"});
  assert.deepEqual(erased.arrows![0].fromOn,{atom:0,pair:"pair1"});
  assert.equal(erased.atoms[0].gpPairs!.pair1,m.atoms[0].gpPairs!.pair2);
});
test("styles change presentation only and support a second independent source",async()=>{
  const m=await make([...ops,{op:"arrow.create",kind:"curved",from:{atom:"base",pair:"pair0"},to:[0,2]}]);
  assert.deepEqual(pairs(m).map(e=>e.key),["pair0","pair2"]);
  const tiny=await make([...ops,{op:"style.set",pairMode:"minimal"}]);
  assert.equal(pairs(tiny).length,0);
  assert.equal(tiny.atoms[0].charge,-1);
  assert.deepEqual(tiny.arrows![0].fromOn,{atom:0,pair:"pair2"});
  const full=await make([...ops,{op:"style.set",pairMode:"lewis"},{op:"atom.add",label:"O",point:[4,0]}]);
  assert.equal(pairs(full).length,5);
  assert.equal(full.atoms[2].pairs??0,0);
  assert.equal((await batch([...ops,{op:"style.set",pairMode:"typo"}])).report.ok,false);
  assert.equal((await batch([...ops,{op:"style.set",pairMode:"minimal",atoms:["base"]}])).report.ok,false);
});
test("native visibility survives exchange projection, CDX and CDXML remap the chosen pair",async()=>{
  const m=await make(), native=encodeDrawing(m,"ghostpen");
  for(const fmt of ["cdxml","cdx"] as const){
    const r=decodeDrawing(encodeDrawing(m,fmt),fmt).mol;
    assert.equal(r.atoms[0].pairs,1);
    assert.deepEqual(r.arrows![0].fromOn,{atom:0,pair:"pair0"});
  }
  assert.deepEqual(encodeDrawing(m,"ghostpen"),native);
  const record=JSON.parse(new TextDecoder().decode(native)); record.editor.pairMode="hidden";
  assert.throws(()=>decodeDrawing(new TextEncoder().encode(JSON.stringify(record)),"ghostpen"));
});
test("radical, singlet and individual electron marks never disappear in minimal view",()=>{
  const m=reconcileEditor(undefined,{atoms:[{label:"C",radical:3,location:[0,0,0]},
    {label:"O",radical:1,pairs:1,location:[2,0,0],gpDots:[{id:"test"}]}],bonds:[],gpPairMode:"minimal"});
  const keys=drawingView(m).molecule.electrons.map(e=>e.key);
  assert.deepEqual(keys,["pair0","radical0","dot-test"]);
});

test("manual additions stay visible without revealing unrelated pairs, even after reopening", async () => {
  const m = await make([...ops, {op:"atom.add",label:"O",point:[5,0]}]);
  const revealed = reconcileEditor(m, placePair(m,0));
  assert.equal(revealed.atoms[0].pairs,3);
  assert.deepEqual(inspect(revealed,{}).atoms[0].visiblePairs,["pair0","pair2"]);
  assert.deepEqual(revealed.arrows![0].fromOn, m.arrows![0].fromOn);
  const edited = reconcileEditor(m, placePair(m,2));
  const r = decodeDrawing(encodeDrawing(edited,"ghostpen"),"ghostpen").mol;
  assert.equal(r.gpPairMode,"reaction");
  assert.deepEqual(inspect(r,{}).atoms.map(a => a.visiblePairs), [["pair2"],[],["pair0"]]);
  assert.deepEqual(inspect(eraseAtomMark(r,{atom:2,mark:"pair0"}),{}).atoms[2].visiblePairs,[]);
});

test("exchange reports a hidden pair becoming an atom anchor, and actual projected marks", async () => {
  const m = await make();
  for (const format of ["cdxml","cdx"] as const) {
    const active = exchange(m,format).exchange;
    assert.deepEqual(active.affected.atoms,[m.atoms[0].gpId]);
    assert.deepEqual(active.localReadback.changed,[]);
    const minimal = exchange({...m,gpPairMode:"minimal"},format).exchange;
    assert.ok(minimal.localReadback.changed.includes("pairAnchors"));
    assert.deepEqual(minimal.affected.atoms,[m.atoms[0].gpId]);
  }
});
