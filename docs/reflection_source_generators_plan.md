# Plan — Reflection → source generators (#701)

Companion to [`reflection_source_generators_PRD.md`](reflection_source_generators_PRD.md).
Branch: `feat/701-reflection-source-generators`. **One pull request**: the benchmark, the cache fixes and every spike
that passes its gate land together.

**Status (2026-11-28):** done. M0, M1 and M7 are measured; the PRD has the final numbers. All five spikes are no-go by
ceiling (PRD D4–D8), so no generator is built. The diagnoses found two plain fixes, both shipped:
- item 15, the attribute converter's write path (Spike C);
- item 16, the type scans limited to Spark's assemblies (Spike D).

The pull request is open, and CI runs the full suite (M7 step 3). PRD Q5 is decided: the CodeCoverage, SeoTester and
MintPlayer images publish with ReadyToRun, in this pull request.

> *Superseded status, kept for the record:* "[…] The pull request is open, and CI runs the full suite (M7 step 3). PRD
> Q5 (ReadyToRun) is the owner's."

> *Superseded status, kept for the record:* "M0 and M1 are done; both baselines are in the PRD. All five spikes are
> no-go by ceiling (PRD D4–D8), so no generator is built. B7 is built and decided Spike E. The diagnoses found two plain
> fixes, both written: item 15 […]; item 16 […]. Next: M7."

> *Superseded status, kept for the record:* "Spikes A–D are no-go by ceiling (PRD D4–D7), so no generator is built.
> Their diagnoses found two plain fixes, both written: item 15 […]; item 16 […]. Next: B7, then Spike E's decision,
> then M7."

> *Superseded status, kept for the record:* "Spikes A, B and C are no-go by ceiling (PRD D4, D5, D6): at M1, removing
> their whole cost moves no request outside its error interval, so none is built. Spike C's diagnosis found item 15
> instead, the attribute converter's write path, which is written. Next: Spike D."

> *Superseded status, kept for the record:* "Spikes A and B are no-go by ceiling (PRD D4, D5): at M1, removing their
> whole cost moves no request outside its error interval, so neither is built. Next: Spike C, starting with where B4's
> 624 µs per page goes, then Spike D."

> *Superseded status, kept for the record:* "M0 done; its baseline is in the PRD. M1 under way. Items 1–9 are written,
> plus the same closure fix in every layered loader (PRD F3) and the per-call cache keys of `ActionsResolver`,
> `SparkTypeResolver` and `InvokeQueryableInt`. Items 10–14, which the post-M1 profile found (PRD F5–F7), are written
> too. Next: record the M1 baseline. Q4 is decided: Spark's own generator."

> *Superseded status, kept for the record:* "not started. The owner accepted Q1–Q3, so M0 can start: the project goes
> in `benchmarks/MintPlayer.Spark.Benchmarks`, the gate is ≥ 20 % plus a whole-request effect, and AOT is out of
> scope. Spike B's shape waits on Q4: Spark's own generator, or MintPlayer.Mapper's unfinished `[MapAsDictionary]`."

---

## How the work runs

- **Order:** M0 (measure), M1 (plain fixes, measure again), then spikes A–D, each one gated. Spike E runs only if M0's
  numbers ask for it. M7 closes the pull request.
- **A spike is a question with an exit.** It records its numbers and a go or no-go in the PRD (D4 and D5 updated in
  place, or a new D-entry). A no-go spike's code is reverted on the branch before the next milestone starts.
  Its result stays in the PRD.
- **Machine rules.** The benchmarks load the owner's machine.
  - Every run is filtered to one scenario, with BenchmarkDotNet's `ShortRun` job.
  - Ask before any run expected to take more than a few minutes.
  - No CPU burners or stress runs.
- **Test rules.** Tests run once, at M7 (repository rule 6). Between milestones: read the code, build, and run single
  test classes only where TDD needs a red test.
