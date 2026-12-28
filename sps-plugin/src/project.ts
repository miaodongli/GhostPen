import { applyOperations, classify } from "../../src/cli/batch";
import { fields } from "../../src/cli/editorInput";
import { illustrate, visualCheck } from "../../src/cli/illustration";
import { checkDrawing } from "../../src/cli/mechanism";
import { context, operations, validateOptions } from "../../src/cli/protocol";
import { counts, decode, inspect, objects } from "../../src/cli/query";
import { nothing, type Selection } from "../../src/chemistry";
import { basename, decodeDrawing, encodeDrawing, formatOf, openTarget, exchangeWarnings } from "../../src/document";
import type { Mol } from "../../src/octet/render";
import { type Actor, DrawingSession } from "../../src/session";

export type Call = { actor: Actor; files: File[]; signal: AbortSignal };
export type Reply = {
  ok: boolean; code: string; summary: string; version?: number; resultId?: string;
  data?: unknown; output?: Blob; name?: string;
};
type Params = Record<string, any>;
const groups = new Set(Object.keys(operations).map(name => name.split(".")[0]));
const empty = (): Mol => ({ atoms: [], bonds: [], gpPairMode: "reaction" });
const fail = (code: string, message: string): never => { throw Object.assign(Error(message), { code }); };
const stale = () => fail("stale", "图稿或选区已经改变，请重新查看当前版本。");

function selectedIds(m: Mol, selection: Selection) {
  const ids = new Set<string>();
  m.atoms.forEach((a, i) => { if (selection.atoms.has(i)) ids.add(a.gpId!); });
  m.bonds.forEach((b, i) => { if (selection.bonds.has(i)) ids.add(b.gpId!); });
  for (const item of [...m.arrows ?? [], ...m.captions ?? [], ...m.shapes ?? []]) {
    if (selection.items.has(item.id)) ids.add(item.gpId!);
  }
  return ids;
}

function selectionFor(m: Mol, ids: Set<string>) {
  const s = nothing();
  m.atoms.forEach((a, i) => { if (ids.has(a.gpId!)) s.atoms.add(i); });
  m.bonds.forEach((b, i) => { if (ids.has(b.gpId!)) s.bonds.add(i); });
  for (const item of [...m.arrows ?? [], ...m.captions ?? [], ...m.shapes ?? []]) {
    if (ids.has(item.gpId!)) s.items.add(item.id);
  }
  return s;
}

