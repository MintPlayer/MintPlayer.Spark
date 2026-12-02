# #734: plan

PRD: [issue_734_operation_guard_PRD.md](issue_734_operation_guard_PRD.md). Branch `fix/734-refused-new`, one pull
request. Red test first for every behaviour change; the full suite runs once at the end (CI).

## Milestones

- [x] **M0** Client: a refused New shows its reason and a Back button, and no form (`f823793a6`). The test that
  pinned the old fallback ("keeps the blank form usable") now pins the opposite.
- [ ] **Owner gate:** Q2–Q4 (PRD §5). Q1 answered: D3.
- [x] **Spike S1**: a notification on a query result, end to end (PRD P1, "How it would be built"). The server
  hands the hook's context back to where the result is built, beside `DisabledActions`. The grid reads every result
  in `toPage`/`applyPage`, so it draws the alert, on every page, search and sub-query card. Open for M1: the live
  update's path.
- [ ] **M1** Server (P1): `SparkQueryContext.Notification` → `QueryResult.Notification`.
- [ ] **M2** Client (P1): the query page shows the notification as a `<bs-alert>` above the grid.
- [ ] **M3** (P2, if Q2 agrees): `/po/new` asks the disabled-actions gate; the create page shows a 403/429 message;
  the edit page draws no form for a disabled Edit.
- [ ] **M4** Docs: the guide pages on actions and quotas (D1's pattern, P4's soft limit);
  `docs/Spark-API-Specification.md` (the query result's notification; `/po/new`'s 403 if M3); the route snapshot and
  `CsrfSurfaceTests` only if an endpoint changes.
- [ ] **M5** Tests once, push, mark the pull request ready.
- After the merge: rebase `feat/mercator-stage-1` onto master. Its quota moves from `OnNewAsync` to
  `OnDisableActionsAsync` (New disabled for both target kinds) plus `OnQueryAsync`'s notification on "My drawings".

## Log

- 2026-12-02: #734 filed from Mercator's quota. M0 done and committed.
- 2026-12-02: the owner asked for a hook "the Spark-framework calls at both places" and for a team to investigate.
  Four read-only investigations (mechanisms, `OnDisableActionsAsync`, uses, documented decisions) found that
  `OnDisableActionsAsync` already runs at both moments, and that new interfaces would contradict four recorded
  decisions (PRD §2.5).
- 2026-12-02: the owner preferred keeping the framework as it is: disable the action, and explain it with a
  notification on the query (D1). `IsAllowedAsync` ruled out (D2). Query results carry no notification today, and a
  toast is dropped because the query response has no envelope (PRD §2.4).
- 2026-12-02: S1 (read-only, while Q1–Q3 wait): P1 takes the path `DisabledActions` already takes, server to grid.
- 2026-12-02: Q1 answered (D3): a query renders a notification, as in Vidyano. Spark's PersistentObject has none
  either, so Q4 asks whether it gets the same one here.