- ⚠️ **Never start a local CodeCoverage host for a measurement.** It registers as a second "Merge queue" check and can
  get production pull requests evicted. Measure on the test hosts (`SparkAppTestHost`: Fleet, QnA) and on the InMemory
  provider.

---

## M0 — Benchmark harness and baseline

**Goal:** numbers for every scenario below, recorded in the PRD as the *M0 baseline* table, so the cheapest wins are
picked first.

1. Re-verify every survey line in the PRD that is not marked ✔. Correct or delete each one, and mark it ✔.
2. Create the benchmark project `benchmarks/MintPlayer.Spark.Benchmarks` (Q1). It is never run in CI. It uses
   BenchmarkDotNet with `[MemoryDiagnoser]`, references `MintPlayer.Spark` and `MintPlayer.Spark.InMemory`, and has its
   own small entity library. That library references both generator projects as analyzers, the way an app does.
3. Entity shapes cover every mapping branch: scalars, `string`, enum, `Color`, `Id<T>`, `List<Id<T>>`, a reference,
   single and collection AsDetail, nested two levels deep, and a `[ValueObject]`. Model JSON is written by
   `--spark-synchronize-model`, never by hand.
4. Scenarios:

   | Id | Scenario | Measures |
   |---|---|---|
   | B1 | entity → PO, one query page: 50 rows × ~15 attributes | the `EntityMapper.cs:375-389` loop, `ConvertValueForWire`, model lookups |
   | B2 | PO → entity save with a two-row AsDetail collection and an id list | `SetPropertyValue`, `Activator.CreateInstance`, `BuildCollection`, `FromText` |
   | B3 | hook dispatch: `OnLoadAsync` once, `IsAllowedAsync` + `GetProtectedAttributesAsync` × 50 rows | `MethodInfo.Invoke`, `GetCompletedTaskResult` |
   | B4 | serialize a 50-row query result and one PO to the wire | System.Text.Json metadata path |
   | B5 | whole request in-process (TestServer, InMemory): query page, PO load, PO save | puts B1–B4 in proportion: what share of a request they are |
   | B6 | cold start: process start → first query response, median of 10 fresh processes | assembly scans, `Expression.Compile`, System.Text.Json warm-up |
   | B7 | one message through `MessageProcessor` | decides whether Spike E runs |

5. Record each scenario's mean, error and allocated bytes, plus the machine, .NET version and commit.

**Exit:** the baseline table is in the PRD, and so is a sentence per group saying how much of B5 it can affect at most.
If B1–B4 together are a negligible share of B5, stop after M1 and say so in the PRD. Generators that the request never
feels are not worth their complexity (Q2).

## M1 — Cache fixes (no generator)

These are the PRD's "Cache gaps that need no generator". Write a red test first wherever behaviour could change.

1. `SparkIdValues.CollectionElementOf` (`SparkIdValues.cs:37-46`): cache per `Type`.
2. `ModelLoader.GetEntityTypeByClrType` / `GetEntityTypeByName` (`ModelLoader.cs:273-277`): dictionaries built next to
   `ById`, inside `Data`, so a layer reload (`ModelLoader.cs:95`) swaps them together. Also remove the per-save
   dictionary rebuild at `EntityMapper.cs:745`.
3. `ReflectionCache.GetOrAdd` (`ReflectionCache.cs:127-129`): use the `GetOrAdd(key, factory, argument)` overload with
   a `static` lambda, so a cache hit allocates nothing.
4. `EntityMapper.cs:1529-1531`: one static `JsonSerializerOptions`. Skip the Serialize → Parse round trip when the
   value already is a `JsonElement`.
5. `QueryExecutor.cs:653`: the `Queryable.Where` `MethodInfo` becomes a `static readonly` field.
6. `SparkIdValues.FromText` (`SparkIdValues.cs:63-73`): replace `method.Invoke` with a delegate created once per id type
   (`CreateDelegate` over `Id<T>.FromTrusted`).
