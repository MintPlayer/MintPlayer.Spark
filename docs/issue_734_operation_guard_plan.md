# #734: plan

PRD: [issue_734_operation_guard_PRD.md](issue_734_operation_guard_PRD.md). Branch `fix/734-refused-new`, one pull
request. Red test first for every behaviour change; the full suite runs once at the end (CI).

## Milestones

- [x] **M0** Client: a refused New shows its reason and a Back button, and no form (`f823793a6`). The test that
  pinned the old fallback ("keeps the blank form usable") now pins the opposite.
- [x] **S1** The query's path, server to grid (PRD §3.4).
- [ ] **M1** Server (P1, P2): `AddNotification` on `IDisablable`; `PersistentObject` and `DisabledActionSet`
  implement it; `Notifications` on `PersistentObject` and `QueryResult`, filled where
  `DisabledActions` is; posted notifications ignored. Check the live update's path (`Live/LiveQueryCollections.cs`).
- [ ] **M2** Client (P3): the models; a `<bs-alert>` per notification on the create, detail and edit pages and in
  the grid.
- [ ] **M3** (P4): `/po/new` asks the disabled-actions gate; the create page shows a 403/429 message; the edit page
  draws no form for a disabled Edit.
- [ ] **M4** Docs: the actions guide (the pattern, P5's soft limit); `docs/Spark-API-Specification.md` (the
  notifications; `/po/new`'s 403; line 113's "400 when `OnNewAsync` refuses" stays); the route snapshot and
  `CsrfSurfaceTests` only if an endpoint changes; the layering goldens if a model changes them.
- [ ] **M5** Tests once, push, mark the pull request ready.
- After the merge: rebase `feat/mercator-stage-1` onto master. Its quota moves from `OnNewAsync` to
  `OnDisableActionsAsync`: `DisableActions("New")` and, on the list, `AddNotification` (PRD §5).

## Log

- 2026-12-02: #734 filed from Mercator's quota. M0 done and committed.
- 2026-12-02: the owner asked for a hook "the Spark-framework calls at both places" and for a team to investigate.
  Four read-only investigations (mechanisms, `OnDisableActionsAsync`, uses, documented decisions) found that
  `OnDisableActionsAsync` already runs at both moments.
- 2026-12-02: the owner settled it: `poOrQuery.DisableActions(...)` along with `poOrQuery.AddNotification(...)`,
  drawn as a `<bs-alert>` on the page, not the bell (D1, D2). Every other idea is recorded as rejected in favour of it
  (PRD §4).
- 2026-12-02: **parked** (owner): one pull request for all of it would be too large. `AddNotification` on the
  PersistentObject and the query goes first, in its own pull request with its own PRD; Mercator's quota then uses it.
  #734 (M1–M5 above, less the notification) resumes later from this branch. No draft pull request yet: CI runs on
  drafts too, and this branch is not finished.
