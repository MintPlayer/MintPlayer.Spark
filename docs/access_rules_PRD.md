# PRD and plan: access control in two places, `security.json` and one access rules class (#912)

**Status (2026-12-23):** built, M0–M8. No test was run on the owner's machine (the owner's request), so the pull request's CI is the first
run of the tests. §5 says per milestone what was done and what differs from the plan.
- The goal (§1) is the owner's. The decisions in §3 are Claude's proposals, from the evidence in §2.
- §7 holds the owner's answers from the grill (G1–G12). They are worked into §3. The spikes (§4) come next.
- **Second round, same day:** §2.3 now says how the Vidyano 7 mechanism is built and what more than twenty migrations to it showed.
  It changed D4 (nulls), D6 (a write rule is explicit), M2, and added D13–D16 and S9. The grill then added D17–D19.

This file is both the PRD and the plan. It amends `docs/guide-row-security.md`, `docs/guide-authorization.md`,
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
- Changing what a right in `security.json` means, or its precedence. The one exception is D17.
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

- **A hole in the save:** a newly written reference id is only checked to name a document of the declared type
  (`guide-row-security.md`: "References are not row-checked on save"). A reference to a row the caller may not see is accepted and one
  to a missing row is refused, so the answer tells the two apart.

**What already works and stays.** The central class needs a new way to declare rules, not a new engine:
- `RowFilterExpressions` rebinds a predicate written over an interface onto an entity or an index projection by member name, and joins
  predicates with `AndAlso`.
- An edit is checked on the row as stored and as it would be saved (`DatabaseAccess`, WITH CHECK).
- A selection is fetched again through its own query. A bulk delete checks every row before it deletes the first one.
- The system context is an explicit claim. Code without a user is treated as a visitor, never as the system.

### 2.3 Vidyano 7

In Vidyano, `BusinessRules` classes hold **validation**. The access-control overhaul is **Row Policies** (row security), new in
Vidyano 7.

**Sources:**
- the XML documentation of the 7.0 packages, and the online documentation;
- the behaviour of the shipped package, with a small probe over rows in memory. RavenDB and SQL were not run;
- the pull requests, with their reviews, of more than twenty applications that are moving to it. Nine have merged, all enforcing. Their
  code is not public, so they are not named here.

**What it offers**
- **Shape:** one provider class per application. It declares a *scope* (what the current user may reach, resolved once per request)
  and policies written as `(row, scope) => bool` over a small interface, the *shape*.
- **Every row type is declared:** a policy, or an exemption with a reason. An undeclared type fails startup, or only warns in audit mode.
- **Writes default to the read rule.** An update is checked on the row as loaded and as saved.
- **Two shapes on one type are joined with AND.** There is no built-in exemption for administrators.
- **Its limits:** no async anywhere, no per-row attribute hiding, and on RavenDB no lookup of related rows inside a policy.
- **It is not one place either:** type and attribute rights stay in `security.json`, as here.

**How it is built**

| Part | How it works | Here |
|---|---|---|
| From lambda to query | When a query is built, every part of the lambda that depends on the scope alone is evaluated and put in as a constant. `me.ReadsAll \|\| …` with true leaves no filter at all; without a scope the query is empty. | Copy it (S2). |
| Checking a row in memory | The same lambda, compiled once per process, with the row and the scope as arguments. | Copy it. Spark compiles its filters again on every request today. |
| Nulls | A null *scope* denies. A null *value in* the scope is compared as null, so `row.CreatedBy == me.UserId` matches the rows without a creator. Applications guard against it by hand, some with an empty string. | D4's null rule is our own addition. |
| Two layers | The filter narrows each query, so paging and counts stay right. A guard in the database session then checks every document that is loaded, stored or deleted, and it is the authority. | The first layer only (D11). |
| Updates | At load, the guard notes which policies would refuse a change of that row, because the row is then changed in place. | Not needed: Spark reads the stored row in a separate session. |
| Elevation | Flows with the async call. The scope resolver runs elevated, so its own loads are not filtered. | Not needed: `ISparkSession` is not filtered. |
| Related rows | An *anchor* makes a row follow the row it refers to. On RavenDB it is checked in memory after paging, and each query has to accept that. | `VisibleWith`, with batched loads (S3). |
| The committed summary | Prints the expression tree. A captured local shows up under a compiler-made name, which changes when the method is edited. | D9, with D6's ban on captured variables (S6). |
| Analyzers | Hints only: a load by an id from the client, a raw query outside elevation, a custom load without an anchor. | S9 weighs one for loads by a client's id. |

**What the move to it showed**

