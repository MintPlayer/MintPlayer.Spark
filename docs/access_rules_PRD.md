# PRD and plan: access control in two places, `security.json` and one access rules class (#912)

**Status (2026-12-23):** proposal. The research is done (§2), no spike has run and no code is written.
- The goal (§1) is the owner's. The decisions in §3 are Claude's proposals, from the evidence in §2.
- §7 holds the questions only the owner can answer. Q1 and Q2 change what gets built, so they come before the spikes.

This file is both the PRD and the plan. When it lands it amends `docs/guide-row-security.md`, `docs/guide-authorization.md`,
`docs/guide-program-units.md` and decision D13 of `docs/issue_460_PRD.md` (only where §3 says so).

## 1. Goal

#912, the owner: "Why is there a "rights" field in the programUnits.json file. Normally, rights are assigned through the
security.json file. That file also decides what menu items are shown in the sidebar."

The owner, 2026-12-23: all rights belong in `security.json`. The row rules, today spread over the Actions classes, should move to
a dedicated class with C# lambdas, so that all access control is defined in a single place. No backward compatibility.

After this work there are two places, and each answers its own question:

| Place | Question it answers |
|---|---|
| `App_Data/security.json` | Which group may do what, on which type, attribute and menu entry? |
| One access rules class per application | Which rows does that right reach, and which attributes of a row stay hidden? |

An Actions class then holds behaviour only: loading, mapping, defaults, custom queries, and which buttons make sense in the
current state.

**Not goals:**
- Changing what a right in `security.json` means, or its precedence.
- Guarding the raw database session (D11).
- Moving validation. It stays in the model's rules and the interceptors.

## 2. Evidence

### 2.1 The `rights` field (#912)

- **Where it is:** on `ProgramUnitGroup` and `ProgramUnit` (`libs/spark/MintPlayer.Spark.Abstractions/ProgramUnit.cs`). It is read by
  `Endpoints/ProgramUnits/Get.cs` (`HoldsAllAsync`) and validated by `ProgramUnitsLoader` and `--spark-verify-model`. The model files
  (`App_Data/Model/*.json`) have no such field.
- **Why it exists:** #864 added it as a feature flag (`docs/mercator_pcb_PRD.md` D25). The PCB lists are queries on `Drawing`, which
  every user may query, so the type's right could not hide them until the feature was finished.
- **The flag is spent:** `security.json` now grants the three `NewPcb…/Drawing` rights to "Signed-in users".
- **It contradicts a documented decision.** `docs/guide-program-units.md`: "There is deliberately **no visibility data in the file**.
  What a caller sees is derived from `security.json` rights on each unit's target".
- **One user:** Mercator's PCB group, with five `rights` arrays (one on the group, four on entries).

What removing it changes in Mercator's menu:

| Entry | Signed-in user | Anonymous visitor |
|---|---|---|
| PCB designs, symbols, footprints (`Query/Drawing`) | no change | no change: hidden |
| Components, maker reports | no change | no change: hidden |
| PCB makers | no change | **appears**: anonymous holds `QueryRead/PcbMaker` |
| PCB parts (a `url` entry) | no change | **appears**: no right can gate a `url` entry today; its page asks for a sign-in |

The second one is a real gap: `security.json` has no way to say who sees a `url` entry. There are 12 of them (CodeCoverage 10,
DemoApp 1, Mercator 1).

### 2.2 Spark's layers today

One request passes these, in this order:

1. The type right (`security.json`).
2. For a load or a write by id: the id belongs to the type's collection.
3. The row filter: the Actions class's `GetRowFilterAsync` AND every `IRowFilterPolicy`, pushed into the database.
4. The per-row check: that filter compiled, AND `IsAllowedAsync` on the Actions class, AND every `IRowCheckPolicy`.
5. The attribute rights (`security.json`), then `GetProtectedAttributesAsync` per row.
6. `OnDisableActionsAsync`, which can only withhold.
7. On a write also the write shield, the interceptors and the check of the row as saved (WITH CHECK).

Production overrides in `apps/` and `libs/`:

| Hook | Overrides | Notes |
|---|---|---|
| `GetRowFilterAsync` | 31 | 24 await a lookup first; many answer reads and writes differently |
| `IsAllowedAsync` | 11 | 6 are a constant `false`; 5 look something up per row |
| `GetProtectedAttributesAsync` | 4 | all await a lookup |
| `OnDisableActionsAsync` | 13 | 7 are quotas with a notification; most of the others are state |
| `IRowPolicy` (separate classes) | 4 | all are filters: drafts, organizations, soft deletion, expiration |
| `ISparkOwnsRowSecurity` ("no rule, on purpose") | at least 46 | a rationale string on the Actions class |

What that costs:
- **Duplication:** six identical "visible repository" filters in CodeCoverage, three identical "own, or administrator reads" filters
  in Mercator, six constant `false` overrides.
