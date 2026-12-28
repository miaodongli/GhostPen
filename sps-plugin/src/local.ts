import type { Bridge } from "./bridge";

// Optional offline HTML. No SDK, listener, server or automatic persistence.
export function localBridge(): Bridge {
  let project: Parameters<Bridge["attach"]>[0];
  return {
    attach(api) {
      project = api;
      window.addEventListener("beforeunload", event => {
        if (project.snapshot().dirty) event.preventDefault();
      });
    },
    changed() {},
    async action(operation, params = {}, files = []) {
      const result = await project.execute(operation, params, { actor: "human", files, signal: new AbortController().signal });
      if (!result.ok) throw Error(result.summary);
      if (!result.output || !result.name) return;
      if ("showSaveFilePicker" in window) {
        const picker = window.showSaveFilePicker as (options: { suggestedName: string }) => Promise<FileSystemFileHandle>;
        const handle = await picker.call(window, { suggestedName: result.name });
        const extension = result.name.substring(result.name.lastIndexOf("."));
        if (!handle.name.toLowerCase().endsWith(extension)) throw Error("请选择扩展名为 " + extension + " 的文件。");
        const writer = await handle.createWritable();
        try {
          await writer.write(result.output);
          await writer.close();
        } catch (error) {
          await writer.abort().catch(() => {});
          throw error;
        }
        if (operation === "save") project.saved(handle.name, result.version!);
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(result.output);
        link.download = result.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        // A browser download does not confirm that the file was written.
        if (operation === "save") throw Error("已请求下载，关闭前请确认文件保存成功。");
      }
    },
  };
}
