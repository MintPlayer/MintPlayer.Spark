# PRD — Source-generated System.Text.Json and request-path allocations

Issue: none yet (Q6). Branch: `perf/stj-source-generation`. Companion plan:
[`stj_source_generation_plan.md`](stj_source_generation_plan.md). **One pull request** for all of it.

**Status (2026-12-07):** investigation done; nothing measured yet. It reopens #701's D6 in full
([`reflection_source_generators_PRD.md`](reflection_source_generators_PRD.md), D6), at the owner's request (D1).
- The owner corrected F5: the wire payload is a closed set of framework types (D4).
- Q5 is decided as a single benchmark pass (D5), so M0 can start.
- Q2 is withdrawn. Q1, Q3, Q4 and Q6 are open; none of them blocks M0.

> *Superseded status, kept for the record:* "investigation done; nothing measured yet. […] The questions Q1–Q6 are
> open. The plan's M0, the measurement harness, can start once Q5 (local benchmark time) is answered."

---

## Intent

The owner, 2026-12-07: "improve the performance of spark-applications by using System.Text.Json and its
source-generator capabilities to speed up serialization and deserialization. Since the SparkMiddleware and endpoints
always accept the same kind of objects, no matter what application is being written, this should improve the
performance of any application significantly."

**Widened twice (owner, 2026-12-07):**
- "Any form of optimization and reduction of heap allocations is welcome"
- "Even using Span<> if possible can be considered"

So a hot spot or allocation the benchmarks expose is in scope even when it has nothing to do with System.Text.Json.
The same rule applies to all of it: measured before and after, recorded here with its numbers, and shipped only past
the gate (Q1).

**The investigation's short answer: the premise holds for the whole wire graph, but #701 already took much of what a
context would save. So it is worth measuring again, starting with what #701 never measured.**
- **The premise holds.** Every object on the wire is a framework type: the envelope DTOs, the two attribute classes,
  and a closed set of scalar types inside `Value` (F5, corrected by the owner, D4).
- **What a context can save is smaller than the premise suggests.**
  - After warm-up, reflection-mode metadata is cached.
  - The attributes, the bulk of a payload, are written by Spark's hand-written converter, which #701 item 15 already
    made fast.
- **#701 measured only one direction (writing) and only steady state.** Deserialization, the first request and the
  allocations of the read and save paths were never measured. Those are the gaps this PRD measures first.

> *Superseded (2026-12-07, wrong; see D4):* "It does not hold for the **payload**. An attribute's `Value` holds the
> app's own CLR values, and #701 measured those as about three quarters of a page's serialization time (Spike C, F10)."

---

## What #701 decided, and what it left open

### D6 as it stands (#701, 2026-11-28)

"No `JsonSerializerContext`." The evidence (`reflection_source_generators_PRD.md`:732-742, Spike C :290-330):
- A context reaches the envelope. With every value null, a page's envelope took 124–130 µs, inside the query's
  ±613.5 µs error interval.
- The values were three quarters of a page's serialization time. They are `object?`, or attributes written by Spark's
  own converter, and "a context does not reach either".
  - The first half does not hold: `Value`'s types are a closed set of framework types a context can list (F5, D4).
  - The second half stands: the attribute is written by Spark's hand-written converter.
- The converter was the cost. Item 15 fixed it without a generator: B4 single object 33.9 → 18.6 µs (−45 %), page
  545.3 → 403.2 µs (−26 %).

D6 stays in force until a spike here overturns it with numbers. If one does, D6 is marked superseded in its own PRD, with
a pointer to the new decision here.

### What D6 did not measure (findings of this investigation, 2026-12-07)

