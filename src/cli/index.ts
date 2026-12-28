import { decodeDrawing, encodeDrawing, fileRevision, formatOf } from "../document";
import type { Mol } from "../octet/render";
import { applyEdit } from "./editor";
import { name } from "./editorInput";
import {
  affectedSteps,
  checkDrawing,
  darzensExample,
  describeSteps,
  stepIds,
} from "./mechanism";
import { counts, decode, difference, documentStyle, encode, inspect, section } from "./query";
import { help } from "./help";
import { context, templatesList, toBatch, validateOptions, type Request } from "./protocol";
import { refreshRoutes, routeWarnings } from "../arrowRoute";
import { illustrate, visualCheck } from "./illustration";
import { exchange } from "./exchange";
import { classify, applyOperations } from "./batch";

type Result = { report: Record<string, any>; file?: string; previewData?: string };
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const extension = (path?: string) => path?.split(".").at(-1)?.toLowerCase();
const empty = (): Mol => ({ atoms: [], bonds: [], gpPairMode: "reaction" });
const stale = () =>
  Object.assign(Error("请用 inspect 获取最新版本作为 base，再提交修改。"), {
    code: "STALE_REVISION",
  });
function physical(f: Request["flags"]) {
  const value = (key: string) => f[key] === undefined ? undefined : Number(f[key]);
  return { widthMm: value("width-mm"), heightMm: value("height-mm"), dpi: value("dpi") };
}
async function preview(m: Mol, step: string | undefined, report: Result["report"], flags: Request["flags"] = {}): Promise<Result> {
  try {
    const part = step ? section(m, stepIds(m, step)) : m;
    const { data, labels } = await illustrate(part, m, "png", flags.labels !== "none", 2, physical(flags));
    return { report: { ...report, labels }, previewData: data };
  } catch (e) {
    if (report.ok) throw e;
    return { report: { ...report, previewError: String(e) } };
  }
}
// Tests and the build-time reference generator share this entry point.
// Installed file jobs only load runFile. Rust serves the static replies directly.
export async function run(req: Request): Promise<Result> {
  const { cmd, args } = req;
  if (!["help", "schema", "version", "template list", "example"].includes(cmd)) return runFile(req);
  try {
    validateOptions(req);
    if (cmd === "help" || cmd === "schema") return { report: help(req) };
    if (cmd === "version") return { report: { ok: true, version: req.version, protocol: 1 } };
    if (cmd === "template list") return { report: { ok: true, templates: templatesList } };
    if (args.length !== 1 || args[0] !== "darzens") throw Error("请使用 ghostpen example darzens --json。");
    return { report: darzensExample() };
  } catch (error) {
    return { report: { ok: false, error: {
      code: "INVALID_REQUEST", message: error instanceof Error ? error.message : String(error),
    } } };
  }
}

