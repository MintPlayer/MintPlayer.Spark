# Row-level security

Access control has two places, and each answers its own question:

| Place | Question it answers |
|---|---|
| `App_Data/security.json` ([authorization guide](guide-authorization.md)) | Which group may do what, on which type, attribute and menu entry? |
| One **access rules class** per application | Which rows does that right reach, and which attributes of a row stay hidden? |

An Actions class holds behaviour only: loading, mapping, defaults, custom queries, and which buttons make sense in the current state
(`OnDisableActionsAsync`). It has no hook that decides who reaches a row.

Spark applies the rules on every path that returns or writes a row: detail pages, lists, custom queries, sub-queries, distinct values, live
updates, breadcrumbs, reference pickers, create, edit, delete, bulk delete and custom actions.

## The access rules class

```csharp
public sealed partial class FleetAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkCurrentPrincipal principal;
    [Inject] private readonly IPermissionService permissions;

    public sealed record Driver(string? UserId, bool ReadsAll);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<FleetAccessRules, Driver>(async (self, ct) => new(
            self.principal.IsAuthenticated ? self.principal.Id : null,
            await self.permissions.IsAllowedAsync("ReadAll", nameof(Car), ct)));

        rules.For<Car>().Using<Driver>("Own cars")
            .Read((row, me) => me.ReadsAll || row.CreatedBy == me.UserId)
            .WriteAsRead();

        rules.NoRowRule("Companies are the tenant boundary, not something inside it.", typeof(Company));
    }
}
```

- **Registration.** The source generator writes `spark.AddAccessRules()`, and `AddSparkFull` calls it. By hand it is
  `spark.UseAccessRules<FleetAccessRules>()`.
- **One class per application.** A second one is a build error (SPARK071). Split a big one over files with `partial`.
- **The rules are declared once, the scope is resolved per request.** The resolver gets a fresh instance as `self`, so use `self.principal` and
  not the field of the class that declares.
- **A lambda may use the row, the scope and constants,** and no captured variable.
- `rules.For<T>()` takes an interface too, and then covers every type that implements it. Several rules on one type are joined with AND.

### Every type is declared

