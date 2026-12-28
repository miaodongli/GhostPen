// Exercise the archive in an opaque iframe with the SPS v1 response policy.
// All content is synthetic. No installed host, account, provider or project.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PACKAGE || "playwright-core");
const dir = fileURLToPath(new URL("../dist/", import.meta.url));
const proof = join(dir, "verification");
await mkdir(proof, { recursive:true });
const html = await readFile(join(dir, "index.html"));
const csp = "sandbox allow-scripts; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts" src="/plugin"></iframe>');
  } else if (req.url === "/plugin") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp });
    res.end(html);
  } else { res.writeHead(204); res.end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port + "/";
let browser;
const errors = [];
const theme = (fontSize, dark = false) => ({
  theme: dark ? "dark" : "light", version: 1, fontSize, uiSize: fontSize*.91, subSize: fontSize*.84, metaSize: fontSize*.79, codeSize: fontSize*.93,
  colors: dark ? { surface:"#262627", text:"#f3f3f4", muted:"#bdbdbf", border:"#444447", accent:"#eaeae9", wash:"#323235", onAccent:"#242426" } :
    { surface:"#ffffff", text:"#232427", muted:"#68696e", border:"#e9e9ec", accent:"#18191c", wash:"#f8f8f8", onAccent:"#ffffff" },
});
try {
  browser = await chromium.launch({ headless: true, channel: process.env.GHOSTPEN_BROWSER || "chrome",
    args:["--disable-background-networking"] });
  const page = await browser.newPage({ viewport:{width:1120,height:740}, acceptDownloads:true });
  page.setDefaultTimeout(6000);
  page.on("pageerror", e => { console.error("error", e.message.slice(0,280)); errors.push(e.message.slice(0,280)); });
  page.on("console", m => { if (m.type() === "error") { console.error("console",m.text().slice(0,240)); errors.push(m.text().slice(0,240)); } });
  page.on("request", r => { if (!r.url().startsWith(url) && !/^(data:|blob:|file:)/.test(r.url())) errors.push("Unexpected request"); });
  await page.goto(url, {timeout:30000});
  const frame = page.frameLocator("iframe");
  const button = name => frame.getByRole("button", { name, exact:true });
  await page.evaluate(appearance => {
    const channel = new MessageChannel(), port = channel.port1;
    const instance = "test-instance", doc = "drawing";
    const calls = new Map();
    const send = data => port.postMessage({ ...data, instance });
    const state = window.fixture = { changes:[], manual:[], send,
      call(operation, params = {}, options = {}) {
        const call = crypto.randomUUID();
        const files = (options.files || []).map(f => new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name));
        return new Promise(resolve => {
          calls.set(call, resolve);
          send({type:"execute", operation, params, actor:"agent", document:doc, files, call});
          if (options.cancel) send({type:"cancel", call});
          setTimeout(() => { if (calls.delete(call)) resolve({ok:false,code:"test_timeout"}); }, 12000);
        });
      },
    };
    port.onmessage = ({data:m}) => {
      if (m.instance !== instance) throw Error("Unexpected instance.");
      if (m.type === "ready") state.ready = m.capabilities;
      if (m.type === "ready" || m.type === "state") state.snapshot = m.state;
      if (m.type === "changed") state.changes.push(m);
      if (m.type === "worker") throw Error("Unexpected computation process.");
      if (m.type === "manual") {
        state.manual.push(m.operation);
        const call = crypto.randomUUID();
        calls.set(call, result => {
          if (result.output) state.output = result;
          send({type:"response", id:m.id, result});
        });
        send({type:"execute", actor:"human", document:doc, operation:m.operation, params:m.params, files:m.files, call});
      }
      if (m.type === "reply" && m.document === doc) {
        const resolve = calls.get(m.call);
        if (!resolve) throw Error("Missing call");
        calls.delete(m.call);
        resolve(m.result);
      }
    };
    document.querySelector("iframe").contentWindow.postMessage({type:"sps/1", instance, appearance}, "*", [channel.port2]);
  }, theme(16));
  await page.waitForFunction(() => window.fixture.ready?.includes("appearance/1"));
  const snapshot = () => page.evaluate(() => window.fixture.snapshot);
  const call = (op, params, options) => page.evaluate(async ([op, params, options]) => {
    const r = await window.fixture.call(op, params, options);
    if (r.output) {
      const data = new Uint8Array(await r.output.arrayBuffer());
      let b = "";
      for(let n=0; n<data.length; n+=8192) b += String.fromCharCode(...data.subarray(n, n+8192));
      r.base64 = btoa(b);
      delete r.output;
    }
    return r;
  }, [op,params,options]);
  const request = async (...args) => {
    const result = await call(...args);
    assert.ok(result.ok, JSON.stringify(result).slice(0,310));
    return result;
  };
  const save = async () => JSON.parse(Buffer.from((await request("save")).base64,"base64"));
  const screenshot = async name => page.screenshot({ path:join(proof,name+".png") });
  const setAppearance = appearance => page.evaluate(a => window.fixture.send({type:"appearance",appearance:a}), appearance);
  await frame.locator("svg.canvas").waitFor();
  assert.equal(await frame.locator("html").getAttribute("lang"), "zh-CN");
  await button("指令绘图").click();
  await frame.getByLabel("绘图指令").fill("C1CC");
  await button("应用").click();
  await frame.getByRole("alert").filter({hasText:"无法解析 SMILES"}).waitFor();
  assert.equal((await snapshot()).dirty,false);
  await frame.getByLabel("绘图指令").fill("CC(=O)Oc1ccccc1C(=O)O");
  await button("应用").click();
  await frame.getByText("13 个原子 · 13 根键", {exact:true}).waitFor();
  await button("新建").click();
  await frame.getByText("0 个原子 · 0 根键", {exact:true}).waitFor();
  const canvas = await frame.locator("svg.canvas").boundingBox();
  assert.equal((await snapshot()).dirty, false);
  await button("反应箭头").click();
  for (const y of [140,240]) {
    await page.mouse.move(canvas.x+120,canvas.y+y);
    await page.mouse.down();
    await page.mouse.move(canvas.x+290,canvas.y+y,{steps:8});
    await page.mouse.up();
  }
  await button("选择").click();
  await page.mouse.click(canvas.x+200,canvas.y+240);
  await button("反转方向").waitFor();
  const before = await save();
  assert.equal(before.drawing.arrows.length, 2);
  const selected = await request("inspect", {kind:"arrow"});
  assert.deepEqual(selected.data.rows.map(row=>row.status), ["ready","selected"]);
  const changed = await page.evaluate(() => window.fixture.changes.length);
  assert.ok(changed > 0);
  const edit = {base:selected.version,op:"arrow.reverse",arrow:"selected"};
  const reversed = await request("arrow", edit);
  assert.equal(reversed.data, undefined);
  const after = await save();
  assert.deepEqual(after.drawing.arrows[0],before.drawing.arrows[0]);
  assert.deepEqual(after.drawing.arrows[1].from,before.drawing.arrows[1].to);
  assert.deepEqual(after.drawing.arrows[1].to,before.drawing.arrows[1].from);
  assert.equal((await call("arrow", edit)).code,"stale");
  assert.equal(await page.evaluate(() => window.fixture.changes.length), changed);
  assert.ok((await snapshot()).dirty);
  await screenshot("reversed");
  await button("撤销").click();
  assert.deepEqual((await save()).drawing.arrows,before.drawing.arrows);
  await page.evaluate(version => window.fixture.send({type:"saved", path:"late.ghostpen", version}), reversed.version);
  assert.ok((await snapshot()).dirty);
  await button("保存").click();
  await page.waitForFunction(()=>window.fixture.output?.name?.endsWith(".ghostpen"));
  const ack = await page.evaluate(async () => {
    const { output, version } = window.fixture.output;
    return { version, file:JSON.parse(await output.text()), operation:window.fixture.manual.at(-1) };
  });
  assert.equal(ack.operation, "save");
  assert.deepEqual(ack.file.drawing.arrows,before.drawing.arrows);
  assert.ok((await snapshot()).dirty);
  await page.evaluate(version => window.fixture.send({type:"saved",path:"已保存.ghostpen",version}),ack.version);
  await page.waitForFunction(()=>!window.fixture.snapshot.dirty);
  await button("重做").click();
  assert.ok((await snapshot()).dirty);
  console.log("PASS: manual arrows, selection, Agent, stale edit, undo/redo, save acknowledgements.");
  const stereo = await request("new", { smiles:"[CH3:1][C@H:2]([F:3])[Cl:4]" });
  assert.equal((await request("inspect", { kind:"atom", element:"Cl" })).data.total,1);
  assert.equal((await request("inspect", { kind:"bond" })).data.total,3);
  const job = await call("apply",{base:stereo.version,ops:Array.from({length:24},(_,i)=>({op:"text.add",text:"cancel me",point:[i,3]}))},{cancel:true});
  assert.equal(job.code,"cancelled");
  assert.equal((await snapshot()).version,stereo.version);
  console.log("PASS: sandboxed SMILES and cancelled batch.");
  const batch = JSON.parse(execFileSync(process.env.GHOSTPEN_EXE || "ghostpen", ["example","darzens"],{windowsHide:true,encoding:"utf8"}));
  const created = await request("new",{ops:batch.ops});
  assert.equal((await request("inspect",{kind:"atom"})).data.total,54);
  await request("check",{ visual:true,widthMm:83 });
  await request("preview",{widthMm:83,dpi:300,labels:"none"});
  await frame.getByRole("img",{name:"图稿预览"}).waitFor();
  await button("关闭预览").click();
  await screenshot("darzens");
  const display = await snapshot();
  const files = {};
  for (const format of ["png","svg","cdx","cdxml","ghostpen"]) {
    const r = format === "ghostpen" ? await request("save") : await request("export",format==="png" ? {format,widthMm:83,dpi:300} : {format});
    files[format] = {data:r.base64, name:r.name};
    const bytes = Buffer.from(r.base64,"base64");
    if (format === "png") assert.equal(bytes.readUInt32BE(16),980);
    if (format === "svg") assert.ok(bytes.toString().includes("data:font/woff2"));
    await writeFile(join(proof, "synthetic."+format), bytes);
  }
  const total = await page.evaluate(() => window.fixture.changes.length);
  for (const [width,fontSize,dark] of [[980,12,false],[720,16,true],[500,22,true],[1120,16,false]]) {
    await page.setViewportSize({ width, height: 740 });
    await setAppearance(theme(fontSize,dark));
    await frame.locator('[data-sps-theme="'+(dark?"dark":"light")+'"]').waitFor({state:"attached"});
    await page.waitForTimeout(100);
    await button("适应").click();
    await screenshot("theme-"+width);
    const measurements = await frame.locator("html").evaluate(el => ({
      size: getComputedStyle(el).fontSize,
      overflow: el.scrollWidth - el.clientWidth,
      nav: el.querySelector("nav").scrollWidth - el.querySelector("nav").clientWidth,
      header: el.querySelector("header").scrollWidth - el.querySelector("header").clientWidth,
    }));
    assert.equal(measurements.size, fontSize + "px");
    assert.equal(measurements.overflow + measurements.header + measurements.nav, 0, JSON.stringify(measurements));
    assert.equal((await snapshot()).version,created.version);
  }
  assert.equal(await page.evaluate(() => window.fixture.changes.length),total);
  assert.deepEqual(await snapshot(),display);
  const same = await request("export",{format:"png",widthMm:83,dpi:300});
  assert.equal(Buffer.compare(Buffer.from(files.png.data,"base64"),Buffer.from(same.base64,"base64")),0);
  for(const format of ["cdx","cdxml","ghostpen"]) {
    await request("open",{}, { files:[files[format]] });
    assert.equal((await request("inspect",{kind:"atom"})).data.total,54);
  }
  await request("new");
  const opening = page.waitForEvent("filechooser");
  await button("打开").click();
  await (await opening).setFiles({ name:"手动导入.ghostpen",mimeType:"application/json",buffer:Buffer.from(files.ghostpen.data,"base64") });
  await page.waitForFunction(()=>window.fixture.snapshot.name==="手动导入.ghostpen");
  assert.equal((await snapshot()).dirty, false);
  assert.equal((await request("inspect",{kind:"atom"})).data.total,54);
  assert.equal(await page.evaluate(()=>window.fixture.manual.at(-1)), "open");
  console.log("PASS: manual file chooser and unchanged round-trip through the SDK.");
  console.log("PASS: Darzens in sandbox, proof, appearance, native and exchange reopen, publication export.");
  await button("机理库").click();
  await button("插入画布").waitFor();
  await page.goto(pathToFileURL(join(dir,"GhostPen.html")).href, {timeout:30000});
  await page.getByRole("button",{name:"机理库"}).click();
  await page.getByRole("button",{name:"插入画布"}).click();
  assert.ok(await page.locator("svg.canvas g[data-arrow]").count());
  await screenshot("standalone");
  await page.getByRole("button",{name:"新建"}).click();
  await page.getByRole("dialog",{name:"离开前保存修改"}).getByRole("button",{name:"取消"}).click();
  assert.ok(await page.locator("svg.canvas g[data-arrow]").count());
  await page.getByRole("button",{name:"新建"}).click();
  await page.getByRole("button",{name:"放弃修改"}).click();
  await page.getByText("0 个原子 · 0 根键", {exact:true}).waitFor();
  // Force the ordinary download path without touching any operating system dialog.
  await page.evaluate(()=>{delete window.showSaveFilePicker;});
  const open = page.waitForEvent("filechooser");
  await page.getByRole("button",{name:"打开"}).click();
  await (await open).setFiles({ name:"离线.ghostpen",mimeType:"application/json",buffer:Buffer.from(files.ghostpen.data,"base64") });
  await page.getByText("54 个原子 · 45 根键",{exact:true}).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button",{name:"保存"}).click();
  const downloadFile = await download;
  assert.equal(downloadFile.suggestedFilename(),"离线.ghostpen");
  const reopened = JSON.parse(await readFile(await downloadFile.path(),"utf8"));
  assert.deepEqual(reopened.drawing,JSON.parse(Buffer.from(files.ghostpen.data,"base64")).drawing);
  await page.getByText(/已请求下载/).waitFor();
  assert.deepEqual(errors,[]);
  console.log("PASS: standalone offline editor and built-in templates. No CSP violations.");
} finally {
  await browser?.close();
  server.close();
}
