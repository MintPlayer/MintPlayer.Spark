# PRD — Source-generated System.Text.Json and request-path allocations

Issue: #796 (Q6). Branch: `perf/stj-source-generation`. Pull request: #795. Companion plan:
[`stj_source_generation_plan.md`](stj_source_generation_plan.md). **One pull request** for all of it.

**Status (2026-12-07):** measured and implemented. All milestones (M0–M4) are done, in one pull request.
- **S1, the source-generated context: no-go (D7).**
  - It made reading a save's body 47 % slower and writing at most 18 % faster.
  - It did not shorten the cold start.
  - #701's D6 is re-examined and confirmed, with numbers.
- **S2, reading attributes from the reader: shipped (D9).**
  - A save's body reads 34 % faster with 51 % fewer allocations.
  - The whole save allocates 15.5 % less (7.7 % on the server alone).
- **T7, null cell fields left out: shipped (D11, the owner's Q3).** A 50-row page is 20.8 % smaller (218,014 →
  172,564 bytes).
- **Withdrawn or not pursued:** S3/T3 (D8), T4 and T5 (D10).
- **The owner's follow-up on S1:** `required` alone caused its read regression. Without it, the context ties with
  reflection, so D7 stands (D7, "Follow-up").
- **Questions:** Q1, Q3, Q5, Q6 and Q7 decided (the tracking issue is #796; `required` stays). Q2 and Q4 withdrawn.
  None is open.

> *Superseded status, kept for the record:* "investigation done; nothing measured yet. It reopens #701's D6 in full […]
> Q5 is decided as a single benchmark pass (D5), so M0 can start. Q2 is withdrawn. Q1, Q3, Q4 and Q6 are open; none of
> them blocks M0."
>
> *Earlier:* "investigation done; nothing measured yet. […] The questions Q1–Q6 are open. The plan's M0, the
> measurement harness, can start once Q5 (local benchmark time) is answered."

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
  - **Corrected (2026-12-07, M0): the three round-trips are not on the wire path.**
    - :1563 runs for an enumerable that is not a `JsonElement`.
    - :1437 runs for a posted file value that is not a `JsonElement`.
    - :1330 runs for a translated string that arrives as text.
    - All three are values built in process. A request body delivers `JsonElement`s, which take the
      `je.Deserialize(…, ComplexValueOptions)` branch (:1510, :1534) or the scalar extraction.
    - B2b measures that wire path: **12.3 µs and 3.03 KB** for the whole order, against B2's 12.8 µs and 2.31 KB from
      CLR values. Nothing there clears the gate, so T3 is withdrawn (D8).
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
    - ~~M0 verifies this: it comes from an agent's reading of the package, not yet from a test.~~ **Verified
      (2026-12-07, M0)** from the package's own documentation (`MintPlayer.AspNetCore.Endpoints.xml`, 11.4.1,
      `BodyEndpoint<T>.BindRequestAsync`): "Reads the request body using MVC input formatters for content negotiation.
      If MVC is not configured, falls back to JSON deserialization." It also makes the body re-readable before the
      formatters run.
    - **Apps on MVC (they call `AddControllers`):** CodeCoverage, DemoApp, Fleet, HR and the `SparkApp` template.
    - **No MVC:** the benchmark host (`SparkEndpointFactory`), so B5 and B9 read through the HTTP options.
    - The attribute converter is declared on the type (`PersistentObject.cs`:254), so S2 reaches every app through
      either path. Only an options-level change (the context) depends on Q4.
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

**As built (2026-12-07):**
- **B9** is one benchmark, `Deserialize_SaveBody`. It reads a whole save body into the endpoint's own
  `PersistentObjectRequest`, through `InternalsVisibleTo`. Its order carries both AsDetail shapes, so the planned second
  case is inside it.
- **B2b, the `System.Text.Json` trace owner and B6's `first_serialize`** are as planned.
- **The in-process A/B (item 3)** served S1 and was removed with it (D3, as amended).
- **The allocation sites (item 5)** came from `--trace-profile <request> 200 alloc`, which charges each allocation to
  the first Spark frame on its stack.
- **New: `--payload-size`** measures T7's bytes (Q3).

*As planned:*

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

**As built (2026-12-07):**
- `PersistentObjectWireRoundTripTests` guards the read path (D6, as amended).
- `PersistentObjectAttributeJsonConverterTests` gained five reader cases:
  - the discriminator found after nested objects, in any casing;
  - escaped property names;
  - a missing or non-string `name` rejected;
  - a null `Value` and an object `Value`.
- The write path's pin is #701's (F11), unchanged, because no write changed.