7. `SparkTypeResolver` (`SparkTypeResolver.cs:47-67`): a tuple key instead of an interpolated string.
8. Raw per-row accessors move to `AccessorCache`:
   - `LiveAppStreamSubscription.cs:209`
   - `StoreSearchProvider.cs:158`
   - `ProjectedOffsetRestorer.cs:76-94`
   - `RelationalSparkSession.cs:1159,1166`
9. `RavenIdQueryRewriter.cs:130`: find out what the per-query `.Compile()` evaluates. Replace it if it only reads a
   captured constant.

Added after M1's profile (PRD F5–F7), each with a red test first:

10. `PersistentObjectAttributeJsonConverter`: convert the 21 field names once per naming policy, not per property read
    and per name written. Bind nested values straight from the `JsonElement`, without `GetRawText()`.
11. `QueryResultProjector.Project`: loops instead of a lambda per cell.
12. `BreadcrumbTemplate.Parse`: cache the tokens per template string instance.
13. `AttributeRightsEnforcement`: a memoised answer is a stored, completed task, returned by a method that is not
    `async`. `PresentOneAsync` uses indexed loops and no lambda. It stays `async`, so the evidence is the Release
    allocation profile, not a Debug-build test.
14. `EntityMapper.PopulateAttributeValues`: an indexed loop over the attributes, and one `GetEntityTypeByClrType`
    delegate per mapper instead of one per embedded breadcrumb. `ReflectionCache.GetOrAdd<TKey, TValue>` no longer
    null-checks a struct key, which boxed it in a Debug build.

The hook lookups (`QueryExecutor.cs:534`, `:837`, `PersistentObjectSavePath.cs:104,174,179`) are **not** fixed here.
Spike A replaces them all, so caching them first would be wasted work.

**Exit:** B1–B7 re-measured and recorded as the *M1 baseline*. From here on, every spike is judged against this
baseline (D2).

---

## Spike A — Hook dispatch without `MethodInfo.Invoke` (→ M2)

> **Outcome (2026-11-28): no-go by ceiling, not built** (PRD D4). At M1 a reflective hook call costs 145 ns more than
> a direct one. 100 of them per page, the most a page makes, are 2.4 % of the query's error interval. M2 does not run.

**Question:** what is the fastest and simplest way to call an actions-class hook when only the run-time `Type` is known?
**Design it twice (D4):**
- **A1 — closed generic adapter.** `ISparkActionsDispatcher` declares non-generic methods: `OnLoadAsync(string, PersistentObject?)`,
  `IsAllowedAsync(string, object)`, and so on. `SparkActionsDispatcher<T>` implements them by calling
  `IPersistentObjectActions<T>` directly. One `MakeGenericType` + `CreateInstance` per entity type, cached.
  `ActionsResolver.ResolveForType` returns the dispatcher.
- **A2 — generated dispatcher.** `ActionsRegistrationGenerator` additionally emits one typed dispatcher per actions
  class, registered in DI.

**Do:** implement A1 for `OnLoadAsync`, `IsAllowedAsync` and `GetProtectedAttributesAsync` only. Measure B3, then B5.
Implement A2 only if A1 leaves a measurable gap to a direct call.
**Check:** a hook that throws before it returns its `Task` still reaches its typed `catch`, as a 449 retry. Today that is
guaranteed by `DoNotWrapExceptions` (`QueryExecutor.cs:529-533`); with A1 a direct call guarantees it.
**Go:** the Q2 threshold on B3, and no hook-semantics change. The existing hook and retry tests stay green.
**M2 (on go):** move every hook call site in the PRD's hook table to the winner. Delete `GetCachedActionMethod`,
`HookInvoke` and every `GetCompletedTaskResult` use that no longer needs them.

## Spike B — Generated entity accessors and factories (→ M3)

> **Outcome (2026-11-28): no-go by ceiling, not built** (PRD D5). At M1 the whole mapping of each request stays inside
> its error interval: B1 260.7 µs against the query's ±613.5 µs, about 5.2 µs against the load's ±12.9 µs, and B2
> 10.3 µs against the save's ±20.5 µs. M3 does not run.

