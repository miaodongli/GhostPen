// Plain, index-free native document data. The desktop codec can validate and round-trip
// it without loading the CLI, running chemistry checks, or replaying any editing commands.
export type Link = [string, string];
export type Change =
  | { a: string; b: string; order: number }
  | { atom: string; charge?: number; pairs?: number; radical?: number; hydrogens?: number | null };
export type Step = {
  id: string;
  mode: "derive" | "define";
  from?: string;
  complete: boolean;
  reactants: string[];
  products: string[];
  arrows: string[];
  // Previous products -> independent reactants, then reactants -> products.
  copies: Link[];
  mapping: Link[];
  changes: Change[];
  // Each entry holds [gpId, normalized chemical state]. Geometry is deliberately excluded.
  baseline: Link[];
};
export type Mechanism = { steps: Step[] };

export const validId = (s: unknown): s is string => typeof s === "string" && /^[\w-]{1,96}$/.test(s);
function requireValid(valid: unknown): asserts valid {
  if (!valid) throw new Error("GhostPen 机理数据无效。");
}
function uniqueIds(v: unknown): asserts v is string[] {
  requireValid(Array.isArray(v) && v.every(validId) && new Set(v).size === v.length);
}
function links(v: Link[], left: Set<string>, right: Set<string>) {
  requireValid(Array.isArray(v));
  const src = new Set<string>(),
    dst = new Set<string>();
  for (const pair of v) {
    requireValid(Array.isArray(pair) && pair.length === 2);
    const [a, b] = pair;
    requireValid(left.has(a) && right.has(b) && !src.has(a) && !dst.has(b));
    src.add(a);
    dst.add(b);
  }
}
const integer = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

export function validateChanges(changes: Change[], left: Set<string>) {
  requireValid(Array.isArray(changes));
  const seen = new Set<string>();
  for (const c of changes) {
    requireValid(c && typeof c === "object");
    if ("a" in c) {
      requireValid(
        Object.keys(c).every((k) => ["a", "b", "order"].includes(k)) &&
          c.a !== c.b &&
          left.has(c.a) &&
          left.has(c.b) &&
          integer(c.order, 0, 3)
      );
      const key = [c.a, c.b].sort().join("/");
      requireValid(!seen.has(key));
      seen.add(key);
    } else {
      requireValid(left.has(c.atom) && Object.keys(c).length > 1);
      for (const [name, v] of Object.entries(c)) {
        if (name === "atom") continue;
        const key = c.atom + ":" + name;
        requireValid(
          !seen.has(key) &&
            ((name === "charge" && integer(v, -8, 8)) ||
              (name === "pairs" && integer(v, 0, 4)) ||
              (name === "radical" && integer(v, 0, 3)) ||
              (name === "hydrogens" && (v === null || integer(v, 0, 8))))
        );
        seen.add(key);
      }
    }
  }
}

export function readMechanism(value: unknown): Mechanism {
  const m = value as Mechanism;
  requireValid(m && Array.isArray(m.steps));
  const known = new Map<string, Set<string>>();
  for (const s of m.steps) {
    requireValid(
      s &&
        validId(s.id) &&
        !known.has(s.id) &&
        (s.mode === "derive" || s.mode === "define") &&
        typeof s.complete === "boolean"
    );
    uniqueIds(s.reactants);
    uniqueIds(s.products);
    uniqueIds(s.arrows);
    requireValid(s.reactants.length && s.products.length && (s.from === undefined || known.has(s.from)));
    const left = new Set(s.reactants),
      right = new Set(s.products);
    requireValid(!s.products.some((id) => left.has(id)));
    if (s.from) requireValid(!s.reactants.some((id) => known.get(s.from!)!.has(id)));
    links(s.copies, known.get(s.from!) ?? new Set(), left);
    links(s.mapping, left, right);
    if (s.mode === "derive") requireValid(s.mapping.length === left.size && left.size === right.size);
    validateChanges(s.changes, left);
    const ids = new Set([...left, ...right]);
    requireValid(Array.isArray(s.baseline) && s.baseline.length === ids.size);
    for (const entry of s.baseline)
      requireValid(Array.isArray(entry) && entry.length === 2 && ids.delete(entry[0]) && typeof entry[1] === "string");
    known.set(s.id, right);
  }
  // A desktop deletion may leave references missing. Keep the evidence for check/sync.
  return m;
}
