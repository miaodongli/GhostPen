// A concrete, fully atom-balanced example built exclusively from public operations.
// Each row is a separate drawing. Only the reacting intermediate travels to the next row.
export function darzensExample() {
  const reaction = (id: string, y: number, text: string) => [
    { op: "arrow.create", kind: "reaction", as: id, from: [6.9, y], to: [9.6, y] },
    { op: "condition.add", arrow: id, text, side: "above" },
  ];
  const flow = (as: string, from: object, to: object, point: number[]) => [
    { op: "arrow.create", kind: "curved", as, from, to },
    { op: "arrow.setBend", arrow: as, point },
  ];
  return {
    version: 1,
    ops: [
      {
        op: "molecule.add",
        offset: [0, 0],
        atoms: [
          { label: "C", point: [3, 0], as: "alpha" },
          { label: "C", point: [2.13, 0.5] },
          { label: "O", point: [2.13, 1.5] },
          { label: "O", point: [1.27, 0] },
          { label: "C", point: [0.4, 0.5] },
          { label: "Br", point: [3, -1], as: "br" },
          { label: "H", point: [3.87, 0.5], as: "h" },
        ],
        bonds: [
          { atoms: [0, 1] },
          { atoms: [1, 2], order: 2 },
          { atoms: [1, 3] },
          { atoms: [3, 4] },
          { atoms: [0, 5] },
          { atoms: [0, 6], as: "ch" },
        ],
      },
      {
        op: "molecule.add",
        offset: [0, 0],
        atoms: [
          {
            label: "O",
            point: [5.2, 1],
            charge: -1,
            pairs: 3,
            angles: { pair0: 90, pair1: 315, pair2: 235 },
            as: "base",
          },
          { label: "C", point: [6.07, 1.5] },
        ],
        bonds: [{ atoms: [0, 1] }],
      },
      ...flow("e1", { atom: "base", pair: "pair2" }, { atom: "h", point: [4.1, 0.58] }, [4.55, 0.36]),
      ...flow("e2", { bond: "ch", point: [3.41, 0.32] }, { atom: "alpha", point: [3.02, 0.16] }, [3.18, 0.6]),
      ...reaction("r1", 0, "碱"),
      {
        op: "step.derive",
        id: "s1",
        reactants: ["alpha", "base"],
        complete: true,
        arrows: ["r1", "e1", "e2"],
        offset: [10, 0],
        positions: { h: [14.33, 0.5] },
        names: { anion: "alpha", bromide1: "br", methanol: "base" },
        changes: [
          { a: "alpha", b: "h", order: 0 },
          { a: "base", b: "h", order: 1 },
          { atom: "base", charge: 0, pairs: 2 },
          { atom: "alpha", charge: -1, pairs: 1 },
        ],
      },
      { op: "atom.set", atom: "anion", angles: { pair0: 55, charge: 336 } },
      { op: "atom.set", atom: "methanol", angles: { pair0: 130, pair1: 70 } },

      {
        op: "molecule.add",
        offset: [0, 0],
        atoms: [
          { label: "C", point: [5.25, -5], as: "carbonyl" },
          { label: "O", point: [5.25, -4], as: "oxygen" },
          { label: "C", point: [6.12, -5.5], as: "methyl" },
        ],
        bonds: [{ atoms: [0, 1], order: 2, as: "co" }, { atoms: [0, 2] }],
      },
      ...reaction("r2", -5, "加成"),
      {
        op: "step.derive",
        id: "s2",
        from: "s1",
        carry: ["anion"],
        inputOffset: [-10, -5],
        inputNames: { attack: "anion", br2: "bromide1" },
        reactants: ["carbonyl"],
        complete: true,
        arrows: ["r2"],
        offset: [10, 0],
        positions: { carbonyl: [14, -5], oxygen: [14.5, -4.134], methyl: [14.5, -5.866] },
        names: { beta: "attack", alkoxide: "oxygen", br3: "br2" },
        changes: [
          { a: "attack", b: "carbonyl", order: 1 },
          { a: "carbonyl", b: "oxygen", order: 1 },
          { atom: "oxygen", charge: -1, pairs: 3 },
          { atom: "attack", charge: 0, pairs: 0 },
        ],
      },
      { op: "atom.set", atom: "alkoxide", angles: { pair0: 160, pair1: 96, pair2: 36 } },
      ...flow("e3", { atom: "attack", pair: "pair0" }, { atom: "carbonyl", point: [5.08, -4.95] }, [4.2, -4.48]),
      ...flow("e4", { bond: "co", point: [5.35, -4.5] }, { atom: "oxygen", point: [5.55, -4.03] }, [5.77, -4.34]),
      { op: "step.attach", id: "s2", arrows: ["e3", "e4"] },

      ...reaction("r3", -10, "关环"),
      {
        op: "step.derive",
        id: "s3",
        from: "s2",
        inputOffset: [-10, -5],
        inputNames: { ringC: "beta", ringO: "alkoxide", leaving: "br3" },
        complete: true,
        arrows: ["r3"],
        offset: [10, 0],
        positions: { ringO: [13.5, -9.134], leaving: [16, -10] },
        names: { epoxide: "ringO" },
        changes: [
          { a: "ringC", b: "leaving", order: 0 },
          { a: "ringC", b: "ringO", order: 1 },
          { atom: "ringO", charge: 0, pairs: 2 },
          { atom: "leaving", charge: -1 },
        ],
      },
      { op: "atom.set", atom: "epoxide", angles: { pair0: 130, pair1: 70 } },
      ...flow("e5", { atom: "ringO", pair: "pair0" }, { atom: "ringC", point: [3.08, -9.88] }, [3.5, -8.75]),
      ...flow(
        "e6",
        { bond: ["ringC", "leaving"], point: [2.92, -10.44] },
        { atom: "leaving", point: [2.66, -10.9] },
        [2.58, -10.59]
      ),
      { op: "step.attach", id: "s3", arrows: ["e5", "e6"] },
    ],
  };
}
