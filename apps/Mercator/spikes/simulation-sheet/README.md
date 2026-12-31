# Spikes S1 and S3: from the sheet to an answer, and the instrument as an object

The results are in `docs/mercator_simulation_PRD.md` §6.1. Throw-away code, run on a **copy** of the sources, never on the checkout: `git archive` of `libs/mercator` and the
ClientApp's `src/app`, an empty `nx.json` in its root, and the Polyglot twins generated. The scripts expect the copy beside them as `../sheet` and the built engine of
`simulation-s2` as `../engine`.

- `patch.mjs <copy>`: adds `PcbInstrument` to the copy, and counts the files.
- `bundle.mjs <script> <node_modules> <copy>`: bundles a script with esbuild. `vitest-stub.mjs` stands in for the one thing the test kit takes from vitest.
- `instruments.ts`: S3, the board with and without instruments. `files.ts`: DXF, DWG, and an older page (argument `old`, bundled over a copy without the patch).
- `answer.ts`: S1, two sheets to voltages. It writes the `records.json` that `files.ts` reads.