This is the issue's own example.

**Question:** does a generated name → accessor switch per entity type beat `GetCachedProperty` + `AccessorCache`
enough to matter? Does it also remove the `Activator.CreateInstance` calls and the `Convert.ChangeType` path when
writing?
**Shape:**
- Per mapped entity and AsDetail type, `ISparkEntityAccessor` with:
  - `object? Get(object entity, string name)`: a `switch` on the name, typed property read, one box
  - `bool TrySet(object entity, string name, object? value)`: typed conversion per property type, with no `Convert.ChangeType`
  - `object Create()`: `new T()`, or the primary constructor
- Registered with `SparkEntityAccessors.Register(typeof(T), …)` from a `[ModuleInitializer]` (the `SparkValueObjects`
  pattern, `ValueObjectKeyGenerator.Producer.cs:99-111`).
- `EntityMapper` asks the registry first and falls back to the reflective path (R5).

**Design it twice (D5):** B1 is app-side, driven by the model JSON as `AdditionalFiles`. B2 is library-side, with
partial members on the entity. Build B1 first. Build B2 only if B1 cannot reach the add-on libraries' model layers and
those matter for the numbers.
**If the owner picks MintPlayer.Mapper (Q4):**
- File the `[MapAsDictionary]` issue in `MintPlayer.Dotnet.Tools`, building on the `origin/mapper-dictionary` sketch
  (PRD D1).
- Spark's generator then emits only the `Type` → `MapToX` registry.
- The parity test and the gate stay the same.
- Spike B waits for the Mapper release; M0, M1 and the other spikes do not.
**Do:**
1. Write the parity test first (R3). For every entity type in the benchmark library and in each app, map through the
   generated and the reflective path. The POs must serialize byte-identical, and the entities must be equal. It is red
   until the generator exists.
2. Generate the accessors for the benchmark library only, and measure B1, B2 and B6.

**Go:** the Q2 threshold on B1 or B2, and parity green.
**M3 (on go):**
- Generate for every app and add-on library.
- Add snapshot tests in `MintPlayer.Spark.SourceGenerators.Tests`.
- Run the parity test over every app.
- Add a diagnostic for a model `ClrType` that the generator cannot resolve. It is a warning: R5 still maps that type,
  just more slowly.

## Spike C — Source-generated System.Text.Json for the wire DTOs (→ M4)

> **Outcome (2026-11-28): no-go by ceiling, not built** (PRD D6, F10). Serializing the page costs what its 218 KB cost.
> The envelope a context could reach takes 124–130 µs, inside the query's ±613.5 µs. The rest was mostly Spark's
> attribute converter, at twice the envelope's cost per byte. **Item 15** fixes that converter with no generator:
> - it resolves its names and nested metadata once per options instance;
> - a characterization test pins its output under both policies, for a full and a sparse attribute.
>
> B4's single object went from 33.9 µs to 18.6 µs, and the load request's median from 266.7 µs to about 242 µs. M4
> does not run.

**Question:** does a `JsonSerializerContext` for Spark's own wire types cut B4 and B6?
**Wire types:** `PersistentObject`, the `PersistentObjectAttribute` family including AsDetail, the query result, and the
action and notification DTOs.
**Shape:** `[JsonSerializable]` context, chained before the reflection resolver:
`JsonTypeInfoResolver.Combine(SparkJsonContext.Default, new DefaultJsonTypeInfoResolver())`. The existing modifiers
(`SparkPresentation.cs:56`, `EntityMapper.cs:1355`) are re-applied through `WithAddedModifier`.
**Known limit:** attribute values are `object?`. Their run-time types still go through the reflection resolver, so the
gain is bounded to the envelope.
**Check:** responses must be byte-identical before and after, over the B5 requests and the E2E suites' recorded
payloads. Attribute subtypes (AsDetail and the rest) keep exactly the shape they serialize to today.
**Go:** the Q2 threshold on B4, or a visible drop in B6.
**Added at M1:** diagnose first. B4's page takes 624 µs, 12.5 µs a row, while allocating only 21.73 KB. That is slow,
and a context covers only the envelope. Find where the time goes before choosing between a plain fix and a context.

