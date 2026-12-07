# PRD — Reflection → source generators (#701)

Issue: [#701](https://github.com/MintPlayer/MintPlayer.Spark/issues/701), "check if we can swap out more reflection
for a source generator. For example where we map PersistentObjectAttribute values to entity properties et vv,
recursively. We might even be able to use the MintPlayer.Mapper."
Branch: `feat/701-reflection-source-generators`. Companion plan:
[`reflection_source_generators_plan.md`](reflection_source_generators_plan.md). **One pull request** for all of it.

**Status (2026-11-28):** done; the pull request is open. M0, M1 and M7 are measured
([final numbers](#final-numbers-m7-measured-2026-11-28)). Q1–Q4 are decided: Q1–Q3 as proposed, Q4 for Spark's own
generator. All five spikes are no-go by ceiling (D4–D8), so no generator is built. Two diagnoses found plain fixes
instead:
- Spike C: the attribute converter's write path (F10, plan item 15);
- Spike D: the type scans, now limited to Spark's assemblies (F11, plan item 16). Host start fell by 21 %.

From M0 to the final run, a query page's median fell by 54 % and its allocations by 33 %, a save's by 56 % and 60 %,
and host start by 38 %. Q5 is decided (owner, 2026-11-28): the production apps' images publish with ReadyToRun.

> *Superseded status, kept for the record:* "[…] From M0 to the final run, […] host start by 38 %. Q5 (ReadyToRun for
> the production apps) is open."

> *Superseded status, kept for the record:* "M0 and M1 are done and measured. […] All five spikes are no-go by ceiling
> (D4–D8), so no generator is built. Two diagnoses found plain fixes instead: […] Q5 (ReadyToRun for the production
> apps) is open. Next: M7, the final numbers and the pull request."

> *Superseded status, kept for the record:* "Spikes A–D are no-go by ceiling (D4–D7), so no generator is built. Two
> diagnoses found plain fixes instead: […] Q5 (ReadyToRun for the production apps) is open. Next: B7, which decides
> Spike E."

> *Superseded status, kept for the record:* "Spikes A, B and C are no-go by ceiling (D4, D5, D6). Spike C's diagnosis
> found a plain fix instead: the attribute converter's write path (F10, plan item 15). Spike D (cold start) is next."

> *Superseded status, kept for the record:* "Spikes A and B are no-go by ceiling (D4, D5). Spike C (serialization) and
> Spike D (cold start) are next, each starting with a diagnosis."

> *Superseded status, kept for the record:* "M0 measured; M1 under way. Q1–Q4 are decided: Q1–Q3 as proposed, Q4 for
> Spark's own generator. Spikes not started."

> *Superseded status, kept for the record:* "investigation done; nothing measured yet. Spikes not started. The owner
> accepted Q1–Q3 as proposed. Q4 (MintPlayer.Mapper's unfinished `[MapAsDictionary]`) is open; it decides Spike B's
> shape, not M0 or M1."

---

## Intent

Make a running Spark application spend less time per request in reflection. Use a source generator where it beats
the alternatives, and a plain fix where that is enough.

**Widened (owner, 2026-11-28):** "any other performance optimizations are welcome too". A hot spot the benchmark
exposes is in scope even when it has nothing to do with reflection, under the same rule as the rest: measured before and
after, and recorded here with its numbers.

**The investigation's short answer: yes, but less than the issue suggests, and not mostly through generators.**
Spark already caches almost all of its reflection, through `ReflectionCache` and `AccessorCache`'s compiled delegates.
What remains per request falls into four groups:

1. **Cache gaps that need no generator.** These are linear scans, uncached lookups, and a `JsonSerializerOptions`
   created on every call. They are probably the largest per-request costs, and they are the cheapest to fix.
2. **`MethodInfo.Invoke` on every actions-class hook**, once per row for row security. The typed interface
   already exists, so a closed generic adapter may beat a generator here.
3. **The PO ↔ entity accessors themselves**, which is the issue's example. A generator removes two dictionary
   lookups, a closure allocation and a boxed delegate call per attribute per row, plus every `Expression.Compile` at
   first use.
4. **System.Text.Json running entirely on reflection.** There is no `JsonSerializerContext` anywhere.

None of this has been measured, and the repository has no benchmark project. So the plan starts with a measurement.
Each generator then ships only if its spike shows a gain against the baseline *after* the cache fixes.

---

## M0 baseline (measured 2026-11-28)

**Setup.** Intel i7-11370H (4 cores, 8 threads), Windows 11 10.0.26300, .NET 11.0.0 (SDK 11.0.100), BenchmarkDotNet
0.15.8 with the InProcess toolchain, commit `868b71b70` plus the then-uncommitted harness. The harness is
`benchmarks/MintPlayer.Spark.Benchmarks` (its README has the commands). Every scenario runs on the in-memory provider,
with a fixture model written by `--spark-synchronize-model`. The machine was not idle: an HR host ran alongside, so the
timings carry noise. **Allocations are deterministic and are the steadier signal**; the timings are medians.

### Micro-benchmarks (B1–B4, `--job short`)

| Id | Benchmark | Mean | Error | Allocated |
|---|---|---:|---:|---:|
| B1 | `EntityToPo_Page50`: 50 orders to POs | 674.9 µs | ±415.8 µs | 881.96 KB |
| B2 | `PoToEntity`: one order with three lines, an address and an id list | 20.1 µs | ±32.8 µs | 10.93 KB |
| B3 | `Reflective_IsAllowed_x50`: through `MethodInfo.Invoke` | 11,210.9 ns | ±8,667 ns | 12,472 B |
| B3 | `Direct_IsAllowed_x50`: the typed interface | 133.1 ns | ±71.8 ns | 72 B |
| B4 | `Serialize_SinglePo` | 44.3 µs | ±130 µs | 21.53 KB |
| B4 | `Serialize_Page50`: the query endpoint's `QueryResult` | 2,142.0 µs | ±1,766 µs | 1,061.66 KB |

*Added at M1:* `Serialize_Page50` was measured in the same M0 run, but left out of this table.

### Whole requests (B5: TestServer, in-memory, 50 orders seeded, 20 iterations)

| Request | Median | Mean | Min–max | Allocated |
|---|---:|---:|---:|---:|
| `QueryPage50`: `POST /spark/queries/execute`, one page of 50 | 10,342.8 µs | 14,410 µs | 7,802–28,835 µs | 3,046.21 KB |
| `LoadPo`: `POST /spark/po/load` | 430.0 µs | 428.3 µs | 288–592 µs | 193.35 KB |
| `SavePo`: `POST /spark/po/update` | 2,212.6 µs | 2,315.7 µs | 1,630–3,204 µs | 970.27 KB |

The requests go through `SparkClient.SendAsync` with pre-serialized bodies and read the response as bytes, so the
client's own JSON work is not in the number (the save still deserializes its response, for the next etag).

### Cold start (B6: median of 10 fresh processes)

| Phase | Median | Range |
|---|---:|---:|
| process start → `Main` | 103 ms | 74–159 ms |
| host start | 979 ms | 874–1,422 ms |
| seed | 110 ms | 84–132 ms |
| first query | 521 ms | 379–665 ms |
| second query | 59 ms | 42–110 ms |

**B7** (one message through `MessageProcessor`) is not built yet. It only decides Spike E, and is built before that
decision. *(Built last, after items 15–16: see [B7 and Spike E](#b7-and-spike-e-one-message-2026-11-28).)*

### What each group can affect at most (M0's exit)

- **B1, entity → PO:** 675 µs, about **6.5 %** of the query's 10.3 ms median, but 882 KB, **29 %** of its
  allocations. This is the mapping a Spike B generator would replace, so Spike B's ceiling is a few percent of a query's
  time.
- **B2, PO → entity:** 20 µs, about **0.9 %** of the save's 2.2 ms median, and 11 KB, **1.1 %** of its allocations.
- **B3, hook dispatch:** reflection adds 11.1 µs per hook per 50 rows, 0.22 µs a call. A query calls two hooks per
  row, so that is about 22 µs, **0.2 %** of the query, and about 25 KB, 0.8 % of its allocations. **Spike A cannot clear
  Q2's whole-request gate on time.** It stays in the plan only for its allocations and for the code it deletes.

### Deviations from the plan

- **B5 runs 20 iterations, not `ShortRun`'s 3.** With 3, the error was ±72 ms on a 15 ms mean. Even 20 showed two
  modes, about 60 ms and then about 20 ms from the 15th iteration on, because of the machine's load. So the table
  reports median, min and max.
- **B5 seeds one page, 50 orders, not 200.** The in-memory provider maps every row of the collection before paging
  (F1), so with 200 orders the query measured the in-memory provider rather than Spark: 51.9 ms and 8,975 KB.

### Findings from the allocation profile

`--alloc-profile query 200` attributes a request's allocations by type, from the runtime's `GCAllocationTick` events.
The query allocated 3,310.9 KB a request under the profiler.

- **F1 — The in-memory provider maps the whole collection before it pages.** `InMemorySparkQueryProvider.IsStoreQuery`
  is `false`, so `QueryExecutor` takes the in-memory path: every secured row is mapped, then paged. The RavenDB and
  relational providers page in the store when `mayPageInDatabase` holds. This affects only the demo and test provider.
- **F2 — A `ReflectionCache` hit allocated.** Each tier's `GetOrAdd` lambda captured `factory`, so every call
  allocated a closure and a delegate, hit or miss. That was about 386 KB of the query's 3,311 KB (12 %). M1 fixes it.
- **F3 — Every read of a layered loader allocated a delegate.** `LazyInitializer.EnsureInitialized(ref layer, () => …)`
  builds its lambda (it captures `this`) on every read. That cost 60 KB a query for the model and 5.2 KB a load for
  security. Six loaders share the pattern. M1 fixes it.
- **F4 — The model's lookups by CLR type and by name were scans.** `FirstOrDefault` allocated a predicate and a boxed
  enumerator on each call, about 43 + 39 KB a query. M1 makes them dictionaries.

### Findings from the profile after M1 items 1–9

`--trace-profile <scenario> 200 alloc` charges each allocation tick to the first Spark frame on its stack. After items
1–9 it gave, per request: query 2,484.6 KB, save 907.4 KB. Plan items 10–14 address F5–F7, each with a red test first.

- **F5 — The attribute converter converted its field names on every read and write.**
  `PersistentObjectAttributeJsonConverter` called the naming policy's `ConvertName` on its 21 known names. It did so
  for every JSON property it read (`ResolveClrName`) and for every name it wrote. A save posts every attribute back,
  so `ResolveClrName` alone was charged **448.0 KB of the save's 907.4 KB (49 %)**, and `WritePropertyName` 32.8 KB.
  - **Item 10:** convert the names once per policy, in a `ConditionalWeakTable` keyed by the policy instance. Nested
    values bind straight from the `JsonElement`, with no `GetRawText()` string.
  - **Red tests** (100 calls each): a camelCase read allocated 1,120,800 B, against 205,600 B with no policy. A write
    allocated 82,400 B, against 0.
- **F6 — The query page allocated per cell and per row.**
  - `QueryResultProjector.ToValue` found each cell's attribute with `FirstOrDefault(a => a.Name == column.Name)`. That
    is a closure and a delegate per cell: 42.7 + 19.3 KB of a query.
  - `Project` built `Values` with LINQ: 34.3 KB charged to it.
  - `BreadcrumbTemplate.Parse` parsed the same template again for every row: 78.6 KB.
  - **Items 11 and 12.** Red tests:
    - Three more cells cost 61,600 B over 100 projections, against a budget of 31,200 B (three values and three array
      slots per call).
    - 100 parses of an already-parsed template cost 40,800 B, against 0.
- **F7 — Memoised answers and per-object loops still allocated.**
  - `AttributeRightsEnforcement` memoises its attribute sets per request. Each hit still allocated, because the
    methods were `async Task<T>`: a new task per call, and in a Debug build the state machine too. The red test
    measured 95,200 B for 400 hits (238 B each).
  - `PresentOneAsync` allocated the closure of an `Any` lambda on every object, even when it never ran. Its `foreach`
    loops over `IReadOnlyList` boxed their enumerators.
  - `EntityMapper.PopulateAttributeValues` boxed one enumerator per object. It also converted the
    `GetEntityTypeByClrType` method group into a new delegate for every embedded breadcrumb. Its red test measured
    13,952 B for 100 fills of a two-attribute object. With the loop fixed, 9,600 B were left: 32 B for each of the
    three `GetCachedProperty` calls. `ReflectionCache.GetOrAdd<TKey, TValue>` passed its `(Type, string)` key to
    `ArgumentNullException.ThrowIfNull(object)`, which boxes it. The optimizing JIT removes that box (B8 allocates
    nothing in Release); a Debug build keeps it. A struct key cannot be null, so the check now runs only for a
    reference key.
  - The M1 profile charged 24.4 + 21.3 + 17.7 KB of a query to three of the rights state machines, and 54.6 KB to
    `PopulateAttributeValues`.
  - **Items 13 and 14.** A hit is now a stored, completed task, returned by a method that is not `async`.
    `PresentOneAsync` stays `async`, so its share is checked in the Release profile, not by a Debug-build test.
- **F8 — Most of what is left is not Spark's mapping.**
  - On the in-memory provider, `SparkDocumentJson.Serialize` and `Deserialize` copy every document through Newtonsoft
    on each read: 327.9 + 308.1 KB of a query (26 %) and 3.4 ms of its CPU samples. RavenDB and the relational
    providers never take that path. Like F1, it affects only the demo and test provider, so it is **not fixed** here.
  - 212.9 KB of `byte[]` is `SparkClient.SendAsync` reading the response. That is the benchmark's client, not the
    server.
  - After items 10–14, the largest Spark frame is `EntityMapper.FromDefinition`, at 325.3 KB. Of that, 284.1 KB is
    the `PersistentObjectAttribute` objects themselves, which a page of POs needs.
  - Each fixable item left is **2 % of a query or less**, and is **not fixed**:
    - `PersistentObject.AddAttribute` growing its list: 41.1 KB.
    - `BreadcrumbResolver.GetAllReferences` rebuilding a definition's references with LINQ for every entity: 27 KB.
    - A `FirstOrDefault` closure per template token in the two breadcrumb renderers: 17.2 KB.

    The renderers' reflective reads are Spike B's ground in any case.
- **F9 — The CPU sampler over-reports small, frequent methods.** `--trace-profile query 200 cpu` charged 17.3 % of a
  query's samples (1.6 ms) to `ReflectionCache.GetOrAdd`, and 14.4 % (1.3 ms) to `GetCachedProperty`.
  - B1, without a tracer, maps the whole 50-row page in **262 µs**.
  - B8 measures one `GetCachedProperty` hit at about **25 ns**: 407.9 ns for `BmOrder`'s 16 properties. A plain
    `ConcurrentDictionary` on the same key takes 211.8 ns for the 16.
  - So the sampler cannot be right about 1.3 ms. EventPipe's sample profiler suspends the runtime and records each
    thread where it stops, which is at a safe point. That skews the samples toward short methods called in loops, and
    toward runtime helpers such as `BulkMoveWithWriteBarrier`.
  - **The trace only says where to look; the benchmarks decide.** The `focus` argument (`--trace-profile query 200 cpu
    GetOrAdd`) breaks a frame's samples down by leaf, caller chain and sample type, to check such a charge.

**Allocations per request** (`--alloc-profile <scenario> 200`, Release):

| Request | After items 1–9 | After 10–12 | After 13–14 | Change |
|---|---:|---:|---:|---:|
| Query | 2,494.1 KB | 2,148.7 KB | 2,058.8 KB | −17.5 % |
| Load | 175.0 KB | 149.8 KB | 149.4 KB | −14.6 % |
| Save | 909.8 KB | 391.8 KB | 387.9 KB | −57.4 % |

## M1 baseline (measured 2026-11-28)

**Setup:** as M0, at commit `12f3ccc5e` (plan items 1–14), with the same commands. The HR host again ran alongside.
**This time the machine was faster than during M0.** `process_to_main`, which runs no Spark code at all, went from
103 ms to 64 ms. So the time differences between M0 and M1 overstate what M1 did. The allocations are exact.

### Micro-benchmarks (`--job short`)

| Id | Benchmark | M0 mean | M1 mean | M1 error | M0 allocated | M1 allocated |
|---|---|---:|---:|---:|---:|---:|
| B1 | `EntityToPo_Page50` | 674.9 µs | 260.7 µs | ±395.9 µs | 881.96 KB | 472.31 KB |
| B2 | `PoToEntity` | 20.1 µs | 10.3 µs | ±11.1 µs | 10.93 KB | 2.31 KB |
| B3 | `Reflective_IsAllowed_x50` | 11,210.9 ns | 7,371.9 ns | ±12,422.9 ns | 12,472 B | 3,272 B |
| B3 | `Direct_IsAllowed_x50` | 133.1 ns | 144.3 ns | ±132.6 ns | 72 B | 72 B |
| B4 | `Serialize_Page50` | 2,142.0 µs | 623.9 µs | ±268.0 µs | 1,061.66 KB | 21.73 KB |
| B4 | `Serialize_SinglePo` | 44.3 µs | 37.3 µs | ±16.4 µs | 21.53 KB | 1.49 KB |
| B8 | `GetCachedProperty`, 16 properties | — | 403.7 ns | ±231.8 ns | — | 0 |
| B8 | `PlainDictionary`, 16 properties | — | 218.9 ns | ±66.7 ns | — | 0 |

### Whole requests (B5: 20 iterations)

| Request | M0 median | M1 median | M1 mean ± error | M0 allocated | M1 allocated | Change |
|---|---:|---:|---:|---:|---:|---:|
| `QueryPage50` | 10,342.8 µs | 4,360.2 µs | 4,626.1 ± 613.5 µs | 3,046.21 KB | 2,039.93 KB | −33.0 % |
| `LoadPo` | 430.0 µs | 266.7 µs | 269.8 ± 12.9 µs | 193.35 KB | 147.12 KB | −23.9 % |
| `SavePo` | 2,212.6 µs | 959.4 µs | 958.5 ± 20.5 µs | 970.27 KB | 383.79 KB | −60.4 % |

### Cold start (B6: median of 10 fresh processes)

| Phase | M0 median | M1 median | M1 range |
|---|---:|---:|---:|
| process start → `Main` | 103 ms | 64 ms | 61–71 ms |
| host start | 979 ms | 676 ms | 646–731 ms |
| seed | 110 ms | 72 ms | 69–80 ms |
| first query | 521 ms | 336 ms | 296–367 ms |
| second query | 59 ms | 26 ms | 25–32 ms |

### What each spike can affect at most (M1's exit)

Q2 needs both: the micro-benchmark cut by ≥ 20 %, **and** the whole request moved by more than its error interval. At M1
those intervals are query ±613.5 µs, load ±12.9 µs and save ±20.5 µs. Each spike's ceiling is what removing its whole
cost would gain.

- **Spike A, hook dispatch: no-go, not built.**
  - A reflective hook call costs (7,371.9 − 144.3) / 50 = **145 ns** more than a direct one.
  - B5 makes one such call per request, because the fixture overrides no row hook and `RowSecurity` skips a hook
    nobody overrode. That is under 1 µs.
  - An app that overrides both row hooks makes 100 calls per page: 14.5 µs, **2.4 %** of the query's error interval.
  - Removing the whole cost cannot clear Q2. See D4.
- **Spike B, entity accessors: no-go, not built.**
  - B1, the whole entity → PO mapping of a page, is 260.7 µs. That stays inside the query's ±613.5 µs even if all of
    it went, and the accessor lookups are only a part of it: B8 puts them at about 16 × 25 ns per row, 20 µs a page.
  - A load maps one object, about B1 / 50 = 5.2 µs, against ±12.9 µs.
  - A save's B2 is 10.3 µs, against ±20.5 µs.
  - See D5.
- **Spike C, generated System.Text.Json: diagnose first.**
  - B4's page, 623.9 µs, is 13.5 % of the query and the largest share left on Spark's side.
  - Only removing nearly all of it would clear ±613.5 µs. A source-generated context covers the envelope, not the
    `object?` values or Spark's own converters.
  - So the spike first finds where those 624 µs go. A plain fix may be there, as F5 was: F5 took the page from
    2,142 µs and 1,061.66 KB to 624 µs and 21.73 KB.
- **Spike D, cold start: measure first.**
  - The first query costs 336 ms, against 26 ms for the second: 310 ms of first-use work (JIT, metadata, scans,
    compiled expressions). Host start takes 676 ms.
  - The gate is a B6 drop outside the min–max range: host start 646–731 ms, first query 296–367 ms.
  - The spike starts by measuring where those 310 ms go.

### Spike C: where B4's time went (2026-11-28)

- **F10 — Serializing a page costs what its bytes cost, and the attribute converter cost twice as much per byte.**
  - **The page is 218,014 bytes of JSON.** The cells' values are 131 KB of that: replacing every value with null
    leaves 86,673 bytes. Almost all of the 131 KB is the `ShippingAddress` cell. A single AsDetail child travels whole,
    as a `PersistentObject` with every attribute's label, data type and flags (by design, #329: a custom renderer
    receives the nested object). The two-level `Location` object is inside it.
  - **Spark's presentation net costs nothing measurable.** With plain `JsonSerializerDefaults.Web` options, the same
    page took 608.6 µs, against 545.3 µs with the host's options.
  - **The envelope**, with every value null, takes **124–130 µs** for 87 KB: about 1.5 µs per KB.
  - **The values** took the remaining ~417 µs for 131 KB: about 3.2 µs per KB. They are nearly all
    `PersistentObjectAttribute`s, which `PersistentObjectAttributeJsonConverter` writes by hand. Per attribute, it:
    - looked up each of 21 names in a dictionary, and the writer escaped each one;
    - made seven nested `JsonSerializer.Serialize(writer, x, options)` calls, and each one resolved its type's metadata
      again.
  - **Item 15:** the converter resolves both once per options instance. System.Text.Json creates one converter per
    options instance, so that state lives in the converter.
    - The names are written as pre-encoded `JsonEncodedText`.
    - The nested fields are serialized through their resolved `JsonTypeInfo<T>`: the same call without the lookup,
      with the same converters, callbacks and run-time type of `Value`.
    - A null nested field is written without the serializer, unless its converter handles null itself. That is what
      the serializer would do.
    - `Group` uses the writer's `Guid` overload, which writes the same "D" format as `Guid.ToString()`, without
      allocating the string.
    - **The guard is a characterization test**, not a red one: the change must not alter a byte. It pins the
      converter's whole output, taken from the code before the change, under camelCase and under no policy. It covers
      an attribute with every field set and one with every optional field null.

| Benchmark | Before (same session) | After the names and metadata | After the null fast path |
|---|---:|---:|---:|
| B4 `Serialize_SinglePo` | 33.9 ± 10.4 µs | 21.2 ± 6.9 µs | **18.6 ± 8.7 µs (−45 %)** |
| B4 `Serialize_Page50` | 545.3 ± 228.1 µs | 436.4 ± 236.9 µs | **403.2 ± 126.2 µs (−26 %)** |
| B5 `LoadPo`, mean | 269.8 ± 12.9 µs (M1) | 242.1 ± 8.0 µs | 246.7 ± 12.1 µs |
| B5 `LoadPo`, median | 266.7 µs (M1) | 240.9 µs | 242.7 µs |

  - A load returns one object, so it feels the change: its median dropped by about 24 µs in both runs. The first run's
    interval lies clear of M1's; the second overlaps it by 2 µs.
  - Query and save did not move outside their noise. The query was noisy in both runs, with single iterations of
    10.8 ms and 12.1 ms.
  - **Not fixed:** the cells' null fields. Every cell writes `objectId`, `breadcrumb`, `breadcrumbs` and `typeHints`,
    null or not. By the cell's shape that is about 50 KB of the page (an estimate, not measured), so about 80 µs at the
    envelope's rate. That is 2 % of a query, and omitting them changes the wire contract for the client.

### Spike D: where the cold start goes (2026-11-28)

B6 now records the JIT's share of each phase (`System.Runtime.JitInfo`: compile time and methods compiled, for the
whole process, every thread). `--trace-report <file.nettrace>` reads a trace of one cold process, taken from process
start with `DOTNET_EnableEventPipe` (the sample profiler plus the runtime's Loader and Jit events). It charges CPU to
Spark frames and groups the JIT by the compiled method's owner and tier.

- **F11 — Cold start is mostly the JIT compiling ordinary code, and a generator does not remove that.**
  - **The JIT is about 60 % of every cold phase** (B6 at HEAD after item 15, median of 10 fresh processes):

    | Phase | Median | JIT median | Methods compiled |
    |---|---:|---:|---:|
    | host start | 688 ms | 394 ms | 3,062 |
    | seed | 72 ms | 52 ms | 732 |
    | first query | 324 ms | 199 ms | 2,284 |
    | second query | 28 ms | 9 ms | 72 |

  - **ReadyToRun takes a quarter off, with no code change.** The same benchmark, published for `win-x64` with and
    without `-p:PublishReadyToRun=true` (one session, 10 processes each):

    | Phase | IL | ReadyToRun | JIT left |
    |---|---:|---:|---:|
    | host start | 692 ms | **535 ms (−23 %)** | 374 → 158 ms |
    | seed | 73 ms | **35 ms (−52 %)** | 53 → 10 ms |
    | first query | 308 ms | **240 ms (−22 %)** | 191 → 98 ms |
    | second query | 26 ms | 24 ms | 10 → 9 ms |

    The publish precompiles the app and every NuGet dependency, Spark's packages included, so every app can opt in
    today. What it leaves is generic code over the app's own types and the methods ReadyToRun rejects.
  - **The trace of one cold process** (IL publish; tracing slows it: host start 848 ms, first query 432 ms) has 837 ms of
    JIT for 6,222 methods:
    - 87 % of it is tier-0 compilation of ordinary methods. Spark's own namespaces are about 220 ms of that
      (`MintPlayer.Spark.Services` 95 ms, `Abstractions` 57, `Layering` 17, `Storage` 12, others less). Generated code
      is ordinary methods too, compiled the same way. Only ReadyToRun precompiles them.
    - Compiled expressions (`lambda_method`, the accessor and constructor delegates) are **46 ms for 125 methods**. That
      is all a generated accessor could take off, and it is under the host start's min–max spread at M1 (646–731 ms).
    - The test harness has a share no app pays: `VerifyXunit` and `VerifyTests` compile for 65 ms, and
      `VerifyDefaults.Initialize` runs for 27 ms, because B6 starts the host through `MintPlayer.Spark.Testing`. It is
      left in, so B6 stays comparable with M0 and M1.
  - **The scans were Spark's largest cost of its own.** CPU charged to the first Spark frame on the stack:
    - `CustomActionResolver.DiscoverActionTypes`: **74 ms, 11.7 % of the process**. It runs at startup, for the
      reserved-verb check (`VerifySparkReservedActions`, 79 ms with everything it calls).
    - `ActionsResolver.FindActionsType`: **37 ms**, on the first request for each entity.
    - Both called `GetTypes()` on every loaded assembly: the runtime, ASP.NET Core, RavenDB's client, Newtonsoft.
      That loads every type in them. `LookupReferenceDiscoveryService` scans the same way; it did not show only because
      the types were loaded by then.
  - **Item 16:** the three scans read only the assemblies built on Spark (`SparkAssemblies.DependingOnSpark()`): a
    vocabulary assembly, or one that references one, directly or through other libraries. Only these can declare a
    custom action, an actions class or a lookup reference.
    - A reference that is not loaded yet is loaded to read its references, as reading the referencing assembly's types
      would have loaded it. An app whose class derives from a library's still counts before anything touched the library.
    - **Red test:** a class named `{Entity}Actions` in an assembly that does not reference Spark made the actions class
      ambiguous, and resolution threw. It cannot be an actions class, so now it is not a match.
    - **Guard:** an assembly that reaches Spark only through a library, not loaded yet, still counts; a plain assembly,
      CoreLib, xunit and RavenDB's client do not.

  B6, IL publishes from before and after item 16, run alternately in one session (10 processes each, median and
  min–max). Round 1's first processes read from a cold file cache, so its maxima are not comparable; round 2's are.

  | Phase | Before, round 1 | After, round 1 | Before, round 2 | After, round 2 |
  |---|---:|---:|---:|---:|
  | host start | 788 ms (658–4,234) | 575 ms (554–4,052) | 707 ms (645–767) | **556 ms (539–620), −21 %** |
  | seed | 76 ms | 74 ms | 74 ms | 75 ms |
  | first query | 360 ms (315–1,068) | 278 ms (264–648) | 318 ms (314–414) | **273 ms (264–318), −14 %** |
  | second query | 34 ms | 27 ms | 27 ms | 27 ms |
  | host start, JIT | 431 ms | 381 ms | 394 ms | 365 ms |
  | first query, JIT | 217 ms | 206 ms | 197 ms | 203 ms |

  - **Host start clears the gate:** round 2's slowest process after (620 ms) is faster than its fastest before (645 ms),
    and the median is below M1's range (646–731 ms).
  - **First query:** the median is below M1's range (296–367 ms). Round 2's ranges touch: 264–318 ms after, 314–414 ms
    before.
  - The JIT barely moved (394 → 365 ms at host start), so the time saved was type loading, not compiling: reading a
    type's metadata, laying it out, and loading what it derives from.

- **What a generator could still take, after item 16** (a trace of one cold process of the after publish):
  - **The scans:** `CustomActionResolver.DiscoverActionTypes` fell from 74 ms to 12 ms, and the filter itself costs
    7 ms (`SparkAssemblies.DependsOnSpark`). `ActionsResolver.FindActionsType` no longer appears among the frames. About
    19 ms is the most that generated name → `Type` maps could save, and that is traced time.
  - **The compiled expressions:** the report now charges each dynamic method's JIT to the first Spark frame on the
    stack that made it compile. Most of the dynamic methods belong to the host: dependency injection, endpoint
    mapping, the middleware, and System.Text.Json's reflection. Spark's accessors (`AccessorCache.CompileGetter`) are
    **4.7 ms for 28 methods**. That is the most a generated accessor could save at a cold start.
  - Either is far inside B6's spread after item 16: host start 539–620 ms, first query 264–318 ms.

### B7 and Spike E: one message (2026-11-28)

B7 was built last, because it only decides Spike E, so it has no M0 or M1 number. It runs after M1 and items 15–16, at
B5's settings (in-process, 5 warm-ups, 20 iterations). `MessageProcessor` is built as `MessageProcessorTests` builds
it, on the in-memory store, without the bus, with one recipient that does nothing. `ProcessOne` stores a claimed
message on its first delivery and processes it: the processor records the handler, runs it and completes the message.

| Benchmark | Mean ± error | Allocated |
|---|---:|---:|
| `StoreOne`: store the message | 239.9 ± 3.4 µs | 7.84 KB |
| `ProcessOne`: store it, then process it | 1,037.1 ± 18.6 µs | 59.58 KB |
| `Reflective`: the processor's reflective steps for one message and one handler | 3,117 ± 147 ns | 4.22 KB |
| `Typed`: the same through a generated-style dispatcher | 347 ± 9 ns | 2.58 KB |

- `Reflective` is what Spike E would replace (`MessageProcessor.cs:159-280`): `Type.GetType` for the message, a
  `DeserializeObject(json, type)`, `Type.GetType` for the handler and the cached `MethodInfo.Invoke`. `Typed` looks a
  message-name → delegate dictionary up and calls `DeserializeObject<T>` and `HandleAsync` directly.
- **F12 — A generator cuts the micro-benchmark by 89 %, and a message does not feel it.** It saves 2.8 µs. Processing
  alone is about 800 µs on the in-memory store (`ProcessOne` − `StoreOne`), and its error interval is ±18.6 µs, so the
  saving is 15 % of the noise. On RavenDB, each of the message's several saves is a round trip to the server, so the
  share is smaller still.

## Final numbers (M7, measured 2026-11-28)

**Setup:** as M0 and M1, at commit `de88a10c0` (plan items 1–16 and B7), with the same commands (the README's; B5 at
20 iterations, B6 through `dotnet run`, 10 processes). The HR host again ran alongside. Two things changed after M1,
and only these two: item 15 (the attribute converter's write path, Spike C) and item 16 (the scans read only Spark's
assemblies, Spike D). No generator was built.

**The machine was a little slower than at M1 and faster than at M0.** `process_to_main`, which runs no Spark code, took
71 ms (M0 103 ms, M1 64 ms). So the time columns between runs carry the machine as well as the code; **the allocations
are exact**, and each item's own gain is in its section, measured before and after in one session (item 15 in
[Spike C](#spike-c-where-b4s-time-went-2026-11-28), item 16 in [Spike D](#spike-d-where-the-cold-start-goes-2026-11-28)).

### Micro-benchmarks (`--job short`)

| Id | Benchmark | M0 mean | M1 mean | Final mean | Final error | M0 allocated | Final allocated |
|---|---|---:|---:|---:|---:|---:|---:|
| B1 | `EntityToPo_Page50` | 674.9 µs | 260.7 µs | 271.0 µs | ±281.4 µs | 881.96 KB | 472.31 KB |
| B2 | `PoToEntity` | 20.1 µs | 10.3 µs | 9.7 µs | ±5.9 µs | 10.93 KB | 2.31 KB |
| B3 | `Reflective_IsAllowed_x50` | 11,210.9 ns | 7,371.9 ns | 7,418.4 ns | ±5,415.6 ns | 12,472 B | 3,272 B |
| B3 | `Direct_IsAllowed_x50` | 133.1 ns | 144.3 ns | 135.8 ns | ±89.6 ns | 72 B | 72 B |
| B4 | `Serialize_Page50` | 2,142.0 µs | 623.9 µs | 514.4 µs | ±123.3 µs | 1,061.66 KB | 21.73 KB |
| B4 | `Serialize_SinglePo` | 44.3 µs | 37.3 µs | 20.8 µs | ±25.4 µs | 21.53 KB | 1.49 KB |
| B8 | `GetCachedProperty`, 16 properties | — | 403.7 ns | 426.2 ns | ±379.6 ns | — | 0 |
| B8 | `PlainDictionary`, 16 properties | — | 218.9 ns | 233.5 ns | ±147.1 ns | — | 0 |

The allocations of B1, B2, B3 and B4 are the same as M1's: items 15 and 16 cut time, not allocations. B4's time fell
again from M1 (item 15).

### Whole requests (B5: 20 iterations)

| Request | M0 median | M1 median | Final median | Final mean ± error | Final min–max | M0 allocated | Final allocated |
|---|---:|---:|---:|---:|---:|---:|---:|
| `QueryPage50` | 10,342.8 µs | 4,360.2 µs | 4,802.2 µs | 5,494.9 ± 1,455.8 µs | 4,034–9,160 µs | 3,046.21 KB | 2,039.99 KB |
| `LoadPo` | 430.0 µs | 266.7 µs | 263.5 µs | 282.4 ± 36.0 µs | 237–395 µs | 193.35 KB | 147.03 KB |
| `SavePo` | 2,212.6 µs | 959.4 µs | 964.4 µs | 962.2 ± 21.6 µs | 926–1,016 µs | 970.27 KB | 383.69 KB |

| Request | M0 → final, median | M0 → final, allocated |
|---|---:|---:|
| `QueryPage50` | −53.6 % | −33.0 % |
| `LoadPo` | −38.7 % | −24.0 % |
| `SavePo` | −56.4 % | −60.5 % |

- **The query's median is 10 % above M1's, inside this run's error.** The run was noisier than M1's: its error
  interval is ±1,455.8 µs against M1's ±613.5 µs, and its slowest iteration took 9,160 µs. Its fastest, 4,034 µs, is
  below M1's median. Its allocations equal M1's to 0.06 KB, so the code path did not grow; neither item 15 nor item 16
  adds work to a warm query.
- Load and save sit on M1's numbers, inside their intervals. Load's median, 263.5 µs, is above the 242 µs measured
  right after item 15 (Spike C), with the same allocations. Item 15's gain is that session's before and after, not this
  run's difference from M1.

### Cold start (B6: median of 10 fresh processes)

| Phase | M0 median | M1 median | Final median | Final min–max | Final JIT, median | Methods compiled |
|---|---:|---:|---:|---:|---:|---:|
| process start → `Main` | 103 ms | 64 ms | 71 ms | 66–98 ms | 11 ms | 29 |
| host start | 979 ms | 676 ms | 602 ms | 543–668 ms | 393 ms | 3,068 |
| seed | 110 ms | 72 ms | 79 ms | 72–106 ms | 57 ms | 732 |
| first query | 521 ms | 336 ms | 289 ms | 264–379 ms | 213 ms | 2,280 |
| second query | 59 ms | 26 ms | 30 ms | 26–36 ms | 11 ms | 72 |

- **Host start: 979 → 602 ms from M0 (−38.5 %), 676 → 602 ms from M1 (−11 %),** on a machine slower than M1's.
  Item 16's own gain, measured on alternating publishes in one session, is −21 % (Spike D).
- **First query: 521 → 289 ms from M0 (−44.5 %), 336 → 289 ms from M1 (−14 %).**
- The phases that run no scan (process start, seed, second query) are a few milliseconds slower than M1's, as the
  machine is.
- Since B7, the benchmark project references `MintPlayer.Spark.Messaging`, an assembly built on Spark, so item 16's
  scans read it too. The final host start includes that; an app without messaging does not pay it.

### What shipped, and what did not

- **Shipped:** plan items 1–16, all plain code. Items 1–14 are M1's caches and allocation fixes; item 15 is the
  attribute converter's write path; item 16 is the scans' filter. Each has its test (a red test, or a characterization
  test for a refactor) and its numbers in this PRD.
- **Not built:** every generator. All five spikes are no-go by ceiling (D4–D8): removing the whole cost each spike
  targets could not clear Q2's gate on the whole request or the cold start.
- **Also shipped:** ReadyToRun in the production apps' Dockerfiles (Q5, decided by the owner after these numbers were
  taken). It cuts the cold start by about 23 % without a line of Spark code changing. These numbers do not include it:
  B6 runs through `dotnet run`, which never publishes.

> *Superseded, kept for the record:* "**Open:** Q5, ReadyToRun for the production apps' Dockerfiles. It cuts the cold
> start by about 23 % without a line of Spark code changing; it is the owner's call, and this pull request does not
> touch them."

---

## Measured starting point

> *Superseded, kept for the record:* "There are no numbers yet; M0 produces them." See
> [M0 baseline](#m0-baseline-measured-2026-11-28).

Below is what the 2026-11-28 survey found in the code. Lines marked ✔
were re-read and confirmed while writing this PRD. The others come from three read-only survey passes, and M0
re-verifies each one before it is touched.

### PO ↔ entity mapping (`EntityMapper.cs`, 1664 lines)

| Where | What happens | How often | Cached? |
|---|---|---|---|
| `EntityMapper.cs:375-389` ✔ | `GetCachedProperty(name)` → `AccessorCache.GetGetter(property)(entity)` → `ConvertValueForWire` | per attribute per row (entity → PO) | yes: two `ConcurrentDictionary` lookups on tuple keys, then a compiled delegate |
| `ReflectionCache.cs:127-129` ✔ | the lambda passed to `GetOrAdd` captures `factory`, so **a closure is allocated on every call, hits included** | under every cached lookup | — |
| `AccessorCache.cs:56-74` ✔ | `Expression.Lambda(...).Compile()` per property | once per property, at first use | yes, after the first use |
| `EntityMapper.cs:626` ✔ → `SparkIdValues.cs:37-46` ✔ | `CollectionElementOf` runs `type.GetInterfaces()` + LINQ | per scalar attribute per row that is not a string, enum or id | **no** |
| `ModelLoader.cs:273-277` ✔ | `GetEntityTypeByClrType` / `GetEntityTypeByName` do a `FirstOrDefault` over every entity type | per embedded row (`EntityMapper.cs:353`, `:442`, `:471`, `:574`), per save (`:745`, which also rebuilds a dictionary), `:898`, `:1193` | **no** (linear scan, not reflection) |
| `EntityMapper.cs:1529-1531` ✔ | Serialize → `JsonDocument.Parse` → `Deserialize` with **a new `JsonSerializerOptions` per call**, which discards System.Text.Json's metadata cache each time | per collection value written (PO → entity) | **no** |
| `EntityMapper.cs:1463-1636` | `SetPropertyValue`: type switch, `Convert.ChangeType` (`:1614`), JSON round trips (`:1476`, `:1500`) | per attribute per save, recursing per AsDetail row (`:673-721`, `:875-989`) | partly |
| `EntityMapper.cs:194`, `:944`, `:983`, `:1044` | `Activator.CreateInstance` for entities and AsDetail rows | per created object | no |
| `EntityMapper.cs:1217` | `MakeGenericType` in `BuildCollection` | per collection written | no |
| `SparkIdValues.cs:63-73` ✔ | `FromText`: the cached factory is `s => method.Invoke(null, [s])` | per id written | the `MethodInfo` is; the call is reflective |

### Actions-class hooks

The hooks are `public virtual` methods on `DefaultPersistentObjectActions<T>` (`DefaultPersistentObjectActions.cs:60-519`
✔), which implements `IPersistentObjectActions<T>` (`IPersistentObjectActions.cs:11` ✔). `ActionsResolver.Resolve<T>`
already returns that interface (`ActionsResolver.cs:43` ✔). The callers hold only a run-time `Type`, though, so they go
through `ResolveForType` (`ActionsResolver.cs:106-113` ✔). That method caches the closed `Resolve<T>` `MethodInfo` but
still `Invoke`s it. They then look the hook up by name and `Invoke` that too:

| Where | Hook | How often |
|---|---|---|
| `DatabaseAccess.cs:116` ✔ (+ `:167`, `:250`, `:515`, `:1172`, `:1214`), via `GetCachedActionMethod` (`:1227` ✔) | `OnLoadAsync`, save and delete hooks | per request |
| `RowSecurity.cs:566` ✔, `:716` | `GetProtectedAttributesAsync`, `IsAllowedAsync` | **per row** |
| `QueryExecutor.cs:534` ✔ | `GetMethod("OnQueryAsync")`, **uncached**, then `Invoke` | per query |
| `QueryExecutor.cs:653` ✔ | `typeof(Queryable).GetMethods().First(...)`, **uncached** | per typed-Id `RestrictToIds` |
| `QueryExecutor.cs:837`, `NewInvoker.cs:105,139`, `RefreshInvoker.cs:195`, `DeleteRowInvoker.cs:74`, `ReferenceResolver.cs:97`, `DisabledActionsEvaluator.cs:157`, `QueryExecutor.cs:1327`, `LiveAppStreamMethod.cs:57,71,77` | other hooks | per request |
| `ReflectedTypeExtensions.cs:215-220` ✔ | `GetCompletedTaskResult` reads `Task<T>.Result` through a cached getter | after every hook that returns a value |

### Elsewhere

| Where | What | How often |
|---|---|---|
| `PersistentObjectSavePath.cs:104,174,179` | `GetMethod`, `GetProperty("Result")`, uncached | per create/confirm |
| `LiveAppStreamSubscription.cs:209` | `GetProperty("Id").GetValue` | per row |
| `StoreSearchProvider.cs:158` | raw `PropertyInfo.GetValue` | per row (spec cached per type, `:42`) |
| `ProjectedOffsetRestorer.cs:76-94` | raw `GetValue` / `SetValue` | per projection row |
| `RelationalSparkSession.cs:1159,1166` and `:117,217,285` | raw accessors; `MakeGenericMethod` + `Invoke` | per owner per join; per call |
| `RavenIdQueryRewriter.cs:130` | `.Compile()` | per query |
| `QueryExecutor.cs:1948-1954,2497-2545`, `RowSecurity.cs:491` | sort/filter expression trees built per request; `MethodInfo` cached | per query |
| `HistoryInterceptor.cs:220-228`, `SyncAction.cs:119` | `GetValue` (+ `JsonSerializer.Serialize`) per property | per save |
| `MessageProcessor.cs:159,168,234,272,280` | `Type.GetType(string)`, Newtonsoft `DeserializeObject(json, type)`, `Invoke` | per message |
| `SparkPresentation.cs:56`, `EntityMapper.cs:1355` | System.Text.Json with `DefaultJsonTypeInfoResolver` + modifiers; no source-generated context in the repo | per response |
| `SparkTypeResolver.cs:47-67`, `ActionsResolver.cs:138-143,194`, `CustomActionResolver.cs:75-79` | AppDomain assembly scans; `SparkTypeResolver` also builds an interpolated cache key on every call | first use (cold start); the key on every call |

**Infrastructure:** no BenchmarkDotNet or other performance project exists. `docs/test-suite-performance-*.md` is about
how fast the *test suite* runs. No project sets `PublishAot`, `IsAotCompatible`, `IsTrimmable` or `PublishTrimmed`.

### What a generator works with, and against

- **Existing generators that already see the entities.** `PersistentObjectNamesGenerator` (app side) walks the public
  get/set properties of each `DefaultPersistentObjectActions<T>` entity, base types included, but emits only name
  constants. `SearchIndexGenerator` already reads the model JSON as `AdditionalFiles`. On the library side,
  `LibraryGenerators` add partial members to entities: `DocumentIdGenerator`, `ValueObjectKeyGenerator`, and others.
- **A registration pattern already exists.** `ValueObjectKeyGenerator.Producer.cs:99-111` ✔ emits a
  `[ModuleInitializer]` that calls `SparkValueObjects.Register(typeof(X), …, static o => …)`. That is how a generator in
  any assembly, add-on libraries included, hands typed code to the runtime.
- **The CLR type is chosen at run time,** from the model JSON's `ClrType` string or from `entity.GetType()`. Attribute
  names are strings from the model or the client. Generated code is therefore a lookup, keyed by `Type` and then by name.
- **Some types have no CLR type at all.** JSON-only virtual types go through `LoadVirtualObjectViaActionsAsync`
  (`DatabaseAccess.cs:108-110` ✔). Projection and composed rows are mapped without a definition (`EntityMapper.cs:303-314`).
- **Out of reach:** RavenDB's (Newtonsoft) and EF Core's own materialization.

---

## Requirements

- **R1** — A repeatable benchmark gives per-scenario numbers before any change (M0), and again after each step.
- **R2** — No generator ships without a measured gain over the post-M1 baseline that clears the threshold agreed in Q2.
  A spike that misses the threshold is deleted, and its numbers stay in this PRD.
- **R3** — The generated path gives byte-identical POs and identical entities to the reflective path. A parity test
  runs both over every app's entity types.
- **R4** — Generated code is registered from the assembly that declares it, through a `[ModuleInitializer]`
  (the `SparkValueObjects` pattern). Applications add nothing to opt in.
- **R5** — A type the generator did not see (an add-on type, a projection or composed row, a JSON-only virtual type)
  is still mapped, through the reflective path. This is coverage, not backward compatibility: the generator cannot see
  those types.
- **R6** — Framework behaviour stays in the libraries and generators. Apps only reference them, as today.

## Non-goals

- MintPlayer.Mapper (D1; the owner chose Spark's own generator in Q4).
- Replacing RavenDB's or EF Core's materialization.
- Native AOT and trimming, unless the owner says otherwise (Q3).
- The Angular client.

---

## Decisions

Every decision below was made by Claude on technical grounds on 2026-11-28, from the investigation, and is a proposal
until the owner confirms it. Later findings supersede a decision in place, and the superseded text stays visible.

### D1 — MintPlayer.Mapper: not used; Spark builds its own generator (Q4, decided by the owner)

> **Superseded (2026-11-28, same day).** The first version of this decision said "Mapper has no dictionary or
> property-bag target". That holds for master and for every released package, but not for the repository: the owner
> remembered a dictionary mechanism, and it exists on two unmerged branches. The corrected evidence follows.
> The original rejection ran: "Mapper only maps one CLR type to another. It emits `MapToX()` extension methods.
> It assumes any other property shape has a mapper of its own (`MapperGenerator.Producer.cs:392`, from the survey), and
> it has no cycle guard."

**What exists** in `C:\Repos\MintPlayer.Dotnet.Tools`, read 2026-11-28 after a fetch, with `origin/master` at the
newest Mapper commit `68ddf5d`:

| Where | State |
|---|---|
| `origin/master` | No dictionary support. The only `Dictionary` in the Mapper sources is the generator's own lookup table (`MapperGenerator.Producer.cs:39`), and `git log -S` finds no dictionary mapping in master's history. |
| `origin/dictionary-mapping` (`aec715f` "Allow mapping to/from Dictionary-types" + two "Temp commit"s, 2025-10-02, unmerged) | `[MapAsDictionary]` on a type with a `this[string]` indexer; the producer emits `output["X"] = input.X` and back. Work in progress. Reading the diff: the write side emits `output[Street]` without quotes, and a primitive property on the dictionary side falls into the complex-type branch, which emits `.MapToString()`. It branches from before the incremental rewrite (#183), so it conflicts with today's master. Its indexer holds *values*; Spark's holds attributes. |
| `origin/mapper-dictionary` (`66a7fb3` "Add MapAsDictionary", 2025-11-10, unmerged) | A design sketch of exactly this use case. `[GenerateMapper(typeof(PersistentObject))]` goes on `Person` and `Address`; the target is a `[MapAsDictionary] PersistentObject` whose indexer returns the *attribute*, the same shape as Spark's own `PersistentObject.this[string]` (`PersistentObject.cs:149` ✔). The intended calls are `personObj.MapToPerson()` and `person.MapToPersistentObject()`. Only the attribute and a `TypeToMap.MapAsDictionary` flag exist. The producer is untouched, so nothing is generated yet. |

**Decision (proposal, Claude, technical):** Spike B builds Spark's own generator rather than finishing
`[MapAsDictionary]`. Even finished, Mapper would leave Spark these gaps:

1. **Per-entity opt-in.** Every entity needs `[GenerateMapper(typeof(PersistentObject))]`, or one assembly attribute
   per entity. Spark's generator derives the set from the model JSON instead, so applications add nothing (R4).
2. **No run-time dispatch.** Mapper emits statically typed `MapToX()` extension methods, but `EntityMapper` holds an
   `object` and a run-time `Type`. Spark would still need a generated `Type` → delegate registry. A generator cannot
   see another generator's output in the same compilation, so that registry cannot simply call `MapToX()`.
3. **Mapper maps every property; Spark maps exactly the model's attributes.**
   - The attributes come from a PO scaffolded from the model: labels, rules, visibility and order (`ScaffoldFrom` /
     `FromDefinition`).
   - Dotted paths and projection-only attributes are skipped (`EntityMapper.cs:372-377` ✔).
   - Row security redacts afterwards.
4. **Spark's wire conversions** (enum → name, `Id<T>` → canonical string, id lists, `Color` → hex:
   `EntityMapper.cs:620-630` ✔, and the write side's `SetPropertyValue`) would all have to be re-expressed as
   `[MapperConversion]`s.
5. **AsDetail recursion with no cycle guard** in Mapper.
6. **Every change crosses a repository and a release.** Edits there go through an issue in `MintPlayer.Dotnet.Tools`
   (the other-repos rule), and Spark waits for a package.

**Alternative, the owner's call (Q4):** finish `[MapAsDictionary]` along the lines of the `mapper-dictionary` sketch.
Spark then emits only the `Type` → `MapToX` registry, and accepts gaps 1, 3 and 4 or closes them in Mapper.

### D2 — Measure first, and credit each generator only for its own gain

**Decision:** M0 builds the benchmark and records a baseline. M1 makes the plain fixes and records a second baseline.
Each generator spike is judged against that second baseline.
**Why:** the survey found the reflection mostly cached already. The largest remaining costs are probably the cache gaps
(`SparkIdValues.cs:37-46`, `ModelLoader.cs:273-277`, `EntityMapper.cs:1531`). Measured against the first baseline, a
generator would take credit for fixes that need no generator at all.
**Evidence:** none yet. That is the point of M0.
**Evidence, at M1 (2026-11-28):** the plain fixes took the query's allocations from 3,046.21 KB to 2,039.93 KB, and the
save's from 970.27 KB to 383.79 KB ([M1 baseline](#m1-baseline-measured-2026-11-28)). No generator was involved. After
them, the whole of Spikes A and B fits inside the requests' error intervals.

### D3 — The cache fixes land first, in the same pull request

**Decision:** M1 fixes the gaps in the *Measured starting point* tables that need no generator.
**Why:** the repository's one-PR rule covers fixes found along the way, and D2 needs them in before the spikes are
judged.

### D4 — Hook dispatch: design it twice (Spike A)

**Hypothesis, to be settled by Spike A:** a closed generic adapter beats a generated dispatcher. The adapter would be
`SparkActionsDispatcher<T> : ISparkActionsDispatcher`, built once per entity type with one `MakeGenericType` and cached,
and its non-generic methods would call `IPersistentObjectActions<T>` directly.
**Why the adapter is the favourite:** the typed interface and the typed resolve already exist (`IPersistentObjectActions.cs:11`,
`ActionsResolver.cs:43`). The adapter removes every `MethodInfo.Invoke`, the `GetCompletedTaskResult` read and the
`DoNotWrapExceptions` subtlety (`QueryExecutor.cs:529-533`), because a direct call does not wrap. It also covers add-on
assemblies without running a generator in each one.
**Alternative under test:** a generator that emits a typed dispatcher per actions class, next to
`ActionsRegistrationGenerator`.

**Verdict (2026-11-28): no-go by ceiling. Neither design is built.**
- **Evidence:** at M1, B3 puts a reflective hook call at 145 ns more than a direct one:
  (7,371.9 − 144.3) ns / 50.
  - An app that overrides both row hooks makes 100 such calls per 50-row page, 14.5 µs, which is 2.4 % of the query's
    ±613.5 µs.
  - B5's fixture overrides no row hook, so it makes about one such call per request.
  - Q2 needs the request moved by more than its error interval, and removing the whole cost cannot do that.
- The adapter is still worth having for what it deletes: about 20 `Invoke` call sites, `GetCompletedTaskResult` and
  the `DoNotWrapExceptions` subtlety. That is a refactor for its own sake, and is not built under #701.

### D5 — Where an accessor generator runs (Spike B)

**Hypothesis, to be settled by Spike B:** the generator runs app-side. It reads the model JSON (as `SearchIndexGenerator`
does), resolves each `ClrType` and each AsDetail type to a symbol, and emits external static accessors for exactly the
mapped attributes. A `[ModuleInitializer]` registers them.
**Why:** the model JSON is the exact list of mapped attributes, and external accessors need no `partial` because the
mapped properties are public.
**Alternative under test:** a library-side generator that adds partial members to entities. It sees the declarations
but not the model, and partial members cannot reach types in other compilations (`ValueObjectKeyGenerator.cs:16-21`).
**Open in the spike:** model layers contributed by add-on libraries (`LibraryLayersGenerator`), which an app-side
generator may not see. Those fall back to R5.

**Verdict (2026-11-28): no-go by ceiling. Neither design is built, so Q4's choice of Spark's own generator is not
exercised.**
- **Evidence:** at M1, each request's whole mapping stays inside that request's error interval.
  - B1, a whole page's entity → PO mapping, is 260.7 µs, against the query's ±613.5 µs.
  - A load maps one object, about 5.2 µs, against ±12.9 µs.
  - A save's PO → entity (B2) is 10.3 µs, against ±20.5 µs.
- An accessor generator replaces only a part of those numbers. B8 puts a cached accessor lookup at about 25 ns, so
  16 properties × 50 rows is about 20 µs a page.

### D6 — Source-generated System.Text.Json (Spike C): no-go by ceiling; a plain fix instead

**Decision (2026-11-28):** no `JsonSerializerContext`. Plan item 15 makes Spark's attribute converter resolve its
names and nested metadata once per options instance instead (F10).
**Evidence:**
- A context reaches the envelope: the System.Text.Json-written part of the page. With every value null, the whole
  envelope takes 124–130 µs. That stays inside the query's ±613.5 µs even if all of it went.
- The values were three quarters of the page's time. They are `object?`, or attributes written by Spark's own
  converter, and a context does not reach either.
- The converter was the cost: 3.2 µs per KB, against 1.5 µs per KB for the envelope. Fixing it took B4's single object
  from 33.9 µs to 18.6 µs, and the load request's median from 266.7 µs to about 242 µs.

**Re-examined and confirmed (2026-12-07):** the owner reopened this decision in full, and a real context was built and
measured ([`stj_source_generation_PRD.md`](stj_source_generation_PRD.md), D7). D6 stands:
- the context made reading a save's body 47 % slower, because its metadata builds the wire DTOs' `required`/`init`
  members through a constructor-argument path;
- it saved at most 18 % on writing a page, and 5 % on writing one object, both below Q2's 20 %;
- it did not shorten the cold start;
- with `required` dropped from those DTOs, the context read as fast as reflection and wrote a page 3 % faster: a tie,
  not a gain (its D7, "Follow-up").

### D7 — Cold start (Spike D): no generated type maps or accessors; the scans read only Spark's assemblies

**Decision (2026-11-28):** no generator for the cold start. Plan item 16 restricts the three type scans to the
assemblies built on Spark (F11). ReadyToRun is a deployment option every app already has; the production apps now
use it (Q5).
**Evidence:**
- About 60 % of every cold phase is the JIT compiling ordinary methods. Spark's own code is about 220 ms of that, in a
  trace. Generated code is compiled the same way, so a generator does not shrink it.
- The scans were the cost a generator was meant to remove. Filtering their assemblies removed it without one: host start
  707 → 556 ms (−21 %, round 2's ranges apart), first query 318 → 273 ms (−14 %).
- After item 16, generated type maps could save at most about 19 ms, and generated accessors at most 4.7 ms. Both are
  traced times, far inside B6's spread.
- ReadyToRun took host start from 692 to 535 ms and the first query from 308 to 240 ms, with no code change.

### D8 — Messaging (Spike E): no-go by ceiling

**Decision (2026-11-28):** no generated message dispatcher, and no plain fix of the same steps either.
**Evidence (F12):**
- B7 puts the processor's reflective steps at 3.1 µs per message, against 0.35 µs for a typed dispatcher.
- A message takes 1,037.1 ± 18.6 µs on the in-memory store, so removing all 3.1 µs stays inside its error interval. That
  ceiling holds for any fix of those steps, generated or not: caching `Type.GetType` by name, for one.

---

## Open questions for the owner

Q1–Q3 were answered on 2026-11-28: the owner accepted all three proposals as written. They are decisions now.

- **Q1 — Where does the benchmark project live, and does CI run it?** ✅ **Decided (owner, 2026-11-28):**
  `benchmarks/MintPlayer.Spark.Benchmarks`, not named `*.Tests`, so the catch-all "Other suites" job never picks it up.
  It runs locally on demand, and its numbers are recorded here. Shared CI runners are too noisy for it, and CI runs
  cost money.
- **Q2 — The go/no-go threshold.** ✅ **Decided (owner, 2026-11-28):** a generator ships when it cuts its
  micro-benchmark by ≥ 20 % *and* moves the whole-request benchmark by more than its error interval. A gain the request
  never feels is complexity without benefit.
- **Q3 — Is Native AOT or trimming a goal?** ✅ **Decided (owner, 2026-11-28): no.** The RavenDB client (Newtonsoft) and
  the expression-tree query pipeline make it a separate project.
- **Q4 — Spark's own accessor generator, or finish MintPlayer.Mapper's `[MapAsDictionary]`?** ✅ **Decided (owner,
  2026-11-28): Spark's own generator.** D1's proposal stands, so Spike B builds the app-side generator (D5); no issue is
  filed in `MintPlayer.Dotnet.Tools`. The question as it was put: Spark's own generator, for the six gaps in D1. The
  `mapper-dictionary` sketch targets exactly this case, though, so it is the owner's call. Choosing Mapper would have
  meant:
  - an issue in `MintPlayer.Dotnet.Tools`;
  - Spike B waits for that release;
  - Spike B shrinks to the `Type` → `MapToX` registry plus the parity test.
- **Q5 — Should the production apps publish with ReadyToRun?** ✅ **Yes (owner, 2026-11-28).** The CodeCoverage,
  SeoTester and MintPlayer Dockerfiles now restore and publish with `-a "$TARGETARCH" -p:PublishReadyToRun=true`,
  still framework-dependent (`--self-contained false`):
  - `TARGETARCH` is the image's architecture, which BuildKit sets: `amd64` on the deploy workflows' runners. The
    official .NET Dockerfile samples use the same option. The SDK maps `amd64` to `x64`: a throwaway web app restored
    and published with `--os linux -a amd64` got the `linux-x64` runtime target, and its ReadyToRun `app.dll` was
    6,656 bytes against the IL build's 4,608.
  - The restore names the same runtime and ReadyToRun, so its cached layer holds the runtime and crossgen packs.
  - With the runtime named, packages copy only that runtime's native files. SeoTester's Playwright driver is
    unchanged: on a Linux x64 build it already copied only `node/linux-x64` (`Microsoft.Playwright.targets`).
  - The image-check workflows build all three images on the pull request. The images grow and build more slowly; the
    deploy pays that, not the start.

  *The question as raised, kept for the record:* ⏳ Open (raised 2026-11-28, D7). CodeCoverage,
  SeoTester and MintPlayer publish IL (`dotnet publish … /p:UseAppHost=false` in their Dockerfiles). Adding
  `-r linux-x64 -p:PublishReadyToRun=true` cut B6's host start by 23 % and its first query by 22 % (F11). The cost: a
  bigger image, a slower image build, and a publish tied to one runtime identifier. Code that ReadyToRun cannot
  precompile is still JIT-compiled, so behaviour does not change. This pull request does not touch the Dockerfiles: they
  are production deployments, so that is the owner's call. It would be a one-line change per Dockerfile.