export async function runFile(req: Request): Promise<Result> {
  const { cmd, flags: f, revision, args } = req;
  let mol = empty(),
    before = empty(),
    version = 0,
    operation: number | undefined;
  let omitted: unknown = {};
  const ctx = context();
  try {
    validateOptions(req);
    const importing = cmd === "import",
      readOnly = ["inspect", "preview", "export", "check"].includes(cmd);
    const bytes = req.data !== undefined ? decode(req.data) : undefined;
    if (bytes) {
      if (importing && extension(args[0]) === "mol") {
        mol = await applyEdit(empty(), { op: "molecule.add", molfile: decoder.decode(bytes), as: "m" }, ctx);
      } else {
        const fmt = formatOf(args[0]);
        if (!importing && fmt !== "ghostpen")
          throw Error("请先用 import 生成带稳定标识的 .ghostpen 图稿。");
        ({ mol, version, omitted } = decodeDrawing(bytes, fmt));
      }
      if (!importing) before = mol;
    }
    const unstable =
      version === 1 ||
      (bytes && version > 0 && mol.captions?.length && !JSON.parse(decoder.decode(bytes)).editor?.captions);
    if (!importing && unstable && !readOnly) {
      throw Error("旧版对象标识需先规范化。请用 import FILE --out NEW.ghostpen 导入，再对新图稿执行 inspect。");
    }
    const baseInfo = { revision, documentVersion: version, counts: counts(mol), unstableIds: !!unstable };
    if (readOnly) {
      if (f.base !== undefined && f.base !== revision) throw stale();
      const ids = f.step ? stepIds(mol, f.step) : undefined;
      const report = { ok: true, ...baseInfo };
      if (cmd === "inspect") {
        const selected = inspect(mol, f, ids);
        const matches = Object.fromEntries(Object.entries(selected).map(([k, items]) => [k, items.length]));
        return {
          report: { ...report, scope: { step: f.step ?? null, matches }, style: documentStyle(mol), steps: describeSteps(mol), ...selected },
        };
      }
      const checks = classify(checkDrawing(mol));
      if (f.visual) {
        const { issues, metrics } = await visualCheck(mol, physical(f));
        const visual = classify([...issues, ...routeWarnings(mol).map(w => ({...w, severity: "warning" as const}))]);
        const pass = checks.ok && visual.ok && !visual.unchecked.length;
        Object.assign(report, {visual: {...visual, passed: pass, strict: !!f.strict, metrics, revision, settings: physical(f)}});
        if (f.strict && !pass) return { report: { ...report, ...checks, ok: false } };
      }
      if (cmd === "check" || (!checks.ok && cmd === "export")) return { report: { ...report, ...checks } };
      const fmt = extension(f.out);
      if (cmd === "export" && (fmt === "cdx" || fmt === "cdxml")) {
        const { file, exchange: details } = exchange(mol, fmt);
        return { file, report: { ...report, ...checks, exchange: details } };
      }
      if (fmt !== "png" && fmt !== "svg")
        throw Error("请指定 --out FILE.png 或 FILE.svg，export 也支持 CDX 和 CDXML。");
      if (f.labels !== undefined && !["atoms", "none"].includes(f.labels)) throw Error("--labels 应为 atoms 或 none。");
      if (f.scale !== undefined && fmt !== "png") throw Error("--scale 仅适用于 PNG。");
      const { data, ...image } = await illustrate(
        ids ? section(mol, ids) : mol,
        mol,
        fmt,
        cmd === "preview" && f.labels !== "none",
        Number(f.scale ?? 2), physical(f)
      );
      return { file: data, report: { ...report, ...image, validation: checks } };
    }
    const dry = !!f["dry-run"],
      inPlace = !!bytes && !importing && !f.out;
    if ((f.out || (!inPlace && !dry)) && extension(f.out) !== "ghostpen")
      throw Error("请用 --out FILE.ghostpen 指定新路径。");
    if (inPlace && extension(args[0]) !== "ghostpen")
      throw Error("备份为只读。请用 import --out NEW.ghostpen 恢复到新文件。");
    let receipt: Record<string, unknown> | undefined;
    if (!importing) {
      const batch = toBatch(req);
      const { ops, requestId, base } = batch;
      if (requestId !== undefined) {
        if (name(requestId, "requestId").length > 128) throw Error("请求标识过长。");
        const digest = await fileRevision(encoder.encode(JSON.stringify({ ops, base })));
        const last = bytes && JSON.parse(decoder.decode(bytes)).lastRequest;
        if (last?.id === requestId) {
          if (last.digest !== digest)
            throw Object.assign(Error("此请求标识已用于另一组修改。"), { code: "REQUEST_CONFLICT" });
          return { report: { ok: true, ...baseInfo, replayed: true, aliases: last.aliases } };
        }
        receipt = { id: requestId, digest };
      }
      if (base !== revision) throw stale();
      mol = await applyOperations(mol, ops, ctx, index => { operation = index; });
    }
    mol = refreshRoutes(mol);
    const aliases = Object.fromEntries(ctx.aliases);
    const checks = classify([...ctx.issues, ...checkDrawing(mol)]);
    const report = {
      ...checks,
      revision,
      aliases,
      counts: counts(mol),
      changes: difference(before, mol),
      affectedSteps: affectedSteps(before, mol),
      dryRun: dry,
      omitted,
    };
    if (!checks.ok) {
      const first = checks.errors[0];
      const error = { ...first, operation };
      return preview(before.atoms.length ? before : mol, error.step, { ...report, error });
    }
    if (dry) return preview(mol, undefined, report, f);
    let native = encodeDrawing(mol, "ghostpen");
    if (inPlace && decoder.decode(native) === decoder.decode(encodeDrawing(before, "ghostpen")))
      return { report: { ...report, unchanged: true } };
    if (receipt)
      native = encoder.encode(
        JSON.stringify({ ...JSON.parse(decoder.decode(native)), lastRequest: { ...receipt, aliases } }) + "\n"
      );
    const roundtrip = decodeDrawing(native, "ghostpen");
    const after = classify(checkDrawing(roundtrip.mol));
    if (!after.ok) throw Object.assign(Error("原生文件回读校验失败。"), after.errors[0]);
    return { file: encode(native), report: { ...report, documentVersion: roundtrip.version } };
  } catch (e: any) {
    const error = {
      code: e?.code ?? "INVALID_REQUEST",
      message: e?.message ?? String(e),
      step: e?.step,
      ids: e?.ids,
      operation,
    };
    const report = { ok: false, revision, error };
    if (before.atoms.length && (error.step || error.ids) && !["inspect", "preview", "check", "export"].includes(cmd))
      return preview(before, error.step, report);
    return { report };
  }
}
