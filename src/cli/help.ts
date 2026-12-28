import { describeCapabilities } from "./capabilities";
import { operations, options, type Request } from "./protocol";

const startExample = "ghostpen example darzens --json | ghostpen new --ops - --out reaction.ghostpen";
const examples = [
  startExample,
  "ghostpen inspect reaction.ghostpen --step 2 --element O --json",
  "ghostpen preview reaction.ghostpen --step 2 --labels atoms --out step2.png",
  "ghostpen check reaction.ghostpen --json",
  "ghostpen check reaction.ghostpen --visual --strict --width-mm 83 --height-mm 233",
  "ghostpen export reaction.ghostpen --visual --strict --width-mm 83 --dpi 600 --out figure.png",
  "ghostpen apply reaction.ghostpen --ops edits.json --dry-run",
  "ghostpen apply reaction.ghostpen --ops edits.json",
  "ghostpen export reaction.ghostpen --out reaction.svg",
  "ghostpen new --template sn2 --out substitution.ghostpen",
  "ghostpen draw --smiles '[CH3:1][C:2](=[O:3])[CH3:4]' --out ketone.ghostpen",
];

const workflows = {
  new: "从 SMILES、模板或批量指令新建 .ghostpen 图稿。",
  import: "将 MOL、CDX、CDXML 或原生文件导入新图稿。",
  inspect: "编辑前查询对象标识和已保存的版本。",
  apply: "以指定版本为基础试改或提交一批操作。",
  preview: "生成校样，可选原子编号。",
  check: "检查化学结构，可选最终版面检查。",
  export: "将 SVG、PNG、CDX 或 CDXML 导出到新路径。",
};
const groups = [...new Set(Object.keys(operations).map(op => op.split(".")[0]))].sort();
const next = "ghostpen schema GROUP 列出操作，ghostpen schema GROUP.OP 查看参数和示例。";
const create = "(--smiles TEXT | --template ID | --ops FILE|-) (--out NEW.ghostpen | --dry-run)";
const usage: Record<string, string> = {
  new: create,
  draw: create,
  import: "FILE (--out NEW.ghostpen | --dry-run)",
  inspect: "FILE.ghostpen [--step ID] [--element O] [--neighbor C] [--bond-order 2]",
  apply: "FILE.ghostpen --ops FILE|- [--base REV] [--dry-run] [--out NEW.ghostpen]",
  preview: "FILE.ghostpen [--step ID] [--labels atoms|none] --out NEW.png|svg",
  check: "FILE.ghostpen [--base REV] [--visual [--strict] [--width-mm W]]",
  export: "FILE.ghostpen [--base REV] [--visual [--strict]] --out NEW.svg|png|cdx|cdxml",
  clean: "FILE.ghostpen --base REV [--out NEW.ghostpen]",
  "group replace": "FILE.ghostpen --base REV --id ID --with Ph [--scope local|slot]",
  "arrow edit": "FILE.ghostpen --base REV --id ID (--from END | --to END)  END=atom:ID|bond:ID",
  help: "[COMMAND | GROUP | GROUP.OP | --full] [--json]",
  schema: "[GROUP | GROUP.OP | --full] [--json]",
  version: "[--json]",
  "template list": "[--json]",
  example: "darzens --json",
};
const batch = {
  version: 1,
  base: "<来自 inspect 的版本，新建时省略>",
  requestId: "<可选的唯一重试标识>",
  ops: [{ op: "text.add", point: [0, 1], text: "example" }],
};
const coordinates = "[x,y] 以键长为单位，y 向上。批内别名 as 和 alias:map 是临时引用。重新打开后，用 inspect 查询稳定标识。步骤可传标识或从 1 开始的序号。";
const checks = "有错误时拒绝写入。请复核警告和未检查项。图稿校验无法证明机理正确。";

