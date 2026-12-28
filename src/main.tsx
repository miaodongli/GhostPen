import { createRoot } from "react-dom/client";
import { desktopHost } from "./desktop";
import { App } from "./App";
import "./app.css";
import { loadDrawingFonts } from "./textMetrics";

const host = desktopHost();
const root = createRoot(document.getElementById("root")!);
void loadDrawingFonts().then(
  () => root.render(<App host={host} />),
  error => {
    console.error(error);
    root.render(<App host={host} fontWarning="绘图字体加载失败，画布和 SVG 将使用系统备用字体。" />);
  },
);
