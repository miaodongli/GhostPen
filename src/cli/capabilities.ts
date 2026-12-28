import type { Spec } from "./types";
import { atomBounds } from "./editorInput";
import { ARROW_KINDS } from "../octet/render";
import { MAX_TEXT } from "../octet/richtext";
import { LIMITS } from "../octet/docstyle";

type Effect = "describe" | "read" | "create" | "edit" | "export";
const native = ["ghostpen"], image = ["svg", "png"], exchange = ["cdx", "cdxml"];
const file = (effect: Effect, inputs: string[] = [], outputs: string[] = []) => ({ effect, inputs, outputs });
const metadata = file("describe");
const editing = file("edit", native, native);
const creating = file("create", [], native);
const commands = {
  version: metadata, help: metadata, schema: metadata, "template list": metadata, example: metadata,
  new: creating, draw: creating, import: file("create", [...native, ...exchange, "mol"], native),
  apply: editing, "group replace": editing, "arrow edit": editing, clean: editing,
  inspect: file("read", native), check: file("read", native),
  preview: file("export", native, image), export: file("export", native, [...image, ...exchange]),
};
const booleanFlags = ["json", "help", "full", "version", "dry-run", "visual", "strict"];
const flagRules: Record<string, object> = {
  "width-mm": { type: "number", exclusiveMinimum: 0, maximum: 10000 },
  "height-mm": { type: "number", exclusiveMinimum: 0, maximum: 10000, requires: ["visual"] },
  dpi: { type: "number", exclusiveMinimum: 0, maximum: 10000, requires: ["width-mm"], imageFormat: "png" },
  scale: { type: "number", excludes: ["width-mm", "height-mm", "dpi", "visual"], imageFormat: "png" },
  labels: { enum: ["atoms", "none"] },
  strict: { type: "boolean", requires: ["visual"] },
  preview: { type: "new-file", format: "png", requires: ["dry-run"] },
  out: { type: "new-file" }, ops: { type: "local-json-or-stdin", version: 1 },
  base: { type: "content-revision" },
};