export function help(req: Request) {
  const key = req.args.join(" ");
  if (req.flags.full) {
    if (req.args.length) throw Error("使用 --full 时请省略主题。");
    return fullHelp(req);
  }
  const header = { ok: true, product: "GhostPen", version: req.version, protocol: 1 };
  if (!req.args.length) {
    if (req.cmd === "schema") return { ...header, groups, next };
    return {
      ...header, commands: workflows,
      usage: "用 ghostpen help COMMAND 查参数。标准输出为 JSON。桌面版无参数时打开窗口。",
      next: "用 ghostpen schema 查看操作分组。" + next,
      full: "ghostpen help --full --json",
    };
  }
  if (groups.includes(key)) return {
    ...header, group: key,
    operations: Object.keys(operations).filter(op => op.startsWith(key + ".")).sort(),
    next: "用 ghostpen schema GROUP.OP 查看参数和示例。",
  };
  if (Object.hasOwn(operations, key)) {
    const spec = operations[key];
    const detail = describeCapabilities({}, { [key]: spec }).operations[key];
    return { ok: true, operation: key, ...spec, ...detail };
  }
  if (!Object.hasOwn(options, key)) throw Error("未知主题。请先查看 ghostpen help 或 ghostpen schema。");
  const info = describeCapabilities({ [key]: options[key] }, {}).commands[key];
  const editing = info.effect === "edit";
  const creating = key === "new" || key === "draw";
  return {
    ...header, command: key, usage: "ghostpen " + key + " " + usage[key], ...info,
    ...(creating || key === "apply" ? {
      groups, next, coordinates,
      batch: creating ? { version: 1, ops: [operations["atom.add"].example] } : batch,
    } : {}),
    ...(creating ? { templates: "ghostpen template list", example: startExample } : {}),
    ...(editing ? {
      save: "先用 inspect 查版本。--dry-run 仅预览，--out 写入新副本，默认原位更新并保留一份 .bak。",
    } : {}),
    ...(key === "apply" ? {
      revision: "在批次中提供 base 或传 --base。重试时使用原来的 base、requestId 和操作。",
    } : {}),
    ...(key === "inspect" ? {
      filters: "按原子筛选时不返回箭头和标注，匹配数见 scope.matches。将 revision 用作 --base。",
    } : {}),
    ...(key === "preview" ? { labels: "预览默认显示原子编号。使用 --labels none 查看无编号成图。" } : {}),
    ...(key === "check" || key === "export" ? {
      checks, visual: "用 --visual --strict 检查最终尺寸。检查和导出请使用相同的 --base 和尺寸。",
    } : {}),
  };
}

// Explicit compatibility view for clients that need the entire registry.
function fullHelp(req: Request) {
  return {
    ok: true,
    product: "GhostPen",
    version: req.version,
    protocol: 1,
    usage:
      "ghostpen COMMAND [FILE] [OPTIONS]。标准输出为 JSON，写入被阻止时退出码非零。桌面版无参数时打开窗口，--diagnose 查看环境。",
    commands: options,
    capabilities: describeCapabilities(options, operations),
    input:
      "new/draw 从 --smiles、--template、--ops FILE|- 中选一项，配合 --out NEW.ghostpen。导入用 import FILE.mol|cdx|cdxml|ghostpen --out NEW.ghostpen。apply FILE.ghostpen --ops FILE|- 需要从 inspect 取得 base。",
    batch,
    edit: "使用 apply、clean、group replace --id ID --with Ph [--scope local|slot] 或 arrow edit --id ID --to atom:ID|bond:ID。快捷命令需要 --base REV。默认原位修改并保留 .bak，--out 写新文件。--dry-run 返回编号预览，可选 --preview PATH.png。重试时保持请求和原始 base 不变。",
    coordinates,
    read: "inspect --element C --neighbor O --bond-order 2 --charge 0 按同一根键筛选。counts 和 steps 涵盖全图，scope.matches 统计返回对象。查看箭头和标注时省略原子筛选。preview --labels atoms|none --out FILE.png|svg 生成预览。export --out FILE.svg|png|cdx|cdxml 导出。--base 可锁定输入版本，PNG 的 --scale 默认 2。",
    publication: "CLI 新图默认为 style.set pairMode=reaction。inspect 同时返回 visiblePairs 和实际存储的 pairs。preview 与试改可用 --labels atoms|none。SVG 和 PNG 可指定 --width-mm W，PNG 此时用 --dpi N 取代 --scale。check/export --visual 检查成图，--height-mm H 限制高度。--visual --strict 会阻止已确认的错误，警告需复核。两个命令使用相同的 --base REV。样式为图稿设置，最终尺寸见 metrics。",
    checks,
    examples,
    operations,
  };
}
