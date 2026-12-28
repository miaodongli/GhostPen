import { decodeDrawing } from "./document";
import type { Mol } from "./octet/render";

export type TemplateSummary = {
  id: string; name: string; nameEn: string; keywords: string;
  description: string; sourceNote: string; revision: number;
};

export interface TemplateStore {
  search(query: string): Promise<TemplateSummary[]>;
  get(id: string): Promise<string>;
}

export async function queryTemplates(store: TemplateStore, command: { command: "template.search"; query: string }): Promise<TemplateSummary[]>;
export async function queryTemplates(store: TemplateStore, command: { command: "template.get"; id: string }): Promise<Mol>;
export async function queryTemplates(store: TemplateStore, command: { command: "template.search"; query: string } | { command: "template.get"; id: string }) {
  if (command.command === "template.search") return store.search(command.query);
  return decodeDrawing(new TextEncoder().encode(await store.get(command.id)), "ghostpen").mol;
}