- **No overview:** `--spark-describe` and `--spark-verify-security` show no row rule at all. Widening one is a C# diff that no gate
  reports, while widening a right in `security.json` fails CI until it is accepted.
- **Dispatch by reflection:** all four hooks are found and invoked by reflection (`RowSecurity.cs`, `DisabledActionsEvaluator.cs`).
- **A known gap (`guide-row-security.md`, "D1"):** an `OnLoadAsync` override that skips the base also skips the row check.
- **Partial startup check:** only a type that the anonymous or signed-in group may read must state a rule or a rationale.

**What already works and stays:** `RowFilterExpressions` rebinds a predicate written over an interface onto an entity or an index
projection by member name, and joins predicates with `AndAlso`. The central class needs a new way to declare rules, not a new engine.

### 2.3 Vidyano 7

In Vidyano, `BusinessRules` classes hold **validation**. The access-control overhaul is **Row Policies** (row security), new in
Vidyano 7. Source: the XML documentation of the 7.0 packages, its online documentation, and how applications use it.

- **Shape:** one provider class per application. It declares a *scope* (what the current user may reach, resolved once per request)
  and policies written as `(row, scope) => bool` over a small interface, the *shape*.
- **Every row type is declared:** a policy, or an exemption with a reason. An undeclared type fails startup.
- **Writes default to the read rule.** An update is checked on the row as loaded and as saved.
- **Two shapes on one type are joined with AND.** There is no built-in exemption for administrators.
- **Its limits:** no async anywhere, no per-row attribute hiding, and on RavenDB no lookup of related rows inside a policy.
- **It is not one place either:** type and attribute rights stay in `security.json`, as here.

What using it showed:

| Lesson | Consequence here |
|---|---|
| The gain was coverage. Old filters covered the lists, while loads by id, actions and downloads were open. | Spark already asks its rule on those paths. The one gap left is D1, and D10 closes it. |
| Exemptions far outnumber policies, and exact-type exemptions made long lists. | One exemption may cover several types (D5). |
| Infrastructure documents, jobs and workers broke, because undeclared meant denied everywhere. | Libraries declare their own types (D8). The system context keeps its exemption. No guard on the raw session (D11). |
| Denormalised list projections were the hardest part. | Spark's fallback stays: a projection that lacks a member is filtered in memory. |
| A generated, committed summary was the most valuable review tool. | D9. |
| Some rules did not fit and stayed behind as hand-written copies. | A declared per-row check (D6), so nothing has to live outside the class. |

## 3. Proposed decisions

### The menu
- **D1: `rights` leaves `programUnits.json`.** It goes from both classes, the loader, the endpoint, the verify command and the docs. A
  file that still has it refuses startup with a message naming `security.json`. Ignoring it silently would show a hidden entry.
- **D2: a `url` entry gets its right in `security.json`: `Open/{alias}`** (Q1).
  - `Open` becomes a reserved verb, and a `url` entry must have an `alias`. No right means hidden, as for every other target.
  - An `Open` right on an alias that no `url` entry has refuses startup, as an unknown attribute does.
  - The right decides only the menu. The page behind a `url` keeps its own guard, and the guide must say so.
  - This replaces the documented rule that a `url` unit is always visible. The 12 entries each get a grant. PCB parts goes to
    "Signed-in users"; the others keep today's audience, anonymous visitors and signed-in users.

### The access rules class
- **D3: one class per application, derived from `SparkAccessRules`.** A second one in the same application refuses startup. A big one can
  be a `partial` class over several files. A sketch, whose final form S1 decides:

```csharp
public sealed partial class MercatorAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkCurrentPrincipal principal;
    [Inject] private readonly IPermissionService permissions;

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope(async ct => new Viewer(
            UserId: principal.IsAuthenticated ? principal.Id : null,
            ReadsAll: await permissions.IsAllowedAsync("ReadAll", "Drawing", ct)));

        // Every type that implements IOwned: projects, components, point clouds.
        rules.For<IOwned>().Using<Viewer>("Own rows")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .Write((row, me) => row.CreatedBy == me.UserId);

        rules.For<PcbMaker>().Using<Viewer>("Shared or own")
            .Read((row, me) => me.ReadsAll || row.Shared || row.CreatedBy == me.UserId)
            .Write((row, me) => !row.Shared && row.CreatedBy == me.UserId)
            .Action("CopyPcbMaker", (row, me) => row.Shared || row.CreatedBy == me.UserId);

        rules.NoRowRule("Read-only reference data", typeof(Country), typeof(Unit));
    }
}
```