export function drawingProject(session: DrawingSession) {
  // Imported IDs can contain arbitrary text. Give callers local opaque
  // references and keep the actual file identifiers in this instance.
  const handles = new Map<string, string>();
  let scope: string | undefined;
  function handle(id: string) {
    if (!handles.has(id)) handles.set(id, crypto.randomUUID());
    return handles.get(id)!;
  }

  function snapshot() {
    const { name, version, mol, selection } = session.state;
    const n = counts(mol);
    return { name, version, dirty: session.dirty,
      current: n.atoms + " 个原子 · " + n.bonds + " 根键 · " + n.arrows + " 支箭头 · 选中 " + selectedIds(mol, selection).size };
  }

  function receipt(summary: string): Reply {
    const { version, resultId } = session.state;
    return { ok: true, code: "ok", summary, version, resultId };
  }

  async function execute(operation: string, params: Params, call: Call): Promise<Reply> {
    try {
      const { actor, signal, files } = call;
      const { version, resultId, mol, selection, name } = session.state;
      if (scope !== resultId) { handles.clear(); scope = resultId; }
      const ids = selectedIds(mol, selection);
      const fresh = () => {
        if (signal.aborted) fail("cancelled", "已取消，原图保留。");
        if (session.state.resultId !== resultId) stale();
        if (session.view?.editing(actor)) fail("busy", "请先完成当前手势或文字输入。");
      };
      // Each calculation stays local. Return to the event loop periodically
      // and before publishing so queued input and port cancellations can win.
      let lastYield = performance.now();
      async function checkpoint(force = false) {
        if (force || performance.now() - lastYield >= 12) {
          await new Promise(resolve => setTimeout(resolve, 8));
          lastYield = performance.now();
        }
        fresh();
      }
      fresh();
      if (operation !== "open" && files.length) fail("invalid_files", "只有打开工程时可以传入文件。");
      if (!params || Array.isArray(params) || typeof params !== "object") fail("invalid_params", "参数必须是对象。");
      const { base, ...p } = params;
      if (base !== undefined && base !== version && base !== resultId) stale();

      if (operation === "inspect") {
        fields(p, ["kind", "element", "neighbor", "charge", "map", "bond-order", "offset", "limit", "resultId"]);
        const { offset = 0, limit = 40, kind = "selected", resultId: expected, ...filter } = p;
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100)
          fail("invalid_offset", "每页可查 1 至 100 项。");
        if ((offset > 0 || expected !== undefined) && expected !== resultId) stale();
        const table = objects(mol);
        if (typeof kind !== "string" || (kind !== "selected" && !Object.hasOwn(table, kind)))
          fail("invalid_params", "请选择 atom、bond、arrow、caption、shape 或 selected。");
        if (Object.keys(filter).length && kind !== "atom") fail("invalid_params", "只有 atom 查询接受原子筛选。");
        const found = kind === "selected" ? Array.from(ids)
          : kind === "atom" && Object.keys(filter).length ? inspect(mol, filter).atoms.map(a => a.id!)
          : table[kind as keyof typeof table].map(o => o.gpId!);
        const rows = found.slice(offset, offset + limit).map((id, i) => ({
          id: handle(id), ordinal: offset + i + 1, status: ids.has(id) ? "selected" : "ready",
        }));
        return { ...receipt("匹配 " + found.length + " 项。"), data: {
          section: "summary", total: found.length, offset, count: rows.length, rows,
          nextOffset: offset + limit < found.length ? offset + limit : null,
        } };
      }
      if (operation === "select") {
        fields(p, ["ids"]);
        if (base === undefined) stale();
        if (!Array.isArray(p.ids) || p.ids.length > 100 || !p.ids.every((id: unknown) => typeof id === "string"))
          fail("invalid_params", "请提供最多 100 个对象标识。");
        const wanted = new Set<string>(p.ids);
        const selected = new Set([...handles].filter(([, alias]) => wanted.has(alias)).map(([id]) => id));
        if (wanted.size !== selected.size) fail("not_found", "请先查询当前版本的对象。");
        await checkpoint(true);
        session.view?.selectTool();
        session.select(selectionFor(mol, selected), actor);
        return receipt("已选中 " + selected.size + " 项。");
      }
      if (operation === "history") {
        fields(p, ["direction"]);
        if (base === undefined) stale();
        if (!["undo", "redo"].includes(p.direction)) fail("invalid_params", "方向应为 undo 或 redo。");
        await checkpoint(true);
        if (!session.traverse(p.direction === "undo", actor)) fail("no_result", "没有可恢复的编辑。");
        return receipt(p.direction === "undo" ? "已撤销。" : "已重做。");
      }
      if (operation === "check" || operation === "preview" || operation === "export") {
        const preview = operation === "preview";
        fields(p, operation === "check" ? ["visual", "widthMm", "heightMm", "dpi"] :
          preview ? ["labels", "widthMm", "dpi"] : ["format", "widthMm", "dpi"]);
        if (p.visual !== undefined && typeof p.visual !== "boolean") fail("invalid_params", "visual 应为布尔值。");
        const format = preview ? "png" : p.format;
        if (operation === "export" && !["png", "svg", "cdx", "cdxml"].includes(format))
          fail("invalid_format", "请选择 svg、png、cdx 或 cdxml。");
        const flags: Params = {};
        if (format) flags.out = "figure." + format;
        for (const [key, flag] of [["widthMm","width-mm"], ["heightMm","height-mm"], ["dpi","dpi"]]) {
          if (key in p) {
            if (!Number.isFinite(p[key])) fail("invalid_params", "尺寸与分辨率应为数字。");
            flags[flag] = p[key];
          }
        }
        if (p.labels !== undefined) flags.labels = p.labels;
        if (p.visual) flags.visual = true;
        validateOptions({ cmd: operation, args: [], version: "1", flags });
        const paper = { widthMm: p.widthMm, heightMm: p.heightMm, dpi: p.dpi };
        const issues = checkDrawing(mol);
        if (p.visual) issues.push(...(await visualCheck(mol, paper)).issues);
        fresh();
        const checks = classify(issues);
        if (!checks.ok && !preview) fail("invalid", checks.errors[0].message);
        if (operation === "check") {
          const result = receipt("检查完成，" + checks.warnings.length + " 项警告，" + checks.unchecked.length + " 项待复核。");
          session.view?.notice(result.summary);
          return result;
        }
        const suggested = name.replace(/\.(?:ghostpen|cdxml|cdx|mol)$/i, "") + "." + format;
        if (format === "cdx" || format === "cdxml") {
          const bytes = encodeDrawing(mol, format);
          decodeDrawing(bytes, format);
          const warning = exchangeWarnings(mol).join(" ");
          return { ...receipt(warning || "已准备交换文件。"), name: suggested, output: new Blob([bytes.slice()]) };
        }
        const image = await illustrate(mol, mol, format, preview && p.labels !== "none", 2, paper);
        fresh();
        if (preview) {
          if (!session.view) fail("no_project", "请先打开画布。");
          session.view!.proof(image.data);
          return receipt("预览已在本机显示。");
        }
        return { ...receipt("已准备导出文件。"), name: suggested, output: new Blob([decode(image.data).slice()],
          { type: format === "png" ? "image/png" : "image/svg+xml" }) };
      }

      if (operation === "save") {
        fields(p, []);
        const data = encodeDrawing(mol, "ghostpen");
        return { ...receipt("已准备图稿，等待宿主确认写入。"), output: new Blob([data.slice()]),
          name: name.replace(/\.(?:ghostpen|cdxml|cdx|mol)$/i, "") + ".ghostpen" };
      }

      if (operation === "open") {
        fields(p, []);
        if (files.length !== 1 || files[0].size > 64 * 1024 * 1024) fail("invalid_files", "请选择一份 64 MiB 以内的图稿。");
        const file = files[0];
        const bytes = new Uint8Array(await file.arrayBuffer());
        fresh();
        const decoded = /\.mol$/i.test(file.name)
          ? { mol: await applyOperations(empty(), [{ op: "molecule.add", molfile: new TextDecoder().decode(bytes) }], context()),
              version: 0, omitted: {} }
          : decodeDrawing(bytes, formatOf(file.name));
        await checkpoint(true);
        const target = openTarget(basename(file.name), decoded.version, "");
        session.replace(decoded.mol, target.name, !target.file, actor);
        const omitted = Object.keys(decoded.omitted);
        return receipt(omitted.length ? "已打开，有不支持的内容，请保留原件。" : "已打开图稿。");
      }

      if (operation === "new" || operation === "apply" || groups.has(operation)) {
        const create = operation === "new";
        const ctx = context();
        if (!create) {
          if (ids.size === 1) ctx.bind("selected", [...ids][0]);
          for (const [id, alias] of handles) ctx.bind(alias, id);
        }
        let ops: unknown[];
        if (create) {
          fields(p, ["smiles", "ops", "template"]);
          if (Object.keys(p).length > 1) fail("invalid_params", "只能选择一种起点。");
          if (!Object.keys(p).length) {
            await checkpoint(true);
            session.replace(empty(), "未命名", false, actor);
            return receipt("已新建空白图稿。");
          }
          ops = "ops" in p ? p.ops : "smiles" in p
            ? [{ op: "molecule.add", smiles: p.smiles, as: "m" }]
            : [{ op: "template.insert", template: p.template, as: "t" }];
        } else {
          if (base === undefined) stale();
          if (operation === "apply") {
            fields(p, ["ops"]);
            ops = p.ops;
          } else {
            if (typeof p.op !== "string" || !p.op.startsWith(operation + ".")) fail("invalid_params", "操作与分组不匹配。");
            ops = [p];
          }
        }
        const draft = await applyOperations(create ? empty() : mol, ops, ctx, () => checkpoint());
        const checks = classify([...ctx.issues, ...checkDrawing(draft)]);
        if (!checks.ok) fail("invalid", checks.errors[0].message);
        // Verify native round-trip before publishing the whole transaction.
        const data = encodeDrawing(draft, "ghostpen");
        const reread = decodeDrawing(data, "ghostpen").mol;
        if (!classify(checkDrawing(reread)).ok) fail("invalid", "回读未通过，原图保留。");
        await checkpoint(true);
        if (create) session.replace(draft, "未命名", true, actor);
        else session.commit(draft, { actor, selection: selectionFor(draft, ids), fit: !Object.values(counts(mol)).some(Boolean) });
        return receipt("已应用 " + ops.length + " 项操作，" + checks.warnings.length + " 项警告，" + checks.unchecked.length + " 项待复核。");
      }
      return fail("unknown_operation", "没有此操作，请重新查询插件。");
    } catch (e) {
      const code = e && typeof e === "object" && "code" in e ? String(e.code).toLowerCase() : "invalid_params";
      return { ok: false, code: /^[a-z_]+$/.test(code) ? code : "invalid", summary: e instanceof Error ? e.message : "操作未完成。" };
    }
  }

  return { snapshot, execute, saved: (path: string, version: number) => session.saved(basename(path), version) };
}
