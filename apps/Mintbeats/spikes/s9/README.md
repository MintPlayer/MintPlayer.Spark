# Mintbeats spike S9: does a clip that repeats look and sound like the same notes written out?

Spike code for `docs/mintbeats_PRD.md` §7, S9 (#731). It is not part of any build.

`check.ts` compares ten songs with a linked clip to the same music written out in full by code of its own, as they are and after three edits. Then it gives
random clip and bar commands, and checks that clips don't overlap, that nothing is left behind and that undo brings back exactly what was.

```
node node_modules/esbuild/bin/esbuild apps/Mintbeats/spikes/s9/check.ts --bundle --platform=node --format=esm --outfile=<temp>/s9.mjs
node <temp>/s9.mjs
```

It passed on 2026-12-26: 0 wrong. The results are in the PRD, §7.1.