*As planned, kept for the record:*
- **Byte-for-byte wire output.** A new characterization test serializes a whole query page and a `PersistentObject`
  (with an AsDetail attribute, a file and a translated string) through the host's options, before and after. The
  output must not change by one byte, unless Q3 allows it.
  - It is written before any change, from the code as it is, as item 15's was. It is not a red test.
  - It extends F11's pin from the attribute to the whole graph.
- **Round trip.** Deserializing that output gives back an equal object, for B9's payloads.
- Tests run once, at the end (repository rule 6). In between: build, and the single test classes TDD needs.

### M0 baseline (measured 2026-12-07)

**Setup:**
- Intel i7-11370H (4 cores, 8 threads), Windows 11 10.0.26300, .NET 11.0.0 (SDK 11.0.100), BenchmarkDotNet 0.15.8,
  InProcess toolchain.
- The benchmark project as M0 extends it, at `5a0198327`, published to a folder and run from there.
- The same publish is kept, so later builds alternate with it in one session.
- Commands:
  - micro-benchmarks: `--job short`;
  - B5: 20 iterations;
  - B6: 10 fresh processes;
  - `--alloc-profile` and `--trace-profile … alloc`: 200 requests each.

**Micro-benchmarks** (`--job short`; at M0 both option sets are built the same way, so their difference is noise):

| Id | Benchmark | `reflection` | `host` | Allocated |
|---|---|---:|---:|---:|
| B4 | `Serialize_Page50` | 490.4 ± 346.3 µs | 507.3 ± 412.4 µs | 21.73 KB |
| B4 | `Serialize_SinglePo` | 21.6 ± 22.6 µs | 21.7 ± 15.2 µs | 1.49 KB |
| B9 | `Deserialize_SaveBody` | 172.4 ± 584.0 µs | 137.2 ± 383.8 µs | 59.03 KB |
| B1 | `EntityToPo_Page50` | 372.0 ± 1,531.2 µs | | 475.83 KB |
| B2 | `PoToEntity` | 12.8 ± 50.3 µs | | 2.31 KB |
| B2b | `PoToEntity_FromWire` | 12.3 ± 6.4 µs | | 3.03 KB |

- **Reading an order costs six to eight times what writing it costs**, and 40 times the allocations: B9 against B4
  `Serialize_SinglePo` for the same order.
- ShortRun's three iterations give errors wider than the means, so every A/B after M0 runs B4, B9 and B2 at B5's
  settings (5 warm-ups, 20 iterations).

**Whole requests** (B5, 20 iterations):

| Request | Median | Mean ± error | Min–max | Allocated |
|---|---:|---:|---:|---:|
| `QueryPage50` | 4,617.9 µs | 4,906.6 ± 955.1 µs | 4,010–7,980 µs | 2,044.28 KB |
| `LoadPo` | 280.4 µs | 280.4 ± 15.1 µs | 251–318 µs | 147.52 KB |
| `SavePo` | 1,019.3 µs | 1,021.6 ± 11.4 µs | 1,007–1,053 µs | 390.54 KB |

**Cold start** (B6, median of 10 fresh processes, with the new `first_serialize` phase):

| Phase | Median | Min–max | JIT median | Methods compiled |
|---|---:|---:|---:|---:|
| process start → `Main` | 84 ms | 76–183 ms | 13 ms | 29 |
| host start | 629 ms | 586–1,029 ms | 412 ms | 3,082 |
| seed | 98 ms | 85–198 ms | 70 ms | 768 |
| **first serialize** | **43 ms** | **35–165 ms** | **24 ms** | **299** |
| first query | 272 ms | 253–703 ms | 208 ms | 2,025 |
| second query | 29 ms | 26–64 ms | 11 ms | 63 |

F4 has its number now: System.Text.Json's first write and read of an order costs 43 ms. The JIT is 24 ms of it, over
299 methods.

**Where the requests allocate** (`--trace-profile <request> 200 alloc`, charged to the first Spark frame, KB per
request).
- The in-memory store's `SparkDocumentJson` (Newtonsoft) and the benchmark's own `SparkClient` are left out. The first
  is the test store, and RavenDB and the relational stores do not run it. The second is the caller.

| Spark site | Save | Query | Load |
|---|---:|---:|---:|
| `PersistentObjectAttributeJsonConverter` read path, in total | **93.9** | — | 2.6 |
| — `Read` | 34.1 | | |
| — `PopulateFromJson` | 31.6 | | |
| — `BindBase` | 13.7 | | |
| — `RequireString` | 8.9 | | |
| — `DeserializeValue` | 5.7 | | |
| `EntityMapper.FromDefinition` | 31.3 | **315.3** | — |
| `TranslatedStringJsonConverter.Read` | 14.2 | — | — |
| `QueryResultProjector.ToValue` | — | 66.7 | — |
| `EmbeddedBreadcrumbRenderer.Render` | — | 63.5 | — |
| `EntityMapper.ScaffoldFrom` | 6.2 | 55.7 | 1.6 |
| `BreadcrumbResolver.GetAllReferences` | — | 41.1 | — |
| `PersistentObject.AddAttribute` | 7.8 | 39.0 | — |
| `PersistentObjectAttributeJsonConverter+Inner.Write` | — | 18.7 | — |

