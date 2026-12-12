# Plan: client-side persistent objects in `spark-po-form` (#753)

The design, findings, decisions and spikes are in [spark_client_objects_PRD.md](spark_client_objects_PRD.md). Branch
`feat/spark-client-objects-753`, from master `67206685d`. One pull request (D4).

## Log

- **2026-12-04:**
  - A three-agent investigation covered ng-spark's form, Mercator's sidebar and Style dialog, and Spark's model, lookups
    and conventions (PRD §2).
  - The owner's rule: reuse Spark's and Vidyano's concepts, with no parallel form model (D1).
  - Filed #753 and wrote the PRD and this plan, then branched from master. The Style dialog adopts the form after #751
    merges, by rebasing (D5).
  - S2 by reading: the refresh's only server seam is the coordinator host's `send`, plus the `canRefresh` gate. The
    merge keeps half-typed values (PRD §5.1).
  - **Grill with the owner, Q1–Q10 → D7–D17.**
    - JSON-only virtual types, fetched once.
    - Four types, and a plane's Fill and Border from its boundary entities.
    - Client actions gated by `security.json`: a sidebar edit is a save, and a refresh only reshapes.
    - Layers as a client-side Reference with Add new.
    - Four colour modes.
    - A generic mixed state.
    - Client custom actions with Copy and Paste style.
  - A second investigation (two agents) confirmed the colour interplay against Fleet's `ShapeForStatus`, and
    ng-bootstrap's colour picker (PRD F4, F9).
  - **The owner's go (same day): run the spikes, build every milestone, open the pull request; #751 is rebased onto
    this after it merges (D5).** So Stage 3 moves to #751, and #753 ships G8 with specs as its consumer.
  - S3 from Vidyano's source, S5, S6 and S8 by reading (PRD §5.1). G3 dropped (D19); Vidyano's names for the mixed
    state, TypeScript only (D18).
  - Stage 1 built: the `@mintplayer/ng-spark/client-objects` entry point (wrapper, registry, metadata cache, client
    custom actions), the form's seams, read-only shown, the compact layout, the bulk-edit display, Add new on a
    virtual type, and `runsOn` on the server with its list and execute rules and the schema (D24).
  - Stage 2 built: Mercator's three types, three lookups and grants (D25), synchronized; the client actions; the two
    colour renderers; the sidebar on the wrapper; the drift test (D22). Adding a layer needed the head's layer table to
    follow an edit (D21): a Mercator-only subagent built the command and the worker side, which I reviewed.
  - S4 measured against master's deploy build: the renderers moved from `provideSpark` to the panel
    (`provideAttributeRenderers`, D26), so `bs-color-picker` stays in the editor's chunk.
  - Stage 4, locally:
    - Specs: ng-spark's whole suite (140 files, 5094 tests), the touched Spark test classes (166) with the goldens
      regenerated, and the mercator-cad and snap tests.
    - Build: `@spark-apps/mercator` through Nx.
    - E2E: the new sidebar test. Its screenshots (desktop, 390 × 844) found the index grid cut off at the panel's edge,
      which is fixed (PRD §5.1, S4).

## Stage 0 — Spikes

Each spike ends with its evidence in PRD §5.1 and, where it decides something, a decision row in PRD §4. A spike's code
is a throwaway prototype unless it is the first cut of a milestone below.

| Spike | Feeds | Notes |
|---|---|---|
| S2 — the refresh to the app | M2 | Its spec becomes M2's first test. |
| S3 — mixed values | M5 | Verify Vidyano's bulk edit first. |
| S8 — the metadata path | M1, M8 | Anonymous grants; where the cache lives. |
| S6 — number entry per locale | M9 | Chromium and Firefox. |
| S4 — compact layout and bundle size | M4, M10 | Needs the Mercator host. |
| S5 — references at scale | M9 | 500 layers. |
| S7 — associative hatches in the corpus | M11 | DWGs first; per-file output; never into the repository. |

