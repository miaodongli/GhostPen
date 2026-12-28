import templates from "../../templates/mechanisms.json";
import { decodeDrawing } from "../document";
import { editSpecs } from "./editor";
import { mechanismSpecs } from "./mechanism";
import { fields, name } from "./editorInput";
import { objects } from "./query";
import type { Context } from "./types";

export const operations = { ...editSpecs, ...mechanismSpecs };
export const templatesList = templates.map(({ id, name, nameEn, revision }) => ({ id, name, nameEn, revision }));

export function context(): Context {
  const aliases = new Map<string, string>();
  return {
    aliases,
    issues: [],
    bind(alias, id) {
      name(alias, "alias");
      if (aliases.has(alias) && aliases.get(alias) !== id) throw Error("别名重复 " + alias);
      aliases.set(alias, id);
    },
    resolve(ref) {
      return aliases.get(ref) ?? ref;
    },
    id(mol, ref, kind) {
      const id = this.resolve(name(ref, kind));
      if (!objects(mol)[kind].some((obj) => obj.gpId === id))
        throw Object.assign(Error("未知对象 " + kind + " " + ref), { code: "NOT_FOUND", ids: [id] });
      return id;
    },
    template(id) {
      const t = templates.find((t) => t.id === id);
      if (!t) throw Error("未知模板。请查看 ghostpen template list。");
      return decodeDrawing(new TextEncoder().encode(JSON.stringify(t.document)), "ghostpen").mol;
    },
  };
}
export type Request = {
  cmd: string;
  version: string;
  args: string[];
  flags: Record<string, any>;
  data?: string;
  revision?: string;
  batch?: any;
};
const paper = ["width-mm", "dpi"];
const visual = ["visual", "strict", "height-mm"];
const output = ["out", "dry-run", "preview", "request-id", "labels", ...paper];
const edit = [...output, "base"];
const create = [...output, "ops", "smiles", "template"];
export const options: Record<string, string[]> = {
  new: create,
  draw: create,
  apply: [...edit, "ops"],
  import: output,
  clean: edit,
  "group replace": [...edit, "id", "with", "scope"],
  "arrow edit": [...edit, "id", "from", "to"],
  inspect: ["id", "step", "element", "neighbor", "charge", "map", "bond-order", "base"],
  preview: ["step", "labels", "out", "scale", "base", ...paper],
  export: ["out", "scale", "base", ...paper, ...visual],
  check: ["base", ...paper, ...visual],
  example: [],
  version: ["version"],
  help: ["help", "full"],
  schema: ["full"],
  "template list": [],
};
export function validateOptions(req: Request) {
  fields(req.flags, [...options[req.cmd], "json"]);
  const { flags: f, cmd } = req;
  if (cmd === "help" || cmd === "schema") return;
  if (f.strict && !f.visual) throw Error("--strict 需与 --visual 一起使用。");
  if (f.labels !== undefined && !["atoms", "none"].includes(f.labels)) throw Error("--labels 应为 atoms 或 none。");
  if (cmd !== "preview" && cmd !== "export" && cmd !== "check" && !f["dry-run"] &&
      [f.labels, ...paper.map(k => f[k])].some(v => v !== undefined))
    throw Error("预览选项仅适用于 --dry-run。");
  const physical = [...paper, "height-mm"].some(k => f[k] !== undefined);
  if (physical && cmd === "check" && !f.visual) throw Error("设置图稿尺寸时请使用 check --visual。");
  if (f["height-mm"] !== undefined && !f.visual) throw Error("--height-mm 需要 --visual。");
  if (f.scale !== undefined && (physical || f.visual)) throw Error("按实际尺寸出图请用 --dpi 取代 --scale。");
  if (f.dpi !== undefined && f["width-mm"] === undefined) throw Error("--dpi 需要 --width-mm。");
  for (const key of [...paper, "height-mm"]) {
    const v = Number(f[key]);
    if (f[key] !== undefined && (!Number.isFinite(v) || v <= 0 || v > 10000))
      throw Error("无效参数 --" + key);
  }
  if ((cmd === "preview" || cmd === "export") && (physical || f.visual)) {
    if (!/\.(svg|png)$/i.test(f.out ?? "")) throw Error("按实际尺寸出图需要 SVG 或 PNG。");
    if (f.dpi !== undefined && !/\.png$/i.test(f.out)) throw Error("--dpi 仅适用于 PNG。");
  }
  if (req.flags.preview && !/\.png$/i.test(req.flags.preview)) throw Error("--preview 需要新的 .png 路径。");
  if (req.flags.preview && !req.flags["dry-run"]) throw Error("--preview 需要 --dry-run。");
}
export function toBatch(req: Request) {
  const { cmd, flags: f } = req;
  const one = (op: object) => ({ version: 1, ops: [op], base: f.base, requestId: f["request-id"] });
  if (cmd === "clean") return one({ op: "scheme.clean" });
  if (cmd === "group replace")
    return one({ op: "group.replace", target: name(f.id, "--id"), value: name(f.with, "--with"), scope: f.scope });
  if (cmd === "arrow edit") {
    if (!!f.from === !!f.to) throw Error("请使用 --from 或 --to 其中一个，参数为 atom:ID 或 bond:ID。");
    const [, kind, id] = /^(atom|bond):(.+)$/.exec(f.from || f.to) ?? [];
    if (!id) throw Error("请使用 atom:ID 或 bond:ID。");
    return one({ op: "arrow.setAnchor", arrow: f.id, end: f.from ? "from" : "to", [kind]: id });
  }
  if (["smiles", "template", "ops"].filter((k) => f[k] !== undefined).length !== 1)
    throw Error("请选择一种来源，--ops FILE|-、--smiles 或 --template。");
  if (f.smiles !== undefined) return one({ op: "molecule.add", smiles: f.smiles, as: "m" });
  if (f.template !== undefined) return one({ op: "template.insert", template: f.template, as: "t" });
  const b = req.batch;
  fields(b, ["version", "ops", "base", "requestId"]);
  if (b.version !== 1 || !Array.isArray(b.ops) || !b.ops.length) throw Error("需要 {version:1, ops:[...]} 格式的批次。");
  if ((b.base && f.base && b.base !== f.base) || (b.requestId && f["request-id"] && b.requestId !== f["request-id"]))
    throw Error("base 或请求标识冲突。");
  return { ...b, base: b.base ?? f.base, requestId: b.requestId ?? f["request-id"] };
}
