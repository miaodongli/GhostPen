import { useEffect, useMemo, useState } from "react";
import { X } from "@phosphor-icons/react";
import { slotsIn, groupOptions, slotLabel, type EditCommand } from "./commands";
import { BOND_PX, drawingView, InkLayer } from "./drawing";
import { extent } from "./octet/edit";
import type { Atom, Mol } from "./octet/render";
import { queryTemplates, type TemplateStore, type TemplateSummary } from "./library";

function TemplatePreview({ drawing }: { drawing: Mol }) {
  const [zoom, setZoom] = useState(1);
  const view = useMemo(() => drawingView(drawing), [drawing]);
  const [x, y, right, top] = extent(drawing) ?? [0, 0, 1, 1];
  const bounds = [x * BOND_PX, -top * BOND_PX, right * BOND_PX, -y * BOND_PX];
  for (const box of [...view.captions.map(c => c.box), ...view.molecule.label]) {
    if (!box) continue;
    bounds[0] = Math.min(bounds[0], box[0]);
    bounds[1] = Math.min(bounds[1], box[1]);
    bounds[2] = Math.max(bounds[2], box[2]);
    bounds[3] = Math.max(bounds[3], box[3]);
  }
  return <>
    <div className="mechanism-preview" tabIndex={0} aria-label="模板预览">
      <svg role="img" aria-label="可编辑机理预览" style={{ width: zoom * 100 + "%" }}
        viewBox={[bounds[0] - 28, bounds[1] - 28, bounds[2] - bounds[0] + 56, bounds[3] - bounds[1] + 56].join(" ")}>
        <InkLayer mol={drawing} view={view}/>
      </svg>
    </div>
    <div className="mechanism-actions">
      <button type="button" aria-label="缩小预览" disabled={zoom <= 1} onClick={() => setZoom(v => v / 1.5)}>−</button>
      <button type="button" aria-label="放大预览" disabled={zoom >= 3.3} onClick={() => setZoom(v => v * 1.5)}>+</button>
    </div>
  </>;
}

export function MechanismLibrary({ store, close, insert }: { store: TemplateStore; close: () => void; insert: (drawing: Mol) => void }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<TemplateSummary[]>([]);
  const [id, setId] = useState<string>();
  const [preview, setPreview] = useState<{ id: string; drawing: Mol }>();
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    setSearching(true);
    setPreview(undefined);
    const timer = setTimeout(() => {
      void queryTemplates(store, { command: "template.search", query }).then(results => {
        if (!active) return;
        setRows(results);
        setId(current => results.some(r => r.id === current) ? current : results[0]?.id);
        setSearching(false);
      }).catch(reason => { if (active) { setError("读取机理库失败（" + (reason instanceof Error ? reason.message : String(reason)) + "）。"); setSearching(false); } });
    }, 120);
    return () => { active = false; clearTimeout(timer); };
  }, [store, query, retry]);
  useEffect(() => {
    if (!id || searching) return;
    let active = true;
    void queryTemplates(store, { command: "template.get", id }).then(drawing => {
      if (active) setPreview({ id, drawing });
    }).catch(reason => { if (active) setError("读取机理库失败（" + (reason instanceof Error ? reason.message : String(reason)) + "）。"); });
    return () => { active = false; };
  }, [store, id, searching]);
  const selected = rows.find(r => r.id === id);
  const drawing = !searching && preview?.id === id ? preview?.drawing : undefined;
  return <aside className="mechanism-panel" aria-label="机理库">
    <div className="inspector-title"><h2>机理库</h2>
      <button type="button" aria-label="关闭机理库" onClick={close}><X size={15}/></button>
    </div>
    <input autoFocus type="search" aria-label="搜索机理" placeholder="名称或关键词" value={query} onChange={e => setQuery(e.target.value)}/>
    {error ? <div role="alert">{error}<button type="button" onClick={() => setRetry(v => v + 1)}>重试</button></div> :
      searching ? <p role="status">搜索中…</p> : <div className="mechanism-results">
        {rows.map(r => <button type="button" key={r.id} aria-pressed={id === r.id} onClick={() => { setError(""); setId(r.id); }}>{r.name}</button>)}
        {!rows.length && <p>没有找到匹配的机理。</p>}
      </div>}
    {drawing && selected && <>
      <p>{selected.description}</p>
      <TemplatePreview key={selected.id} drawing={drawing}/>
      <p>可替换基团 {slotsIn(drawing).map(g => slotLabel(g.slot.slotId)).join(", ")}</p>
      <button type="button" className="primary" onClick={() => insert(drawing)}>插入画布</button>
    </>}
  </aside>;
}

export function GroupEditor({ atoms, mol, selectedAtomIds, apply, close }:
  { atoms: Atom[]; mol: Mol; selectedAtomIds: string[]; apply: (command: EditCommand) => void; close: () => void }) {
  const [name, setName] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [choice, setChoice] = useState<string>();
  const atom = atoms.find(a => a.gpId === choice) ?? atoms[0];
  const slot = atom?.gpSlot;
  if (!atom || !slot) return null;
  const group = slotsIn(mol).find(g => g.slot.instanceId === slot.instanceId && g.slot.slotId === slot.slotId);
  const hasExpanded = group?.roots.some(a => a.gpExpanded);
  const options = groupOptions(slot.slotId);
  const acceptsSelection = /^R[1-9]$/.test(slot.slotId);
  const replacement = name && (options.includes(name) || (name === "selection" && acceptsSelection)) ? name :
    options.includes("Ph") ? "Ph" : options[0];
  return <aside className="inspector group-inspector" aria-label="模板基团">
    <div className="inspector-title"><h2>{slot.templateId} · {slotLabel(slot.slotId)}</h2>
      <button type="button" aria-label="关闭基团编辑器" onClick={close}><X size={15}/></button>
    </div>
    {atoms.length > 1 && <label>选择基团位置
      <select value={atom.gpId} onChange={e => { setChoice(e.target.value); setConfirm(false); }}>
        {atoms.map((a, i) => <option key={a.gpId} value={a.gpId}>{a.gpSlot?.slotId} · {a.text ?? a.label} · {i + 1}</option>)}
      </select>
    </label>}
    <p>此副本有 {group?.roots.length} 个关联位置</p>
    <label>替换为
      <select value={replacement} onChange={e => setName(e.target.value)}>
        {options.map(n => <option key={n}>{n}</option>)}
        {acceptsSelection && <option value="selection">画布选区</option>}
      </select>
    </label>
    {hasExpanded && <label className="check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)}/> 替换已展开的结构</label>}
    <button type="button" disabled={(hasExpanded && !confirm) || (replacement === "selection" && !selectedAtomIds.length)}
      onClick={() => apply({ command: "group.replace", instanceId: slot.instanceId, slotId: slot.slotId, confirmExpanded: confirm,
        replacement: replacement === "selection" ? { kind: "selection", atomIds: selectedAtomIds } : { kind: "nickname", value: replacement } })}>替换关联基团</button>
    {atom.inner && !atom.gpExpanded && <button type="button" onClick={() => apply({ command: "group.expand", atomId: atom.gpId! })}>展开此基团</button>}
    <button type="button" onClick={() => apply({ command: "group.unlink", atomId: atom.gpId! })}>解除此处关联</button>
    <p className="muted">基团替换只修改图稿，底物是否适用需另行判断。</p>
  </aside>;
}