- **F1 — No benchmark deserializes a request body.**
  - B4 (`SerializationBenchmarks.cs`) only writes.
  - Reading is mixed into B5 `SavePo` (`WholeRequestBenchmarks.cs`:71-78) together with the client's work and the
    save itself: 964.4 µs median, 383.69 KB allocated (#701 PRD :474).
- **F2 — The read path parses every attribute twice.** Per attribute, `PersistentObjectAttributeJsonConverter.Read`:
  - buffers it into a pooled `JsonDocument` (`PersistentObjectAttributeJsonConverter.cs`:48);
  - scans it for `dataType` (:54-61), then binds each field from the element;
  - clones `Value` into a new document of its own (:382-389), so that the pooled one can be returned.
  - An AsDetail attribute deserializes the buffered element a second time (:78).
- **F3 — The save path round-trips JSON in `EntityMapper`.**
  - A collection value is serialized to a `JsonElement` and deserialized again into the target type
    (`EntityMapper.cs`:1563).
  - A posted value is serialized to an element with `JsonSerializerOptions.Web` (:1437).
  - A translated string arriving as text is parsed with `JsonDocument.Parse` and cloned (:1330-1331).
  - Complex values deserialize through `ComplexValueOptions`, a reflection resolver with a modifier (:1386-1392,
    used at :1510, :1534).
- **F4 — The cold start's System.Text.Json share is unknown.**
  - B6 records 289 ms for the first query, 213 ms of it JIT (#701 PRD :497).
  - The trace report folds System.Text.Json into a two-segment `System.Text` owner (`TraceProfile.cs`:148-160).
  - It charges CPU samples only to Spark frames (:264-266).
  - So the metadata System.Text.Json builds by reflection on first use (contracts, emitted accessors) has no number.
- **F5 — The payload is a closed set of framework types, so a framework context can reach all of it.**
  - **Corrected by the owner (2026-12-07):** "It's supposed to be always one of these types: PersistentObjectAttribute,
    PersistentObjectAttributeWithReference, PersistentObjectAttributeAsDetail (which in turn just contains its own
    nested dictionary-like structure)". The code confirms it.
  - **The attribute objects** are `PersistentObjectAttribute` or `PersistentObjectAttributeAsDetail`
    (`PersistentObject.cs`:255, :446).
    - Spark has no separate reference class. A reference is a `PersistentObjectAttribute` with
      `DataType == "Reference"` and a `Query` (`EntityMapper.cs`:606-608).
    - Its `Value` is the id as a string (:629-632).
  - **An AsDetail attribute carries nested `PersistentObject`s, never the entity** (`EntityMapper.cs`:387-391,
    `PopulateAsDetail` :432). The app's own classes reach the wire only that way. The fixture's address is one of them.
  - **Every other attribute's `Value`** is the property's value after `ConvertValueForWire` (:619-638). Enums, ids and
    colours become strings or `List<string>`, and the rest passes through.
  - **The models put only scalar data types there.** Counted over every app's and the benchmark's `App_Data/Model`
    (2026-12-07):

    | Data type | Attributes |
    |---|---:|
    | string | 401 |
    | number | 112 |
    | datetime | 90 |
    | boolean | 67 |
    | Reference | 61 |
    | decimal | 49 |
    | AsDetail | 33 |
    | color | 10 |
    | date | 9 |
    | MultiLineString | 7 |
    | Image | 3 |
    | BinaryFile | 2 |
    | TranslatedString | 1 |

  - **So `Value` holds framework or BCL types a framework context can list:**
    - primitives and `decimal`;
    - `DateTimeOffset`, `DateTime` and `DateOnly`;
    - strings and `List<string>`;
    - `TranslatedString`;
    - the file types (`SparkFile`, `SparkImageVariant`).
  - **How a context would serve `Value`.**
    - `Value` is written through `NestedField<object?>`, whose `JsonTypeInfo<object>` comes from
      `options.GetTypeInfo(typeof(object))` (`PersistentObjectAttributeJsonConverter.cs`:285-295).
    - System.Text.Json's `object` converter then resolves the value's run-time type through the same options'
      resolver, so a context in that chain is consulted for every type it lists.
    - This is my reading of the serializer, not a measurement; S1 verifies it.
  - **The reflection resolver stays behind the context, for two things:**
    - a property bound to a non-AsDetail attribute whose type is an app class. That is a model mistake, but it
      serializes today and must keep doing so;
    - the ~30 anonymous `Results.Json(new { error … })` bodies (F8), which no context can list.
  - **The gain on the values is still small.** The primitives' converters use no reflection, and the attribute itself
    is written by Spark's hand-written converter.

> *Superseded (2026-12-07, wrong; see D4):* "**F5 — "A context does not reach the values" is literally true only for
> app-defined types.** […] app-defined complex types (the fixture's `Address`). A framework context can list all but
> the last group. The last needs per-app metadata (S5)." The fixture's address is an AsDetail attribute, so it travels
> as a nested `PersistentObject`.
- **F6 — The other nested fields can come from a context.** `TranslatedString`, `Breadcrumbs`, `Rules`,
  `RendererOptions`, `Options` and `ShowedOn` are resolved through `options.GetTypeInfo` once per options instance
  (:231-237). Those are closed framework types.
- **F7 — A context can be installed without touching Spark's presentation net.**
  - `SparkPresentation.Install` wraps whatever resolver is already set:
    `(options.TypeInfoResolver ?? new DefaultJsonTypeInfoResolver()).WithAddedModifier(Modify)`
    (`Services/SparkPresentation.cs`:55-56).
  - So a context placed first in the chain keeps all four modifiers:
    - the `PersistentObject` presentation check and file-URL signing (:60-69);
    - `QueryResultItemValue` cell signing (:70-76);
    - the computed `url` property of files (`SparkFileUrls.cs`:128-132);
    - the computed `anchor` property of groups and tabs (`SparkSectionIds.cs`:153-156).
  - Whether a modifier's callbacks disable the source generator's fast path is not known. S1 checks it.
- **F8 — Where the request path reads and writes JSON.**
  - **Reads:** the 17 body endpoints are `IPostEndpoint<T>`/`IPutEndpoint<T>` from MintPlayer.AspNetCore.Endpoints
    11.4.1. Their `BindRequestAsync` uses MVC's input formatters when MVC is present (`spark.AddControllers()`,
    `SparkControllersExtensions.cs`:54), and `ReadFromJsonAsync` with the HTTP JSON options otherwise.
    - MVC's `JsonOptions` are not the HTTP JSON options, and Spark does not configure them.
    - A resolver installed only on the HTTP options would therefore miss the controller-hosting apps' request bodies.
    - M0 verifies this: it comes from an agent's reading of the package, not yet from a test.
  - **Writes:**
    - `Results.Json(x)` with the HTTP options: `ClientResult.cs`:14, `Endpoints/PersistentObject/Get.cs`:54,
      `Queries/Execute.cs`:43;
    - about 30 anonymous `Results.Json(new { error … })` bodies;
    - `Queries/Get.cs`:65-68, through `SerializeToNode`, which builds a `JsonNode` tree before writing;
    - Live: `LiveSubscription.cs`:214 and `LiveConnection.cs`:486 write, `LiveConnection.cs`:245/270 read.
- **F9 — Custom converters: none blocks a context.**
  - The attribute converter factory, `TranslatedString` (object or key), `SparkSubQuery` (string or object) and
    `ObjectTypeIdJsonConverter` (lenient Guid) are ordinary converters, usable from generated metadata.
  - `IdJsonConverterFactory` (`Id.cs`:138) calls `MakeGenericType`. That is not trimming-safe, but #701 Q3 put AOT and
    trimming out of scope.
  - Five enums use the non-generic `JsonStringEnumConverter`. The generator warns on those; `JsonStringEnumConverter<T>`
    is the drop-in.
- **F10 — There is no precedent for generated JSON metadata in the repository.**
  - A search of `libs`, `apps` and `tests` finds no `[JsonSerializable]`, `JsonSerializerContext` or
    `JsonMetadataServices`.
  - The only explicit resolvers are `DefaultJsonTypeInfoResolver` at `EntityMapper.cs`:1389,
    `SparkPresentation.cs`:56 and `WebhookJson.cs`:29.
  - Spark's own Roslyn generators see the app's entity types and its `App_Data` model files
    (`GenerateIndexGenerator.cs`:134, `SecurityConfigurationAnalyzer.cs`:131).
  - The System.Text.Json generator does not read `[JsonSerializable]` attributes emitted by another generator. That
    would matter only for per-app metadata, which D4 makes unnecessary: the framework context is ordinary source in a
    Spark library.
- **F11 — The wire shape is pinned for the attribute and nothing else.**
  - `PersistentObjectAttributeJsonConverterTests.Writes_every_field_exactly_as_before` (:105) pins the converter's whole
    output under camelCase and under no policy: property order, the nulls written, and the fields omitted when unset.
  - Two allocation tests sit in the same file (:113, :126).
  - No test pins a whole page or `PersistentObject` byte for byte.
- **F12 — Off the request path, all of it closed types.**
  - Startup: the model (`ModelLoader.cs`:110), program units (`ProgramUnitsLoader.cs`:73).
  - Elsewhere: `QueryExecutor.cs`:2518, `RetryAccessor.cs`:106, `SparkPropertyDiff.cs`:36, messaging's lease
    (`MessagingLease.cs`:190/196).
  - The C# client (`SparkClient.cs`:43, `SparkClientOperations.cs`:25) runs on `JsonSerializerDefaults.Web` by
    reflection. A context in `MintPlayer.Spark.Abstractions` could serve the client and the server alike.
  - Newtonsoft appears only in storage (the RavenDB client and `SparkDocumentJson`), outside this PRD.

### What the platform offers (2026-12-07)

- **Metadata mode** replaces the reflection that builds each type's contract at first use. Its gain is mostly the first
  call. After warm-up, reflection-mode metadata is cached, so steady state differs little (Microsoft's
  [reflection versus source generation](https://learn.microsoft.com/dotnet/standard/serialization/system-text-json/reflection-vs-source-generation)).
- **Serialization-optimization (fast-path) mode** writes through `Utf8JsonWriter` directly, and is the steady-state
  gain ([source generation modes](https://learn.microsoft.com/dotnet/standard/serialization/system-text-json/source-generation-modes)).
  - It applies to serialization only; reading has no fast path.
  - It needs options compatible with the context's `JsonSourceGenerationOptions`.
  - Types with custom converters fall back to the metadata path.
- **.NET 11** adds the `PascalCase` naming policy, a per-member naming attribute and union types
  ([what's new in .NET 11 libraries](https://learn.microsoft.com/dotnet/core/whats-new/dotnet-11/libraries)). Nothing
  found changes the generator's performance story. No published .NET 11 numbers were found, so this PRD's numbers come
  from its own benchmarks.

---

## Measurement

### The harness exists: #701's benchmark project

`benchmarks/MintPlayer.Spark.Benchmarks` (BenchmarkDotNet 0.15.8, InProcess toolchain) is the harness, under #701's
decisions, which stay in force:
- **#701 Q1 (owner, 2026-11-28):** it runs locally on demand, never in CI. Shared runners are too noisy, and CI
  runs cost money. No workflow runs it, though `nx affected --target=build` compiles it.
- **#701 Q2 (owner, 2026-11-28):** a change ships when it cuts its micro-benchmark by ≥ 20 % *and* moves the
  whole-request benchmark by more than its error interval. Q1 below asks whether that gate also governs pure
  allocation cuts.
- **Machine rules** (#701 plan, "How the work runs"):
  - every run is filtered to one scenario, with `--job short` for micro-benchmarks;
  - ask before any run expected to take more than a few minutes;
  - no stress or load runs, and no CPU burners;
  - never start a local CodeCoverage host for a measurement.

What it already measures (`README.md`:12-21):

| Id | Benchmark | Final #701 (M7) | Allocated |
|---|---|---:|---:|
| B4 | `Serialize_Page50` (the query endpoint's `QueryResult`) | 514.4 ± 123.3 µs | 21.73 KB |
| B4 | `Serialize_SinglePo` | 20.8 ± 25.4 µs | 1.49 KB |
| B5 | `QueryPage50`, median | 4,802.2 µs (min 4,034, max 9,160) | 2,039.99 KB |
| B5 | `LoadPo`, median | 263.5 µs (±36.0) | 147.03 KB |
| B5 | `SavePo`, median | 964.4 µs (±21.6) | 383.69 KB |
| B6 | first query, median of 10 processes | 289 ms (264–379), JIT 213 ms | — |
| B6 | host start | 602 ms (543–668), JIT 393 ms | — |

Source: `reflection_source_generators_PRD.md`:456-498, commit `de88a10c0`. These numbers are context, not the
baseline: M0 re-measures at this branch's HEAD, in one session.

Writing is already light: B4 allocates 21.73 KB for a whole page. The request's allocations are elsewhere, in the
query's 2 MB and the save's 384 KB. Finding where is M0's job.

### What M0 adds (plan M0)

1. **B9, reading.** It deserializes the save's body with the host's options:
   - `Deserialize_SavePo`: the loaded order, serialized to UTF-8 once in `GlobalSetup`, read back as a
     `PersistentObject` (the server's `PersistentObjectRequest` is internal, F8);
   - `Deserialize_AsDetailPo`: the same with an AsDetail attribute, which F2 parses twice.
2. **B2b, the wire save.** It runs `PoToEntity` on a PO read from JSON, so the `JsonElement` conversions of F3 run.
   B2 starts from CLR values and skips them.
3. **Reflection and the context, side by side in one process.**
   - B4 and B9 take a `[Params]` over two options instances: the host's as they are (the `Baseline`), and the
     candidate (S1's context, S2's converter).
   - A same-session A/B removes the machine drift #701 had to caveat between its milestone runs
     (`reflection_source_generators_PRD.md`:447-450).
   - The whole-request gate still compares two builds, alternated in one session, as #701 item 16 did (:389-399).
4. **System.Text.Json in the cold start.**
   - The trace report gets its own `System.Text.Json` owner for JIT and dynamic methods. Today it folds into
     `System.Text`.
   - B6 gets a phase "first serialize", timed around the first `Serialize` of a `QueryResult` and the first
     `Deserialize` of a `PersistentObject`.
5. **Where a request allocates.** `--alloc-profile` (`AllocationProfile.cs`) runs over load, save and query, and lists
   the top allocating types and call sites per request. Those are M2's candidates.

### Guards (tests)

- **Byte-for-byte wire output.** A new characterization test serializes a whole query page and a `PersistentObject`
  (with an AsDetail attribute, a file and a translated string) through the host's options, before and after. The
  output must not change by one byte, unless Q3 allows it.
  - It is written before any change, from the code as it is, as item 15's was. It is not a red test.
  - It extends F11's pin from the attribute to the whole graph.
- **Round trip.** Deserializing that output gives back an equal object, for B9's payloads.
- Tests run once, at the end (repository rule 6). In between: build, and the single test classes TDD needs.

---

## Candidate techniques

Each is a spike or a plain fix in the plan. None ships unless it passes the gate.

| # | Technique | Reaches | Expected gain (unmeasured) |
|---|---|---|---|
| T1 | A framework `JsonSerializerContext` (`SparkJsonContext`), metadata mode, first in the resolver chain | The whole wire graph: envelope, nested fields (F6), every `Value` type (F5) | First request (F4); steady state small |
| T1f | T1 in serialization-optimization (fast-path) mode | Writing types without a custom converter | Steady-state writes, if the modifiers allow it (F7) |
| T2 | Read the attribute without `JsonDocument`: a reader copy to peek at `dataType`, bind from the reader, `JsonElement.ParseValue` for `Value` | Every request with a body (F2) | Fewer allocations per attribute, one parse instead of two |
| T3 | No JSON round-trips in the save mapping: deserialize from the incoming element, never re-serialize it | Save (F3) | Allocations and time on B2b and B5 save |
| T4 | `Span<T>`-based fixes where M0's allocation profile points: `stackalloc` + `TryFormat`, `ArrayPool<T>`, `string.Create`, UTF-8 writes through `Utf8JsonWriter`, `SearchValues<T>`, no LINQ in per-row loops | Wherever M0 finds allocations | Allocations, per site |
| T5 | Write `Queries/Get.cs` without building a `JsonNode` tree | Query-definition responses (F8) | Allocations on that endpoint |
| T6 | *Withdrawn (2026-12-07, D4).* Per-app metadata for app-defined value types. No app type reaches `Value` (F5) | — | — |
| T7 | Stop writing null cell fields (`objectId`, `breadcrumb`, `breadcrumbs`, `typeHints`). About 50 KB of a page, estimated, not measured (#701 :329-331) | Query responses | Bytes on the wire, and their write time. Changes the wire contract (Q3) |

---

## Decisions

### D1 — Reopen #701's D6 in full, not only its gaps

**Decision (owner, 2026-12-07):** "Full re-investigation". Asked whether the new PRD should cover only the gaps D6 left
(F1, F4, other JSON paths), re-investigate D6 in full, or drop the idea, the owner chose the full re-investigation.
**Consequence:** S1 builds a real context and measures it against D6's ceiling argument. It does not take D6's ceiling as
given. D6 is marked superseded only if S1's numbers say so.
**Rejected:**
- the narrow PRD, D6's gaps only (the owner's choice);
- dropping it with D6 standing (the owner's choice).

### D2 — Scope: any optimization and any reduction of heap allocations, `Span<T>` included

**Decision (owner, 2026-12-07):** "Any form of optimization and reduction of heap allocations is welcome", and "Even
using Span<> if possible can be considered". T2–T5 come from this.

### D3 — Reuse #701's harness, and A/B in one process (proposed, Claude technical, 2026-12-07)

**Proposal:**
- the benchmarks join `benchmarks/MintPlayer.Spark.Benchmarks` (B9, B2b, and the A/B parameters);
- they run under #701 Q1 and the machine rules;
- each candidate is compared with the current code in the same process through two options instances.

**Why:** the project, its fixture (`BmHost`, `BmData`, `BmModel`) and its owner decisions already exist. #701's
cross-commit numbers carried machine drift: `process_to_main` was 103, 64 and 71 ms at M0, M1 and M7 (:447-448).
**Rejected:**
- a new benchmark project, which would duplicate the fixture;
- CI runs, which #701 Q1 rules out;
- separate commits for each micro-benchmark A/B, which carry that drift.

### D4 — The wire payload is a closed set of framework types

**Decision (owner's correction, 2026-12-07):** an attribute is a `PersistentObjectAttribute` or its AsDetail subclass,
and an AsDetail attribute "just contains its own nested dictionary-like structure". No entity or app class travels as a
`Value`.
**Evidence:**
- `EntityMapper.cs`:387-394: AsDetail populates nested `PersistentObject`s, and everything else goes through
  `ConvertValueForWire`.
- The data-type count over every model (F5): scalar types, files and `TranslatedString` only.
**Consequences:**
- one framework context covers every app;
- T6, S5 and Q2 are withdrawn;
- the reflection resolver stays behind the context only for the two leftovers F5 names.

### D5 — The benchmarks run once, for this pull request

**Decision (owner, 2026-12-07):** Q5 is accepted as a single pass: "If we only need to do that one single time, I'll
accept it. Not acceptable if we have to run it daily".
**Consequences:**
- the runs are M0's baseline, each spike's own A/B and the final numbers;
- nothing recurring, no scheduled job, and the harness stays out of CI (#701 Q1);
- a spike that needs reruns beyond the plan's list asks first.

---

## Open questions for the owner

- **Q1 — The gate for allocation cuts.** #701's Q2 gate is ≥ 20 % on the micro-benchmark *and* a whole-request move
  beyond its error interval. Time is noisy, but allocations are exact: BenchmarkDotNet's `MemoryDiagnoser` gives the
  same bytes on every run.
  - **Proposal:** a change that only cuts allocations ships when it lowers its whole request's allocated bytes by ≥ 5 %.
  - Time changes keep #701's gate.
  - Your "any reduction of heap allocations is welcome" may mean no threshold at all; please say which.
- **Q2 — Withdrawn (2026-12-07, D4).** It asked how app-defined value types would get their metadata. No app type
  reaches `Value` (F5), so a framework context covers every app with no line in the app.
  > *Superseded text, kept for the record:* "**Q2 — App-defined value types (only if S5 runs).** An app's own complex
  > types (`Address`) need metadata the framework cannot generate (F10). Options: (a) the app writes a
  > `JsonSerializerContext` […]; (b) a `build/` target […]; (c) Spark's generator emits `JsonMetadataServices` code
  > itself."
- **Q3 — May the response's shape change?** Omitting null fields (T7) saves an estimated ~50 KB per page. It changes the
  wire contract: absent instead of `null`, so ng-spark would change in the same pull request. Every other technique
  here keeps the bytes identical.
  - **Proposal:** measure T7's bytes and write time in M0, and ask again with the numbers.
- **Q4 — MVC's JSON options (F8).** If M0 confirms that controller-hosting apps bind bodies through MVC's `JsonOptions`,
  which Spark does not configure, Spark should configure them identically, so that a context or converter change reaches
  every app. That is a fix found along the way, so it lands in this pull request. **Proposal:** yes.
- **Q5 — Local benchmark time.** ✅ **Decided (owner, 2026-12-07):** "If we only need to do that one single time, I'll
  accept it. Not acceptable if we have to run it daily". It is a single pass, within this pull request (D5). The
  question as it was put:
  - M0 needs about 6 filtered runs:
    - B4 and B9 with both options instances (`--job short`, about 1–2 min each);
    - B2b;
    - B5 load, save and query (20 iterations, about 5 min);
    - B6 (10 processes, about 1 min);
    - one allocation profile.
  - Each spike repeats its own micro-benchmark and one whole-request run.
  - In total, roughly 30–45 minutes of local runs across the work, each run asked for first if it exceeds a few minutes.
  - Acceptable?
- **Q6 — A tracking issue.** The PRDs here are filed against an issue. Shall I open one ("System.Text.Json source
  generation and request-path allocations"), or does this run without one?
