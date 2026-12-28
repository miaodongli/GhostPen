import "./globals";
import { runFile } from "../cli";
import { surface } from "../cli/surface";
import { portable } from "./surface";
import { configureIndigo } from "./indigo";
import { byteCodec } from "../cli/query";
declare const native: { indigo: Parameters<typeof configureIndigo>[0]; base64(bytes: Uint8Array): string; bytes(value: string): Uint8Array };
configureIndigo(native.indigo);
Object.assign(byteCodec, { encode: native.base64, decode: native.bytes });
Object.assign(surface, portable);

Object.assign(globalThis, {
  async fileJob(json: string) {
    return JSON.stringify(await runFile(JSON.parse(json)));
  }
});
