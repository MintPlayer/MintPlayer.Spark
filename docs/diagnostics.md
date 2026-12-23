# Spark compiler diagnostics

Every `SPARK*` diagnostic this repository can emit, what raises it, and whether it offers a code
fix. There was no such list until now, which is how a retired id stayed cited in the README for
months and an allocated one was never used.

## Where they come from

Two assemblies, and **which one raises a diagnostic decides which projects see it** — a project only
gets a diagnostic (and its code fix) from an analyzer it references.

| Assembly | Referenced by | Reaches NuGet consumers via |
|---|---|---|
| `MintPlayer.Spark.SourceGenerators` | apps, entity libraries, most `libs/**` | `MintPlayer.Spark.AllFeatures` |
| `MintPlayer.Spark.LibraryGenerators` | apps and entity libraries | `MintPlayer.Spark.AllFeatures` |
| `MintPlayer.Spark.Contributions.SourceGenerators` | projects that reference `MintPlayer.Spark.Contributions` (in-repo: its `spark-contributions.targets`) | `MintPlayer.Spark.Contributions` (embedded, never a package of its own) |

⚠️ `LibraryGenerators` was packed into **no** package before `10.0.0-preview.80`, so SPARK016 —
the diagnostic guarding the generated row key — reached no external consumer at all.
`AnalyzerPackagingTests` now fails if any Roslyn component stops being packed.

## The diagnostics

