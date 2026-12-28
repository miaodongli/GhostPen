import type { Mol } from "../octet/render";

export type Issue = {
  severity: "error" | "warning" | "unchecked";
  code: string;
  message: string;
  step?: string;
  ids?: string[];
  [key: string]: unknown;
};
export type Spec = {
  [op: string]: { description: string; example: Record<string, unknown>; required?: string[]; optional?: string[] };
};
export type Context = {
  // Reference an existing ID, batch alias, or "molecule:map" alias.
  resolve(ref: string): string;
  // Bind alias to an ID. Duplicate different bindings are rejected.
  bind(alias: string, id: string): void;
  aliases: Map<string, string>;
  // Resolve an object by alias to its stable id, checking existence.
  id(mol: Mol, ref: string, kind: "atom" | "bond" | "arrow" | "caption" | "shape"): string;
  // Synchronous template lookup, returns a fresh drawing.
  template(id: string): Mol;
  issues: Issue[];
};
