import { pairMode } from "./pairMode";
import type { GridMode } from "./gestures";
import logo from "../artwork/icon.svg";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowCounterClockwise, ArrowClockwise, ArrowUpRight, Cursor, Eraser, FilePlus, FloppyDisk, FolderOpen,
  HandPalm, Minus, Plus, TextT, X } from "@phosphor-icons/react";
import type { EditorHost } from "./session";
import { cleanupGroups } from "./cleanup";
import { executeEdit, placementAfter, type EditCommand } from "./commands";
import { reconcileEditor } from "./editorState";
import { GroupEditor, MechanismLibrary } from "./MechanismLibrary";
import { BOND_PX } from "./drawing";
import { Canvas, initialView, toolName, zoomView, type Tool } from "./Canvas";
import { arrowGlyphs, arrowNames, markupOf, nothing, applyText, type TextDraft, reverseArrow, selected, shiftSelection } from "./chemistry";
import { decodeDrawing, encodeDrawing, type Format } from "./document";
import { Arrows, TextEditor } from "./ToolControls";
import { deleteChosen, extractSelection, extent, updateArrow, type P } from "./octet/edit";
import { ARROW_KINDS, curved, type Arrow, type Mol } from "./octet/render";

const selectTool: Tool = { kind: "select" };
function Wedge({ hashed = false }) {
  return <svg className="wedge-icon" viewBox="0 0 24 24" aria-hidden="true">
    {hashed ? [0,1,2,3,4,5].map(i => <path key={i} d={`M${2+4*i} ${11-i}v${2+2*i}`}
      stroke="currentColor" strokeWidth="2.25" strokeLinecap="round"/>) :
      <path d="M2 11L22 5.5V18.5L2 13Z" fill="currentColor"/>}
  </svg>;
}
const bonds: [ReactNode, string, number, number?][] = [
  ["—", "单键", 1], ["═", "双键", 2], ["≡", "三键", 3],
  [<Wedge/>, "实楔键", 1, 1], [<Wedge hashed/>, "虚楔键", 1, 6],
];

function ToolButton({ label, active, children, onClick }: { label: string; active?: boolean; children: ReactNode; onClick: () => void }) {
  return <button type="button" className="tool-button" aria-label={label} aria-pressed={active} title={label} onClick={onClick}>{children}</button>;
}

