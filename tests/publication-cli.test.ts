import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "../src/cli";
import { validateOptions } from "../src/cli/protocol";
import { decode } from "../src/cli/query";
import { fileRevision } from "../src/document";

const version = "test";
const ops = [
  {op:"molecule.add",offset:[0,0],atoms:[{label:"C",point:[0,0],as:"c"},{label:"O",point:[0,1],as:"o"}],bonds:[{atoms:[0,1],order:2,as:"co"}]},
  {op:"arrow.create",as:"e",kind:"curved",from:{bond:"co"},to:{atom:"o"},route:{side:"right",curvature:-0.35,clearance:"auto"}},
];
async function make(extra: object[] = []) {
  return run({cmd:"new",version,args:[],flags:{ops:"-",out:"x.ghostpen"},batch:{version:1,ops:[...ops,...extra]}});
}
async function read(data: string) {
  const revision = await fileRevision(decode(data));
  const request = {version,revision,data,args:["x.ghostpen"]};
  const {report} = await run({...request,cmd:"inspect",flags:{base:revision}});
  assert.equal(report.ok,true);
  return {request,report};
}
test("physical preview, dry run and strict checks are discoverable, no silent flag conflicts",async()=>{
  const {report} = await run({cmd:"schema",version,args:[],flags:{full:true}});
  assert.ok(report.operations["style.set"] && report.operations["arrow.setRoute"]);
  assert.ok(report.commands.check.includes("visual"));
  const check = (cmd:string,flags:object)=>validateOptions({cmd,version,args:[],flags});
  check("apply",{"dry-run":true,labels:"none","width-mm":"83"});
  check("check",{visual:true,strict:true,"width-mm":"83",dpi:"600"});
  assert.throws(()=>check("check",{strict:true}));
  assert.throws(()=>check("apply",{labels:"none"}));
  assert.throws(()=>check("export",{out:"x.png",scale:3,dpi:600}));
  assert.throws(()=>check("export",{out:"x.cdx","width-mm":83}));
  assert.throws(()=>check("preview",{"width-mm":0}));
  assert.throws(()=>check("check",{visual:true,dpi:"bad"}));
});
test("style and attached endpoint survive file, report changes, retain chemistry",async()=>{
  const first = await make([{op:"style.set",bondMm:4.3,labelPt:7,captionPt:6,linePt:0.5}]);
  assert.ok(first.file,JSON.stringify(first.report));
  const {request,report} = await read(first.file);
  assert.equal(report.style.labelPt,7);
  const id=first.report.aliases.o, e=first.report.aliases.e;
  const arrow=report.arrows[0];
  assert.ok(arrow.to[0]>0);
  assert.ok(arrow.route);
  const second=await run({...request,cmd:"apply",flags:{ops:"-"},batch:{version:1,base:request.revision,ops:[
    {op:"style.set",atoms:[id],labelPt:10},
  ]}});
  assert.ok(second.file,JSON.stringify(second.report));
  assert.ok(second.report.changes.modified.includes(id));
  assert.ok(second.report.changes.modified.includes(e));
  const {report:after}=await read(second.file);
  assert.equal(after.atoms[1].labelPt,10);
  assert.ok(after.arrows[0].to[0]>arrow.to[0]);
  assert.deepEqual(after.arrows[0].toOn,arrow.toOn);
  assert.deepEqual(after.arrows[0].fromOn,arrow.fromOn);
});
test("unrecognized route fields fail the whole batch",async()=>{
  const r=await make([{op:"arrow.setRoute",arrow:"e",route:{typo:true}}]);
  assert.equal(r.report.ok,false);
  assert.equal(r.report.error.operation,3);
  assert.equal(r.file,undefined);
});
