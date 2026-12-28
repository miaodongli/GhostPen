import type { Mol } from "../octet/render";
import { applyEdit } from "./editor";
import { fields } from "./editorInput";
import { operations } from "./protocol";
import { applyMechanism, isMechanismOp } from "./mechanism";
import type { Context, Issue } from "./types";

export function classify(issues: Issue[]) {
  const errors = issues.filter((i) => i.severity === "error");
  return {
    ok: !errors.length,
    errors,
    warnings: issues.filter((i) => i.severity === "warning"),
    unchecked: issues.filter((i) => i.severity === "unchecked"),
  };
}

function verifyOperation(op: any) {
  if (typeof op?.op !== "string" || !Object.hasOwn(operations, op.op)) throw Error("未知操作 " + op?.op + "。请用 ghostpen schema 查询。");
  const spec = operations[op.op];
  fields(op, ["op", ...(spec.required ?? []), ...(spec.optional ?? [])]);
  for (const key of spec.required ?? []) if (op[key] === undefined) throw Error(op.op + " 缺少字段 " + key);
}

// Apply to a draft only. The caller owns validation, revision and persistence.
export async function applyOperations(mol: Mol, ops: unknown[], ctx: Context, step?: (index: number) => void | Promise<void>) {
  if (!Array.isArray(ops) || !ops.length) throw Error("ops 必须是非空数组。");
  for (const [index, value] of ops.entries()) {
    if (step) await step(index + 1);
    verifyOperation(value);
    const op = value as { op: string };
    mol = isMechanismOp(op.op) ? applyMechanism(mol, op, ctx) : await applyEdit(mol, op, ctx);
  }
  return mol;
}