## Stage 1 — ng-spark and the Spark server (generic, opt-in: D3, D6)

Each milestone has its specs beside the source (vitest, `po-form/src/*.spec.ts`; xunit for the server) and ends
type-checked through its Nx build target. Tests run once, at the end of the stage.

- **M1 — G1, client actions and the wrapper:**
  - registration by type name and per component;
  - the lifecycle: load, refresh, save per field or on OK, new;
  - the gating by `getPermissions` verbs, and the refusal of a type with a `clrType`;
  - the session cache for types and permissions (per S8).
- **M2 — G2, the form's seams:**
  - the app's refresh handler (`send`, `canRefresh`);
  - load answers applied like refresh answers, `options` included, with no server fetch for those lists;
  - every write path reaching `noteChange` and the commit, the renderer `valueChange` included.
- **M3 — G3:** dropped (D19).
- **M4 — G4 and G6:** read-only shown disabled; the compact layout; `data-spark-attribute`; no empty option for a
  required lookup.
- **M5 — G5, mixed values:** `differsInBulkEditMode` and `isBulkEdit` in TypeScript (D18); every input's "Varies"; the
  write rule.
- **M6 — G7:** Add new routed to a virtual target type's client actions, with refusals shown as validation errors.
- **M7 — G8, client custom actions:**
  - `runsOn` in the actions schema and `actions.json`;
  - `/actions/list` carrying it, and `/actions/execute` refusing it;
  - `withClientActions`, running only listed actions.
  - New endpoints or route shapes mean updating the route snapshot and `CsrfSurfaceTests` in the same commit.
- **Docs:** `docs/guide-client-objects.md`, with D11's rules spelled out, and the README's entry-point table.

## Stage 2 — Mercator's properties sidebar

- **M8 — The types:**
  - the model files for `MercatorShape`, `MercatorLayer` and `MercatorLinetype` (D7, D9, D13);
  - the `ColorMode` and Lineweight `TransientLookupReference`s (D17);
  - `security.json` grants for signed-in and anonymous users (D11);
  - translations for the model keys;
  - `--spark-synchronize-model` to re-stamp the hashes;
  - the drift test between the model and `properties.ts`.
- **M9 — Client actions:**
  - `MercatorShape`'s load (rows → object: values, `differsInBulkEditMode`, layer and linetype `options`), the colour
    fields its mode shows, and its per-field save (one undo step);
  - `MercatorLayer`'s new and save (Add new, with duplicate names refused).
- **M10 — Renderers and the sidebar:**
  - the 255-colour grid and the true-colour renderer;
  - the sidebar on the wrapper, with the hand-rolled rows and their parsing removed;
  - the phone layout checked.

## Stage 3 — in #751, after this merges (rebase onto master, D5)

Not in this pull request: #751 takes these up once it is rebased. **Rebased 2026-12-04;** the re-investigation and the
decisions for M11 and M12 (and the ByLayer/ByBlock modes the owner added) are in `docs/mercator_PRD.md` §5.55, D70–D78.

- **M11 — The Style dialog:**
  - the three style types;
  - three tabs on the wrapper, saving on OK;
  - the plane's Fill and Border groups, with a borderless plane read-only (D10);
  - the E2E selectors kept or migrated.
- **M12 — Copy style and Paste style as client custom actions (D16):**
  - declared and granted;
  - the shape menu built from `/actions/list`;
  - the gestures running them by name.

## Stage 4 — Verification (once, at the end)

- ng-spark specs, the Mercator libraries' vitest, and the Spark server tests the change touches.
- The Nx build of `@spark-apps/mercator`; delete `ClientApp/dist` afterwards.
- E2E: a new sidebar test: select a line, change its end point and read the length back, set colour mode and an
  index colour (`MercatorDraftingTests.The_properties_sidebar_edits_the_picked_line_through_spark_po_form`). The Style
  dialog's test goes with #751.
- The PRD's §5.1 evidence and decisions current, and the log updated. CI on the pull request is the full sweep.
