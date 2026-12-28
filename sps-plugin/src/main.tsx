import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { App } from "../../src/App";
import { configureIndigo } from "../../src/portable/indigo";
import { decode } from "../../src/cli/query";
import { loadDrawingFonts } from "../../src/textMetrics";
import { unzlibSync } from "fflate";
import { editor, type Bridge } from "./bridge";
import { localBridge } from "./local";
import "../../src/app.css";
import "./workbench.css";

declare const WORKBENCH: boolean;
declare const SPS: Bridge;
declare const INK_FONTS: string[];
declare const instantiate: ReturnType<Parameters<typeof configureIndigo>[0]>;

Object.assign(globalThis, { inflateIndigo: (data: string) => unzlibSync(decode(data)) });
configureIndigo(() => instantiate);
const view = editor(WORKBENCH ? SPS : localBridge(), WORKBENCH);
const root = createRoot(document.getElementById("root")!);
void loadDrawingFonts(index => decode(INK_FONTS[index]).slice()).then(() => {
  flushSync(() => root.render(<App host={view.host} />));
  view.attach();
}).catch((error: unknown) => {
  root.render(<p role="alert">无法加载绘图引擎。{String(error)}</p>);
});
