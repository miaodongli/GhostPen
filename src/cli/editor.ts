import { applyStyle, styleSpecs } from "./styleOps";
import { routeArrow } from "../arrowRoute";
import { drawBond, rotateTerminal } from "../gestures";
import { eraseAtomMark, markPosition, moveAtomMark, placeCharge, placePair } from "../marks";
import { arrowKindPatch, putText, reverseArrow, shiftSelection, type Selection } from "../chemistry";
import { cleanupGroups } from "../cleanup";
import { executeEdit, placementAfter, type EditCommand, type EndInput } from "../commands";
import { anchorMarks, BOND_PX } from "../drawing";
import { anchorRef, reconcileEditor, type Endpoint } from "../editorState";
import { addRing, deleteChosen, extractSelection, pos, updateArrow } from "../octet/edit";
import { tieable } from "../octet/arrowlink";
import { ARROW_KINDS, takesHeads, type Arrow, type Mol } from "../octet/render";
import { MAX_TEXT } from "../octet/richtext";
import { atomFields, fields, name, newAtom, point, readMolecule, updateAtom, updateBond } from "./editorInput";
import type { Context } from "./types";
export { editSpecs } from "./editorSpecs";

function refs(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw Error("请提供由对象引用组成的数组。");
  return value.map((x) => name(x, "reference"));
}

function end(value: unknown): Endpoint {
  if (value !== "from" && value !== "to") throw Error("端点 end 应为 from 或 to。");
  return value;
}

function stroke(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 4096) throw Error("请提供 1 至 4096 个路径采样点。");
  return { samples: value.map(point), tolerance: 1.6 / BOND_PX };
}

// The desktop eraser also prunes implicit terminal carbons. CLI edits are
// reference-based: a broken bond must never consume either endpoint.
function eraseOnly(mol: Mol, s: Selection) {
  if (mol.captions?.some((c) => c.on && s.items.has(c.on.arrow) && !s.items.has(c.id)))
    throw Error("请先移除关联的反应条件，或将其一同列入 selection.delete。");
  const bonds = mol.bonds.filter((b, i) => !s.bonds.has(i) && !b.atoms.some((j) => s.atoms.has(j)));
  const result = deleteChosen({ ...mol, bonds }, s.atoms, s.items);
  if (
    result.atoms.length !== mol.atoms.length - s.atoms.size ||
    result.bonds.length !== bonds.length ||
    mol.captions?.some((c) => !s.items.has(c.id) && !result.captions?.some((a) => a.gpId === c.gpId))
  )
    throw Error("删除会影响选区外的对象。");
  return reconcileEditor(mol, result);
}

