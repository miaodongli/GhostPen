// The same Indigo module and Embind glue serve every entry point. Binaryen
// lowers i64 imports to a pair of 32-bit registers on JS-only platforms.
type Imports = Record<string, Record<string, unknown>>;
type Instantiate = (imports: Imports) => object;
let factory: (() => Instantiate) | undefined;
export function configureIndigo(load: () => Instantiate) {
  factory = load;
}
export function indigoOptions() {
  const load = factory;
  if (!load) return {};
  return {
    instantiateWasm(imports: Imports, receive: (instance: { exports: object }) => void) {
      receive({ exports: load()(imports) });
    },
  };
}