## Spike D — Cold start (→ M5)

> **Outcome (2026-11-28): no-go by ceiling for the generator** (PRD D7, F11). About 60 % of every cold phase is the
> JIT compiling ordinary methods, and generated code is compiled the same way. The scans were the cost the generated
> maps were meant to remove. **Item 16** removes it with no generator:
> - `CustomActionResolver`, `ActionsResolver.FindActionsType` and `LookupReferenceDiscoveryService` read only the
>   assemblies built on Spark (`SparkAssemblies.DependingOnSpark()`);
> - a red test: a same-named class in an assembly that does not reference Spark no longer makes an actions class
>   ambiguous;
> - a guard: an assembly that reaches Spark only through a library that is not loaded yet still counts.
>
> B6 host start went from 707 to 556 ms (−21 %) and the first query from 318 to 273 ms (−14 %). After that, generated
> maps could save at most about 19 ms, and generated accessors 4.7 ms (both traced). ReadyToRun takes another quarter
> off with no code change; whether the production apps publish with it is PRD Q5. M5 does not run.

**Question:** how much of B6 is assembly scanning and expression compiling, and do generated type maps remove it?
**Shape:**
- The registration generators that already exist (`ActionsRegistrationGenerator`, `CustomActionsRegistrationGenerator`,
  `RecipientRegistrationGenerator`) also emit name → `Type` maps.
- `SparkTypeResolver` (`:47-67`), `ActionsResolver.FindActionsType` (`:138-143,194`) and `CustomActionResolver`
  (`:75-79`) consult those maps before they scan.
- Spike B's accessors already remove the `Expression.Compile` per property (`AccessorCache.cs:56-74`). Spike D measures
  how much that adds to B6.

**Go:** a B6 drop outside the error interval. Cold start matters on every deploy and every test-host start, so a
measurable drop here can justify a change that B5 does not feel.

## Spike E — Messaging (conditional, → M6)

> **Outcome (2026-11-28): no-go by ceiling, not built** (PRD D8, F12). B7 puts the reflective steps at 3.1 µs per
> message, against 0.35 µs through a typed dispatcher. A message takes 1,037.1 ± 18.6 µs on the in-memory store, so
> removing all of them stays inside its error interval. M6 does not run.

**Run it only if** B7 shows that `Type.GetType` + `DeserializeObject(json, type)` + `Invoke` (`MessageProcessor.cs:159,168,234,272,280`)
are a measurable share of a message's processing. A message's cost is usually dominated by RavenDB I/O.
**Shape:** `RecipientRegistrationGenerator` emits a message-name → typed-deserialize-and-dispatch delegate.

---

## M7 — Close the pull request

1. Delete any no-go spike's leftovers. Update D4/D5 and every spike's row in the PRD with its final numbers.
2. Add a *final numbers* table to the PRD: M0 → M1 → after each shipped spike, for B1–B7.
3. Run the full test suite once. Per the repository's practice, that means push → pull request → CI, not a local sweep.
   Generator projects changed, so `MintPlayer.Spark.SourceGenerators.Tests` and every app build are affected.
4. Mark the pull request ready at once. Its title and body quote B5 and B6 before and after.

> **Outcome (2026-11-28).**
> 1. No spike left anything to delete: each was decided by its ceiling before any generator was written. D4–D8 hold
>    each spike's numbers.
> 2. The PRD's *Final numbers* section has M0 → M1 → final for B1–B6 and B8. No spike shipped, so there is no column
>    per spike; B7 was built after M1 and has only its final row (PRD, B7 and Spike E). No generator project changed.
> 3. The full suite runs on the pull request's CI.
> 4. The pull request was opened ready, not as a draft.
