import templates from "../../templates/mechanisms.json";
import { exchangeWarnings } from "../../src/document";
import { DrawingSession, type EditorHost } from "../../src/session";
import { drawingProject } from "./project";

type Project = ReturnType<typeof drawingProject>;
export interface Bridge {
  attach(project: Project): void;
  action(operation: string, params?: object, files?: File[]): Promise<unknown>;
  changed(summary: string, affects: boolean): void;
}

function chooseFile() {
  return new Promise<File | undefined>(resolve => {
    const pick = document.createElement("input");
    pick.type = "file";
    pick.accept = ".ghostpen,.bak,.mol,.cdx,.cdxml";
    pick.oncancel = () => resolve(undefined);
    pick.onchange = () => resolve(pick.files?.[0]);
    pick.click();
  });
}

// The sandbox has no native confirmation dialogs.
function confirmExchange(warnings: string[]) {
  return new Promise<boolean>(resolve => {
    const dialog = document.createElement("dialog");
    const message = document.createElement("p");
    message.textContent = warnings.join(" ");
    dialog.appendChild(message);
    for (const label of ["取消", "导出"]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = () => dialog.close(label);
      dialog.appendChild(button);
    }
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === "导出"); };
    document.body.appendChild(dialog);
    dialog.showModal();
  });
}

export function editor(bridge: Bridge, managed: boolean) {
  const session = new DrawingSession();
  const project = drawingProject(session);
  const host: EditorHost = {
    session, managesChanges: managed,
    templates: {
      async search(text) {
        const query = text.trim().toLowerCase();
        return templates.filter(t => [t.name, t.nameEn, t.keywords].join(" ").toLowerCase().includes(query))
          .map(({document: _, ...summary}) => summary).sort((a, b) => a.nameEn.localeCompare(b.nameEn));
      },
      async get(id) {
        const entry = templates.find(t => t.id === id);
        if (!entry) throw Error("未找到该机理模板。");
        return JSON.stringify(entry.document);
      },
    },
    async newDrawing() { await bridge.action("new"); },
    async open() {
      const file = await chooseFile();
      if (file) await bridge.action("open", {}, [file]);
    },
    async save(format) {
      const { version: base, mol } = session.state;
      if (format === "cdx" || format === "cdxml") {
        const warnings = exchangeWarnings(mol);
        if (warnings.length && !await confirmExchange(warnings)) return false;
      }
      const native = format === "ghostpen";
      await bridge.action(native ? "save" : "export", native ? { base } : { base, format });
      return !native || !session.dirty;
    },
    async proof() { await bridge.action("preview", { labels: "none" }); },
    async check() { await bridge.action("check", { visual: true }); },
    async batch(ops, base) { await bridge.action("apply", { ops, base }); },
  };

  let pending: string | undefined;
  session.changed = (change, actor) => {
    if (actor !== "human" || change === "saved") return;
    // A gesture can both edit and select. Publish the final snapshot once.
    if (!pending) queueMicrotask(() => {
      if (pending) bridge.changed(pending, true);
      pending = undefined;
    });
    if (change !== "selection" || !pending) pending = change === "document" ? "已切换机理图" :
      change === "selection" ? "画布选区已更新" : "机理图已修改";
  };
  return { host, attach: () => bridge.attach(project) };
}
