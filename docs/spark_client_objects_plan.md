# Plan: client-side persistent objects in `spark-po-form` (#753)

The design, findings, decisions and spikes are in [spark_client_objects_PRD.md](spark_client_objects_PRD.md). Branch
`feat/spark-client-objects-753`, from master `67206685d`. One pull request (D4).

## Log

- **2026-12-04:**
  - A three-agent investigation covered ng-spark's form, Mercator's sidebar and Style dialog, and Spark's model, lookups
    and conventions. Its findings are PRD §2, F1–F7.
  - The owner's rule: reuse Spark's and Vidyano's concepts, with no parallel form model (D1).
  - Filed #753 and wrote the PRD and this plan.
  - Branched from master. The Style dialog adopts the form after #751 merges, by rebasing (D5).
  - S2 by reading: the refresh's only server seam is the coordinator host's `send`, plus the `canRefresh` gate. The
    merge keeps half-typed values (PRD §5.1). Next: S2's prototype spec, which becomes M2's first test.

## Stage 0 — Spikes

Each spike ends with its evidence in PRD §5.1 and, where it decides something, a decision row in PRD §4. A spike's code
is a throwaway prototype unless it is the first cut of a milestone below.

| Spike | Feeds | Notes |
|---|---|---|
| S2 — the refresh to the app | M2 | First: the core seam. It needs only the form's specs, no app. |
| S1 — where the type is declared | M5, Q1 | Needs the Mercator host. Ask the owner with the measurements before deciding D7. |
| S3 — mixed values | M4 | Includes verifying Vidyano's bulk edit [U]. |
| S6 — number entry per locale | M5 | Chromium and Firefox. |
| S4 — compact layout | M4 | Screenshots at 300 px and 390 × 844; the bundle size of the form in the viewer chunk. |
| S5 — lookups at scale | M5, Q2 | 500 layers. |

## Stage 1 — ng-spark (generic, opt-in, D3 and D6)

Each milestone has its vitest specs beside the source (`po-form/src/*.spec.ts`) and ends type-checked through the Nx
build target. Tests run once, at the end of the stage.

- **M1 — G3, a form from a `PersistentObject`.** Move `entityTypeFromPo`, `attrToDefinition`, `nestedPoToDict`,
  `dictToNestedPo` and `mergeAttributeMetadata` out of the retry modal and export them. The retry modal imports them.
- **M2 — G1 and G2:**
  - G1: app-supplied lookups (a `lookups` input).
  - G2: a refresh the app answers, in `RefreshCoordinator` and the form. Cover every write path: native inputs,
    pickers, and the renderer `valueChange` with its missing `noteChange`.
- **M3 — G4 and G6:**
  - G4: read-only attributes shown disabled (opt-in).
  - G6: the compact layout (opt-in), and `data-spark-attribute` on every row.
- **M4 — G5, mixed values** (per S3).
- **Docs:**
  - `docs/guide-client-objects.md`: declaring the object, supplying lookups, answering the refresh, and showing it
    in a dock pane and in a `bs-modal`.
  - The README's entry-point table, if a new entry point appears.

## Stage 2 — Mercator's properties sidebar

- **M5 — The mapping:**
  - The worker's rows become a `PersistentObject` and back: keys, sections as groups, `readOnly`, `varies` → mixed.
  - The type, declared per S1/D7.
  - Lookups for layers, linetypes and lineweights.
  - Renderers for colour (index, `#rrggbb`, ByLayer, ByBlock) and transparency, and angle/number if S6 says so.
  - Unit conversions stay in Mercator's mapping.
- **M6 — The sidebar on `spark-po-form`:**
  - The worker answers the refresh: one undo step per field, as today.
  - The hand-rolled rows and their parsing go.
  - The phone layout is checked.

## Stage 3 — Mercator's Style dialog (after #751 merges; rebase onto master, D5)

- **M7 — The Style dialog:**
  - One form per tab: point, line, plane.
  - OK applies the changed attributes as one undo step, as today.
  - Keep or migrate the E2E selectors: `[data-style-tab]`, `[data-style-prop='color'] input` (or `data-spark-attribute`),
    `[data-style-ok]`.

## Stage 4 — Verification (once, at the end)

- ng-spark specs and the Mercator libraries' vitest.
- The Nx build of `@spark-apps/mercator`; delete `ClientApp/dist` afterwards.
- E2E:
  - a new sidebar test: select a line, change its colour and its end point, read the length back;
  - the Style dialog test.
- The PRD's §5.1 evidence and decisions current, and the log updated. CI on the pull request is the full sweep.