export function App({ host, fontWarning }: { host: EditorHost; fontWarning?: string }) {
  const { session, path } = host;
  const { mol, selection, name: title } = useSyncExternalStore(session.subscribe, session.read);
  const setSelection = session.select;
  const [proof, setProof] = useState<string>();
  const [batchVersion, setBatchVersion] = useState<number>();
  const [tool, setTool] = useState<Tool>(selectTool);
  const [viewport, updateViewport] = useState(initialView);
  const fitted = useRef(false);
  function setViewport(view: Parameters<typeof updateViewport>[0]) {
    fitted.current = false;
    updateViewport(view);
  }
  const [grid, setGrid] = useState(false);
  const [gridMode, setGridMode] = useState<GridMode>("chemical");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<TextDraft>();
  const [pending, setPending] = useState<() => void | Promise<void>>();
  const [library, setLibrary] = useState(false);
  const [groupAtom, setGroupAtom] = useState<string>();
  const [fineArrow, setFineArrow] = useState<number>();
  const [busy, setBusy] = useState(false);
  const operating = useRef(false);
  const clipboard = useRef<Mol | undefined>(undefined);
  const layer = useRef<SVGGElement>(null);
  const exitHandler = useRef<() => void>(() => {});
  const exportMenu = useRef<HTMLDetailsElement>(null);
  const selectedArrow = selection.items.size === 1 ? mol.arrows?.find(a => selection.items.has(a.id)) : undefined;
  const dirty = session.dirty;

  // A file can have captions extending far beyond the atom coordinates.
  // Wait until the new SVG is mounted before measuring that ink.
  const pendingFit = useRef<Mol | undefined>(undefined);
  useLayoutEffect(() => {
    if (pendingFit.current === mol) {
      pendingFit.current = undefined;
      fit();
    }
  }, [mol]);

  function commit(next: Mol, autoFit = false) {
    session.commit(next, { fit: autoFit });
  }
  function traverse(undo: boolean) {
    if (session.traverse(undo)) setFineArrow(undefined);
  }
  useLayoutEffect(() => {
    session.view = {
      viewport, layer: () => layer.current,
      restore: setViewport, notice: setNotice, proof: setProof,
      fit: () => {
        if (session.state.mol === mol) fit();
        else pendingFit.current = session.state.mol;
      },
      editing: actor => !!draft || (actor === "agent" && (!!pending || batchVersion !== undefined)) ||
        !!layer.current?.ownerSVGElement?.hasAttribute("data-editing"),
      selectTool: () => setTool(selectTool),
      reset: () => {
        setTool(selectTool);
        setDraft(undefined);
        setGroupAtom(undefined);
        setFineArrow(undefined);
        setLibrary(false);
        setNotice("");
      },
    };
    return () => { session.view = undefined; };
  });
  useEffect(() => {
    const svg = layer.current?.ownerSVGElement;
    if (!svg) return;
    const resize = new ResizeObserver(() => {
      if (pendingFit.current && svg.clientWidth && svg.clientHeight) {
        pendingFit.current = undefined;
        session.view?.fit();
      }
    });
    resize.observe(svg);
    const refit = () => {
      if (fitted.current) session.view?.fit();
    };
    window.addEventListener("resize", refit);
    return () => { resize.disconnect(); window.removeEventListener("resize", refit); };
  }, [session]);
  function fit() {
    const next = session.state.mol;
    const svg = layer.current?.ownerSVGElement;
    if (!svg || !svg.clientWidth || !svg.clientHeight) { pendingFit.current = next; return; }
    const ink = mol === next ? layer.current?.getBBox() : undefined;
    const area = ink && ink.width && ink.height
      ? [ink.x/BOND_PX,-(ink.y+ink.height)/BOND_PX,(ink.x+ink.width)/BOND_PX,-ink.y/BOND_PX]
      : extent(next);
    if (!area) { setViewport(initialView); return; }
    const [x1, y1, x2, y2] = area;
    const width = (x2 - x1) * BOND_PX, height = (y2 - y1) * BOND_PX;
    const zoom = Math.min(1.35, svg.clientWidth / (width + 130), svg.clientHeight / (height + 130));
    fitted.current = true;
    updateViewport({ zoom, x: svg.clientWidth / 2 - (x1 + x2) * BOND_PX / 2 * zoom, y: svg.clientHeight / 2 + (y1 + y2) * BOND_PX / 2 * zoom });
  }
  function zoom(factor: number) {
    const svg = layer.current?.ownerSVGElement;
    const origin: P = svg ? [svg.clientWidth / 2, svg.clientHeight / 2] : [0, 0];
    setViewport(view => zoomView(view, factor, origin));
  }
  async function operation(action: () => Promise<void>) {
    if (operating.current) return false;
    operating.current = true;
    setBusy(true);
    try { await action(); return true; }
    catch (error) {
      setNotice(error instanceof DOMException && error.name === "AbortError" ? "已取消操作。" :
        error instanceof Error ? error.message : String(error));
      return false;
    }
    finally { operating.current = false; setBusy(false); }
  }
  async function saveFile(format: Format | "png" = "ghostpen", saveAs = false) {
    let written = false;
    await operation(async () => { written = await host.save(format, saveAs); });
    return written;
  }
  function beforeReplace(action: () => void | Promise<void>) {
    if (operating.current) return;
    if (host.managesChanges || !session.dirty) void action();
    else setPending(() => action);
  }
  function openFile() { void operation(host.open); }
  function clearDocument() { void operation(host.newDrawing); }
  function erase() {
    if (!selected(selection)) return;
    commit(deleteChosen(mol, selection.atoms, selection.items, selection.bonds));
    setSelection(nothing());
  }
  async function copy(cut = false) {
    if (!selected(selection)) return;
    const atoms = new Set(selection.atoms);
    for (const index of selection.bonds) mol.bonds[index]?.atoms.forEach(i => atoms.add(i));
    clipboard.current = reconcileEditor(mol, extractSelection(mol, atoms, selection.items));
    if (!host.managesChanges) try {
      await navigator.clipboard.writeText(new TextDecoder().decode(encodeDrawing(clipboard.current, "ghostpen")));
    } catch { /* the in-app clipboard is available in webviews without the Clipboard API */ }
    if (cut) erase();
    setNotice(cut ? "已剪切所选内容" : "已复制所选内容");
  }
  async function paste() {
    let drawing = clipboard.current;
    if (!drawing && !host.managesChanges) {
      try {
        const text = await navigator.clipboard.readText();
        drawing = decodeDrawing(new TextEncoder().encode(text), text.trimStart().startsWith("{") ? "ghostpen" : "cdxml").mol;
      } catch { setNotice("剪贴板中没有可读取的化学图稿。"); }
    }
    if (!drawing) { setNotice("请先在 GhostPen 中复制所选内容。"); return; }
    const base = session.state.mol;
    const next = executeEdit(base, { command: "template.insert", drawing, offset: [.4, -.4] });
    commit(next.mol);
    if (next.selection) setSelection(next.selection);
    setTool(selectTool);
  }
  function selectAll() {
    setTool(selectTool);
    setSelection({ atoms: new Set(mol.atoms.map((_, i) => i)),
      items: new Set([...(mol.arrows ?? []), ...(mol.captions ?? []), ...(mol.shapes ?? [])].map(item => item.id)), bonds: new Set() });
  }
  function closeWindow() { if (host.quit) beforeReplace(host.quit); }
  exitHandler.current = closeWindow;
  useEffect(() => host.onClose?.(() => exitHandler.current()), [host]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest("input, textarea, select, dialog")) return;
      if (pending || draft || batchVersion !== undefined || busy || e.isComposing) return;
      if (proof && e.key === "Escape") { setProof(undefined); return; }
      const key = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey;
      if (command && e.shiftKey && key === "k") { e.preventDefault(); clean(); return; }
      if (command && ["n", "o", "q", "s", "z", "y", "a", "c", "x", "v", "+", "=", "-", "0"].includes(key)) {
        e.preventDefault();
        switch (key) {
          case "n": beforeReplace(clearDocument); break;
          case "q": closeWindow(); break;
          case "o": beforeReplace(openFile); break;
          case "s": void saveFile("ghostpen", e.shiftKey); break;
          case "z": traverse(!e.shiftKey); break;
          case "y": traverse(false); break;
          case "a": selectAll(); break;
          case "c": void copy(); break;
          case "x": void copy(true); break;
          case "v": void paste(); break;
          case "0": fit(); break;
          case "-": zoom(.8); break;
          default: zoom(1.25);
        }
        return;
      }
      if (command || e.altKey) return;
      if (key === "delete" || key === "backspace") { e.preventDefault(); erase(); }
      else if (key === "escape") { setTool(selectTool); setSelection(nothing()); }
      else if (key.startsWith("arrow") && selected(selection)) {
        const offsets: Record<string, P> = { arrowup: [0,.1], arrowdown: [0,-.1], arrowleft: [-.1,0], arrowright: [.1,0] };
        const delta = offsets[key];
        if (delta) { e.preventDefault(); commit(shiftSelection(mol, selection, delta)); }
      } else if (key === "v") setTool(selectTool);
      else if (key === "t") setTool({ kind: "text" });
      else if (key === "r") setTool({ kind: "arrow", arrow: "reaction" });
      else if (key === "m") setTool({ kind: "arrow", arrow: "curved" });
      else if (["1", "2", "3"].includes(key)) {
        const [,name,type] = bonds[Number(key) - 1];
        setTool({ kind: "bond", name, spec: { type } });
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function command(edit: EditCommand) {
    try {
      const result = executeEdit(session.state.mol, edit);
      commit(result.mol, edit.command === "template.insert" || (edit.command === "scheme.clean" && !edit.selection));
      if (result.selection) setSelection(result.selection);
      setNotice(result.warnings.join(" "));
      return result.mol;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }
  const selectedAtomIds = [...selection.atoms].flatMap(i => mol.atoms[i]?.gpId ? [mol.atoms[i].gpId!] : []);
  const canClean = cleanupGroups(mol, selection.atoms).length > 0;
  const penIds = mol.arrows?.filter(a=>a.curve && !a.gpSmooth && curved(a) && selection.items.has(a.id)).map(a=>a.gpId!) ?? [];
  const whole = mol.bonds.length > 0 || mol.arrows?.some(a=>a.curve && curved(a)) ||
    (mol.atoms.length > 0 && mol.arrows?.some(a=>!curved(a)));
  function clean() {
    if (!whole || busy) return;
    if (command({ command: "scheme.clean" })) {
      setSelection(nothing());
      setFineArrow(undefined);
    }
  }
  const groupAtoms = mol.atoms.filter(a => a.gpSlot && (groupAtom ? a.gpId === groupAtom : selectedAtomIds.includes(a.gpId!)));
  function openGroup(index: number) {
    setGroupAtom(mol.atoms[index].gpId);
  }

  const active = (name: string) => toolName(tool) === name;
  const selectArrow = (arrow: Arrow["kind"]) => setTool({ kind: "arrow", arrow });
  const editCondition = (side: "above" | "below") => {
    if (!selectedArrow) return;
    setDraft({ point: selectedArrow.from, on: { arrow: selectedArrow.id, side },
      caption: mol.captions?.find(c => c.on?.arrow === selectedArrow.id && c.on.side === side) });
  };
  const changeArrow = (change: Partial<Arrow>) => {
    if (!selectedArrow) return;
    if (change.kind && curved(selectedArrow) && (change.kind === "curved" || change.kind === "fishhook" || change.kind === "double")) {
      command({ command: "arrow.setHead", arrowId: selectedArrow.gpId!, kind: change.kind });
    } else {
      const geometry = change.kind && !curved({ kind: change.kind }) ? { tangents: undefined } : {};
      const curve = change.kind && change.kind !== "curve" && change.kind !== "cut" ? { curve: undefined } : {};
      commit(updateArrow(mol, selectedArrow.id, { ...change, ...geometry, ...curve }));
    }
  };
  const formats: (Format | "png")[] = ["svg", ...(host.proof ? ["png" as const] : []), "cdxml", "cdx", "ghostpen"];
  const platformKey = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";

  return <main className="workbench">
    <header className="masthead">
      <div className="brand"><img className="logomark" alt="" src={logo}/>GhostPen</div>
      <div className="file-actions">
        <button type="button" onClick={() => beforeReplace(clearDocument)} title={platformKey + "N"} disabled={busy}><FilePlus/>新建</button>
        <button type="button" onClick={() => beforeReplace(openFile)} title={platformKey + "O"} disabled={busy}><FolderOpen/>打开</button>
        <button type="button" onClick={() => void saveFile()} title={platformKey + "S"} disabled={busy}><FloppyDisk/>保存</button>
      </div>
      <div className="document-name" title={path || title}><span className={dirty ? "dirty" : ""}/>{title}</div>
      <details className="export-menu" ref={exportMenu}>
        <summary><ArrowUpRight/>导出</summary>
        <div>{host.proof && <button type="button" disabled={busy} onClick={() => {
          if (exportMenu.current) exportMenu.current.open = false;
          void operation(host.proof!);
        }}>预览</button>}{formats.map(format => <button type="button" key={format} disabled={busy}
          onClick={() => { if (exportMenu.current) exportMenu.current.open = false; void saveFile(format, true); }}>
          {format === "ghostpen" ? "图稿另存为…" : format.toUpperCase()}
        </button>)}</div>
      </details>
    </header>

    <nav className="quickbar" aria-label="编辑操作">
      <button type="button" aria-label="撤销" title={platformKey + "Z"} onClick={() => traverse(true)} disabled={!session.canUndo}><ArrowCounterClockwise/></button>
      <button type="button" aria-label="重做" title={platformKey + "Shift+Z"} onClick={() => traverse(false)} disabled={!session.canRedo}><ArrowClockwise/></button>
      <span className="quick-divider"/>
      <button type="button" onClick={() => void copy()} disabled={!selected(selection)}>复制</button>
      <button type="button" onClick={() => void paste()}>粘贴</button>
      <button type="button" onClick={erase} disabled={!selected(selection)}>删除</button>
      <button type="button" aria-pressed={library} onClick={() => { setLibrary(!library); setGroupAtom(undefined); }}>机理库</button>
      <button type="button" disabled={!whole || busy} onClick={clean}
        title={"整理整张图 · " + platformKey + "Shift+K"}>整理全图</button>
      <Options label="整理选项">
        <button disabled={busy || (!canClean && !penIds.length)} onClick={() => command({command:"scheme.clean",
          selection:{atomIds:canClean ? selectedAtomIds : [],arrowIds:penIds}})}>整理选区</button>
        <button disabled={busy || !canClean} onClick={() => command({command:"structure.clean",
          atomIds:selectedAtomIds})}>保留原朝向</button>
      </Options>
      {host.batch && <button type="button" onClick={() => setBatchVersion(session.state.version)}>指令绘图</button>}
      {host.check && <button type="button" disabled={busy} onClick={() => void operation(host.check!)}>检查</button>}
      <span className="quick-spacer"/>
      <button type="button" aria-label="显示网格" aria-pressed={grid} onClick={() => setGrid(!grid)} title="化学键吸附到邻近网格点，按住 Alt 可自由绘制">网格</button>
      <Options label="网格选项">
        {(["chemical","square"] as const).map(mode => <button key={mode} aria-pressed={gridMode === mode}
          onClick={() => { setGridMode(mode); setGrid(true); }}>{mode === "chemical" ? "化学网格" : "方形网格"}</button>)}
      </Options>
      <button type="button" aria-label="缩小" onClick={() => zoom(.8)}><Minus/></button>
      <button type="button" className="zoom-value" onClick={() => fit()} title="适应画布">{Math.round(viewport.zoom * 100)}%</button>
      <button type="button" aria-label="放大" onClick={() => zoom(1.25)}><Plus/></button>
      <button type="button" onClick={() => fit()}>适应</button>
    </nav>

    <div className="studio">
      <aside className="palette" aria-label="绘图工具">
        <div className="tool-section">
          <h2>画布</h2>
          <div className="tool-grid">
            {([["选择", <Cursor/>, "select"], ["平移", <HandPalm/>, "pan"], ["橡皮擦", <Eraser/>, "erase"], ["文字", <TextT/>, "text"]] as const)
              .map(([label, icon, kind]) => <ToolButton key={label} label={label} active={active(label)} onClick={() => setTool({ kind })}>{icon}</ToolButton>)}
          </div>
        </div>
        <div className="tool-section">
          <h2>化学键</h2>
          <div className="tool-grid">
            {bonds.map(([glyph, name, type, stereo]) => <ToolButton key={name} label={name} active={active(name)}
              onClick={() => setTool({ kind: "bond", name, spec: { type, stereo } })}>{glyph}</ToolButton>)}
          </div>
        </div>
        <div className="tool-section">
          <h2>环结构</h2>
          <div className="tool-grid">
            <ToolButton label="苯环" active={active("苯环")} onClick={() => setTool({ kind: "ring", size: 6, aromatic: true })}>⌬</ToolButton>
            {[3,4,5,6,7,8].map(size => <ToolButton key={size} label={size + " 元环"} active={active(size + " 元环")}
              onClick={() => setTool({ kind: "ring", size })}>{size}</ToolButton>)}
          </div>
        </div>
        <div className="tool-section">
          <h2>原子与电子</h2>
          <div className="tool-grid">
            {["C","N","O","S","P","F","Cl","Br","I","H"].map(element => <ToolButton key={element} label={element} active={active(element)}
              onClick={() => setTool({ kind: "atom", element })}>{element}</ToolButton>)}
            <ToolButton label="正电荷" active={active("正电荷")} onClick={() => setTool({ kind: "charge", delta: 1 })}>⊕</ToolButton>
            <ToolButton label="负电荷" active={active("负电荷")} onClick={() => setTool({ kind: "charge", delta: -1 })}>⊖</ToolButton>
            <ToolButton label="孤对电子" active={active("孤对电子")} onClick={() => setTool({ kind: "pair" })}>••</ToolButton>
            <ToolButton label="单电子" active={active("单电子")} onClick={() => setTool({ kind: "electron" })}>•</ToolButton>
          </div>
        </div>
        <div className="tool-section arrow-tools">
          <h2>箭头</h2>
          <div className="tool-grid">
            {ARROW_KINDS.map(kind => <ToolButton key={kind} label={arrowNames[kind]} active={tool.kind === "arrow" && tool.arrow === kind}
              onClick={() => selectArrow(kind)}>{arrowGlyphs[kind]}</ToolButton>)}
          </div>
        </div>
        <div className="tool-section">
          <h2><label htmlFor="pair-mode">孤对电子显示</label></h2>
          <select id="pair-mode" value={mol.gpPairMode ?? "drawn"}
            onChange={e => commit({ ...mol, gpPairMode: pairMode(e.currentTarget.value) })}>
            <option value="reaction">仅显示用到的</option>
            <option value="drawn">按原图显示</option>
            <option value="minimal">隐藏孤对电子</option>
            <option value="lewis">路易斯估算</option>
          </select>
        </div>
      </aside>
      <section className="sheet" aria-label="绘图区">
        <Canvas grid={grid ? gridMode : undefined} {...{ mol, tool, viewport, setViewport, selection, setSelection, layer, commit, fineArrow }} pickGroup={openGroup} text={setDraft} report={setNotice}/>
      </section>
      {selectedArrow && tool.kind === "select" && <Arrows arrow={selectedArrow} change={changeArrow}
        fine={fineArrow === selectedArrow.id} toggleFine={() => setFineArrow(fineArrow === selectedArrow.id ? undefined : selectedArrow.id)}
        reverse={() => commit(reverseArrow(mol, selectedArrow))} condition={editCondition} close={() => setSelection(nothing())}/>}
      {groupAtoms.length > 0 && !selectedArrow && tool.kind === "select" &&
        <GroupEditor key={groupAtom ?? selectedAtomIds.join("/")} atoms={groupAtoms} mol={mol} selectedAtomIds={selectedAtomIds}
          apply={command} close={() => { setGroupAtom(undefined); setSelection(nothing()); }}/>}
      {library && <MechanismLibrary store={host.templates} close={() => setLibrary(false)} insert={drawing => {
        const next = command({ command: "template.insert", drawing, offset: placementAfter(mol, drawing) });
        if (!next) return;
        setTool(selectTool);
        setSelection(nothing());
        setGroupAtom(undefined);
        setLibrary(false);
      }}/>}
    </div>
    <footer className="statusbar">
      <span className="active-tool">{toolName(tool)}</span>
      <span className="status-message" role="status">{notice || fontWarning || (tool.kind === "arrow" && !curved({ kind: tool.arrow }) ? "接近水平或垂直方向时自动对齐。按住 Alt 可自由调整角度。" :
        tool.kind === "arrow" ? "拖动手绘曲线，或依次点击两个对象画弧线。按住 Alt 可自由指定端点。" :
        tool.kind === "charge" || tool.kind === "pair" || tool.kind === "electron" ? "点击原子自动放置标记，或从原子拖出以指定位置。" :
        tool.kind === "bond" && grid ? "自动吸附到邻近网格点，按住 Alt 可自由绘制。" :
        tool.kind === "bond" && tool.spec.stereo ? "从楔形窄端开始画。再次点击同一根楔形键可反转方向。" :
        tool.kind === "bond" ? "点击自动延伸化学键，或向任意方向拖动。" :
        tool.kind === "text" ? "输入元素或基团以添加结构，也可选择保留为文字。" :
        tool.kind === "select" && selection.atoms.size && canClean ? "拖动末端手柄旋转末端键。按住 Alt 拖动可单独移动原子。" :
        tool.kind === "select" && selection.atoms.size && !canClean ? "请选中完整分子后再整理。" :
        tool.kind === "select" ? "拖动以移动结构或标记。在空白处拖动可框选。" : "")}</span>
      {notice && <button type="button" aria-label="关闭提示" onClick={() => setNotice("")}><X size={14}/></button>}
      <span className="counts">{mol.atoms.length} 个原子 · {mol.bonds.length} 根键</span>
    </footer>
    {batchVersion !== undefined && host.batch && <BatchInput close={() => setBatchVersion(undefined)}
      apply={async ops => { await host.batch!(ops, batchVersion); setBatchVersion(undefined); }} />}
    {proof && <dialog open className="drawing-proof" aria-label="图稿预览">
      <button type="button" onClick={() => setProof(undefined)}>关闭预览</button>
      <img src={"data:image/png;base64," + proof} alt="图稿预览"/>
    </dialog>}
    {draft && <TextEditor defaultValue={draft.caption ? markupOf(draft.caption) : ""} attached={draft.on?.side ?? draft.caption?.on?.side}
      existing={!!draft.caption} close={() => setDraft(undefined)}
      apply={(value, plain) => {
        commit(applyText(mol, draft, value, plain));
        setSelection(nothing());
        setDraft(undefined);
      }}/>}
    {pending && <ConfirmChanges close={() => setPending(undefined)} discard={() => {
      setPending(undefined); void pending();
    }} save={async () => {
      if (await saveFile()) { setPending(undefined); void pending(); }
    }} busy={busy}/>}
  </main>;
}

function ConfirmChanges({ close, discard, save, busy }: { close: () => void; discard: () => void; save: () => void; busy: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onCancel={close} aria-label="离开前保存修改">
    <h2>要保存修改吗？</h2>
    <p>当前图稿有尚未保存的修改。</p>
    <div className="dialog-actions"><button type="button" onClick={close}>取消</button>
      <button type="button" onClick={discard} disabled={busy}>放弃修改</button>
      <button type="button" className="primary" onClick={save} disabled={busy}>保存</button></div>
  </dialog>;
}

function Options({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, []);
  return <details className="options" ref={ref} onKeyDown={e => {
    if (e.key === "Escape") { e.stopPropagation(); e.currentTarget.open = false; }
  }}>
    <summary aria-label={label} title={label}>▾</summary>
    <div onClick={() => { ref.current!.open = false; }}>{children}</div>
  </details>;
}

function BatchInput({ apply, close }: { apply: (ops: unknown[]) => Promise<void>; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState("smiles");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function submit() {
    if (pending) return;
    try {
      setPending(true);
      const data = mode === "smiles" ? [{ op: "molecule.add", smiles: value.trim() }] : JSON.parse(value);
      const ops = Array.isArray(data) ? data : data?.ops;
      if (!Array.isArray(ops) || !ops.length) throw Error("请填写非空的操作数组。");
      await apply(ops);
    } catch (e) {
      setError(e instanceof SyntaxError ? "JSON 格式无效，请检查括号和引号。" : e instanceof Error ? e.message : String(e));
    } finally { setPending(false); }
  }
  return <dialog ref={dialog} className="input-panel" aria-label="指令绘图" onCancel={e => {
    if (pending) e.preventDefault(); else close();
  }}>
    <h2>指令绘图</h2>
    <select aria-label="输入格式" value={mode} disabled={pending}
      onChange={e => { setMode(e.target.value); setValue(""); setError(""); }}>
      <option value="smiles">插入分子（SMILES）</option>
      <option value="batch">批量编辑（JSON）</option>
    </select>
    <textarea autoFocus aria-label="绘图指令" rows={mode === "smiles" ? 3 : 8} disabled={pending} value={value}
      placeholder={mode === "smiles" ? "例如 CC(=O)C" : '[{"op":"arrow.reverse","arrow":"selected"}]'}
      onChange={e => { setValue(e.target.value); setError(""); }} />
    {error ? <p role="alert">{error}</p> : <p>应用后可一次撤销，不会自动保存。</p>}
    <div className="dialog-actions">
      <button disabled={pending} onClick={close}>取消</button>
      <button className="primary" disabled={pending || !value.trim()} onClick={() => void submit()}>应用</button>
    </div>
  </dialog>;
}