| Lesson | Consequence here |
|---|---|
| **Every fix found after a release was for a rule that was too strict, never too wide.** Nearly all came from the guard in the session: a library's own write failed every delete, jobs and signed calls were refused, documents stored in a save hook were refused. They took between an hour and two weeks. | No guard on the raw session (D11). |
| **One hidden row made a whole screen fail.** | Spark's own paths leave a hidden row out of a list or a reference, and never fail on it (D14). |
| **A write rule that defaults to the read rule was the largest review finding.** Read rules carry visibility flags and dates, so normal edits were refused and unwanted ones allowed. | A write rule is explicit (D6). |
| **Nobody compared old and new answers.** Merging rules that differed per site or per role into one widened access, under the words "same as before". | M2, recorded through real requests. |
| **Hand testing per role with crafted requests found what green test suites missed.** | The two-user probe is part of this work (D16, G9). |
| Ids sent by the client stayed open: adding or removing a reference, a merge, a download. | D13 and S9. |
| A rule on an embedded child filtered reads and not writes. | D5 allows a rule on an embedded row type, and it then covers both. |
| A scope that tests group names ignores a right given to one user. A negated condition over an empty scope passes for everyone. | D4: a scope asks for rights. M2 has a user with an empty scope. |
| Exemptions far outnumber policies, and exact-type exemptions made long lists. | One exemption may cover several types (D5). |
| Applications had to declare their libraries' documents, and some did it too widely. | A library declares its own types (D8). |
| Denormalised list projections were the hardest part. They keep two large applications in audit mode. | Spark's fallback stays: a projection that lacks a member is judged on the document behind it. |
| A generated, committed summary was the best review tool. It shows that a rule changed, not that it is right. | D9, next to M2. |
| Lists of allowed ids in the scope are unbounded, and nobody measured the queries. | S2 measures them. |

## 3. Proposed decisions

### The menu
- **D1: `rights` leaves `programUnits.json`.** It goes from both classes, the loader, the endpoint, the verify command and the docs. A
  file that still has it refuses startup with a message naming `security.json`. Ignoring it silently would show a hidden entry.
- **D2: a menu entry follows what it points to** (G6). A list needs `Query` on its type and an object needs `Read`, as today.
  - **A `url` entry stays public,** as `guide-program-units.md` documents. It is only for links that everyone may see.
  - **PCB parts becomes an object:** a type without a C# class or documents, as `HostMetrics` is in CodeCoverage, with `Read/PcbParts` for
    "Signed-in users". Its entry opens `/po/pcb-parts`, and Mercator routes that address to the existing page.
  - The whole menu stays one response, `GET /spark/program-units`, filtered by the server.
  - Dropped: a right `Open/{alias}` for each link. It would protect only the menu, and need 12 grants to hide one entry.

