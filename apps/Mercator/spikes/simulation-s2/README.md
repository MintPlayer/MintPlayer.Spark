# Spikes S2, S4, S5, S9 and S10: our own circuit engine, and where its parts and models come from

The question, the results and the conclusions are in `docs/mercator_simulation_PRD.md` §6.1. This is throw-away code: the engine of P1 starts from what it taught.

- `pg/solver.pg`: the engine, in Polyglot. `polyglot build --only typescript` in this folder writes `out/` (not committed).
- `hard.mjs`: ten hard circuits, beside ngspice. `closer.mjs`: the differences, larger circuits, a change while running, the size.
- `families.py`: S4, on the archive of KiCad's symbols that `libs/mercator/pcb/Mercator.Pcb.Packs/pins.txt` pins.

The two scripts compare with ngspice through the npm package `eecircuit-engine` 2.2.0. It is no dependency of this repository; install it elsewhere to run them.

- `extensions.mjs`: run after `polyglot build`, so Node finds the generated files' imports.
- `pg/digital.pg`, `digital.mjs`: S9, the event-driven part beside the analogue one.
- `spice.mjs`: S5, a reader for makers' SPICE models on the engine. `models.mjs <folder>` runs them beside ngspice. **The models are not here and must not be**: they are the makers' (D35).
- `sheets.mjs`: S10, models made from datasheets' numbers, each checked in the datasheet's own circuits.
