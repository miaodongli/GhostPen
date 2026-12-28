import { open, save, ask } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";

import { getCurrentWindow } from "@tauri-apps/api/window";
import { basename, decodeDrawing, drawingVersion, encodeDrawing, exchangeWarnings, exportSvg,
  fileRevision, formatOf, nativeBackup, openTarget, type Format } from "./document";
import type { TemplateStore } from "./library";
import { EMPTY } from "./octet/edit";
import { DrawingSession, missingEndpoints, missingLabel, type EditorHost } from "./session";

const confirmAction = (message: string) => ask(message, { title: "GhostPen", okLabel: "继续", cancelLabel: "取消" });
const names = { ghostpen: "GhostPen 图稿", cdxml: "ChemDraw XML", cdx: "ChemDraw 二进制文件", svg: "SVG 矢量图" };
const lossLabels: Record<string, string> = {
  "R-group definition": "R 基定义", "TLC plate": "薄层板", "TLC spot": "薄层斑点", annotation: "批注",
  arrow: "箭头", atom: "原子", "atom number": "原子编号", "atom query": "原子查询", attachment: "关联",
  bond: "化学键", "bond display": "键的显示设置", "bond order": "键级", "bond query": "化学键查询",
  character: "字符", charge: "电荷", comment: "注释", curve: "曲线", cycle: "环", "data field": "数据字段",
  font: "字体", graphic: "图形", "hidden object": "隐藏对象", isotope: "同位素", "label text": "标签文字",
  "line settings": "线条设置", membrane: "膜", monomer: "单体", picture: "图片", "property link": "属性关联",
  "reagent table": "试剂表", "ring fill": "环填充", spectrum: "谱图", "spectrum assignment": "谱峰归属",
  symbol: "符号", text: "文字",
};
export const localTemplates: TemplateStore = {
  search: query => invoke("search_templates", { query }),
  get: id => invoke("get_template", { id }),
};

export async function chooseDrawing() {
  const path = await open({ title: "打开化学图稿", filters: [
    { name: "化学图稿", extensions: ["ghostpen", "cdx", "cdxml"] },
    { name: "GhostPen 备份 (*.ghostpen.bak)", extensions: ["bak"] },
  ] });
  return path ? { path, ...(await readDrawing(path)) } : undefined;
}

async function readFileBytes(path: string) {
  return new Uint8Array(await invoke<ArrayBuffer>("read_drawing", { path }));
}

export async function readDrawing(path: string) {
  const bytes = await readFileBytes(path);
  return { ...decodeDrawing(bytes, formatOf(path)), revision: await fileRevision(bytes) };
}

export function chooseDestination(format: Format, title: string) {
  return save({ title: format === "ghostpen" ? "保存图稿" : "导出图稿", defaultPath: title.replace(/\.(ghostpen|cdx|cdxml)$/i, "") + "." + format,
    filters: [{ name: names[format], extensions: [format] }] }).then(path => {
    if (path && !path.toLowerCase().endsWith("." + format)) throw new Error("文件扩展名应为 ." + format + "。");
    return path;
  });
}

export async function writeDrawing(path: string, bytes: Uint8Array, expected?: string, unchanged = false) {
  if (nativeBackup.test(path)) throw new Error("备份只供恢复，请将副本另存为 .ghostpen 文件。");
  if (unchanged && expected !== undefined) {
    // An unedited Save must not canonicalize an older file, discard the last
    // CLI receipt or rotate its backup. Still notify the user of a stale view.
    const current = await readFileBytes(path).then(fileRevision, () => undefined);
    if (current !== expected) throw new Error("REVISION_CONFLICT: 图稿已变化，请重新打开或另存副本。");
    return expected;
  }
  const revision = formatOf(path) === "ghostpen" ? await fileRevision(bytes) : undefined;
  const headers: Record<string, string> = { "x-ghostpen-path": encodeURIComponent(path) };
  if (expected !== undefined) headers["x-ghostpen-revision"] = expected;
  else headers["x-ghostpen-save-as"] = "1";
  await invoke("write_drawing", bytes, { headers });
  return revision;
}

