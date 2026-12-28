// The offline interpreter only needs byte conversions, IDs, hashes and a clock.
// No host IO, network, import resolver or active desktop session is exposed.
declare const native: {
  utf8(text: string): Uint8Array;
  text(bytes: Uint8Array, label: string, fatal: boolean): string;
  uuid(): string;
  random(count: number): Uint8Array;
  digest(bytes: Uint8Array): Uint8Array;
  base64(bytes: Uint8Array): string;
  bytes(base64: string): Uint8Array;
  now(): number;
};

Object.assign(globalThis, {
  console: { log() {}, warn() {}, error() {} },
  queueMicrotask(task: () => void) { void Promise.resolve().then(task); },
  crypto: {
    randomUUID: native.uuid,
    getRandomValues(buffer: Uint8Array) {
      const view = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      view.set(native.random(view.length));
      return buffer;
    },
    subtle: {
      async digest(name: string, input: ArrayBuffer) {
        if (name !== "SHA-256") throw Error("不支持此摘要算法。");
        return native.digest(new Uint8Array(input)).buffer;
      },
    },
  },
  performance: { now: native.now },
  TextEncoder: class {
    encode(value = "") { return native.utf8(value); }
  },
  TextDecoder: class {
    constructor(private label = "utf-8", private options: TextDecoderOptions = {}) {}
    decode(bytes: ArrayBuffer | Uint8Array = new Uint8Array()) {
      return native.text(ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes), this.label, !!this.options.fatal);
    }
  },
  structuredClone: (obj: unknown) => JSON.parse(JSON.stringify(obj)),
  btoa: (text: string) => native.base64(Uint8Array.from(text, ch => ch.charCodeAt(0))),
  atob(base64: string) {
    const bytes = native.bytes(base64);
    let text = "";
    for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096));
    return text;
  },
});

export {};