- **D4: a scope is a record of values, resolved with `await`, at most once per request, and only when a rule needs it.**
  - An application may have several, so a list never pays for the lookup that only writes need (CodeCoverage's `RepositoryActions`
    asks for managed owners on writes only).
  - No scope (null) denies every rule that uses it.
  - **A comparison with a null scope value is false.** Otherwise `row.CreatedBy == me.UserId` gives an anonymous visitor every row
    without a creator. Today each filter guards against that by hand.
  - **A scope asks for rights, not for group names.** Then `security.json` stays the only file that says who an administrator is.
- **D5: every type in the model is declared,** with a rule or with `NoRowRule(reason, types…)`. An undeclared type refuses startup. This
  widens today's check from "readable by a well-known group" to every type, and replaces `ISparkOwnsRowSecurity`. A row type embedded in
  another document follows its parent and needs no declaration. That also replaces the six constant `false` overrides, if S4 confirms it.
- **D6: what a declaration can say.**
  - `Read`, and `Query` where a list shows less than the detail page does (CodeCoverage's disconnected repositories).
  - `Write`, or `New`, `Edit` and `Delete` apart. Left out, `Write` is the read rule, and `New`, `Edit` and `Delete` are the write rule.
  - `Action(name, …)` for a custom action. Left out, it is the **write** rule, the narrower of the two.
  - `Hide(attributes, unless)` replaces `GetProtectedAttributesAsync`.
  - `VisibleWith(x => x.Reference)`: the row is reachable exactly when the row it refers to is.
  - `Check(reason, async (row, …) => …)`: the escape hatch for a rule no predicate can express. It turns off paging in the database, as
    `IRowCheckPolicy` does today, so it needs a reason and shows up in the summary.
  - Several rules on one type are joined with AND.
- **D7: `GetRowFilterAsync`, `IsAllowedAsync` and `GetProtectedAttributesAsync` are deleted** from `IPersistentObjectActions<T>`, not
  deprecated. An override that is left behind no longer compiles, so no rule can be lost silently.
  **`OnDisableActionsAsync` stays** (#460 D13, Q2): it holds quotas, state and notifications, not who may reach a row. Where it does
  decide access today (`AccountActions` and CodeCoverage's `LogActions`), that part moves to `security.json` or to a rule.
- **D8: a library ships its own access rules class** for its own types and for the interfaces it owns (soft deletion, expiration,
  organizations). A library's rule applies on top of the application's, with AND. Whether an application may replace a library's rule,
  as `[SparkActionsOverride]` allows today, is S5's question.

### Making the rules visible
- **D9: the rules go into the security baseline.** `--spark-synchronize-security` writes each type's rules, hidden attributes and
  exemptions with their reasons, next to the rights. `--spark-verify-security` then fails CI when a rule changes without the baseline.
  `--spark-describe` prints the same.
- **D10: the D1 gap of the row guide closes.** The framework checks the row after `OnLoadAsync`, whether or not the override called the base.
- **D11: no guard on the raw session.** `ISparkSession` stays unfiltered. An application's own endpoint asks `ISparkRowRule<T>`, which
  reads the same rules. A guard there is what broke jobs, outboxes and workers in §2.3, and Spark's own paths already ask the rule.
- **D12: the rules are testable without a database.** `MintPlayer.Spark.Testing` gets an evaluator: this row, this scope, this action,
  allowed or not.

### Considered and not proposed
- **Row filters named in `security.json`** (a right that carries a filter's name, as Vidyano 7 allows). It allows a different row rule per
  group, but it splits a row rule over two files again. A flag on the scope covers every case found in §2.2.
- **One rules class per entity.** That is today's spread under another name.
- **Keeping both ways.** The owner ruled out backward compatibility, and two places is the problem itself.

## 4. Spikes

Each one ends with its answer written here, and with the decision it confirms or changes. S1 to S3 can sink the design, so they go first.

| Spike | Question | How | Done when |
|---|---|---|---|
| **S1: the hardest rules on paper** | Does D6 express every production rule? | Write the new declaration for `PcbMaker` (six different answers), `Repository`, `Account`, `CodeLibrary`, `OidcApplication` and `Question`. Compare `(row, scope) => bool` with `scope => filter`. | All six compile against stub types, or the API is changed. |
| **S2: from lambda to query** | Does `me.ReadsAll \|\| …` reach the database as a clean query? | Put the scope's values in as constants, fold `true \|\| x` and `false && x`, apply D4's null rule. Compare the queries with today's on RavenDB, SQL Server and PostgreSQL. Include `Contains` on a scope's set, and upper and lower case. | No query is worse than today's, null matches nothing, and memory and database agree on every row. |
| **S3: rules that depend on other rows** | Can `VisibleWith` and `Check` replace the re-entrant rules? | Port `ContributionActions<T>`, both `LogActions`, `SparkUserActions` and `BuildActions`. Count the database requests for one page, against the cap of 30 per session. Try two types that refer to each other. | No more requests than today, and a cycle is refused at startup. |
| **S4: every type declared** | How long is the list of exemptions? | List every model type in the 11 applications with its declaration, including composed types without a C# class and embedded row types. | The list is in this file. If exemptions dominate, D5 gets a way to group them. |
| **S5: library rules** | Do the four `IRowPolicy` classes fit, and how does an application change a library's rule? | Port organizations (which depends on the type, the action and "is this a sub-query") and soft deletion (which also binds the system context). Decide between AND only and a replace by name. | `IRowPolicy` is removed, or kept for libraries only, with the reason. |
| **S6: rules as text** | Can the baseline show a lambda stably? | Compare the compiler's own source text of the argument with a printed expression tree. Check that the output is the same on Windows and Linux and in Debug and Release. | A one-word change in a rule gives a one-line diff, and nothing else does. |
| **S7: `Open/{alias}`** | Does the verb fit `security.json`? | Check the reserved verbs, SPARK011's list of known targets, library layers, and the baseline. | An unknown alias is refused at startup and in the build. |
| **S8: the check after `OnLoadAsync`** | What does D10 break? | List every `OnLoadAsync` override that skips the base, and what each returns (composed pages have no row). | Each case is checked, or has a stated reason not to be. |

## 5. Plan

One pull request. Milestones end type-checked; the tests run once, at the end, in the pull request's CI.

- [ ] **M0: spikes S1–S8.** Their answers go into §3 and §4. Stop and ask the owner if S1, S2 or S3 changes the shape in D3.
- [ ] **M1: the menu (D1, D2).** The field goes and the `Open` right comes. Grants for the 12 `url` entries, Mercator's five arrays removed,
  the baselines synchronized. `docs/mercator_pcb_PRD.md` D25 gets a note that the flag is gone.
- [ ] **M2: record today's answers.** For every type with a rule, a table of (user, action, row) and today's decision, committed as a
  golden file before any rule moves. It covers an anonymous visitor, an owner, another user and an administrator.
- [ ] **M3: the framework (D3–D8, D12).** The class, the builder, the scopes, the startup check, and the rules feeding the existing filter
  engine. The evaluator in `MintPlayer.Spark.Testing`.
- [ ] **M4: the libraries.** Contributions, IdentityProvider, Logging, Notifications, Organizations, SoftDelete and core's expiration.
- [ ] **M5: the applications,** the demos first, then the production ones: DemoApp, SqlDemo, Readings, SparkId, HR, Fleet, QnA, then SeoTester,
  MintPlayer, Mercator, CodeCoverage.
- [ ] **M6: delete the old way (D7, D10).** The three hooks, `ISparkOwnsRowSecurity`, and `IRowPolicy` if S5 allows it. SPARK070 and the
  startup messages point at the new class. The templates too.
- [ ] **M7: the baseline and `--spark-describe` (D9).**
- [ ] **M8: the docs.** The three guides, `AGENTS.md` and the README's table.
- [ ] **M9: the gate.** M2's golden files are unchanged, except for differences listed in this file. Then a browser check of the menu as an
  anonymous visitor, a user and an administrator, and the pull request.

## 6. Risks

| Risk | Answer |
|---|---|
| A moved rule turns out wider than it was, in a production application. | M2's golden files, and D7: an old override does not compile, so none is forgotten. |
| A custom action's default changes (D6: the write rule). | Today a filter that ignores the action's name applies its own answer. M2 records custom actions too. |
| A null in a scope opens rows without an owner. | D4's null rule, proved on every store in S2. |
| A central file that everybody edits, with merge conflicts. | `partial` files per area. S6 keeps the baseline sorted by type. |
| The packages break every application outside this repository. | Accepted by the owner. It is a minor version, and the release notes carry a before and after. |

## 7. Questions for the owner

- **Q1: how does `security.json` decide on a `url` menu entry?**
  - **A (recommended):** a right, `Open/{alias}`, and no right means hidden. 12 entries need a grant.
  - **B:** `url` entries stay visible to everyone, as documented today. PCB parts then shows to anonymous visitors.
- **Q2: does `OnDisableActionsAsync` stay on the Actions class?** Recommended: yes. It mostly holds quotas and state, and a quota is not a
  right. The alternative moves all four hooks, and the access rules class then also sends notifications.
- **Q3: must every type be declared (D5)?** Recommended: yes, with grouped exemptions. The alternative keeps today's check, which covers
  only types that anonymous or all signed-in users can read.
- **Q4: PCB makers appears in the menu for anonymous visitors** once `rights` is gone, because `security.json` lets them read it. Is that
  right, or should that grant go?
- **Q5: an automatic probe** that signs in as two users and tries every hidden row through every endpoint. It found real holes elsewhere
  (§2.3). Recommended: a separate issue, because it tests the result and changes nothing in this design.
