# Spikes S2 and S4: our own circuit engine, and which parts can get a model

The question, the results and the conclusions are in `docs/mercator_simulation_PRD.md` §6.1. This is throw-away code: the engine of P1 starts from what it taught.

- `pg/solver.pg`: the engine, in Polyglot. `polyglot build --only typescript` in this folder writes `out/` (not committed).
- `hard.mjs`: ten hard circuits, beside ngspice. `closer.mjs`: the differences, larger circuits, a change while running, the size.
- `families.py`: S4, on the archive of KiCad's symbols that `libs/mercator/pcb/Mercator.Pcb.Packs/pins.txt` pins.

The two scripts compare with ngspice through the npm package `eecircuit-engine` 2.2.0. It is no dependency of this repository; install it elsewhere to run them.