| Id | Severity | Title | Raised by | Code fix |
|---|---|---|---|---|
| SPARK001 | Error | Projection property type mismatch | `ProjectionPropertyAnalyzer` | — |
| SPARK002 | Error | Projection property missing `[Reference]` | `ProjectionPropertyAnalyzer` | — |
| SPARK003 | — | **Retired.** Was `IgnoredBreadcrumbFieldAnalyzer`; no code exists | — | — |
| SPARK004 | Warning | `UseSpark()` should be called after `UseRouting()` | `MiddlewareOrderAnalyzer` | — |
| SPARK005 | Warning | Indexed field has no sort companion (strings only: `Search` → `{Name}Search`, `Exact` → `{Name}Sort`) | `SortCompanionAnalyzer` | ✅ Move search to a `{Name}Search` companion / Add the sort companion `{Name}Sort` |
| SPARK006 | Warning | Index companion (`{Name}Search`, `{Name}Sort`, `{Name}Raw`) is never assigned in the index map — reported on the base field | `SortCompanionAnalyzer` | ✅ Map the companion in the index (refused for map/reduce, helper projections and other shapes it cannot edit safely) |
| SPARK007 | Warning | `[Breadcrumb]` inside a `[FromIndex]` projection has no effect | `BreadcrumbPlacementAnalyzer` | — |
| SPARK008 | Warning | `[Breadcrumb]` on a property kind that cannot carry it | `BreadcrumbPlacementAnalyzer` | — |
| SPARK009 | Error | Two `[DefaultIndex]` claims for one entity type: a single-map claims its mapped type, a multi-map the types it lists. A `[GenerateIndex]` entity is no claim of its own: its generated index yields to a hand-written claim and is emitted without the marker ([PRD](default_index_PRD.md), D5). Also: several same-project single-map indexes of one type with a `[FromIndex]` view and no claim for it, where only the sole viewed index is an implicit default (D3); a `[GenerateIndex]` entity counts as claimed, as at runtime. Both are startup errors too | `DefaultIndexAnalyzer` | — |
| SPARK010 | Warning | `MapControllers()` mounts controllers outside Spark's pipeline | `MapControllersAnalyzer` | — |
| SPARK011 | Warning | Security right names an action Spark never asks for | `SecurityConfigurationAnalyzer` | — |
| SPARK012 | Warning | Security right names a type no model file declares | `SecurityConfigurationAnalyzer` | — |
| SPARK013 | Warning | Security right is granted to an undeclared group id. A token (`@anonymous`, `@authenticated`) or a library slot (`alias:slot`) is judged by SPARK048 instead (composition M6) | `SecurityConfigurationAnalyzer` | — |
| SPARK014 | Error | Attribute-level right (`{verb}/{Type}/{Attr}`) is refused at startup: a verb with no attribute form, an unknown type or an unknown attribute ([guide](guide-authorization.md#attribute-level-rights-verbtypeattribute)) | `SecurityConfigurationAnalyzer` | — |
| SPARK015 | — | **Unallocated.** Never used; do not reuse without checking release notes | — | — |
| SPARK016 | Error | Value object must be partial | `ValueObjectKeyReporter` (a *generator*, not an analyzer) | ✅ Declare the value object 'partial' |
| SPARK017 | Error | Embedded type is missing `[ValueObject]` | `ValueObjectCompletenessAnalyzer` | ✅ Make this a value object |
| SPARK018 | Warning | Generated index field configuration is never applied | `SortCompanionAnalyzer` | — |
| SPARK019 | Warning | `HasValue` is translated as a field name, not a null test | `RavenHasValueAnalyzer` | — |
| SPARK020 | Error | `[Authorize]` or `.RequireAuthorization(…)` with a policy name or roles does not work under Spark — use `[SparkAuthorize]` / `.RequireAuthorization(new SparkAuthorizeAttribute(…))` ([why](guide-controllers.md#what-does-not-work)) | `AuthorizeAttributeAnalyzer` | — |
| SPARK021 | Error | Security right uses a wildcard (`*`), which is refused at startup | `SecurityConfigurationAnalyzer` | — |
| SPARK022 | Warning | `!x.IsDeleted` / `x.IsDeleted == false` on an `ISoftDeletable` in a translated expression drops every document without the field — use `x.IsDeleted != true` ([why](../libs/soft_delete/MintPlayer.Spark.SoftDelete/README.md#startup-checks)) | `SoftDeleteFilterAnalyzer` | — |
| SPARK023 | Error | A custom action is named like a reserved action verb (`[assembly: SparkReservedActions]`); also a startup error ([guide](guide-authorization.md#reserved-verbs)) | `ReservedActionNameAnalyzer` | — |
| SPARK024 | Warning | A group restricts a verb on some attributes of a type (attribute-level denials) and leaves others on the type-level right — the stale-deny trap; also a startup posture note ([guide](guide-authorization.md#attribute-level-rights-verbtypeattribute)) | `SecurityConfigurationAnalyzer` | — |
| SPARK025 | Error | `[ContributionSlot]` type has no stable text form (allowed: `string`, an enum, the integral types, `Guid`, `bool`, and their nullable forms — PRD T2) | `ContributionsAnalyzer` (MintPlayer.Spark.Contributions) | — |
| SPARK026 | Error | `[Contribution]` cardinality does not match the slots: a single-valued property whose element has slots, or a collection whose element has none | `ContributionsAnalyzer` | — |
| SPARK027 | Error | Contribution element has no value (non-slot, public settable) properties | `ContributionsAnalyzer` | — |
| SPARK028 | Warning | `[Contribution]` on a type with no public `string Id` — not a document Spark loads as a persistent object (code is still generated) | `ContributionsAnalyzer` | — |
| SPARK029 | Error | `[Contribution]` property without Newtonsoft `[JsonIgnore]` (System.Text.Json's does not count): its rows would be stored on the target | `ContributionsAnalyzer` | ✅ Add `[Newtonsoft.Json.JsonIgnore]` |
| SPARK030 | Warning | The app's `$(SpaRoot)package.json` does not declare `@mintplayer/ng-spark`, whose `auth/*` entry points the generated `spark-auth.setup.ts` imports — add it with the major matching your Angular major, or set `EnableSparkAuthSpa=false` for a project without the Spark SPA ([why](../libs/authorization/MintPlayer.Spark.Authorization/README.md#npm-dependency-and-the-generated-setup-file)) | MSBuild target `SparkAuthCheckNpmDependency` (`spark-authorization.targets`, MintPlayer.Spark.Authorization) | — |
| SPARK031 | Error | Contribution element (or a type containing it) is not `partial`, so the row key / attribution properties cannot be added; nothing is generated | `ContributionsAnalyzer` | ✅ Declare the contribution element 'partial' |
| SPARK032 | Warning | Contribution element is declared in another assembly; a generator cannot add members there, so nothing is generated | `ContributionsAnalyzer` | — |
| SPARK033 | Warning | MintPlayer.Spark.SoftDelete is not referenced, so contributions are hard-deleted (PRD Q4) | `ContributionsAnalyzer` | — |
| SPARK034 | Error | Unsupported `[Contribution]` declaration: owner generic or not a class; static/indexer property; unknown collection type; no setter on a non-`List`/`IList`/`ICollection` property; element not a non-abstract, non-generic class/record with a parameterless constructor; slot without a public getter and setter | `ContributionsAnalyzer` | — |
| SPARK035 | Error | Contribution element clashes with generated members: a reserved name (`Key`, `Id`, `TargetId`, `ContributorId`, `ContributionId`, `UpdatedAt`, `ContributionCount`, `ContributorName`, the `ISoftDeletable` members), `[ValueKey]`, or `[ValueObject]` | `ContributionsAnalyzer` | — |
| SPARK036 | Warning | Two unrelated referenced libraries state the same property of the same action differently in their `actions.json`; the later one in layer order (dependency order, by assembly name between unrelated libraries) wins. A library overriding a library it depends on is silent. State the property in the app's `actions.json` to choose (#467, D7; composition D2) | `LibraryActionsConflictAnalyzer` | — |
| SPARK037 | Warning | A library declares an `ISparkMigration` that is not `public` (or sits in a non-public type). The application's generated `AddMigrations()` registers a package's migrations by name, so this one would never run (#388) | `LibraryMigrationVisibilityAnalyzer` | — |
| SPARK038 | Error | A type implementing a framework-stamped interface (`IAuditCreated`, `IAuditModified`, `IAuditable`, `ISoftDeletable`, `IModeratable`) leaves members undeclared and is not `partial` (nor is every type containing it), so they cannot be generated (#271) | `AuditMembersReporter` (a *generator*, in LibraryGenerators) | ✅ Declare the type 'partial' (and its containers) |
| SPARK039 | Warning | An application's entity implements a framework-stamped interface, but the application does not reference the package that stamps it (`MintPlayer.Spark.History`, `.SoftDelete` or `.Moderation`), so the members exist and are never stamped (#271) | `StampedContractRuntimeAnalyzer` | — |
| SPARK040 | Info | User-id members (`CreatedBy`, `ModifiedBy`, `DeletedBy`, `AuthorId`) were generated as plain strings because the library cannot see `SparkUser`; reference `MintPlayer.Spark.Authorization.Abstractions` to make them `[Reference(typeof(SparkUser))]` (#271) | `AuditMembersReporter` (a *generator*, in LibraryGenerators) | — |
| SPARK041 | Error | A class library ships `App_Data` layer files (`actions.json`, `translations.json`, `Model/*.json`, `security.json`, `programUnits.json`, `moderation.json`) but its `<SparkLibraryAlias>` is missing or not lower-kebab (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`); nothing is embedded (composition D16) | `LibraryLayersGenerator` (a *generator*) | — |
| SPARK042 | Warning | The `SparkLibraryAlias` is too generic (`app`, `core`, `common`, `lib`, `shared`, …) to stay unique among an application's libraries; it is embedded anyway (composition D16) | `LibraryLayersGenerator` (a *generator*) | — |
| SPARK043 | Error | Two libraries an application references declare the same `SparkLibraryAlias`; the run time refuses to start with them too (composition D16) | `ApplicationLayersGenerator` (a *generator*) | — |
| SPARK044 | Warning | A library that ships layers references the `MintPlayer.Spark.SourceGenerators` package without `PrivateAssets="all"`, so the generator flows into every consuming application and runs twice there (CS0101) (composition D16, S1) | MSBuild target `SparkValidateLibraryGeneratorReference` (the generator package's `build/` targets) | — |
| SPARK045 | Error | An id in a library's `App_Data/Model/*.json` (the type, an attribute, tab, group or query) is missing or is not the UUIDv5 derived from the alias and the name. The message names the path, the expected id and its seed. Run `npm run stamp:library-model-ids -- <library folder>` (composition D5) | `LibraryLayersGenerator` (a *generator*) | — |
| SPARK046 | Error | A library's model file is not strict JSON or names no type, so it cannot be shipped as a layer; applications would refuse to start with it (composition D5) | `LibraryLayersGenerator` (a *generator*) | — |
| SPARK047 | Error | A library's `security.json` breaks a guard rail: a deny or `isImportant`, a target the library does not ship (its own model's types and queries, plus its `reservedTargets`), a group by id or another library's slot, an application-only member (`groups`, `wellKnown`, `bindings`, `libraries`), a key containing `:`, or a `$remove` (composition D4) | `LibraryLayersGenerator` in the library's build; `SecurityConfigurationAnalyzer` for referenced libraries in the application's | — |
| SPARK048 | Error | A group token or slot does not resolve: `@anonymous`/`@authenticated` without its `wellKnown` entry, an unknown `@token`, a slot no `bindings` entry binds, or a binding to an undeclared group. A right that resolves to nothing would grant to no one while reading as granted, so the run time refuses it too (composition D4) | `SecurityConfigurationAnalyzer` | — |
| SPARK049 | Error | The application states something about library rights that cannot mean what it says: a library key stated other than to remove it, a `$remove` of a key no library ships, or a key prefix, binding or `libraries` opt-out naming no referenced library (composition D4) | `SecurityConfigurationAnalyzer` | — |
| SPARK050 | Warning | An MCP tool class (`[McpServerToolType]`) holds or calls a raw RavenDB session or store, or an `IDatabaseAccess.…UncheckedAsync` method: none enforces the user's rights, row security or the agent's permissions. Use `IDatabaseAccess`'s checked methods, `IQueryExecutor` or `IPermissionService` ([guide](guide-mcp.md#write-your-own-tools)) | `McpToolDataAccessAnalyzer` | — |
| SPARK051 | Error | `[DefaultIndex(typeof(X))]` on a single-map index names a type other than the one it maps; a bare marker claims the mapped type. Also refused at startup ([PRD](default_index_PRD.md), D1) | `DefaultIndexAnalyzer` | — |
| SPARK052 | Error | A bare `[DefaultIndex]` on a multi-map index: a multi-map must list the entity types it is the default of. Also refused at startup (D1) | `DefaultIndexAnalyzer` | — |
| SPARK053 | Error | A multi-map's `[DefaultIndex]` lists a type that none of its same-project `AddMap<X>(…)` calls maps (explicit or inferred form; `AddMapForAll<TBase>` covers subtypes). **Compile time only**: a referenced assembly's metadata holds no constructor bodies, so startup cannot check it (D1) | `DefaultIndexAnalyzer` | — |
| SPARK054 | Error | `[DefaultIndex]` on a JavaScript index, which can neither name its entity type nor carry the collection discriminator. Also refused at startup (PRD §7, SP1) | `DefaultIndexAnalyzer` | — |
| SPARK055 | Error | A multi-map default index does not derive from `SparkMultiMapIndexCreationTask`, so Spark cannot narrow its rows to the queried type's collection. Also refused at startup (D4) | `DefaultIndexAnalyzer` | — |
| SPARK056 | Warning | A writable `[Reference(typeof(T))]` names no query, and no `SparkContext` in the project has a **plain** entity root of `T`: an `IQueryable<T>` property, own or inherited from a base in the project, whose body is `Session.Query<T>()` (the generator's own classifier), or a `[SparkPlainRoot]` marker. A filtered or customized root does not count, because a query-less reference resolves to the plain root only (D6), and neither does a view root, which mints no query. The synchronizer then gives the reference no query and the edit page's picker no options. Skips `[ReadOnly(true)]` and setter-less properties, generated members and views. Runs on the compilation after generation; a project without a context is not checked (D8) | `MissingReferenceRootAnalyzer` | ✅ Add the root `public IQueryable<T> {Plural} => Session.Query<T>();` to the context |
| SPARK057 | Warning | A board in `App_Data/boards.json` declares more tiles than the default cap (`SparkBoardsOptions.MaxTiles`, 20). The cap counts the whole board, its declared and user tiles together. The host refuses the board at startup unless `MaxTiles` is raised in code or configuration, which a build cannot see; hence a warning (`docs/spark_ssr_PRD.md` D14) | `BoardsConfigurationAnalyzer` | — |
| SPARK058 | Error | A board path in `boards.json` does not start with `/`, holds a `?` or `#`, or is already another board's path, compared ignoring case. The host refuses the file at startup (D15) | `BoardsConfigurationAnalyzer` | — |
| SPARK059 | Warning | A board tile names a target that resolves to nothing: a `query`/`count` query that is no query id or alias (declared or derived) in the composed model, a `persistentObject` entity type that is no type id, alias or name, or a `programUnit` id that `programUnits.json` does not declare. The runtime hides such a tile as denied for every user, so a typo reads as a permissions problem. It also reports a kind that is not built in when the project declares no `ITileKind` of its own. Silent without model files or program units to compare against | `BoardsConfigurationAnalyzer` | — |
| SPARK060 | Error | A feature library is configured in the same body as a store provider that cannot serve it, e.g. `spark.UseInMemory(); spark.AddMessaging();`. The provider's registration method declares what it offers with `[SparkStoreProvider]`, the feature's with `[SparkRequiresStore]` (a capability such as `Subscriptions`, or one provider only). Each lambda body is compared on its own; a body that configures no provider reports nothing. `UseSpark()` refuses the same configuration at startup through the `SparkStoreRequirement`s that `RequireStore` registers (#551 D13, `docs/spark_editor_PRD.md`) | `StoreRequirementAnalyzer` | — |
| SPARK061 | Error | This project's actions class specialises a same-named actions class (e.g. `LogActions : MintPlayer.Spark.Logging.LogActions`), and a referenced assembly already records a different override for the same entity that is not one of its base classes. Two siblings each claim the entity, and the resolver refuses both at run time. Derive from the other override instead (#660 G17, `docs/code-coverage/command-reactions-PRD.md`) | `ActionsOverrideAnalyzer` | — |
| SPARK062 | Warning | An actions class has the same name as a referenced library's concrete actions class for an entity, without deriving from it. Actions classes are found by name, so the resolver refuses the two as ambiguous at run time. Deriving takes the library's class over (the generator records `[assembly: SparkActionsOverride]`) and keeps its rules (#660 G17) | `ActionsOverrideAnalyzer` | — |
| SPARK063 | Warning | An application's entity (in the host or a referenced entity library) has a stored-file property (`SparkFile`, `SparkImage`, or a collection of them), but the application does not reference `MintPlayer.Spark.Files`. The types live in `MintPlayer.Spark.Model`, so the entity compiles without the plugin, and `UseSpark()` refuses to start. Checked in the host only; a referenced `MintPlayer.Spark.Files` counts as registered (#700 D2b, `docs/file_attributes_PRD.md`) | `FileAttributeRuntimeAnalyzer` | — |
| SPARK064 | Error | An entity whose `Id` is an `Id<Self>` is not `partial`. `DocumentIdGenerator` must add the internal `__DocumentId` member, which is the document's identity on RavenDB (#536 D23) | `DocumentIdGenerator` (LibraryGenerators) | — |
| SPARK065 | Error | An `Id<T>` is passed to a session's `entity` parameter (RavenDB's `Delete<T>(T entity)`, `StoreAsync(object entity)`, `Evict`). The call compiles because the parameter takes any object, and it fails at runtime because the session does not track the id. Pass `.Value` to a raw RavenDB session, or use `ISparkSession`'s typed overload (#536 D23) | `IdAsEntityAnalyzer` | — |
| SPARK066 | Info | A stored `DateTime` (a public property of a type a `SparkContext` exposes as `IQueryable<T>`, or of its base type) in a project that references a relational store. SQL Server's `datetime2` and PostgreSQL's `timestamp` keep the ticks but not the `DateTimeKind`, so Spark reads every `DateTime` back as UTC: right for `DateTime.UtcNow`, shifted for a local or unspecified value. Use `DateTimeOffset` for an instant, or `DateOnly` for a date. RavenDB keeps the kind, so a project without a relational provider gets no note (#536 O18) | `RelationalDateTimeAnalyzer` | — |
| SPARK067 | Warning | A get-only member of a stored type (an `Id<Self>` entity, a type deriving from one, or a `[ValueObject]`) can't get the generated backing field that stores it on SQL: the type is not `partial` (an entity with its own `Id<Self>` gets SPARK064 instead, a value object SPARK016), or it is a record, whose equality would include the field. RavenDB writes every public getter into the document; without the field SQL Server and PostgreSQL don't store it, and a filter or sort on it fails (#536 O13) | `StoredGetterGenerator` (LibraryGenerators) | — |
| SPARK068 | Warning | A stored getter reads the clock (`DateTime.Now`/`UtcNow`/`Today`, `DateTimeOffset.Now`/`UtcNow`, `Environment.TickCount`, `Stopwatch`, a `TimeProvider`) or a value of another entity type. Its value is stored when the row is saved, on every store, so a filter or sort on it reads a value as old as the last save. Compute it where it is read, or store the inputs (#536 O13) | `StoredGetterGenerator` (LibraryGenerators) | — |
| SPARK069 | Error | RavenDB's API (a type in the `Raven` namespace, a type deriving from one such as a native index on `SparkIndexCreationTask`, or a member declared on one) in a Spark application: an executable that declares a `SparkContext` and is not a test project. An application names its store only in its registration line, so it runs on any store. Use `ISparkSession`, `ISparkStore` or a `SparkView`; RavenDB-only work goes in a migration that takes `IDocumentStore?` and skips itself on another store. The arguments of a `[SparkStoreProvider]` call (`UseRavenDb(o => …)`) and an `ISparkMigration` are not reported. An application not yet ported keeps building with one section per file in its own `.editorconfig` (`dotnet_diagnostic.SPARK069.severity = none`), under a comment naming the milestone that ports it (#756 D3, D6) | `RavenApiInAppAnalyzer` | — |
| SPARK070 | Warning | A public `IQueryable<T>` property of a `SparkContext` whose getter filters its source (`Where`, `Take`, `Skip`, `TakeWhile`, `SkipWhile`, `TakeLast`, `SkipLast`, `Intersect` or `Except` in the chain; an expression body, or the `return`s of a getter), while nothing in the compilation gives `T` a row rule. The property scopes the grid only: a by-id read, save or delete never consults it, only row rules. `Session.Query<T>()`, `Session.Query<T, TView>()` and a sort on them are not filters. A row rule is an actions class for exactly `T` that overrides `GetRowFilterAsync` or `IsAllowedAsync` (also in a base between it and `DefaultPersistentObjectActions<T>`), or a row policy covering `T`, a base type of `T` or an interface it implements whose `IsVisibilityDecision` is not `false`: a soft-delete policy does not count, as at startup (`RowRuleKinds.DecidesVisibility`). It cannot see: a getter that calls a helper, reads a local or another property (stays silent); a policy's `IsVisibilityDecision` or `AppliesTo` it cannot read (a non-literal, or a referenced library's: taken as deciding visibility, and covering every type, except the organizations package's policy, which is known by name); whether a policy is registered; a filter inside a view's map. Suppress it, with the reason, on a convenience view. Test projects (`IsTestProject`) are left out, as SPARK069 does. No code fix: the right rule is the application's (#297; [guide](guide-queries-and-sorting.md#a-scoped-property-is-not-an-authorization-boundary)) | `SparkContextFilterAnalyzer` | — |
| SPARK071 | Error | An application (an executable that is not a test project) has a second class deriving from `SparkAccessRules`. The row rules of an application are in one class, which may be partial (#912) | `AccessRulesAnalyzer` | — |
| SPARK072 | Warning | `[ReplacesAccessRule]` switches off a library's access rule, so the application's own rule decides alone and later fixes of the library's rule are missed. Suppress it at the attribute when that is meant (#912) | `AccessRulesAnalyzer` | — |
| SPARK073 | Error | `[ReplacesAccessRule]` without a `Reason`. The reason goes into the security baseline. A name that no library has is refused at startup and by `--spark-verify` (#912) | `AccessRulesAnalyzer` | — |
| SPARKLIB001 | Error | A project marked `<SparkEntityLibrary>true</SparkEntityLibrary>` depends on the ASP.NET Core shared framework (`Microsoft.AspNetCore.App`), directly or through a reference to a Web-SDK project such as `MintPlayer.Spark.Abstractions` or `MintPlayer.Spark.Authorization`. Reference `MintPlayer.Spark.Attributes`, `MintPlayer.Spark.Model` and the plain `*.Abstractions` packages instead (#388) | MSBuild target `SparkEntityLibraryGuard` (repository `Directory.Build.targets`) | — |

SPARK030 is an **MSBuild** warning, not a Roslyn diagnostic: it is raised before `Build` in a project
that references `MintPlayer.Spark.Authorization`, has `EnableSparkAuthSpa=true` and a
`$(SpaRoot)package.json`. `#pragma` and `.editorconfig` severities do not apply to it.

SPARK044 is an **MSBuild** warning as well. It ships in the generator package's `build/` folder, so NuGet
imports it into exactly the project that references the package; it reads that `PackageReference`'s
`PrivateAssets`, the way SPARK002's check in `spark.targets` does for applications. A
`ProjectReference` with `OutputItemType="Analyzer"` never flows, so it is not checked.

SPARKLIB001 is an **MSBuild** error too, and it applies to this repository only: the target lives in
the root `Directory.Build.targets`, which is not shipped in any package. It runs after
`ResolvePackageAssets` and checks both `FrameworkReference` and `TransitiveFrameworkReference`,
because a framework reference inherited through a `ProjectReference` arrives as the latter.

Two further id namespaces are generator-only and not analyzer diagnostics: `SPARK_INDEX_001…013`
(`GenerateIndexDiagnostics.cs`, note `004` is absent) and `SPARK_TRANS_001…006`
(`TranslationsDiagnostics.cs`). Two of the index ids concern the app's `SparkContext`
([PRD](default_index_PRD.md), D6, D7): `SPARK_INDEX_008` (Warning) fires when the context, or a type containing
it, is not `partial` while the generator has anything to add to it, a view root or a `[SparkPlainRoot]` marker;
`SPARK_INDEX_013` (Info, new) says a generated view root took the first free name (`VCars2`, …) because its own
name is a member of the context or of a base type. The exception is `SPARK_TRANS_005` (two unrelated libraries translate
a key into a language differently), which `LibraryTranslationsConflictAnalyzer` reports since
composition M5, when the host aggregator generator was removed. `SPARK_TRANS_006` (one key stated
twice, dotted and nested, error) is new in M5; the run time refuses such a file. `LibraryLayersGenerator`
checks every library's `translations.json` through the same flattener the run time uses, so
`SPARK_TRANS_001…004` and `006` read the same in a library's build as at an application's startup.

SPARK045–049 are the composition gates at build time. SPARK046–049 have run-time twins: the startup
check refuses an unreadable model layer, and `SecurityConfigurationLoader` lists every guard-rail, token
and library-key problem at once, in the same sentences. SPARK045 has none, because the run time never
derives an id; it only requires every composed element to have one and refuses an `id` a later layer
changed. See [library layers](guide-library-layers.md).

## `MPEP*` — not ours, but they appear in our builds

`MPEP001…MPEP033` come from **`MintPlayer.AspNetCore.Endpoints`**, not from this repository, so they
are not in the table above and this list is not maintained here — the upstream README is the
authority. They are recorded only because four assemblies now reference that analyzer and therefore
surface them: `MintPlayer.Spark`, `.Authorization`, `.Replication` and `.IdentityProvider`.

Three are worth knowing without looking them up, because each is *expected* here rather than a
problem to fix:

| Id | Severity | Why it fires in this repository |
|---|---|---|
| MPEP025 | Info | An open-generic endpoint is not mapped by its declaring assembly's generated method. **Expected** for the 14 generic auth endpoints — they are mapped by `MapEndpoint<T<TUser>>()` from `MapSparkIdentityApi<TUser>`, where `TUser` is concrete. Closing them in the library instead would pin every consumer to `SparkUser`. |
| MPEP010 | Warning | An endpoint's `Path` repeats its group's prefix. Fires if a `Path` is written absolute (`/spark/auth/x`) instead of relative (`/x`) — the route then lands at `/spark/auth/spark/auth/x`. |
| MPEP011 | Info | `Path` is not a literal, so build-time route analysis (MPEP007–MPEP010) is skipped. Mapping still works — `Path` is read at map time. |

⚠️ **The generator ships only in `analyzers/dotnet/roslyn5.9/cs`.** On an SDK older than 10.0.400 it
is skipped *silently* and the build fails with an unexplained `CS1061` on `Map…Endpoints`. `global.json`
and both CI workflows pin `11.0.100-rc.2.26504.105`, so this is satisfied — but it is the first thing
to check if that error ever appears.

## Code fixes

The contributions fixes (SPARK029, SPARK031) live in `MintPlayer.Spark.Contributions.SourceGenerators`
next to `ContributionsAnalyzer`. Every contributions rule is reported on the `[Contribution]`
property; SPARK031's fix finds the element by the metadata name in the `SparkContributionElement`
diagnostic property and edits its declaration (and any non-partial containing type) wherever the
solution declares it. A slot-type fix is not offered: there is no type to pick for the author.
The contributions generator and analyzer read a declaration through one shared inspector, so a
declaration with a blocking error generates nothing, and one without always generates.

The two value-object fixes live in `MintPlayer.Spark.LibraryGenerators`, alongside the generator that raises
SPARK016. They are an **IDE affordance**: `dotnet build` gains nothing, and the error severity
remains the enforcement.

⚠️ **A fix cannot reach a type that arrives as a metadata reference** — a NuGet-packaged entity
library, or any `dotnet build`, where a referenced project has become a `.dll`. There is no
document to edit. In a loaded IDE solution the same reference is a `CompilationReference`, source
locations survive, and the fix works across the project boundary.

⚠️ **Report at a location the analyzed symbol owns, and let only the fix travel.** Two separate
measurements forced this rule, and any future cross-project diagnostic must follow it:

- A diagnostic whose location lies in a syntax tree the analyzed **compilation** does not contain is
  discarded outright — a two-project fixture reported zero where the identical single-project
  fixture reported one.
- A diagnostic whose location lies outside the **document** being analyzed is filtered from that
  document's live diagnostics, so it never gets a light bulb even within one project.

⚠️ **Registration kind decides whether a fix can be offered at all.** `RegisterCompilationAction`
produces compilation-end diagnostics: they reach the Error List on build but are not live, and the
light bulb only offers fixes for live ones. SPARK017 originally used one, squiggled correctly, and
was never offered its fix. It is now a `RegisterSymbolAction` on the `SparkContext` subclass — the
same registration INTF001 uses, which is why that rule's fix always worked.

SPARK017 therefore reports on the `SparkContext` property that reaches the offending type, and
carries the type's metadata name in the `SparkOffendingType` diagnostic property so the fix can
resolve the declaration through the solution.

See `docs/prd/PRD-Analyzer-Code-Fixes.md` for the full design and the measurements behind it.

---

# Runtime query diagnostics

Everything above is a **compile-time** diagnostic: a `SPARK*` code raised by an analyzer or a
generator, fixable before the app runs. This section is different in kind — these are facts a running
query reports about its own execution, and they exist because the alternative is guessing.

They are logged **once per distinct outcome**, not per request. A query's shape does not change
between requests, so repeating it would be noise that buries the one line that matters.

## Paging mode (#431)

```
Query GetCars: paging is pushed into the database. Row filter: NoRule.
Query GetPeople: paging runs in memory over the whole secured result set. Row filter: ProjectionFallback.
```

A query pages in one of two ways, and the difference is large: the second materializes the entire
secured result set to return one page.

Paging is pushed down only when **nothing can remove rows after the database answers**. Four
conditions, all of which must hold:

| Condition | Why |
|---|---|
| The row filter left nothing to remove | otherwise the database's page and the caller's page are different sets |
| No `restrictToIds` | that path returns exactly the rows asked for and ignores paging |
| No in-memory search fallback | it narrows *after* materialization |
| No index projection | the gate dedupes by id, and a fan-out index makes `Skip(n)` skip *entries*, not documents |

The `Row filter:` half names which branch composition took:

| Mode | Meaning | Pages in database |
|---|---|---|
| `SystemContext` | not a viewer to scope rows for | yes |
| `NoRule` | the type declares no row rule — the common case | yes, unless refined |
| `ConstantPredicate` | "all" or "none", evaluated in memory | no |
| `ProjectionFallback` | typed on the entity, query returns a projection | no |
| `PushedDown` | composed into the query as a `Where` | yes, unless refined |

`, refined per row by IsAllowedAsync` means the type also refines per row **after** materialization.
That still removes rows, so it refuses pushdown even on the `PushedDown` branch — the expression
composed, but it was not the only gate.

⚠️ **`ProjectionFallback` is the default for an indexed query, not an edge case.** A grid reporting it
is behaving normally; it is simply paying O(result set). If that matters, the fix is making the row
filter composable into projections, which is a larger piece of work than this line suggests.