Startup refuses while a type of the model has neither a rule nor `NoRowRule(reason, types…)`, and names every such type. So does
[`--spark-verify`](#checking-the-rules-in-ci). Three kinds of types need no declaration:

- **A row type embedded in another document** follows its parent. A document of that type on its own is refused, whatever rights it holds.
- **A composed type** has no documents. Its query method or `OnLoadAsync` is the only thing between the caller and the rows.
- **A type that a library's rule covers,** if that rule decides *who* sees a row (organizations). Soft deletion and expiration hide a row from
  everyone, so they don't count.

### What a rule can say

| Call | Meaning |
|---|---|
| `Read` | Who may open a row, and see it in a list. |
| `Query` | Who sees it in a list, where that is less than who may open it. |
| `Write`, or `New`, `Edit` and `Delete` apart | Who may write a row. **It never follows from `Read`.** |
| `WriteAsRead()` | Whoever may read a row may write it, as far as `security.json` grants the write. |
| `Action("Name", …)` | Who may use a custom action on a row. Left out, it is the write rule. |
| `Hide([…], unless, on)` | Blanks attributes unless the rule holds. See [Hidden attributes](#hidden-attributes). |
| `VisibleWith(x => x.Reference)` | The row is reachable only while the caller may read the row that the reference points to. |
| `Check(reason, …)` | For a rule that no expression can say. It gets all rows at once, and turns off paging in the database. |
| `AlsoForTheSystem()` | Holds for background work too. |
| `DoesNotDecideWho()` | Hides rows from everyone, so the type still needs a declaration. |

**A granted write needs a write rule.** When `security.json` grants `New`, `Edit`, `Delete` or a custom action on a type whose rule says nothing
about it, startup refuses. So a change in `security.json` alone can stop the application, and `--spark-verify` reports that in CI.

**Restore, revert and purge** (soft deletion, history) ask the write rules: `Edit` for a restore or a revert, `Delete` for a purge.

### The scope

A scope is a record of values about the caller. It is resolved with `await`, only when a rule needs it. An application may have several, so a
list doesn't pay for a lookup that only writes need.

- **Resolved at most once per request.** A resolver that takes an `AccessScopeContext` (the type, the action, the deleted mode, the user) is
  resolved once per type and action. So awaiting I/O in it is safe, and its number of database requests never depends on the number of rows.
- **No scope (`null`) denies** every rule that uses it.
- **A comparison with a null of the scope is unknown, as in SQL, and denies.** `row.CreatedBy == me.UserId` gives an anonymous visitor no row at
  all, also not the rows without a creator. `row.DeletedOn == null` keeps its normal meaning, because that null is not the scope's.
- **Ask for rights, not for group names:** `IsAllowedAsync("ReadAll", nameof(Car))`. Then `security.json` stays the only file that says who an
  administrator is.
- **Test a field of the row where you can,** not a list of ids in the scope. Such a list misses a row made later in the same request, and grows
  without a limit.
- **Machine accounts have no user id.** An ownership rule refuses their creates, unless the scope says that they reach every row, as Fleet's
  `ReadsAll` does.

### Writing a predicate the database can answer

The bound rule is pushed into the query, so paging stays in the database, and is compiled for the check of a single row.

- **A list of the scope: `me.Owners.Contains(row.Owner)`** works on every store.
- **Documents from before a field existed:** `row.IsDeleted != true` matches a document without the field. `!row.IsDeleted` and `== false` don't,
  while in memory they do.
- **Projections:** on a query over an index projection the rule is rebound by member name. When the projection has every member that the rule
  reads, with the same type, it runs in the database. Otherwise it runs after the rows are loaded. The result is filtered either way. Keep a
  projection field that a rule reads identical to the entity's.

## Hidden attributes

`Hide` blanks attributes of a row for a caller who may not see them, on every read path:

```csharp
rules.For<Repository>().Using<Manager>("The badge token is for managers")
    .Hide([nameof(Repository.BadgeToken)], unless: (row, me) => me.ManagedOwners.Contains(row.OwnerId));
```

- **Blanked, not left out:** the attribute stays in the answer with an empty value, exactly like an attribute that is empty. Leaving it out would
  tell the caller about the row.
- `"Jobs.Salary"` reaches a column inside embedded rows.
- **Saves are protected:** a hidden attribute keeps its stored value, whatever the client sends.
- `on: ["Edit"]` makes it hold for the named actions only. QnA does so for a question that others may translate but not change.
- A hidden attribute still needs `"canFilter": false`: see the
  [authorization guide](guide-authorization.md#️-redacting-an-attribute-is-not-enough-also-set-canfilter-false).

An attribute that a whole group may never see is not a row rule. That is an attribute right in `security.json`.

## Writes

- **Create:** the row must pass the rule as it is saved.
- **Edit:** the row must pass as stored **and** as saved, so nobody moves a row into someone else's scope.
- **New references:** a save may only add a reference to a row that the caller can see, in a list or by opening it. A hidden target is refused in
  the same words as a missing one. A reference that the row already held is kept. This costs no extra database request.
- **An operation checks all its rows before it writes the first one.** A bulk delete and a custom action on a selection do so. Do the same in a
  service of your own.

### Bulk writes go through the Read rule too

A selection is ids the browser sent, so the server fetches the rows again before acting on them:

- `/spark/po/delete-many` and a custom action on a selection need the `queryId` the rows were ticked in. The rows are fetched **through that
  query**, with its right, filter, row rule and parent, and must each be readable.
- A row that is missing, outside the query or unreadable refuses the **whole** request with 404, and is never named.
- Then each row passes its own `Delete` rule and `OnDisableActionsAsync`. A row that fails those is named, because the caller can read it.
- Every row carries the etag it was listed with. A row changed since then is a 409.

See [guide-custom-actions.md, "The bulk Delete"](./guide-custom-actions.md#the-bulk-delete).

## A hidden row answers like a missing one

In status, message and label, for every verb, for a parent and for a reference. In a list or a breadcrumb it is left out.

- A load, a delete or an action answers 404. An update answers 409 `deleted`, as for a row that is gone. A create that fails the rule is a 403.
- The check of a detail page runs after `OnLoadAsync`, also when an override doesn't call the base. The base also does the includes, the
  hidden attributes, the `can` block and the etag, so an override normally calls it and decorates the result.
- `SparkRowProbe` in `MintPlayer.Spark.Testing` asks every endpoint about a hidden and a missing row, and reports each difference.

## Rules of a library

A library ships its own class for its own types and interfaces, registered with `services.AddSparkLibraryAccessRules<T>()` or
`[assembly: SparkLibraryAccessRules(typeof(T))]`. Its rules apply on top of the application's, with AND.

An application may switch one off, visibly:

```csharp
[ReplacesAccessRule(AccountRules.OwnAccount, Reason = "The name of whoever wrote a visible post is public, beside that post.")]
public sealed partial class QnAAccessRules : SparkAccessRules
```

The analyzer reports it (SPARK072), so suppress it there when it is meant. Without a reason it is a build error (SPARK073), and a name that no
library has is refused at startup. From then on your own rule decides alone, and misses every later fix of the library's rule.

## Asking the rules from your own code

A raw session query is not filtered. An endpoint or a service of your own asks `ISparkRowRule<T>`, which reads the same rules: see
[guide-controllers.md](guide-controllers.md).

## Checking the rules in CI

```bash
dotnet run -- --spark-describe rules [type]        # prints the declared rules
dotnet run -- --spark-synchronize-security         # accepts a change: writes App_Data/securityPosture.txt
dotnet run -- --spark-verify                       # everything startup checks, the model and the baseline (for a pipeline)
dotnet run -- --spark-verify-rules                 # the access rules alone
```

The baseline lists every rule, hidden attribute, exemption and replacement with its text and reason. A changed rule is a line in the diff.

**In a unit test,** `AccessRulesEvaluator` answers for a row, a scope and an action, without a database or a host:

```csharp
var rules = AccessRulesEvaluator.For(new FleetAccessRules(principal, permissions));
(await rules.AllowsAsync(new Car { CreatedBy = "users/alice" }, "Read")).Should().BeTrue();
```

It doesn't judge `VisibleWith`, which needs the referenced rows. It says nothing about a custom query or an endpoint either: that is what the
probe is for.

## The generic UI (`can` block)

For a type with a row rule, a loaded object carries `can: { edit, delete }`, computed for that row. The detail page prefers it over the rights on
the type, so a row that the caller may read but not edit has no Edit button. Each value also needs the right in `security.json`. The block is
absent for a type without a rule.

## ⚠️ Anonymous read: the row rule is the only gate

When you grant `Query` or `Read` on a type to the `anonymous` group, the row rule is the only thing between the public internet and the whole
collection. Test the anonymous caller explicitly: a mistake shows up as extra rows, not as an error.

`anonymous` applies only while the caller has not signed in. A right that visitors and signed-in users should both have is two grants. Never
delete a type's grant to lock it down: rights come before row rules, so without a grant nobody gets in, signed-in users included.

## System context (module sync)

Module-to-module sync writes on behalf of other modules' users. Such a request carries an explicit `SparkSystemContext` claim and skips the row
rules, except those with `AlsoForTheSystem()`. The rights of the `Module:*` groups still decide which types a module may touch. The absence of an
HTTP request is **not** system context.

## Persistence interceptors

Cross-cutting write behaviour (stamping, soft deletion, locks) is an interceptor, not a row rule: see the
[interceptors guide](guide-interceptors.md). An interceptor that refuses throws `SparkRowLevelAccessDeniedException` (404),
`SparkValidationException` (400) or `SparkCancelException` (nothing happens).

`INaturalIdCollision` is worth knowing here: a create derived an id that a hidden row holds. Core answers 404. An interceptor may explain more,
but only to callers who may know about the row.

## Distinct-value lists are a security surface

`POST /spark/queries/distinct-values` returns the values behind a column's filter panel. They are computed in memory, over rows that passed the
rules, never by a database facet. Three rules to keep:

1. **Refused and empty are the same answer.**
2. **A denied reference is dropped, not shown.**
3. **No counts per value.** A count tells how many hidden rows there are.

## Fewer requests: `GetDefaultIncludes()`

Referenced documents of `[Reference]` properties are included already. Override `GetDefaultIncludes()` on the Actions class to add more:

```csharp
public override IReadOnlyCollection<string>? GetDefaultIncludes() => ["Company", "Address.City"];
```

The paths are dotted JSON paths inside the document, and don't cross into a referenced one. An app stream builds its own query, so include what
you need there yourself.