export async function applyEdit(mol: Mol, op: any, ctx: Context): Promise<Mol> {
  if (Object.hasOwn(styleSpecs, op.op)) return applyStyle(mol, op, ctx);
  const id = (ref: string, kind: Parameters<Context["id"]>[2]) => ctx.id(mol, name(ref, kind), kind);
  function atom(ref: string) {
    const key = id(ref, "atom");
    return mol.atoms.findIndex((a) => a.gpId === key);
  }
  const bind = (alias: unknown, value: string) => {
    if (alias !== undefined) ctx.bind(name(alias, "as"), value);
  };
  function bond(ref: string | string[]) {
    if (Array.isArray(ref)) {
      if (ref.length !== 2) throw Error("请提供键的标识或一对原子引用。");
      const [i, j] = ref.map(atom);
      const k = mol.bonds.findIndex((b) => i !== j && b.atoms.includes(i) && b.atoms.includes(j));
      if (k < 0) throw Error("指定的两个原子之间没有键。");
      return k;
    }
    const key = id(ref, "bond");
    return mol.bonds.findIndex((b) => b.gpId === key);
  }
  function arrow() {
    const key = id(op.arrow, "arrow");
    return mol.arrows!.find((a) => a.gpId === key)!;
  }
  function caption() {
    const key = id(op.caption, "caption");
    return mol.captions!.find((c) => c.gpId === key)!;
  }
  function endpoint(input: any): EndInput {
    if (Array.isArray(input)) return { point: point(input) };
    fields(input, ["point", "atom", "bond", "dot", "pair"]);
    const p = input.point === undefined ? undefined : point(input.point);
    if (input.dot !== undefined || input.pair !== undefined) {
      if (input.bond !== undefined || p || (input.dot !== undefined && input.pair !== undefined))
        throw Error("请选择原子上的一个电子点或一对孤对电子。");
      const a = mol.atoms[atom(input.atom)],
        atomId = a.gpId!;
      if (input.dot !== undefined)
        return { anchor: { kind: "electron", atomId, dotId: ctx.resolve(name(input.dot, "dot")) } };
      const pair = name(input.pair, "pair");
      return { anchor: { kind: "lonePair", atomId, pairId: a.gpPairs?.[pair] ?? ctx.resolve(pair) } };
    }
    if (input.bond !== undefined && input.atom !== undefined) throw Error("每个端点只能指定一个锚点。");
    if (input.atom !== undefined) return { point: p, anchor: { kind: "atom", atomId: id(input.atom, "atom") } };
    if (input.bond !== undefined)
      return { point: p, anchor: { kind: "bond", bondId: mol.bonds[bond(input.bond)].gpId! } };
    if (!p) throw Error("请指定一个坐标点或锚点。");
    return { point: p };
  }
  function edit(command: EditCommand) {
    const result = executeEdit(mol, command);
    for (const message of result.warnings) ctx.issues.push({ severity: "warning", code: "EDITOR_WARNING", message });
    return result.mol;
  }
  function selection(input: any): Selection {
    const atoms = new Set(refs(input.atoms).map(atom));
    const bonds = new Set(refs(input.bonds).map(bond));
    const arrowIds = new Set(refs(input.arrows).map((a) => id(a, "arrow")));
    const shapeIds = new Set(refs(input.shapes).map((a) => id(a, "shape")));
    const captionIds = new Set(refs(input.captions).map((a) => id(a, "caption")));
    const items = new Set([
      ...(mol.arrows ?? []).filter((a) => arrowIds.has(a.gpId!)).map((a) => a.id),
      ...(mol.shapes ?? []).filter((s) => shapeIds.has(s.gpId!)).map((s) => s.id),
      ...(mol.captions ?? []).filter((c) => captionIds.has(c.gpId!)).map((c) => c.id),
    ]);
    if (!atoms.size && !bonds.size && !items.size) throw Error("选区不能为空。");
    return { atoms, bonds, items };
  }

  switch (op.op) {
    case "atom.mark": {
      const i = atom(op.atom), mark = name(op.mark, "mark");
      if (op.snap !== undefined && typeof op.snap !== "boolean") throw Error("snap 应为布尔值。");
      const at = op.point === undefined ? undefined : point(op.point);
      if (op.snap !== undefined && !at) throw Error("启用吸附时必须提供坐标点。");
      if (op.action === "place") {
        const charge = mark === "charge";
        if (charge ? ![-1,1].includes(op.delta) : (mark !== "pair" || op.delta !== undefined))
          throw Error("可放置孤对电子，或使用 delta 为 +1 或 -1 的电荷标记。");
        const next = charge ? placeCharge(mol, i, op.delta, at, op.snap) : placePair(mol, i, at, op.snap);
        if (next === mol) throw Error("此原子无法再添加标记。");
        return reconcileEditor(mol, next);
      }
      if (op.delta !== undefined || !/^(charge|pair[0-3])$/.test(mark) ||
          !markPosition(anchorMarks(mol), i, mark)) throw Error("请选择可见的电荷或孤对电子。");
      const target = { atom: i, mark };
      if (op.action === "move" && at) return reconcileEditor(mol, moveAtomMark(mol, target, at, op.snap ?? false));
      if (op.action === "erase" && !at) return reconcileEditor(mol, eraseAtomMark(mol, target));
      throw Error("移动时请提供 point，擦除时请省略 point。");
    }
    case "bond.draw": {
      const zoom = op.zoom ?? 1;
      if (!Number.isFinite(zoom) || zoom < .2 || zoom > 5) throw Error("缩放倍数 zoom 应在 0.2 到 5 之间。");
      if (op.grid !== undefined && !["chemical","square"].includes(op.grid)) throw Error("不支持此网格类型。");
      const a = Array.isArray(op.from) ? undefined : atom(op.from);
      const b = op.to === undefined || Array.isArray(op.to) ? undefined : atom(op.to);
      const from = a === undefined ? point(op.from) : pos(mol, a);
      const to = b !== undefined ? pos(mol, b) : op.to === undefined ? from : point(op.to);
      const spec = updateBond({ atoms: [0, 1], type: 1 }, op);
      return reconcileEditor(mol, drawBond(mol, from, to, zoom, spec, a, b, op.grid));
    }
    case "arrow.detach": {
      const selection = { atoms: new Set<number>(), bonds: new Set<number>(), items: new Set([arrow().id]) };
      return reconcileEditor(mol, shiftSelection(mol, selection, point(op.delta ?? [0,0])));
    }
    case "selection.erase": {
      const s = selection(op);
      return reconcileEditor(mol, deleteChosen(mol, s.atoms, s.items, s.bonds));
    }
    case "arrow.reverse":
      return reconcileEditor(mol, reverseArrow(mol, arrow()));
    case "arrow.style": {
      const a = arrow();
      if (op.kind !== undefined && !ARROW_KINDS.includes(op.kind)) throw Error("箭头类型无效。");
      const patch: Partial<Arrow> = op.kind === undefined ? {} : arrowKindPatch(a, op.kind);
      const kind = op.kind ?? a.kind;
      if (!takesHeads({ kind }) && ["start", "end", "style"].some(k => op[k] !== undefined))
        throw Error("此箭头的线型和箭尖样式固定。");
      for (const end of ["start", "end"] as const) {
        if (op[end] === undefined) continue;
        if (!["none", "full", "left", "right"].includes(op[end])) throw Error("箭尖样式无效。");
        patch[end] = op[end];
      }
      if (op.style !== undefined) {
        if (!["solid", "dashed", "bold", "wavy"].includes(op.style)) throw Error("线型无效。");
        patch.style = op.style === "solid" ? undefined : op.style;
      }
      if (op.ratio !== undefined) {
        if (kind !== "equilibrium" || ![.5, .75, 1, 1.5, 2].includes(op.ratio)) throw Error("平衡箭头的长度比无效。");
        patch.ratio = op.ratio;
      }
      if (!Object.keys(patch).length) throw Error("请选择一项箭头属性。");
      return reconcileEditor(mol, updateArrow(mol, a.id, patch));
    }
    case "ring.add": {
      if (!Number.isInteger(op.size) || op.size < 3 || op.size > 8) throw Error("请选择 3 至 8 元环。");
      if (op.aromatic !== undefined && (typeof op.aromatic !== "boolean" || (op.aromatic && op.size !== 6)))
        throw Error("芳香环工具只能绘制苯环。");
      if (["atom", "bond", "point"].filter(k => op[k] !== undefined).length !== 1)
        throw Error("请在 atom、bond、point 中选择一个环的目标。");
      if (op.toward !== undefined && op.bond === undefined) throw Error("使用 toward 时必须指定键。");
      const target = op.atom !== undefined ? { atom: atom(op.atom) }
        : op.bond !== undefined ? { bond: bond(op.bond), toward: op.toward === undefined ? undefined : point(op.toward) }
        : { point: point(op.point) };
      return reconcileEditor(mol, addRing(mol, op.size, op.aromatic ?? false, target));
    }
    case "bond.reverse": {
      const i = bond(op.bond), b = mol.bonds[i];
      if (b.stereo !== 1 && b.stereo !== 6) throw Error("请选择实楔键或虚楔键。");
      const bonds = mol.bonds.slice();
      bonds[i] = { ...b, atoms: [b.atoms[1], b.atoms[0]] };
      return reconcileEditor(mol, { ...mol, bonds });
    }
    case "bond.rotate": {
      const next = rotateTerminal(mol, atom(op.atom), point(op.toward));
      if (next === mol) throw Error("为保留结构和立体化学信息，已取消旋转。");
      return reconcileEditor(mol, next);
    }
    case "selection.duplicate": {
      const s = selection(op);
      for (const b of s.bonds) mol.bonds[b].atoms.forEach(i => s.atoms.add(i));
      const drawing = reconcileEditor(mol, extractSelection(mol, s.atoms, s.items));
      return edit({ command: "template.insert", drawing, offset: point(op.delta ?? [.4, -.4]) });
    }
    case "template.insert":
    case "molecule.add": {
      const template = op.op === "template.insert";
      const drawing = template ? ctx.template(name(op.template, "template")) : await readMolecule(op);
      const maps = drawing.atoms.flatMap((a) => (a.map ? [a.map] : []));
      if (!template && new Set(maps).size !== maps.length) throw Error("分子中有重复的原子映射编号。");
      const offset = op.offset === undefined ? placementAfter(mol, drawing) : point(op.offset);
      const next = edit({ command: "template.insert", drawing, offset });
      const atoms = next.atoms.slice(mol.atoms.length);
      if (!atoms.length) throw Error("未插入任何原子。");
      bind(op.as, atoms[0].gpId!);
      const counts = new Map<string, number>();
      atoms.forEach((a, i) => {
        if (!template) bind(op.atoms?.[i].as, a.gpId!);
        if (op.as && a.map && !template) bind(op.as + ":" + a.map, a.gpId!);
        if (op.as && a.gpSlot) {
          const slot = a.gpSlot.slotId,
            count = (counts.get(slot) ?? 0) + 1;
          counts.set(slot, count);
          bind(op.as + ":" + slot + ":" + count, a.gpId!);
        }
      });
      if (op.bonds) next.bonds.slice(mol.bonds.length).forEach((b, i) => bind(op.bonds[i].as, b.gpId!));
      return next;
    }
    case "atom.add": {
      const next = reconcileEditor(mol, { ...mol, atoms: [...mol.atoms, newAtom(op, point(op.point))] });
      bind(op.as, next.atoms.at(-1)!.gpId!);
      return next;
    }
    case "atom.set": {
      if (!["label", ...atomFields].some((k) => op[k] !== undefined)) throw Error("请指定要更新的原子字段。");
      const i = atom(op.atom),
        atoms = mol.atoms.slice();
      atoms[i] = updateAtom(atoms[i], op);
      let next = reconcileEditor(mol, { ...mol, atoms });
      // Explicit mark positions bypass automatic reflow on document load.
      if (op.angles)
        for (const a of next.arrows ?? []) {
          for (const side of ["from", "to"] as const) {
            const tie = side === "from" ? a.fromOn : a.toOn;
            if (!tie || !("atom" in tie) || tie.atom !== i || !tie.pair || !(tie.pair in op.angles)) continue;
            const anchor = anchorRef(next, tie)!;
            const moved = executeEdit(next, {
              command: "arrow.setAnchor",
              arrowId: a.gpId!,
              end: side,
              target: { anchor },
            }).mol;
            if (moved === next) throw Error("此角度会使已关联箭头的两个端点重合。");
            next = moved;
          }
        }
      return next;
    }
    case "bond.add": {
      const i = atom(op.from),
        j = atom(op.to);
      if (i === j || mol.bonds.some((b) => b.atoms.includes(i) && b.atoms.includes(j)))
        throw Error("存在重复键或自连接键。");
      const bonds = [...mol.bonds, updateBond({ atoms: [i, j], type: 1 }, op)];
      const next = reconcileEditor(mol, { ...mol, bonds });
      bind(op.as, next.bonds.at(-1)!.gpId!);
      return next;
    }
    case "bond.set": {
      if (op.order === undefined && op.stereo === undefined) throw Error("请指定 order 或 stereo。");
      const k = bond(op.bond),
        bonds = mol.bonds.slice();
      bonds[k] = updateBond(bonds[k], op);
      return reconcileEditor(mol, { ...mol, bonds });
    }
    case "atom.delete":
      return eraseOnly(mol, selection({ atoms: [op.atom] }));
    case "bond.delete":
      return eraseOnly(mol, { atoms: new Set(), bonds: new Set([bond(op.bond)]), items: new Set() });
    case "arrow.delete":
      return eraseOnly(mol, selection({ arrows: [op.arrow] }));
    case "text.delete":
      return eraseOnly(mol, selection({ captions: [op.caption] }));
    case "selection.delete":
      return eraseOnly(mol, selection(op));
    case "selection.move": {
      const s = selection(op);
      for (const c of mol.captions ?? []) {
        if (s.items.has(c.id) && ((c.on && !s.items.has(c.on.arrow)) || c.cycle || c.under))
          throw Error("请移动所附文字的主体对象。");
      }
      const next = shiftSelection(mol, s, point(op.delta));
      if (mol.arrows?.some((a, i) => (a.fromOn && !next.arrows?.[i].fromOn) || (a.toOn && !next.arrows?.[i].toOn)))
        throw Error("移动会使箭头脱离锚点。请移动所关联的原子，或先明确解除锚点关联。");
      return reconcileEditor(mol, next);
    }
    case "electron.add": {
      const i = atom(op.atom);
      const next = edit({
        command: "electron.add",
        atomId: mol.atoms[i].gpId!,
        point: op.point === undefined ? undefined : point(op.point),
      });
      bind(op.as, next.atoms[i].gpDots!.at(-1)!.id);
      return next;
    }
    case "electron.remove":
    case "electron.move": {
      const atomId = id(op.atom, "atom"),
        dotId = ctx.resolve(name(op.dot, "dot"));
      return op.op === "electron.remove"
        ? edit({ command: "electron.remove", atomId, dotId })
        : edit({ command: "electron.move", atomId, dotId, point: point(op.point) });
    }
    case "arrow.setRoute":
      return routeArrow(mol, arrow().gpId!, op.route);
    case "arrow.create": {
      if (op.route !== undefined && (op.samples !== undefined || !tieable(op)))
        throw Error("规划路径时应使用未提供 samples 的机理箭头。");
      if (!ARROW_KINDS.includes(op.kind)) throw Error("未知的箭头类型。");
      const from = endpoint(op.from),
        to = endpoint(op.to);
      if (!tieable(op) && (from.anchor || to.anchor || op.samples !== undefined))
        throw Error("只有机理箭头支持锚点和采样点。");
      const next = edit({
        command: "arrow.create",
        kind: op.kind,
        from,
        to,
        path: op.samples === undefined ? undefined : stroke(op.samples),
      });
      if (next === mol) throw Error("箭头的起点和终点必须不同，且至少相距 0.2 个键长。");
      const key = next.arrows!.at(-1)!.gpId!;
      bind(op.as, key);
      return op.route === undefined ? next : routeArrow(next, key, op.route);
    }
    case "arrow.setAnchor": {
      const a = arrow();
      const { atom, bond, dot, pair, point } = op,
        target = endpoint({ atom, bond, dot, pair, point });
      if (!tieable(a) && target.anchor) throw Error("只有机理箭头支持锚点。");
      const next = edit({ command: "arrow.setAnchor", arrowId: a.gpId!, end: end(op.end), target });
      if (next === mol) throw Error("无法移动箭头端点。");
      return next;
    }
    case "arrow.editNode": {
      const command = "arrow.editNode",
        arrowId = arrow().gpId!;
      const { part, index, t, free } = op;
      if (
        (part !== "split" && t !== undefined) ||
        (part === "remove" && op.point !== undefined) ||
        (free !== undefined && (typeof free !== "boolean" || part === "split" || part === "remove"))
      )
        throw Error("曲线编辑含有多余字段。");
      if (part === "remove") return edit({ command, arrowId, part, index });
      if (part === "split" && Number.isFinite(t))
        return edit({ command, arrowId, part, index, t, point: op.point === undefined ? undefined : point(op.point) });
      if (!["at", "c1", "c2"].includes(part)) throw Error("请指定 at、c1、c2、remove，或提供 t 并使用 split。");
      return edit({ command, arrowId, part, index, point: point(op.point), free });
    }
    case "arrow.setPath":
      return edit({ command: "arrow.setPath", arrowId: arrow().gpId!, ...stroke(op.samples) });
    case "arrow.setBend":
      return edit({ command: "arrow.setBend", arrowId: arrow().gpId!, point: point(op.point) });
    case "arrow.setTangents":
      return edit({ command: "arrow.setTangents", arrowId: arrow().gpId!, end: end(op.end), point: point(op.point) });
    case "arrow.setHead": {
      const a = arrow();
      if (!tieable(a) || !tieable(op)) throw Error("箭头类型应为 curved、double 或 fishhook。");
      return edit({ command: "arrow.setHead", arrowId: a.gpId!, kind: op.kind });
    }
    case "text.set":
    case "text.add":
    case "condition.add": {
      const text = name(op.text, "text");
      if (text.length > MAX_TEXT) throw Error("文字过长。");
      if (op.op === "text.set") return reconcileEditor(mol, putText(mol, text, [0, 0], caption()));
      const a = op.op === "condition.add" ? arrow() : undefined;
      const side = op.side === undefined ? "above" : op.side;
      if (a && (tieable(a) || !["above", "below"].includes(side)))
        throw Error("只能在直箭头上方或下方添加反应条件。");
      if (a && mol.captions?.some((c) => c.on?.arrow === a.id && c.on.side === side))
        throw Error("此处已有反应条件，请使用 text.set。");
      const next = reconcileEditor(
        mol,
        putText(mol, text, a ? [0, 0] : point(op.point), undefined, a ? { arrow: a.id, side } : undefined)
      );
      bind(op.as, next.captions!.at(-1)!.gpId!);
      return next;
    }
    case "group.replace":
    case "group.expand":
    case "group.unlink": {
      const key = ctx.resolve(name(op.target, "target"));
      const hits = mol.atoms.filter((a) => a.gpId === key || a.gpSlot?.occurrenceId === key);
      if (hits.length !== 1) throw Error("请指定一个基团根原子或位置标识。");
      const { gpSlot: slot, gpId } = hits[0];
      if (op.op !== "group.replace") return edit({ command: op.op, atomId: gpId! });
      if (!slot || (op.scope !== undefined && !["local", "slot"].includes(op.scope)))
        throw Error("请选择模板基团，并将 scope 设为 local 或 slot。");
      if ((op.value !== undefined) === (op.atoms !== undefined)) throw Error("请指定基团缩写或原子列表，二选一。");
      if (op.confirmExpanded !== undefined && typeof op.confirmExpanded !== "boolean")
        throw Error("confirmExpanded 必须是布尔值。");
      return edit({
        command: "group.replace",
        instanceId: slot.instanceId,
        slotId: slot.slotId,
        occurrenceId: op.scope === "slot" ? undefined : slot.occurrenceId,
        confirmExpanded: op.confirmExpanded,
        replacement:
          op.value !== undefined
            ? { kind: "nickname", value: name(op.value, "value") }
            : { kind: "selection", atomIds: refs(op.atoms).map((a) => id(a, "atom")) },
      });
    }
    case "scheme.clean":
    case "structure.clean": {
      if (op.op === "scheme.clean" && op.atoms === undefined && op.arrows === undefined)
        return edit({ command: "scheme.clean" });
      const s = selection(op);
      const atomIds = Array.from(s.atoms, (i) => mol.atoms[i].gpId!);
      if (cleanupGroups(mol, s.atoms).flat().length !== s.atoms.size)
        throw Error("请选择完整且含有化学键的结构进行整理。");
      if (op.op === "structure.clean") return edit({ command: "structure.clean", atomIds });
      return edit({
        command: "scheme.clean",
        selection: { atomIds, arrowIds: refs(op.arrows).map((a) => id(a, "arrow")) },
      });
    }
    default:
      throw Error("未知的编辑操作 " + op.op);
  }
}
