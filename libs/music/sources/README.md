# @mintplayer/music-sources

Searches sites that let others use their music (docs/mintbeats_PRD.md D29, D69). The browser asks them itself, without cookies and without the address of
the page. What comes back goes through `@mintplayer/music-formats`, like a file that the user opens.

- **OpenScore** (songs and string quartets, CC0): `assets/openscore.json` is the catalogue, which the app serves. `node tools/openscore-catalogue.mjs` makes it anew. The scores
  are read from GitHub at the commit of the catalogue.
- **The Session** (thesession.org): its public API. The terms of its data forbid that a language model processes the tunes: keep them out of tests, logs and prompts.
