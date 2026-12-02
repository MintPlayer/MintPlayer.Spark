# #735: plan

PRD: [issue_735_add_notification_PRD.md](issue_735_add_notification_PRD.md). Branch `feat/735-add-notification`
(from master), one pull request. Red test first; the full suite runs once at the end (CI).

## Milestones

- [x] **S1/S2** Investigation: the server paths and the pages (PRD §3).
- [x] **M1 Server.** Red: `DisableActionsTests` (the probe adds notifications on a locked row, the frozen query and
  a New), asserting `notifications` on `/po/load`, `/queries/execute` and `/po/new`, absent when none, and a posted
  `notifications` ignored. Then `PageNotification`, `IDisablable.AddNotification`, `PersistentObject`,
  `DisabledActionSet`, `QueryResult`, `QueryExecutor`.
- [x] **M2 Client.** Red: specs for `<spark-page-notifications>`, the grid, `po-create`, `po-detail`, `po-edit`. Then
  `NotificationKind` into `models`, the model fields, the entry point, the four places.
- [x] **M3 Docs.** The actions guide (the pattern, with the quota example; what is not covered);
  `docs/Spark-API-Specification.md` (`notifications` on the object and the result).
- [x] **M4** Type-check and build; tests once; push; pull request, ready.
- After the merge: `feat/mercator-stage-1` onto master; the quota as `DisableActions("New")` plus
  `AddNotification` on "My drawings".

## Log

- 2026-12-02: issue #735 split from #734 (owner: "for now we just need to create a new feature branch for the
  AddNotification stuff on the PO and Query + pull-request"). Two read-only investigations mapped the server paths
  and the pages; the PRD records them and the design.
- 2026-12-02: M1 (24 of 24 in DisableActionsTests, 4 new), M2 (the five specs and client-operations: 251 of 251; 3 new specs plus 4 page tests) and M3 (the custom-actions guide, the API spec) done. NotificationKind moved to models; client-operations re-exports it.
- 2026-12-02: M4: `tsc` on the library and the ng-packagr build (the new entry point's types emitted) green; the full
  suite runs on the pull request's CI.
