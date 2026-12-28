// Optional acceptance with the current local SPS Desk sources. Network calls
// are intercepted in a fresh browser context. No SPS server or live project.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || "playwright-core");
const dir = fileURLToPath(new URL("../dist/",import.meta.url));
if (!process.env.SPS_REPO) throw Error("请用 SPS_REPO 指定本地 Specelys 源码目录。");
const root = resolve(process.env.SPS_REPO, "web", "src");
const { outputFiles } = await build({
  stdin: { contents: 'import {Desk} from "./desk.ts";import {changeAppearance} from "./appearance.ts";Object.assign(window,{Desk,changeAppearance})',
    resolveDir:root, loader:"ts" },
  bundle:true, write:false, alias:{react:require.resolve("react")},
  define:{"process.env.NODE_ENV":'"production"'},
});
const bytes = await readFile(join(dir,"index.html"));
const manifest = JSON.parse(await readFile(join(dir,"sps.json")));
const plugin = {...manifest, operations:undefined, generation:"test", installed:true, enabled:true};
const base = "http://127.0.0.1:19071";
const policy = "sandbox allow-scripts; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const browser = await chromium.launch({ headless:true, channel:process.env.GHOSTPEN_BROWSER || "chrome" });
try {
  const page = await browser.newPage({serviceWorkers:"block"});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message.slice(0,250)));
  let loads = 0, writes = 0;
  await page.route("**/*", route => {
    const req = route.request();
    if (req.url() === base+"/") return route.fulfill({contentType:"text/html",body:'<!DOCTYPE html><body style="margin:0"></body>'});
    if (req.url() === base+"/plugin") {
      loads++;
      return route.fulfill({body:bytes,contentType:"text/html; charset=utf-8",headers:{"Content-Security-Policy":policy}});
    }
    if (req.url() === base+"/api/plugins" && req.method() === "GET") return route.fulfill({json:{plugins:[plugin]}});
    if (req.url() === base+"/api/plugins/ghostpen/test") return route.fulfill({json:manifest});
    if (req.url() === base+"/api/plugins/save" && req.method() === "POST") {
      const body = req.postDataBuffer().toString("utf8");
      if (!body.includes('"format":"ghostpen"') || !body.includes('合成.ghostpen')) errors.push("Wrong save request.");
      writes++;
      return route.fulfill({json:{saved:true,path:"合成.ghostpen"}});
    }
    errors.push(req.url().slice(0,110));
    return route.abort();
  });
  await page.goto(base);
  await page.addScriptTag({content:outputFiles[0].text});
  await page.evaluate(() => {
    const desk = window.desk = new window.Desk();
    const project = {id:"fixture",name:"临时项目"};
    const observed = new Map();
    desk.rerender = () => {
      const slot = desk.current(project);
      if (!slot || document.querySelector("iframe")) return;
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox","allow-scripts");
      frame.style.cssText="width:100%;height:98vh;border:0";
      frame.onload = () => desk.connect(slot, frame);
      frame.src="/plugin";
      document.body.appendChild(frame);
    };
    window.invoke = (tool,args) => desk.call(project,{tool,args},new AbortController().signal,observed);
    window.snapshot = () => desk.current(project)?.snapshot;
  });
  const invoke = (tool, args) => page.evaluate(([tool,args])=>window.invoke(tool,args),[tool,args]);
  const call = (operation, params={}, output) => invoke("plugin_call",{plugin:"ghostpen",operation,params,output});
  const query = async (...args) => {
    const r=await call(...args);
    assert.ok(r.ok,JSON.stringify(r).slice(0,320));
    return r;
  };
  const snap = () => page.evaluate(()=>window.snapshot());
  assert.equal((await invoke("plugin_discover",{})).data[0].id,"ghostpen");
  assert.equal((await invoke("plugin_discover",{plugin:"ghostpen"})).data.length,26);
  assert.ok((await invoke("plugin_discover",{plugin:"ghostpen",operation:"arrow"})).data.input.operations["arrow.reverse"]);
  assert.equal(loads,0);
  const made = await query("new",{ops:[{op:"arrow.create",kind:"reaction",from:[0,0],to:[2,0]}]});
  assert.equal(loads,1);
  const inspected = await query("inspect",{kind:"arrow"});
  assert.equal(inspected.version,made.version);
  const selected = await query("select",{base:inspected.resultId,ids:[inspected.data.rows[0].id]});
  const reverse = await query("arrow",{base:selected.version,op:"arrow.reverse",arrow:"selected"});
  assert.equal((await call("save")).code,"invalid_output");
  const before = await snap();
  assert.ok(before.dirty && before.version === reverse.version);
  await page.evaluate(()=>{window.changeAppearance("dark");window.changeAppearance(22);window.desk.syncAppearance();});
  const frame = page.frameLocator("iframe");
  await frame.locator('html[data-sps-theme=dark]').waitFor({state:"attached"});
  assert.equal(await frame.locator("html").evaluate(el=>getComputedStyle(el).fontSize),"22px");
  assert.deepEqual(await snap(),before);
  const switching = call("new");
  await page.waitForFunction(()=>window.desk.prompt?.title==="工程有未保存的修改");
  await page.evaluate(()=>window.desk.prompt.finish("取消"));
  assert.equal((await switching).code,"cancelled");
  assert.deepEqual(await snap(),before);
  assert.equal(writes,0);
  await frame.getByRole("button",{name:"保存",exact:true}).click();
  await page.waitForFunction(()=>window.desk.prompt?.title==="保存工程");
  assert.ok((await snap()).dirty);
  await page.evaluate(()=>window.desk.prompt.finish("确认写入","合成.ghostpen"));
  await page.waitForFunction(()=>!window.snapshot().dirty);
  assert.equal((await snap()).name,"合成.ghostpen");
  assert.equal(writes,1);
  assert.ok(await page.evaluate(async()=>{
    const slot=[...window.desk.slots.values()][0];
    return !slot.jobs.size && !slot.running.size && await window.desk.close(slot) && window.desk.slots.size===0;
  }));
  assert.deepEqual(errors,[]);
  console.log("PASS SPS Desk, metadata-only discovery, shared edit, appearance, cancel switch, manual save, slot release. Mock registry and storage.");
} finally {
  await browser.close();
}