- **D17: `Read` no longer implies `Query`** (G7, replaces the rule in `guide-authorization.md`). Opening one row by its id is not the same as
  listing them all, and a list can also be sorted and filtered on what its rows hide.
  - CodeCoverage's accounts become `Read/Account` for everyone and `QueryRead/Account` for administrators, and its logs likewise. The two
    `OnDisableActionsAsync` workarounds go, and with them `ListAll/Log`.
  - About 20 resources grant `Read` without `Query` today. M1 checks each one and adds `Query` where its list is used.
  - **A picker needs `Query` on its target.** With `Read` alone the reference is read-only and a posted value is dropped, as before for a
    denied `Query`. Checked over the baselines of all applications: no writable form has such a target. A required reference is dropped
    without an error too. That gap is older than this work, and is easier to reach now.
  - The type catalogue (`GET /spark/types`) also serves a type to a caller who holds only `Read`, or its detail page stays blank.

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
        // Runs on a fresh instance per request, never on the one that declares the rules at startup.
        rules.Scope<MercatorAccessRules, Viewer>((self, ct) => self.ViewerAsync(ct));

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

    private async ValueTask<Viewer?> ViewerAsync(CancellationToken ct) => new(
        UserId: principal.IsAuthenticated ? principal.Id : null,
        ReadsAll: await permissions.IsAllowedAsync("ReadAll", "Drawing", ct));
}
```

  - **An instance class, registered in `AddSpark`:** `spark.UseAccessRules<MercatorAccessRules>()`. The source generator writes
    `spark.AddAccessRules()`, which makes that call, as `AddActions()` and `AddInterceptors()` do; `AddSparkFull` calls it too. Without that
    line no type is declared, so D5 refuses startup. A second class is a build error.
  - **The rules are declared once, the scope is resolved per request.** The resolver gets a fresh instance, so an injected service never
    outlives its request.

- **D4: a scope is a record of values, resolved with `await`, at most once per request, and only when a rule needs it.**
  - An application may have several, so a list never pays for the lookup that only writes need (CodeCoverage's `RepositoryActions`
    asks for managed owners on writes only).
  - No scope (null) denies every rule that uses it.
  - **A comparison with a null scope value is unknown, as in SQL,** and a rule that ends in "unknown" denies. Otherwise
    `row.CreatedBy == me.UserId` gives an anonymous visitor every row without a creator. Plain "false" is not enough: `!(…)` would turn
    it into true. A literal `row.DeletedOn == null` keeps its normal meaning, because that null does not come from the scope.
  - **A scope asks for rights, not for group names** (G2). Then `security.json` stays the only file that says who an administrator is.
    The shared verb is `ReadAll/{Type}`. Fleet, Mercator and MintPlayer test a group's name today and move to it.
    An agent (MCP) counts it as a read. As an unknown verb it was a write, and an administrator's read-only agent lost rows (found by CI).
  - **A rule tests a field of the row where it can,** not a list of ids in the scope. Such a list misses a row that was made later in the
    same request, and it grows without a limit.
- **D5: every type in the model is declared,** with a rule or with `NoRowRule(reason, types…)`. An undeclared type refuses startup. This
  widens today's check from "readable by a well-known group" to every type, and replaces `ISparkOwnsRowSecurity`. A row type embedded in
  another document follows its parent and needs no declaration. That also replaces the six constant `false` overrides, if S4 confirms it.
  It may still have a rule of its own, which then covers both reading and saving the embedded rows.
  - **What counts as declared (S4).** A library's rule on who may see a row counts (organizations). A library's rule that hides a row from
    everyone does not (soft deletion, expiration), and it does not clash with an exemption either.
  - **A composed type needs no declaration,** as today: it has no documents. The check reads the composed model, because an application's
    file may only extend a library's type.
  - "Follows its parent" also means that a document of that type on its own is refused, whatever rights the type holds.
  - Startup collects every problem and reports them in one message. A type with both a rule and an exemption is a problem too.
  - The check always runs. Vidyano 7's runs only in an application that registers row security.
  - Today, about 33 of the applications' 117 types have a rule, 31 a rationale, 17 no C# class, and 36 state nothing. S4 sorts those 36.
- **D6: what a declaration can say.**
  - `Read`, and `Query` where a list shows less than the detail page does (CodeCoverage's disconnected repositories). A single list that
    needs even less keeps doing that in its own custom query, as Mercator's `My_Projects` does. No query can show more than the rule.
  - `Write`, or `New`, `Edit` and `Delete` apart. **None of them defaults to the read rule.** When `security.json` grants a write on a type
    whose rule says nothing about it, startup refuses. `WriteAsRead()` says "the same" where that is meant. So a change in `security.json`
    alone can stop the application, and `--spark-verify` therefore reports the same problem in CI.
  - An edit must pass on the row as stored and as saved, as today.
  - `Action(name, …)` for a custom action. Left out, it is the **write** rule, and the baseline (D9) says so. A granted action on a type
    without a write rule refuses startup too.
  - `Hide(attributes, unless, on…)` replaces `GetProtectedAttributesAsync`. Without `on` it holds for every action. QnA's `Question` hides its
    author-only attributes on `Edit` alone (S1). A type may have several, for `Repository`'s three audiences.
  - `VisibleWith(x => x.Reference)`: the row is reachable exactly when the row it refers to is.
  - `Check(reason, async (rows, …) => …)`: the escape hatch for a rule no predicate can express. It turns off paging in the database, as
    `IRowCheckPolicy` does today, so it needs a reason and shows up in the summary. It is handed all rows at once, so that it can load
    what it needs in one request.
  - A lambda may use the row, the scope and constants, and no captured variable. So it is compiled once per process, and the baseline can
    print it.
  - Several rules on one type are joined with AND.
- **D7: `GetRowFilterAsync`, `IsAllowedAsync` and `GetProtectedAttributesAsync` are deleted** from `IPersistentObjectActions<T>`, not
  deprecated. An override that is left behind no longer compiles, so no rule can be lost silently.
  **`OnDisableActionsAsync` stays** (#460 D13, G1): it holds quotas, state and notifications, not who may reach a row. Where it does
  decide access today (`AccountActions` and CodeCoverage's `LogActions`), that part moves to `security.json` (D17) or to a rule.
- **D8: a library ships its own access rules class** for its own types and for the interfaces it owns (soft deletion, expiration,
  organizations). A library's rule applies on top of the application's, with AND.
  - **An application may replace a library's rule, but visibly** (G10): with an attribute on its own rules class,
    `[ReplacesAccessRule(LoggingRules.RelatedRecord, Reason = "…")]`. A library publishes the names of its rules as constants.
  - An analyzer always reports it as a warning (SPARK072), which is suppressed at the attribute when it is meant. A missing reason is a
    build error (SPARK073). The baseline (D9) shows the replacement.
  - **An unknown name is refused at startup and by `--spark-verify`, not by the build** (changed in M3): a compiled library does not show
    an analyzer which rules it declares.
  - What it does not solve: a replaced rule misses every later fix of the library's own rule.

### Making the rules visible
- **D9: the rules go into the security baseline.** `--spark-synchronize-security` writes each type's rules, hidden attributes and
  exemptions with their reasons, next to the rights. `--spark-verify-security` then fails CI when a rule changes without the baseline.
  `--spark-describe rules [type]` prints the same.
- **D19: one command verifies everything, `--spark-verify`** (owner, 2026-12-23: "When other verifications are added, no changes are needed to
  the github workflows").
  - **One list of checks, for startup and for the command.** A check is a name and a function that returns its problems, registered with
    `services.AddSparkCheck(name, problems)` (M7: a class per check would only have wrapped the one function). Core registers its own and a
    library adds its own, so a new check reaches CI without a change to a workflow. A check that stops the application stops the pull
    request too.
  - **Today they differ.** CI runs only `--spark-verify-model` and `--spark-verify-security`. The row rule check, the reserved action names
    and the libraries' startup checks (history, moderation, soft deletion) run at startup alone.
  - **It runs every check and prints every problem,** also after the first one fails. The exit codes stay: 2 for a configuration that cannot be
    read, 3 for a failed check, and 2 wins.
  - **No database.** A check that needs one (the keys of stored embedded rows) says so, and the command prints it as skipped.
    - **The command hung on CI at first.** Merely creating the RavenDB store waited for the server and created the database, and some rules
      classes inject a session. It went unnoticed on a machine where RavenDB runs.
    - **Creating a store never connects now.** Connecting is a step of its own (`ISparkStoreConnection`), which `UseSpark` and
      `--spark-migrate` run first, as the relational stores already did with their schema. A command that reads data connects first
      (`--spark-regenerate-variants`), and two instances that create the same database at once both start.
    - Not decided by the environment's name: CI and a developer both run the applications as Development.
    - Checked with every database address pointing at a closed port. The CI step also stops after 5 minutes.
  - **What stays outside the list:** the checks of the machine it runs on (stored encryption keys, what the database supports). A pipeline
    cannot answer those.
  - **`--spark-verify-rules`** runs the checks of the access rules alone. `--spark-verify-model` and `--spark-verify-security` stay, for use by hand.
  - The two steps in `pull-request.yml` become one, with one run per application instead of two. A failing application no longer hides the next.
- **D10: the D1 gap of the row guide closes.** The framework checks the row after `OnLoadAsync`, whether or not the override called the base.
- **D11: no guard on the raw session.** `ISparkSession` stays unfiltered. An application's own endpoint asks `ISparkRowRule<T>`, which
  reads the same rules. A guard there caused nearly every production break in §2.3, and Spark's own paths already ask the rule.
  **What we give up:** an application's own endpoint that forgets to ask stays open, where a guard would have refused. S9 lists those
  endpoints, and an application can add its own to D16's probe.
- **D12: the rules are testable without a database or a host.** `MintPlayer.Spark.Testing` gets an evaluator: this row, this scope, this
  action, allowed or not. It is not proof by itself (D16).

### Rows a caller may not see
- **D13: a save may only add a reference to a row the caller can see,** in a list or by opening it (G8). This closes the hole of §2.2. A
  hidden target gets the same answer as a missing one. An id the row already held is kept, whether or not the caller can see its target,
  and is never dropped silently.
  - **No extra database request:** the save already loads its new targets to check their collection, and the rule is judged on that same
    load. A target type with `NoRowRule` skips the rule.
  - **What changes for a caller:** a new site in somebody else's organization answers 400 "refers to a record that does not exist" where it
    was a 404, and a new link to a soft-deleted row says the same instead of "refers to a deleted …".
  - **A holder of `ViewDeleted` may still link to a deleted row.** The check asks for deleted rows too, and soft delete's rule honours that
    only for a holder. The first version did not ask, and refused them.
- **D14: a hidden row answers exactly like a missing one,** in status, message and label, for every verb, for a parent and for a
  reference. In a list or a breadcrumb it is left out, and it never makes the rest of the page fail.
- **D15: an operation checks all its rows before it writes the first one.** Bulk delete does so today. A custom action's selection does too.
  The guide says it for an application's own services.
- **D16: a two-user probe in `MintPlayer.Spark.Testing`** (G9). It signs in as a user who may not see a row, sends that row's id through
  every Spark path that takes one, and expects D14's answer. It runs without any lifted security. It covers Spark's own paths only, so a
  green run says nothing about an endpoint that the application did not add.
- **D18: the rules fit in the session's 30 database requests** (owner, 2026-12-23: "Keep in mind that we can only do 30 database requests").
  - **The number of requests never depends on the number of rows.** `VisibleWith` and `Check` load what they need for all rows at once.
  - A scope costs at most one resolution per request, and only when a rule needs it (D4).
  - No rule raises the cap or opens a session of its own to get around it.
  - The tests of M3 count the requests for a list, a detail page, a save with many references and a bulk action.

### Considered and not proposed
- **Row filters named in `security.json`** (a right that carries a filter's name, as Vidyano 7 allows). It allows a different row rule per
  group, but it splits a row rule over two files again. A flag on the scope covers every case found in §2.2.
- **One rules class per entity.** That is today's spread under another name.
- **Keeping both ways.** The owner ruled out backward compatibility, and two places is the problem itself.
- **Rules per named query that show more than the type's rule,** as Vidyano 7's branches allow. A list that shows what the detail page
  refuses is hard to review, and no production rule here needs it.
- **A "create only" declaration.** Vidyano 7 needs one for outboxes, because of its session guard. Here the rights say it: `New` without
  `Read`.

## 4. Spikes

Each one ends with its answer written here, and with the decision it confirms or changes. S1 to S3 can sink the design, so they go first.

| Spike | Question | How | Done when |
|---|---|---|---|
| **S1: the hardest rules on paper** | Does D6 express every production rule? | Write the new declaration for `PcbMaker` (six different answers), `Repository`, `Account`, `CodeLibrary`, `OidcApplication`, `Question` and Fleet's `Car` (whose machine accounts have no user id). Compare `(row, scope) => bool` with `scope => filter`. | All seven compile against stub types, or the API is changed. |
| **S2: from lambda to query** | Does `me.ReadsAll \|\| …` reach the database as a clean query? | Evaluate the scope's parts to constants, fold `true \|\| x` and `false && x`, apply D4's null rule. Compare the queries with today's on RavenDB, SQL Server and PostgreSQL. Include `!=` and `!(…)` with a null, a null or empty set, a negated `Contains`, upper and lower case (memory compares exactly, the stores may not), and a set of 10, 1,000 and 10,000 ids. | No query is worse than today's, a null opens nothing, memory and database agree on every row, and the largest workable set is written here. |
| **S3: rules that depend on other rows** | Can `VisibleWith` and `Check` replace the re-entrant rules? | Port `ContributionActions<T>`, both `LogActions`, `SparkUserActions` and `BuildActions`. Count the database requests for one page, against the cap of 30 per session. Try two types that refer to each other. | The number of requests is the same for 1 row and for 100 (D18), never more than today, and a cycle is refused at startup. `SparkUserActions` loses its separate session. |
| **S4: every type declared** | How long is the list of exemptions? | List every model type in the 11 applications with its declaration, including composed types without a C# class and embedded row types. | The list is in this file. If exemptions dominate, D5 gets a way to group them. |
| **S5: library rules** | Do the four `IRowPolicy` classes fit, and does replacing one by name (D8) work? | Port organizations (which depends on the type, the action and "is this a sub-query") and soft deletion (which also binds the system context). Replace the logging library's rule in a test application, with the attribute and its analyzer. | `IRowPolicy` is removed, or kept for libraries only, with the reason. |
| **S6: rules as text** | Can the baseline show a lambda stably? | Compare the compiler's own source text of the argument with a printed expression tree. Vidyano 7 prints the tree, and compiler-made names leak into it for captured variables and for `Contains` on an array. Check that a captured variable is refused, and that the output is the same on Windows and Linux and in Debug and Release. | A one-word change in a rule gives a one-line diff, and nothing else does. |
| **S7: dropped** | The `Open/{alias}` right is not built (D2). | – | – |
| **S8: the check after `OnLoadAsync`** | What does D10 break? | Go through the six `OnLoadAsync` overrides: which skip the base, and what does each return (composed pages have no row)? | Each case is checked, or has a stated reason not to be. |
| **S9: every way in** | Which paths take an id from the client, and which run without a user? | List Spark's own paths, and the applications' and libraries' endpoints, custom actions and services that load by id (about 60 files). List the jobs, workers, webhooks and signed endpoints that use a path that asks the rules. Note for each who checks the row. Try an analyzer for a load by a client's id, and count its false alarms. | Every path has a check, a fix in this plan, or a stated reason. The analyzer is in or out. |

### Results

- **S1: passed (2026-12-23).** The seven rules compile as `(row, scope) => bool` in a prototype outside the repository.
  - `PcbMaker` was compared with today's Actions class for 8 actions, 5 callers and 8 rows: 320 of 320 answers are the same. The other six
    compile; their answers are compared in M2.
  - Two states of one rule (administrator or not) read well as `me.IsAdmin ? … : …`, so the engine handles a condition on the scope.
  - The null rule of D4 is built as "certainly true": 12 cases, with `!=`, `!(…)`, a null set and a null scope among them, all as D4 says.
  - **Found:** since C# 14, `array.Contains(x)` in a lambda binds to `MemoryExtensions.Contains(ReadOnlySpan)`, which cannot become a
    constant. The engine turns it back into `Enumerable.Contains`.
  - **Changed:** `Hide` takes the actions it holds for (D6).
- **S2: passed (2026-12-23), on RavenDB, PostgreSQL and SQL Server.** `AccessRuleBinderDatabaseTests` gives 12 rules, 5 callers and 16
  rows to the database and to memory, with nulls, empty strings, `!=`, `!(…)`, sets, a null set and an empty set. Every row agrees.
  - `true || x` and `false && x` fold away, so an administrator's read has no filter at all and a visitor's asks about the row alone.
  - A set of 10, 1,000 and 10,000 ids takes 29, 51 and 485 ms on RavenDB, 23, 28 and 98 ms on PostgreSQL, and 17, 73 and 975 ms on SQL
    Server, on the owner's machine. No limit was reached.
  - **Found:** all three stores compare text ignoring case and memory does not. That is so today as well. Spark judges the rows of a query again in
    memory, so the stricter answer holds.
- **S3: the engine passed (2026-12-23), on RavenDB, PostgreSQL and SQL Server** (`AccessRulesTests`). The ports of the five rules it names
  follow in M4 and M5.
  - A list of 1 row and one of 100 rows, each visible with another row, cost the same number of requests: two at most. The scope was
    resolved once.
  - Two types that are visible with each other are refused at startup, by a walk over the declarations. That case has no test yet.
  - `RowSecurity` judges all rows of a list at once now, where it judged them one by one. 145 tests around row security pass on RavenDB.
- **S4: passed (2026-12-23).** Exemptions do not dominate, and `NoRowRule(reason, types…)` groups them well enough.
  - The applications' 117 types: 29 with a rule, 21 with a reason, 17 composed, 42 embedded, and **8 that state nothing**. About 16
    `NoRowRule` calls cover all exemptions, at most about 4 in one application. Of the 36 in §2.2, 28 are embedded rows.
  - Four of the eight are for administrators only and get a reason: `RepositoryGraphState`, `SparkMailDelivery`, `ImportReport`,
    `AuditLogEntry`.
  - The six constant `false` overrides are confirmed: all six types are embedded only.
  - The libraries bring 31 more types. `OidcGrant` and `Setting` get a reason, and `SparkUser` a rule, in the library itself (D8).
  - **For the owner. Today's answer stays, with a reason that says so openly:** every HR role with rights on `Person` sees every person, home
    address and birth date included; every Fleet role sees the copied `Person`; every HR viewer sees every replicated `Car`, although Fleet
    shows a user only their own; and QnA's `QuestionTranslationsCurrent` does not check its question, unlike its sibling.
  - **Changed:** D5 says what counts as declared, and what a composed or an embedded type needs.
- **S5: answered on paper (2026-12-23); the port in M4 is the proof.** The three library policies (organizations, soft deletion, expiration)
  and QnA's draft policy fit the class, so `IRowPolicy` goes. They need two additions:
  - **A scope may ask what it is resolved for:** the row type, the action, "is this a sub-query" and the deleted filter. Such a scope is
    resolved once per type and action, not once per request. Organizations and soft deletion need it.
  - **`AlsoForTheSystem()`** on a rule that background work must obey too: expiration always, soft deletion when its option says so.
  - A library rule says whether it decides who may see a row, for D5's "what counts as declared".
- **S6: passed (2026-12-23).** The baseline shows the rule's own source text, which the compiler passes along (`CallerArgumentExpression`), with
  white space folded to one space. So each statement is one line, and it does not depend on the platform or on Debug and Release.
  - A captured variable is refused at startup, by name.
- **S8: passed (2026-12-23), by reading.** Of the six `OnLoadAsync` overrides, five call the base, which checks the row, and then shape the
  page. The sixth, `ForgeCheck`, builds an embedded row from its name and has no document to check.
  - So D10 checks after an override, for a type with documents. The base has tracked the row by then, so it costs no request.
  - `AccountActions` and `RepositoryActions` ask their own `GetProtectedAttributesAsync` there. They move to `ISparkRowRule<T>`.
- **S9: passed (2026-12-23), by reading.** About 80 groups of paths check the row and about 30 run without a user. No application endpoint,
  custom action or MCP tool was found that gives a client a hidden row.
  - **One real gap: references in a save,** also into a property that holds the whole object. D13 closes both, because the second load comes
    after the check.
  - A custom action's parent and selection are checked in one place (`CustomActionExecution`), so the probe (D16) covers that path.
  - A type without documents has only its type right; its actions class answers for the rest. That stays so (D5).
  - A new row whose natural id belongs to a hidden row gives another answer than a free id. That is deliberate and documented, and it is
    the one exception to D14.
  - **The analyzer is out.** An id usually goes from an endpoint through a service to a load, and the check often comes after the load. It
    would mostly report code that is right, and miss the gap above.

## 5. Plan

One pull request. Milestones end type-checked; the tests run once, at the end, in the pull request's CI.

- [x] **M0: spikes S1–S9.** Their answers go into §3 and §4. Stop and ask the owner if S1, S2 or S3 changes the shape in D3.
- [x] **M1: the menu and the rights (D1, D2, D17).** The field and Mercator's five arrays go. PCB parts becomes an object with its own right. The model and the
  security baselines synchronized. `docs/mercator_pcb_PRD.md` D25 gets a note that the flag is gone.
- [x] **M2: record today's answers.** For every type with a rule, a table of (user, action, row) and today's answer, committed as a
  golden file before any rule moves.
  - **Changed (owner, 2026-12-23: "Don't run the tests here"):** nothing is recorded by running the old code. Each moved rule gets a test with
    the expected answers written out per user, action and row, read from the old override, and CI runs it. **What this gives up:** a
    misreading of an old override ends up in both the rule and its test. The existing end-to-end tests of the applications stay as they are.
  - **Where they are:** `FleetAccessRulesTests`, `PlaylistAccessTests`, `QnAAccessRulesTests`, `ReadRowFilterTests` and `WriteRowFilterTests`
    (CodeCoverage), and the tests per type in `Mercator.Tests`. HR, SeoTester, DemoApp, SqlDemo, Readings and SparkId have no rule of their
    own that moved: they state reasons, or a library's rule decides.
  - **The first idea, through real requests,** not by calling the old hooks. Then it also catches what a custom query, an action or a hidden attribute decides.
  - **Users:** an anonymous visitor, an owner, another user, an administrator, a signed-in user whose scope is empty, and a machine account.
  - **Actions:** list, read, new, edit, delete and each custom action, an edit that moves a row to another owner, and a list that mixes
    visible and hidden references.
  - **What each old override does besides access** is listed here, so that M6 deletes nothing else.
- [x] **M3: the framework (D3–D8, D12–D15).** The class, the builder, the scopes, the startup check, and the rules feeding the existing
  filter engine. The check on new references. The evaluator in `MintPlayer.Spark.Testing`.
  - **Two ways to ask the evaluator.** `AccessRulesEvaluator.Of<TRules>()` takes a scope that the test writes down. `For(instance)` resolves the
    scopes from the instance's own services, for a type whose rules read several scopes. Neither judges `VisibleWith`.
  - **`Using(name)` without a scope** is for a rule that compares the row with nothing of the caller.
  - **D14 and D15 needed no new code** beyond the reference check. Every write path already reads the row through the gate first, and bulk
    delete and a custom action judge all rows before the first write.
- [x] **M4: the libraries.** Contributions, IdentityProvider, Logging, Notifications, Organizations, SoftDelete and core's expiration.
  - **Three more than planned:** Authorization (a user reads their own account; QnA replaces that rule), Settings and MailManager, whose types
    had to be declared.
  - **A library registers its class** with `services.AddSparkLibraryAccessRules<T>()`, or `[assembly: SparkLibraryAccessRules(typeof(T))]` when it
    has no `Add…()` call of its own.
  - Logging and Contributions follow a record of any type, so they ask `ISparkReadAccess.WhichMayReadAsync` for all rows at once.
- [x] **M5: the applications,** the demos first, then the production ones: DemoApp, SqlDemo, Readings, SparkId, HR, Fleet, QnA, then SeoTester,
  MintPlayer, Mercator, CodeCoverage.
  - **Open ends, kept as they were and now stated as a reason in the class:** HR's `Person` and Fleet's copy of it, HR's replicated `Car`, and
    QnA's `QuestionTranslationsCurrent`, which does not check whether the caller may see its question. They are the owner's to decide.
    - **Decided on 2026-12-23, in a later pull request.** The contributions library's rule covers the current version too, so it follows its
      question. In HR, Viewers no longer hold a right on the copied `Car`. A row rule can't tell whose car it is, because the owner is a Fleet
      user id. Both `Person` types stay as they are: demo data without an obvious narrower rule.
  - A composed type needs no declaration (D5), so the reason why its rows are safe is a comment in its Actions class, no longer checked.
- [x] **M6: delete the old way (D7, D10).** The three hooks, `ISparkOwnsRowSecurity`, and `IRowPolicy`. SPARK070 and the
  startup messages point at the new class. The templates too.
- [x] **M7: the baseline and `--spark-describe` (D9), `--spark-verify` and the workflow (D19), and the two-user probe (D16).**
  - `--spark-verify` passes for all eleven applications, run by hand on 2026-12-23 after their baselines were regenerated.
  - **The probe is `SparkRowProbe`.** It asks load, update, refresh, delete, bulk delete and custom actions about a hidden and a missing id.
    It does not send a hidden parent or a new reference: `AccessRulesTests` covers the reference.
  - **Not done: a run of the probe for each application.** It runs on a host in `MintPlayer.Spark.Tests` (`RowProbeTests`), over the same
    endpoints that every application has. The browser check of M9 asked the same of QnA and Mercator by hand. What it therefore misses is an application's own query or `OnLoadAsync`. Core judges the row
    after `OnLoadAsync` (D10), and the applications' existing end-to-end tests cover the rest.
- [x] **M8: the docs.** The row guide is rewritten. The other guides, `AGENTS.md`, the READMEs and the diagnostics table name the new class.
- [x] **M9: the gate.** (The plan's golden files fell away with M2.)
  - **Browser check, 2026-12-23,** on scratch databases, with real accounts: a visitor, an owner, another user and an administrator or moderator.
  - **The menu** follows the rights in both applications. In Mercator a visitor sees the PCB makers alone (G12), a user gets PCB parts, and only
    the administrator gets the file reports. `/pcb/parts` still leads to the parts page, and sends a visitor to the login page.
  - **A hidden row** (a draft in QnA, a project in Mercator) answers a load, an update, a delete and a bulk delete exactly like a missing id. In
    QnA also a refresh and a custom action. Its address shows "Not found", and its title is nowhere in the page.
  - **Who may do what:** a translator may edit a published question and not delete it, a moderator may do both and still not open a draft, and
    Mercator's administrator reads another user's project and cannot change it.
  - The other applications were not opened in a browser. The pull request's checks cover them.

## 6. Risks

| Risk | Answer |
|---|---|
| A moved rule turns out wider than it was, in a production application. | M2's written-out answers, D7: an old override does not compile, so none is forgotten. |
| A custom action's default changes (D6: the write rule). | Today a filter that ignores the action's name applies its own answer. M2's tests name custom actions too. |
| A null in a scope opens rows without an owner. | D4's null rule, proved on every store in S2. |
| A moved rule is too strict and stops real work, the usual break elsewhere (§2.3). | No session guard (D11), M2's custom actions and machine account, and S9's list of code without a user. |
| D13 refuses a save that works today, because the caller cannot read the target. | S9 lists the references whose target type has a row rule. CI runs the existing save tests. |
| A rule keyed on one flag ("no externals") takes away access a user has through another group. | M2 includes a user in two groups where an application has such a rule. |
| A central file that everybody edits, with merge conflicts. | `partial` files per area. S6 keeps the baseline sorted by type. |
| The packages break every application outside this repository. | Accepted by the owner. It is a minor version, and the release notes carry a before and after. |

## 7. Questions for the owner

### Answered in the grill (owner, 2026-12-23)

| | Question | Answer |
|---|---|---|
| G1 | What belongs in the class? (Q2) | Access only. Quotas and state stay in `OnDisableActionsAsync`: "quotum is not entirely access-control and hard to write in an expression". |
| G2 | How does a rule know an administrator? | By a right in `security.json`, never by a group's name. The class is an instance class, registered in `AddSpark`. |
| G3 | One lambda per rule, or a filter and a check? | One lambda. Entity and column security in `security.json` and the row filter all stay supported. |
| G4 | Must every type be declared? (Q3) | Yes, an undeclared type refuses startup, as Vidyano does. The source generator registers the class. |
| G5 | A read rule without a write rule? | Refuses startup. |
| G6 | Who sees a menu entry? (Q1) | Whoever may see what it points to: a list or an object by its right. A link stays public, and PCB parts becomes an object. |
| G7 | Does `Read` imply `Query`? | No longer. |
| G8 | May a save link to a row the caller can't see? | No, and the check stays efficient: no extra database request (D13, D18). |
| G9 | Is the two-user probe part of this work? (Q5) | Yes, in the same pull request. |
| G10 | May an application loosen a library's rule? | Yes, visibly: a C# attribute that an analyzer reports as a warning (D8). |
| G11 | An observe mode? (Q6) | No. M2 compares the answers before the release. A single `--spark-verify` runs every check in CI (D19). |
| G12 | PCB makers in the menu for visitors? (Q4) | Yes. The grant stays, so the entry appears. The row rule doesn't change: a visitor sees the shared makers. |

### Open

None. The owner left the last point (G12) to Claude: a user's own makers stay private, as Q-D21h of
`docs/mercator_pcb_quality_PRD.md` decided. The owner then asked for all spikes, all milestones and the pull request.
