import { nothing, type Selection } from "./chemistry";
import { reconcileEditor } from "./editorState";
import { EMPTY } from "./octet/edit";
import type { Mol } from "./octet/render";
import type { Viewport } from "./Canvas";
import type { TemplateStore } from "./library";
import type { Format } from "./document";

export type Actor = "human" | "agent";
type Change = "drawing" | "selection" | "document" | "saved";
type Entry = { mol: Mol; view?: Viewport };
type State = {
  mol: Mol;
  selection: Selection;
  name: string;
  version: number;
  resultId: string;
};
type View = {
  viewport: Viewport;
  layer: () => SVGGElement | null;
  fit: () => void;
  restore: (view: Viewport) => void;
  reset: () => void;
  notice: (message: string) => void;
  editing: (actor: Actor) => boolean;
  selectTool: () => void;
  proof: (png: string | undefined) => void;
};

export interface EditorHost {
  session: DrawingSession;
  templates: TemplateStore;
  readonly path?: string;
  managesChanges?: boolean;
  newDrawing(): Promise<void>;
  open(): Promise<void>;
  save(format: Format | "png", saveAs: boolean): Promise<boolean>;
  onClose?(request: () => void): () => void;
  quit?(): void;
  proof?(): Promise<void>;
  check?(): Promise<void>;
  batch?(ops: unknown[], base: number): Promise<void>;
}

export const missingEndpoints = (m: Mol) =>
  m.arrows?.reduce((n, a) => n + Number(!!a.fromMissing) + Number(!!a.toMissing), 0) ?? 0;
export const missingLabel = "箭头端点缺少锚点，点击橙色标记重新指定。";

function sameSelection(a: Selection, b: Selection) {
  return (["atoms", "bonds", "items"] as const).every(key =>
    a[key].size === b[key].size && [...a[key]].every(id => b[key].has(id)));
}

// One session owns the editable drawing. Changes to the view never advance
// its version. Selection changes invalidate outstanding operations but do
// not mark a document dirty or occupy an undo step.
export class DrawingSession {
  private current: State = { mol: EMPTY, selection: nothing(), name: "未命名", version: 0, resultId: crypto.randomUUID() };
  private baseline: Mol | undefined = EMPTY;
  private undo: Entry[] = [];
  private redo: Entry[] = [];
  private listeners = new Set<() => void>();
  view?: View;
  changed?: (change: Change, actor: Actor) => void;

  get state() { return this.current; }
  get dirty() { return this.current.mol !== this.baseline; }
  get canUndo() { return this.undo.length > 0; }
  get canRedo() { return this.redo.length > 0; }

  read = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(change: Change, actor: Actor, values: Partial<State>) {
    const next = { ...this.current, ...values };
    if (change !== "saved") {
      next.version++;
      next.resultId = crypto.randomUUID();
      this.view?.proof(undefined);
    }
    this.current = next;
    for (const listener of this.listeners) listener();
    this.changed?.(change, actor);
  }

  select = (selection: Selection, actor: Actor = "human") => {
    if (!sameSelection(this.current.selection, selection)) this.update("selection", actor, { selection });
  };

  commit(mol: Mol, { fit, actor = "human", selection }: { fit?: boolean; actor?: Actor; selection?: Selection } = {}) {
    const previous = this.current.mol;
    if (mol === previous) {
      if (selection) this.select(selection, actor);
      if (fit) this.view?.fit();
      return;
    }
    // Keep step baselines when the manual editor rebuilds a drawing.
    if (previous.gpMechanism && !mol.gpMechanism) mol = { ...mol, gpMechanism: previous.gpMechanism };
    const next = reconcileEditor(previous, mol);
    this.undo = [...this.undo.slice(-99), { mol: previous, view: fit ? this.view?.viewport : undefined }];
    this.redo = [];
    this.update("drawing", actor, { mol: next, selection: selection ?? this.current.selection });
    if (missingEndpoints(next) > missingEndpoints(previous)) this.view?.notice(missingLabel);
    if (fit) this.view?.fit();
  }

  traverse(undo: boolean, actor: Actor = "human") {
    const entry = (undo ? this.undo : this.redo).pop();
    if (!entry) return false;
    (undo ? this.redo : this.undo).push({ mol: this.current.mol, view: entry.view ? this.view?.viewport : undefined });
    this.update("drawing", actor, { mol: entry.mol, selection: nothing() });
    if (entry.view) this.view?.restore(entry.view);
    this.view?.notice(missingEndpoints(entry.mol) ? missingLabel : "");
    return true;
  }

  replace(mol: Mol, name: string, dirty = false, actor: Actor = "human") {
    this.undo = [];
    this.redo = [];
    this.baseline = dirty ? undefined : mol;
    this.view?.reset();
    this.update("document", actor, { mol, name, selection: nothing() });
    this.view?.fit();
  }

  saved(name: string, version: number) {
    if (version !== this.current.version) return false;
    this.baseline = this.current.mol;
    this.update("saved", "human", { name });
    return true;
  }
}