const interval = ([minimum, maximum]: number[]) => ({ type: "number", minimum, maximum });
const point = { type: "array", minItems: 2, maxItems: 2, items: { type: "number", exclusiveMinimum: -1e6, exclusiveMaximum: 1e6 } };
const ref = { type: "string", minLength: 1 };
const refs = { type: "array", items: ref };
const heads = { enum: ["none", "full", "left", "right"] };
const length = interval(LIMITS.bond.map(n => n * 25.4 / 72));
function parameter(op: string, k: string): object {
  if (op === "bond.draw" && (k === "from" || k === "to")) return { oneOf: [ref, point] };
  if (op === "atom.mark" && k === "delta") return { enum: [-1, 1] };
  if (Object.hasOwn(atomBounds, k)) return {
    ...interval(atomBounds[k as keyof typeof atomBounds]), type: ["integer", "null"],
  };
  if (op === "molecule.add" && (k === "atoms" || k === "bonds"))
    return { type: "array", items: {type:"object"}, ...(k === "atoms" ? {minItems:1, maxItems:1000} : { requires:["atoms"] }) };
  if (op === "arrow.create" && ["from","to"].includes(k)) return {
    oneOf: [point, { type:"object", keys:["atom","bond","pair","dot","point"] }],
  };
  if (op === "step.sync" && k === "to") return refs;
  if (["atoms","bonds","arrows","captions","shapes","reactants","products","molecules","carry"].includes(k)) return refs;
  if (["atom","caption","arrow","dot","pair","target","fixed"].includes(k)) return ref;
  if (["point","pivot","delta","offset","inputOffset","toward"].includes(k)) return point;
  if (["free","confirmExpanded","complete","aromatic"].includes(k)) return { type:"boolean" };
  if (["names","inputNames","positions"].includes(k)) return {type:"object"};
  if (["copies","mapping"].includes(k)) return {type:"array",items:{...refs,minItems:2,maxItems:2}};
  switch (k) {
    case "grid": return { enum: ["chemical", "square"] };
    case "zoom": return interval([.2, 5]);
    case "snap": return { type: "boolean" };
    case "action": return { enum: ["place", "move", "erase"] };
    case "mark": return { enum: ["charge", "pair", "pair0", "pair1", "pair2", "pair3"] };
    case "angles": return {type:["object","null"]};
    case "bond": return op === "bond.length" ? ref : { oneOf:[ref,{...refs,minItems:2,maxItems:2}] };
    case "changes": return {type:"array",items:{type:"object"}};
    case "samples": return { type:"array", items:point, minItems:1, maxItems:4096, excludes:["route"] };
    case "order": return {enum:[1,1.5,2,3,4]};
    case "stereo": return {enum:[0,1,6]};
    case "kind": return {enum:op === "arrow.setHead" ? ["curved","double","fishhook"] : ARROW_KINDS};
    case "end": return op === "arrow.style" ? heads : {enum:["from","to"]};
    case "start": return heads;
    case "style": return {enum:["solid","dashed","bold","wavy"]};
    case "ratio": return {enum:[.5,.75,1,1.5,2]};
    case "size": return {type:"integer",minimum:3,maximum:8};
    case "index": return {type:"integer",minimum:0};
    case "t": return {type:"number",exclusiveMinimum:0,exclusiveMaximum:1};
    case "part": return {enum:["at","c1","c2","remove","split"]};
    case "side": return {enum:["above","below"]};
    case "scope": return {enum:op === "step.sync" ? ["copies","downstream"] : ["local","slot"]};
    case "step": return {type:["string","integer"]};
    case "text": return {type:"string", maxLength:MAX_TEXT};
    case "route": return {type:"object",keys:["side","approach","curvature","clearance"],curvature:interval([-1.2,1.2])};
    case "labelPt": case "captionPt": return interval(LIMITS.labelSize);
    case "linePt": return interval(LIMITS.line);
    case "bondMm": case "lengthMm": return length;
    case "spacingPct": return {...interval([0,100]), documentRange:[5,40]};
    case "pairMode": return {enum:["reaction","minimal","lewis","drawn"], documentOnly:true};
    case "degrees": return interval([-1e6,1e6]);
    case "scale": return interval([.01,100]);
    default: return ref;
  }
}

export function describeCapabilities(options: Record<string, string[]>, specs: Spec) {
  const entries = Object.entries(options).map(([cmd, flags]) => {
    if (!Object.hasOwn(commands, cmd)) throw Error("未声明此命令的影响范围 " + cmd);
    const info = commands[cmd as keyof typeof commands];
    const parameters = Object.fromEntries(flags.map(k => [k, flagRules[k] ?? { type: booleanFlags.includes(k) ? "boolean" : "string" }]));
    const required = cmd === "apply" ? ["ops"]
      : cmd === "group replace" ? ["id", "with", "base"] : cmd === "arrow edit" ? ["id", "base"]
      : cmd === "clean" ? ["base"] : info.effect === "export" ? ["out"] : [];
    const oneOf = cmd === "new" || cmd === "draw" ? ["template", "smiles", "ops"] :
      cmd === "arrow edit" ? ["from", "to"] : undefined;
    return [cmd, { ...info, parameters, required, oneOf,
      requiresBase: info.effect === "edit",
      inPlaceWithoutOut: info.effect === "edit",
      requiresOutUnlessDryRun: info.effect === "create",
      mayProducePrivatePreview: flags.includes("preview"),
    }];
  });
  return {
    schemaVersion: 1, protocol: 1, localOnly: true,
    maxInputBytes: 64 * 1024 * 1024,
    commands: Object.fromEntries(entries),
    operations: Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, {
      effect: "edit", required: spec.required ?? [], optional: spec.optional ?? [],
      parameters: Object.fromEntries([...(spec.required ?? []), ...(spec.optional ?? [])].map(k => [k, parameter(key,k)])),
      ...(key === "ring.add" ? { oneOf: ["atom", "bond", "point"], size: { type: "integer", minimum: 3, maximum: 8 } } : {}),
      ...(key === "molecule.add" ? { oneOf: ["smiles", "molfile", "atoms"] } : {}),
      ...(key === "group.replace" ? { oneOf: ["value", "atoms"] } : {}),
    }])),
  };
}