- **The read path is 24 % of a save's allocations** (93.9 of 390.54 KB), the largest Spark site of any request.
  That makes it M2's first item, S2.
- **`FromDefinition` is the attribute objects themselves.** It builds a `PersistentObjectAttribute` per attribute
  per row (`EntityMapper.cs`:553-611), which is the PO model, not waste around it.
  - Presizing the attribute list would save its growth copies, about 1.5 % of a query by estimate.
  - That is under Q1's 5 %, so it is not pursued.
- **The `TranslatedString` reader** allocates the translations themselves and their dictionary. Reusing the language
  keys would save a few hundred bytes per object. Not pursued.
- **The breadcrumb and projector sites are each about 3 % of a query.** None reaches Q1's 5 % alone. They stay as
  candidates for a later look, outside this pull request.

### Final numbers (measured 2026-12-07)

**Setup:**
- The same machine and toolchain as M0's baseline, in one later session.
- M0's publish (`5a0198327`) and the final build (S2, D9; no context, D7) were alternated: B5 as M0, final, M0, final;
  then the micro-benchmarks on each; then B6.
- Micro-benchmarks and B5 ran at 5 warm-ups and 20 iterations.
- The machine was slower than at M0's baseline (`SavePo` 1,019 µs then, 1,205–1,423 µs now). Compare within this
  table only.

**Micro-benchmarks:**

| Id | Benchmark | M0 build | Final build | Allocated, M0 → final |
|---|---|---:|---:|---:|
| B9 | `Deserialize_SaveBody` | 123.8 ± 3.2 µs / 125.9 ± 5.0 µs | **82.79 ± 2.23 µs** | **59.03 → 28.82 KB** |
| B4 | `Serialize_Page50` | 531.85 ± 26.36 µs / 528.08 ± 19.91 µs | 511.88 ± 20.72 µs | 21.73 KB, unchanged |
| B4 | `Serialize_SinglePo` | 22.02 ± 0.69 µs / 22.83 ± 0.95 µs | 23.71 ± 1.36 µs | 1.49 KB, unchanged |
| B2 | `PoToEntity` | 10.37 ± 0.44 µs | 10.25 ± 0.29 µs | 2.31 KB, unchanged |
| B2b | `PoToEntity_FromWire` | 11.95 ± 0.41 µs | 11.63 ± 0.36 µs | 3.03 KB, unchanged |

M0's build still ran B4 and B9 with the in-process A/B (D3), so it has two identical option sets; both are shown.

**Whole requests** (B5, median, then mean ± error):

| Request | M0, run 1 | Final, run 2 | M0, run 3 | Final, run 4 | Allocated, M0 → final |
|---|---:|---:|---:|---:|---:|
| `SavePo` | 1,209.3 (1,204.7 ± 49.0) | 1,176.1 (1,178.3 ± 142.7) | 1,421.6 (1,423.0 ± 165.3) | 1,196.3 (1,326.1 ± 237.2) | **390.28 → 329.81 KB (−15.5 %)** |
| `LoadPo` | 325.4 (325.5 ± 8.7) | 331.5 (332.8 ± 21.6) | 416.4 (441.3 ± 85.9) | 408.9 (432.1 ± 76.5) | 147.49 → 147.49 KB |
| `QueryPage50` | 13,089 (13,488 ± 6,291) | 10,080 (12,984 ± 6,417) | 16,262 (13,887 ± 6,371) | 11,778 (12,631 ± 6,108) | 2,042.5–2,042.8 → 2,043.1–2,051.0 KB |

- The query's allocations vary by a few KB between runs of the same build. It reads no persistent object, and S2 does
  not touch it.
- Its times, 5–28 ms against M0 baseline's 4.6 ms, show how loaded the machine was in this session. No time in this
  table is a gate result.

**Cold start** (B6, median of 10 fresh processes, ms):

| Phase | M0 build | Final build |
|---|---:|---:|
| process start → `Main` | 105 | 103 |
| host start | 746 | 722 |
| seed | 104 | 99 |
| first serialize | 46 | 48 |
| first query | 315 | 343 |
| second query | 32 | 36 |

S2 changes no start-up work. Every difference is inside B6's spread (D7: ~100 ms between identical start-ups).