export function desktopHost(): EditorHost {
  const session = new DrawingSession();
  let source: { path: string; version: number; revision: string } | undefined;
  return {
    session,
    templates: localTemplates,
    get path() { return source?.path; },
    onClose(request) {
      let disposed = false, remove: (() => void) | undefined;
      void getCurrentWindow().onCloseRequested(event => {
        event.preventDefault();
        request();
      }).then(unlisten => { if (disposed) unlisten(); else remove = unlisten; }).catch(() => {});
      return () => { disposed = true; remove?.(); };
    },
    quit() { void getCurrentWindow().destroy(); },
    async newDrawing() {
      source = undefined;
      session.replace(EMPTY, "未命名");
      session.view?.notice("");
    },
    async open() {
      const result = await chooseDrawing();
      if (!result) return;
      const target = openTarget(result.path, result.version, result.revision);
      source = target.file;
      session.replace(result.mol, target.name);
      if (target.backup) {
        session.view?.notice("已打开备份，请另存恢复后的副本。" + (missingEndpoints(result.mol) ? " " + missingLabel : ""));
        return;
      }
      const omitted = Object.entries(result.omitted);
      session.view?.notice(omitted.length ? "已打开图稿。有些内容暂不支持，" +
        omitted.map(([name, count]) => count + " 项" + (Object.hasOwn(lossLabels, name) ? lossLabels[name] : "对象（" + name + "）")).join("、") + "。请另存副本。" : missingEndpoints(result.mol) ? missingLabel : result.version === 1 ? "已打开旧版图稿。请另存 GhostPen 副本以保留编辑信息。" : "已打开 " + basename(result.path));
    },
    async save(format, saveAs) {
      if (format === "png") throw Error("请用命令行导出 PNG。");
      const { mol, name, version } = session.state;
      const unchanged = !session.dirty;
      const warnings = format === "cdx" || format === "cdxml" ? exchangeWarnings(mol) :
        format === "svg" && missingEndpoints(mol) ? ["部分箭头端点需要重新指定锚点。"] : [];
      if (warnings.length && !await confirmAction(warnings.join("\n") + "\n\n仍要导出 " + format.toUpperCase() + " 吗？")) return false;
      const upgrade = format === "ghostpen" && source?.version === 2 && drawingVersion(mol) === 3;
      if (upgrade && !saveAs) {
        if (!await confirmAction("手绘箭头和电子点需要 GhostPen v3 格式。是否另存副本，为旧版保留原稿？")) return false;
        saveAs = true;
      }
      let destination = format === "ghostpen" && !saveAs && source ? source.path : await chooseDestination(format, upgrade ? name.replace(/\.ghostpen$/i, "") + "-v3" : name);
      if (!destination) return false;
      if (format === "svg") await document.fonts.ready;
      if (session.state.version !== version) throw Error("图稿已修改，请重新保存当前版本。");
      const data = format === "svg" ? exportSvg(session.view!.layer()!) : encodeDrawing(mol, format);
      const persist = (file: string) => writeDrawing(file, data, source?.path === file ? source.revision : undefined, unchanged);
      let revision: string | undefined;
      try {
        revision = await persist(destination);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.startsWith("REVISION_CONFLICT:") ||
            !await confirmAction("磁盘上的图稿已更改或删除，画布上的修改仍在。要另存副本吗？")) throw error;
        destination = await chooseDestination(format, name.replace(/\.ghostpen$/i, "") + "-副本");
        if (!destination) return false;
        revision = await persist(destination);
      }
      if (revision) {
        source = { path: destination, version: drawingVersion(mol), revision };
        if (!session.saved(basename(destination), version)) throw Error("保存期间有新修改，最新内容尚未保存。");
      }
      session.view?.notice((format === "ghostpen" ? "已保存 " : "已导出 ") + basename(destination));
      return true;
    },
  };
}
