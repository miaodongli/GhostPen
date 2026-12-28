import { useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { arrowKindPatch, arrowNames, textKind } from "./chemistry";
import { ARROW_KINDS, curved, headsOf, straightArrow, takesHeads, type Arrow, type Head, type LineStyle } from "./octet/render";

export function Arrows({ arrow, change, reverse, condition, close, fine, toggleFine }: { arrow: Arrow; change: (change: Partial<Arrow>) => void;
  reverse: () => void; fine: boolean; toggleFine: () => void; condition: (side: "above" | "below") => void; close: () => void }) {
  const heads = headsOf(arrow);
  return <aside className="inspector" aria-label="箭头属性">
    <div className="inspector-title"><h2>箭头</h2><button type="button" onClick={close} aria-label="关闭箭头属性"><X/></button></div>
    <label>箭头类型<select value={arrow.kind} onChange={e => change(arrowKindPatch(arrow, e.target.value as Arrow["kind"]))}>{ARROW_KINDS.map(kind => <option key={kind} value={kind}>{arrowNames[kind]}</option>)}</select></label>
    {curved(arrow) && <label className="check"><input type="checkbox" checked={fine} onChange={toggleFine}/> {arrow.curve ? "编辑切线" : "调整端点方向"}</label>}
    {arrow.curve && curved(arrow) && <p>拖动线段可添加节点。按住 Shift 点击节点可删除。按住 Alt 拖动可整体移动箭头。</p>}
    <button type="button" onClick={reverse}>反转方向</button>
    {takesHeads(arrow) && <>
      {(["start", "end"] as const).map(key => <label key={key}>{key === "start" ? "箭尾样式" : "箭尖样式"}
        <select value={heads[key]} onChange={e => change({ [key]: e.target.value as Head })}>
          <option value="none">无</option><option value="full">完整</option><option value="left">左半</option><option value="right">右半</option>
        </select></label>)}
      <label>线型<select value={arrow.style ?? ""} onChange={e => change({ style: (e.target.value || undefined) as LineStyle | undefined })}>
        <option value="">实线</option><option value="dashed">虚线</option><option value="bold">粗线</option><option value="wavy">波浪线</option>
      </select></label>
    </>}
    {arrow.kind === "equilibrium" && <label>正向与逆向长度比
      <select value={arrow.ratio ?? 1} onChange={e => change({ ratio: Number(e.target.value) })}>
        {!([.5, .75, 1, 1.5, 2].includes(arrow.ratio ?? 1)) && <option value={arrow.ratio}>{arrow.ratio}</option>}
        <option value={.5}>1∶2</option><option value={.75}>3∶4</option><option value={1}>1∶1</option><option value={1.5}>3∶2</option><option value={2}>2∶1</option>
      </select>
    </label>}
    {straightArrow(arrow) && <div className="condition-buttons">
      <button type="button" onClick={() => condition("above")}>箭头上方条件</button>
      <button type="button" onClick={() => condition("below")}>箭头下方条件</button>
    </div>}
  </aside>;
}

export function TextEditor({ defaultValue, attached, existing, close, apply }: { defaultValue: string; existing: boolean; attached?: string; close: () => void; apply: (text: string, plain: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [plain, setPlain] = useState(existing);
  const heading = attached ? (attached === "above" ? "箭头上方条件" : "箭头下方条件") : "输入文字";
  const kind = attached ? "Text" : textKind(value);
  useEffect(() => { dialog.current?.showModal(); input.current?.focus(); }, []);
  function script(mark: "_" | "^") {
    const field = input.current!;
    const start = field.selectionStart, end = field.selectionEnd;
    setValue(value.slice(0, start) + mark + "{" + value.slice(start, end) + "}" + value.slice(end));
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(start + 2, end + 2);
    });
  }
  return <dialog ref={dialog} onCancel={close} aria-label={heading}>
    <form onSubmit={e => { e.preventDefault(); apply(value, plain); }}>
      <h2>{heading}</h2>
      <label className="sr-only" htmlFor="drawing-text">文字</label>
      <textarea id="drawing-text" ref={input} value={value} onChange={e => setValue(e.target.value)} rows={4} maxLength={20000}
        onKeyDown={e => { if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(value, plain); } }}/>
      {!attached && <div className="text-kind">
        <span role="status">{kind === "Text" ? "普通文字" : (kind === "Atom" ? "原子" : "基团") + " · " + value.trim()}</span>
        <label><input type="checkbox" checked={plain} onChange={e => setPlain(e.target.checked)}/> 保留为文字</label>
      </div>}
      <div className="text-actions">
        <button type="button" onClick={() => script("_")} title="将选中内容设为下标" aria-label="下标">X₂</button>
        <button type="button" onClick={() => script("^")} title="将选中内容设为上标" aria-label="上标">X²</button>
      </div>
      <div className="dialog-actions"><button type="button" onClick={close}>取消</button><button className="primary">应用</button></div>
    </form>
  </dialog>;
}