**What ships:** S2 (D9).
- A save's body reads in two thirds of the time with half the allocations.
- The whole save allocates 15.5 % less with the C# client, and 7.7 % less on the server alone.
- Nothing else changed in Spark's code paths.

**Added after these numbers: T7 (D11, the owner's Q3).**
- It changes only how a query cell is written, so it was measured on its own: B4, `--payload-size` and B5's query,
  against the final build.
- Every other number above stands, because T7 touches neither reading, the save, the load nor the start-up.
- *Amended:* "Nothing else changed in Spark's code paths" held until T7.

---

## Candidate techniques

Each is a spike or a plain fix in the plan. None ships unless it passes the gate.

| # | Technique | Reaches | Expected gain (unmeasured) |
|---|---|---|---|
| T1 | *No-go (2026-12-07, D7).* A framework `JsonSerializerContext` (`SparkJsonContext`), metadata mode, first in the resolver chain | The whole wire graph: envelope, nested fields (F6), every `Value` type (F5) | First request (F4); steady state small. **Measured:** reading +47 %, writing −2 to −18 %, no cold-start gain |
| T1f | *Not tried (D7).* T1 in serialization-optimization (fast-path) mode | Writing types without a custom converter | Steady-state writes, if the modifiers allow it (F7) |
| T2 | *Shipped as S2 (2026-12-07, D9).* Read the attribute without `JsonDocument`: a reader copy to peek at `dataType`, bind from the reader, `JsonElement.ParseValue` for `Value` | Every request with a body (F2) | Fewer allocations per attribute, one parse instead of two. **Measured:** see D9 |
| T3 | *Withdrawn (2026-12-07, D8).* No JSON round-trips in the save mapping. They are not on the wire path (F3, corrected) | — | — |
| T4 | *Not pursued (D10): no site past S2 reaches Q1's 5 %.* `Span<T>`-based fixes where M0's allocation profile points: `stackalloc` + `TryFormat`, `ArrayPool<T>`, `string.Create`, UTF-8 writes through `Utf8JsonWriter`, `SearchValues<T>`, no LINQ in per-row loops | Wherever M0 finds allocations | Allocations, per site |
| T5 | *Not pursued (D10): unmeasured.* Write `Queries/Get.cs` without building a `JsonNode` tree | Query-definition responses (F8) | Allocations on that endpoint |
| T6 | *Withdrawn (2026-12-07, D4).* Per-app metadata for app-defined value types. No app type reaches `Value` (F5) | — | — |
| T7 | *Shipped (2026-12-07, D11; Q3 decided).* Stop writing null cell fields (`objectId`, `breadcrumb`, `breadcrumbs`, `typeHints`). ~~About 50 KB of a page, estimated~~ 45,450 of a page's 218,014 bytes, measured (Q3) | Query responses | Bytes on the wire, and their write time. Changes the wire contract (Q3) |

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

**Amended (2026-12-07, after D7):**
- The in-process A/B was built (`[ParamsSource]` over a `reflection` and a `host` option set) and served S1.
- It was removed with the context. With one option set left, there is nothing to compare inside a process.
- Every other comparison alternated two published builds in one session (M0's and the candidate's). S2's comparison
  and the final numbers ran that way too.
- `BmHost.JsonOptions` replaces the harness's options helper.
- The README now says to give each option set its own process, because of the gap D7 records.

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

### D6 — The wire guard is a differential test, not a golden file (Claude technical, 2026-12-07)

**Decision:** `SparkWireShapeTests` (`tests/MintPlayer.Spark.Tests/Serialization/`) serializes the same rich graph two
ways and requires identical bytes:
- **The graph:** a PO with every data type the models use, a reference, an AsDetail collection, an AsDetail object
  and a file; a query page; an envelope with client operations.
- **The reference:** ASP.NET Core's default options with `SparkPresentation.Install`, the options as they were.
- **The candidate:** `SparkJsonOptions.Install`, the host's options from now on.

Two more tests read the written PO back through the host's options. They require the same bytes again, and nested
AsDetail objects.

**Why:**
- The question for M1 is "does the context change a byte?". Comparing with the reflection path answers it for any
  graph, without a 10 KB literal in the test.
- The attribute converter's own output stays pinned by `PersistentObjectAttributeJsonConverterTests` (#701 item 15).

**Rejected:** a checked-in golden file. It would need an `eol=lf` rule and an update switch, and it pins nothing the
two tests above do not.

**Evidence:** green with the context and S2 in place, together with `PersistentObjectAttributeJsonConverterTests`,
`EntityMapperValueConversionTests` and `EntityMapperAsDetailTests`: 81 passed, 0 failed (2026-12-07, local single-class
run).

**Amended (2026-12-07, after D7):**
- With the context gone, the host's options are the reference options again. The three write tests would compare the
  options with themselves, so they were removed.
- The read tests stay as `PersistentObjectWireRoundTripTests`, in the same folder, and guard S2:
  - a PO reads back to the same bytes;
  - AsDetail attributes read back as nested objects;
  - new: a PO read from a stream reads back to the same bytes (D9).
- The class was renamed because it no longer guards the write path. This pull request leaves that path untouched.

### D7 — S1: no `SparkJsonContext`; #701's D6 stands, now with numbers (Claude technical, 2026-12-07)

**Decision:** no-go. The context, its installation in the host's options and the `EShowedOn` converter change it needed
are reverted. #701's D6 is marked as re-examined and confirmed in its own PRD.

**What was built:**
- `SparkJsonContext` in `MintPlayer.Spark.Abstractions`, metadata mode, `JsonSerializerDefaults.Web`;
- it listed `PersistentObject`, the AsDetail attribute, `QueryResult`, `ClientOperationEnvelope` and every type `Value`
  holds (F5);
- installed first in the HTTP options' resolver chain, with `DefaultJsonTypeInfoResolver` behind it, before
  `SparkPresentation.Install`.
- The wire guard (D6) was green with it: not a byte of a PO, a page or an envelope changed.

**Evidence.** B4 and B9 ran at 5 warm-ups and 20 iterations, on a build that already carried S2. `reflection` is the host's
options as they were; `context` adds the context.

| Benchmark | Runs | `reflection` | `context` | Change |
|---|---|---:|---:|---:|
| B9 `Deserialize_SaveBody` | one process | 80.40 ± 3.27 µs, 28.59 KB | 118.66 ± 4.15 µs, 29.27 KB | **+48 %** |
| B9 `Deserialize_SaveBody` | a process each | 80.38 ± 3.54 µs, 28.82 KB | 117.8 ± 2.26 µs, 29.27 KB | **+47 %** |
| B4 `Serialize_Page50` | one process | 491.98 ± 14.85 µs | 501.07 ± 13.82 µs | +2 %, inside the error |
| B4 `Serialize_Page50` | a process each | 505.15 ± 43.05 µs | 414.82 ± 12.01 µs | −18 % |
| B4 `Serialize_SinglePo` | one process | 22.21 ± 0.77 µs | 21.38 ± 0.90 µs | −4 % |
| B4 `Serialize_SinglePo` | a process each | 21.04 ± 1.35 µs | 19.98 ± 0.68 µs | −5 % |

- **Reading is 47 % slower with the context.**
  - The cause was verified by asking each options instance which converter it uses. For `PersistentObject`, the
    AsDetail attribute, `QueryResult` and `QueryResultItemValue`, reflection gives `ObjectDefaultConverter<T>`. The
    context gives `LargeObjectWithParameterizedConstructorConverter<T>`.
  - These DTOs declare `required` and `init` members. The generated metadata sets them while the object is built, so
    it reads every property into an argument buffer first and creates the object at the end.
- **Writing gains at most 18 % on a page, in one of the two runs, and 2 % in the other.** Neither reaches #701's 20 %.
  One object gains 4–5 %.
- **The cold start does not gain.**
  - B6 `first_serialize`, median of 10 processes: 46 ms on M0's build, 52 ms with S2, 57 ms with S2 and the context.
  - In the same runs `host_start` was 746, 847 and 712 ms, although the three builds start the same way. A 10-process
    median moves by ~100 ms here between identical start-ups, so nothing smaller is resolvable.

**Not tried:** the fast path (T1f).
- Reading has no fast path, so it cannot undo the regression.
- The attributes, the bulk of each payload, are written by Spark's own converter, which no fast path reaches.
- That leaves the envelope: a quarter of a page's write in #701's Spike C (124–130 µs of ~500 µs). Even halving it
  would not reach 20 %.

**Rejected:**
- **Dropping `required` and `init` from the wire DTOs,** so the generator would build them like reflection does. It
  changes the public API of `PersistentObject` and its kin for a write gain that is still under the gate.
- **A context only for the types a response writes.** `PersistentObject` and its attributes are read and written alike,
  and they are most of both.

**The measurement method also changed:**
- In the M0 build, both option sets were built the same way. In one process they still measured 167.4 ± 31.4 µs (the
  first case) and 129.5 ± 6.9 µs on B9.
- So each number above was taken a second time, with each option set in its own process. On the candidate, the two
  ways agreed within 1 µs for B9 (not for B4's page).
- The final pass did not reproduce M0's gap: 123.8 ± 3.2 µs for the first case and 125.9 ± 5.0 µs for the second. Its
  cause is not settled. A disturbed run is as likely as an order effect.
- D3's in-process comparison was removed with the context (D3, as amended).

**Follow-up: was it `required`? (the owner's question on the pull request, 2026-12-07)**

The owner asked: "What about when we'd remove the required/init stuff? Is it actually the construction and assignment
of these required property values that's throttling the S1 test?"

*Answered by experiment.* Scratch builds, not committed:
- `required` was dropped from `PersistentObject.Name`, `PersistentObject.ObjectTypeId` and `PersistentObjectAttribute.Name`.
  Those are the only `required` or `init` members on the types a save's body reads.
- B9 ran with each build in its own process, alternated as final, E1, E2, E3, E3, E2, E1, final.

| Build | Context | `required` | `PersistentObject`'s converter | B9, run 1 | B9, run 2 | Allocated |
|---|---|---|---|---:|---:|---:|
| final | no | yes | `ObjectDefaultConverter` | 103.4 ± 18.9 µs | 85.3 ± 5.4 µs | 28.82 KB |
| E1 (S1 as measured) | yes | yes | `LargeObjectWithParameterizedConstructorConverter` | 184.0 ± 39.7 µs | 155.7 ± 29.1 µs | 29.27 KB |
| E2 | yes | no | `ObjectDefaultConverter` | 95.8 ± 11.2 µs | 115.4 ± 19.1 µs | 28.02 KB |
| E3 | no | no | `ObjectDefaultConverter` | 101.6 ± 15.5 µs | 84.3 ± 7.3 µs | 28.26 KB |

B4 in the same session, E2 against final: `Serialize_Page50` 417.17 ± 16.19 µs against 431.19 ± 18.30 µs (−3 %);
`Serialize_SinglePo` 21.12 ± 0.82 µs against 21.38 ± 1.37 µs.

- **`required` alone caused S1's read regression.**
  - `PersistentObject` has no `init` member. Dropping `required` alone switched its generated converter back to
    `ObjectDefaultConverter`, and reading fell back to the reflection level.
  - The generator emits C# that the compiler holds to the `required` rule, so it must build the object in one
    `new T { … }` expression, after buffering every value it reads. Reflection calls the setters after construction.
  - **The cause is decided at compile time; the cost is paid at run time** (the owner asked which, 2026-12-07).
    - The generator picks the construction strategy when it emits the metadata, at build time.
    - The converter that strategy selects pays on every read: it collects all values into an argument buffer, creates
      the object, and then copies them in.
    - B9 measures steady state after warm-up, so the extra 60–100 µs per save body is run time.
    - Build time was not measured.
  - With reflection, `required` is only metadata. It is read once, when the contract is built, and checked cheaply per
    object (next bullet).
- **Without `required`, the context ties with reflection, and does not beat it:**
  - reading: E2 against final and E3, inside the noise (this session's errors were up to ± 40 µs);
  - writing: −3 %.
  - After warm-up, reflection mode runs on cached metadata with emitted accessors, much as generated metadata does.
- **`required` costs nothing measurable at run time on its own:**
  - E3 against final: the same time, and 0.56 KB fewer allocations per save body (2 %);
  - probably the per-object check that required members were present;
  - under Q1's 5 %, so `required` stays.
- **D7 stands.** Dropping `required` would give up a compile-time guarantee for a context that then ties with
  reflection. The cold start was not measured on E2: S1's B6 showed no gain to begin with, and that is the context's
  only lever left.

### D8 — T3 (the save mapping's round-trips) withdrawn (Claude technical, 2026-12-07)

**Decision:** no change to `EntityMapper`'s save path.
**Evidence:**
- F3 as corrected: the round-trips at :1330, :1437 and :1563 handle in-process values, never a request body.
- The wire path (B2b) is 12.3 µs and 3.03 KB for a whole order. That is 1.2 % of a save's time and 0.8 % of its
  allocations, so no change to it could clear Q1 or #701's Q2.

### D9 — S2: the attribute converter reads from the reader (Claude technical, 2026-12-07)

**Decision:** go. It ships under Q1 (allocations), not under #701's time gate.

**What changed** (`PersistentObjectAttributeJsonConverter.Read`):
- **No `JsonDocument`.**
  - A copy of the reader finds the discriminator.
  - An AsDetail attribute is deserialized from the reader once.
  - The base attribute is bound field by field from the reader.
- **`Value`** is taken with `JsonElement.ParseValue`: one copy of its bytes, where the document and the clone made two.
- **Nested fields** read through `JsonTypeInfo<T>`, resolved once per options instance (`ReadState`, the twin of #701's
  `WriteState`).
- **Property names** are matched as characters on the stack, through the name dictionaries' span lookup. Only a name
  over 128 bytes becomes a string.

**Behaviour kept:**
- the discriminator is the first string `dataType` in any casing, and its value is compared case-sensitively;
- the name is the first `name` in any casing: it must be a string, and its absence throws with the same message;
- other names resolve through the options' policy, then case-insensitively;
- unknown members are skipped, and the last occurrence of a field wins;
- a `null` nested field reads as its type's default.

**Evidence** (the final pass: M0's build and the final build alternated in one session, 5 warm-ups, 20 iterations):

| Benchmark | M0 build | Final build | Change |
|---|---:|---:|---:|
| B9 `Deserialize_SaveBody` | 123.8 ± 3.2 µs and 125.9 ± 5.0 µs, 59.03 KB | 82.79 ± 2.23 µs, 28.82 KB | **−34 %, −51 % allocated** |
| B5 `SavePo`, allocated | 390.28 KB, both runs | 329.81 and 329.80 KB | **−15.5 %** |
| B5 `SavePo`, median | 1,209.3 and 1,421.6 µs | 1,176.1 and 1,196.3 µs | inside the error intervals (± 49 to ± 237 µs) |

- **The server's own share is 7.7 %.**
  - B5's save runs the C# `SparkClient` in the same process. The client reads the returned PO through the same
    converter (`SparkClient.cs`:287).
  - B5's load and query post raw bytes (`WholeRequestBenchmarks.cs`:66-69), so only the save includes a client read.
  - The 60.5 KB is therefore about half the server reading the body (B9: 30.2 KB) and half the client reading the
    response.
  - With a browser as the client, the server saves B9's 30.2 KB per save. That is 7.7 % of the save's 390.28 KB, still
    past Q1's 5 %.
- **Time:** B9 clears #701's 20 %. The whole save does not move beyond its error interval on this machine, so the time
  gate is not met and the decision rests on Q1.
- **Every other benchmark is unchanged,** as the write path is untouched: B4, B2, B2b, `LoadPo` and `QueryPage50`
  (the final numbers).

**A defect B5 found, fixed before shipping:**
- The first candidate skipped values with `Utf8JsonReader.Skip()`. That throws on any reader that is not on its final
  block, which is every reader fed from a stream:
  - `ReadFromJsonAsync`;
  - MVC's input formatter;
  - the client's responses.
- B9 reads a byte array, so it passed. B5's save answered 404 `{"error":"Not found"}` on its first call, on the build
  without the context as well.
- **Fix:** `TrySkip` (`SkipValue`), which works on a partial reader that holds the whole value, as a converter's always
  does.
- **Guard:** `A_persistent_object_read_from_a_stream_reads_back_to_the_same_bytes` reads with a 16-byte buffer. It was
  red before the fix ("Cannot skip tokens on partial JSON") and is green after.

### D10 — T4 and T5 not pursued in this pull request (Claude technical, 2026-12-07)

**Decision:** no allocation fix beyond S2.
**Evidence** (M0's allocation table):
- **No other site reaches Q1's 5 % of its request.**
  - `FromDefinition` is the attribute objects themselves, the PO model.
  - Presizing its list is ~1.5 % of a query.
  - The breadcrumb renderer and the projector are ~3 % each.
  - The `TranslatedString` reader is a few hundred bytes.
- **T5 (`Queries/Get.cs`:65-68, a `JsonNode` tree before writing) has no measurement.** It is the query-definition
  endpoint, which no whole-request benchmark calls. Proving it would need a new benchmark and its runs, beyond the
  single pass of D5.
**Later:** the breadcrumb and projector sites together, and T5 with a benchmark of its own, if the owner wants them.

### D11 — T7: a query cell leaves out its null reference and hint fields (owner's Q3, 2026-12-07)

**Decision (owner, on the pull request):** "Q3: yes".
- `QueryResultItemValue`'s `ObjectId`, `Breadcrumb`, `Breadcrumbs` and `TypeHints` carry
  `[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]`.
- `key` and `value` are always written; a cell without a value still writes `"value":null`.

**The clients need no change:**
- **ng-spark** already declares the four optional (`models/src/query-result.ts`:112-124).
  - Its readers use `??` or truthiness (`pipes/src/query-cell.pipe.ts`:99, `pipes/src/router-link.pipe.ts`:19).
  - A search of ng-spark and the apps' TypeScript finds no `=== null` or `!== null` on them.
  - An older ng-spark reads the new responses the same way.
- **The C# client** reads an absent field as `null`.
- **Other readers:**
  - the MCP result builds its own projection (`SparkMcpResult.cs`:93-96);
  - HR's MCP parity test indexes a `JsonObject`, where an absent key reads as `null` as before;
  - no golden or route snapshot contains a cell.

**Evidence** (the final build and the T7 build, alternated in one session):
- **Bytes:** B4's page, 50 rows and 700 cells, went from 218,014 to 172,564 bytes, −45,450 (−20.8 %), by
  `--payload-size`.
- **Write time:** no measurable change.
  - B4 `Serialize_Page50`: final 522.55 ± 58.21 µs (a disturbed run) and 390.72 ± 11.53 µs; T7 380.97 ± 9.61 µs and
    393.37 ± 12.08 µs.
  - `Serialize_SinglePo` is unchanged (no cell). B4's own allocations: 21.75 → 21.69 KB.
- **The whole query** (B5 `QueryPage50`, one run each):
  - 2,045.8 → 1,958.0 KB per request, −87.9 KB (−4.3 %). These come from BenchmarkDotNet's GC totals:
    67,038,376 B over 32 operations, and 128,317,512 B over 64.
  - That is about twice the bytes saved, because the in-process host buffers the response and the benchmark reads it
    into an array. A real server's share depends on its response pipeline.
  - Times: 10.08 against 5.07 ms median, on a loaded machine. That is not a result.
- T7 ships as a wire change the owner approved, not under Q1: its point is the bytes.

**Guard:** `QueryCellWireTests` (4 tests, `tests/MintPlayer.Spark.Tests/Serialization/`).
- Before the change, two of them failed: the plain cell and the cell without a value.
- After the change, all four pass, together with `PersistentObjectWireRoundTripTests`.

---

## Open questions for the owner

- **Q1 — The gate for allocation cuts.** ✅ **Decided (owner, 2026-12-07):** asked "my 5 % per whole request, or
  none?", the owner answered "Good", taken as accepting the proposal. A change that only cuts allocations ships when
  its whole request allocates ≥ 5 % less; time changes keep #701's gate. The question as it was put:
  #701's Q2 gate is ≥ 20 % on the micro-benchmark *and* a whole-request move beyond its error interval. Time is noisy, but allocations are exact: BenchmarkDotNet's `MemoryDiagnoser` gives the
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
  - **Measured (2026-12-07, `--payload-size`):** B4's page, 50 rows and 700 cells, is 218,014 bytes as the host writes
    it, uncompressed. 45,450 of those (20.8 %) are the four cell fields written as `null`.
    - The write time was not measured separately.
    - Response compression, where an app enables it, shrinks these repeated fields far more than the raw count says.
  - ~~**Still open; nothing ships without the owner's answer.**~~ Whether to omit those fields is a wire change, and
    ng-spark would read an absent field as `null` in the same pull request.
  - ✅ **Decided (owner, 2026-12-07, on the pull request):** "Q3: yes". T7 lands in this pull request (D11).
- **Q4 — Withdrawn (2026-12-07, D7).** It mattered only for a change to the host's options, and the context was the
  only one. S2 sits on the attribute type (`PersistentObject.cs`:254), so it reaches apps reading through MVC's options
  and apps reading through the HTTP options alike.
  > *Superseded text, kept for the record:* "**Q4 — MVC's JSON options (F8).** If M0 confirms that controller-hosting
  > apps bind bodies through MVC's `JsonOptions`, which Spark does not configure, Spark should configure them
  > identically, so that a context or converter change reaches every app. That is a fix found along the way, so it lands
  > in this pull request. **Proposal:** yes."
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
- **Q7 — Drop `required` from the wire DTOs anyway?** ✅ **Decided (owner, 2026-12-07): keep them.** "Q7: so you're
  suggesting to keep required... fine for me". The question as it arose: the owner, after D7's follow-up, "I probably
  wouldn't mind removing the 'required' modifiers".
  - **Proposal: keep them.** The measurements say dropping them buys nothing on its own:
    - without the context: no measurable time, and 0.56 KB of a save body (2 %, ~0.15 % of a whole save), under Q1;
    - with the context: a tie with reflection on reading, and −3 % on writing a page, under #701's 20 %.
  - What it would give up:
    - the compiler's guarantee that every `PersistentObject` and attribute has a `Name`, and every PO an
      `ObjectTypeId`;
    - a `new PersistentObject { … }` that forgets one would compile, in Spark and in every app.
  - **When it would pay:** only as a step towards a source-generated context for NativeAOT or trimming. #701 Q3 put
    those out of scope; they would be a project of their own.
- **Q6 — A tracking issue.** ✅ **Decided (owner, 2026-12-07):** "Q6: yes". Opened as #796, which the pull request
  closes. The question as it was put: the PRDs here are filed against an issue. Shall I open one ("System.Text.Json
  source generation and request-path allocations"), or does this run without one?
