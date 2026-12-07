# Plan — Source-generated System.Text.Json and request-path allocations

Companion to [`stj_source_generation_PRD.md`](stj_source_generation_PRD.md).
Branch: `perf/stj-source-generation`. **One pull request:** the harness additions, the guards, and every spike and fix
that passes its gate land together.

**Status (2026-12-07):** M0–M4 are done, in one pull request.
- M1's context is a no-go (PRD D7).
- M2's S2 ships (PRD D9).
- M3's T7 ships too, after the owner's Q3 (PRD D11).
- The tracking issue is #796 (Q6).

Next: nothing open in this pull request. Q7 is decided: `required` stays (PRD Q7). Later, outside it: PRD D10's
leftovers.

> *Superseded status, kept for the record:* "not started. The PRD's investigation is done. The owner corrected F5 […]
> Q5 is decided […] Q1, Q3, Q4 and Q6 are open; none blocks M0. Next: M0."
>
> *Earlier:* "not started. The PRD's investigation is done, and Q1–Q6 await the owner. M0 starts once Q5 (local
> benchmark time) is answered. Next: M0."

---

## How the work runs

- **Order:**
  - M0 measures and diagnoses;
  - M1 is the owner's question, the framework context (S1);
  - M2 holds the plain fixes M0 points to (S2, S3 and the allocation sites);
  - M3 holds the conditional work (T7);
  - M4 closes the pull request.
- **A spike is a question with an exit.** It records its numbers and a go or no-go in the PRD, as a new D-entry. A
  no-go spike's code is reverted on the branch before the next milestone starts, and its result stays in the PRD.
- **The gate** is #701's Q2 for time: ≥ 20 % on the micro-benchmark *and* the whole request outside its error
  interval. Allocation cuts follow PRD Q1, once it is answered.
- **The comparison is in one process** (PRD D3). B4 and B9 run the current options and the candidate side by side,
  with the current ones as `Baseline`. The whole-request gate alternates two builds in one session.
  - *Amended (2026-12-07, PRD D3 and D7):* the in-process comparison served S1 and left with it. Builds are compared by
    alternating published builds. An option set gets a process of its own.
- **Machine rules** (#701's):
  - every run is filtered to one scenario, with `--job short` for micro-benchmarks;
  - ask before any run expected to take more than a few minutes;
  - no stress runs and no CPU burners;
  - never a local CodeCoverage host;
  - the benchmarks never run in CI (#701 Q1).
- **The benchmark budget is one pass (PRD D5).** It covers:
  - M0's baseline;
  - each spike's own A/B;
  - one whole-request run per milestone;
  - the final numbers.

  Nothing recurring. A rerun beyond that list is asked for first.
- **Test rules:**
  - tests run once, at the end, through the pull request's CI (repository rule 6, "CI is the test run");
  - in between: build, and the single test classes TDD needs;
  - the wire guards (M0 step 1) are characterization tests, written from the code before any change.

---

## M0 — Measure and diagnose

1. **The wire guard.**
   - Add a characterization test that pins, byte for byte, through the host's HTTP JSON options:
     - a whole query page;
     - a `PersistentObject` with an AsDetail attribute, a file attribute and a translated string.
   - Take the golden from the code as it is, before any change.
   - A round-trip test reads it back to an equal object.
   - Every later step keeps both green.
   - Home: `tests/MintPlayer.Spark.Tests`, next to `PersistentObjectAttributeJsonConverterTests`.
2. **The harness additions** (PRD "What M0 adds"):
   - B9 `Deserialize_SavePo` and `Deserialize_AsDetailPo`;
   - B2b `PoToEntity` on a PO read from JSON;
   - the `[Params]` A/B over two options instances in B4 and B9;
   - a `System.Text.Json` owner in the trace report's JIT and dynamic-method grouping;
   - B6's "first serialize" phase.
   - README rows for each.
3. **Verify F8.** Find out which JSON options bind a request body in an app that calls `spark.AddControllers()`, MVC's
   or the HTTP ones. Read `BodyEndpoint<T>.BindRequestAsync` in MintPlayer.AspNetCore.Endpoints 11.4.1; a single
   endpoint test settles it if the reading is ambiguous. The answer goes into the PRD as F8's evidence, and Q4 follows.
4. **The baseline at HEAD**, in one session:
   - B4 and B9 (A/B with only the current options);
   - B2 and B2b;
   - B5 load, save and query;
   - B6 with the new phase.
   - Record it in the PRD as "M0 baseline", with the setup (CPU, OS, SDK, commit), as #701 did.
5. **Where requests allocate.**
   - `--alloc-profile` over load, save and query.
   - Record each request's top allocating types and call sites in the PRD.
   - Rank the sites by bytes per request. That ranked list is M2's work list.
6. **T7's size.** Measure how many bytes the null cell fields take in B4's page, and how long writing them takes. This
   replaces the PRD's ~50 KB estimate and goes to the owner with Q3.

**Done (2026-12-07).** The numbers are the PRD's "M0 baseline".
- Step 1 became a differential test (PRD D6), later narrowed to the read path.
- Step 2 is as built in the PRD's "What M0 adds".
- Step 3 is verified (PRD F8).
- Step 5 used the allocation trace.
- Step 6 measured bytes only (PRD Q3).

## M1 — S1, the framework context (reopens #701 D6)

**Done: no-go (2026-12-07, PRD D7).**
- Metadata mode was built, installed as planned and kept the wire guard green.
- It made reading 47 % slower: the generated metadata builds the DTOs' `required`/`init` members through a
  constructor-argument path.
- It saved at most 18 % on writing a page, and nothing on the cold start.
- Steps 4 and 5 were not run: no fast path can undo a read regression (PRD D7, "Not tried").
- Reverted. #701's D6 is marked as re-examined and confirmed.
- **Follow-up (owner's question):** with `required` dropped, the context reads as fast as reflection, but no faster, and
  writes 3 % faster. `required` alone caused the regression (PRD D7, "Follow-up"). D7 stands.
  - The cause is decided at compile time, when the generator picks how to build the object. The cost is paid at run
    time, on every read.

1. **`SparkJsonContext`** in `MintPlayer.Spark.Abstractions`, so the C# client can use it too (PRD F12).
   - It is `[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]`, matching the host's options.
   - It lists:
     - the endpoints' request and response DTOs (F8);
     - `PersistentObject`, `PersistentObjectAttribute` and its AsDetail subclass;
     - `QueryResult` and its items;
     - `ClientOperationEnvelope` and the derived operations;
     - the nested field types (F6);
     - every type `Value` can hold (F5): the primitives and `decimal`, `DateTimeOffset`, `DateTime`, `DateOnly`,
       `string`, `List<string>`, `TranslatedString`, `SparkFile` and `SparkImageVariant`;
     - the startup model types (F12).
   - The five enums move to `JsonStringEnumConverter<T>` (F9).
2. **Installation.** The context goes first in the HTTP options' `TypeInfoResolverChain`, with
   `DefaultJsonTypeInfoResolver` behind it for app types.
   - It is installed before `SparkPresentation.Install`, so the four modifiers keep applying (F7).
   - MVC's options get the same, if Q4 says so.
3. **Metadata mode first:**
   - B4 and B9 A/B;
   - B6 "first serialize" and first query;
   - the wire guard stays green.
4. **Then fast-path mode** (`GenerationMode = Serialization | Metadata`).
   - Check that the fast path actually runs under the presentation modifiers (F7), with a breakpoint or a counter in a
     scratch build, not by inference from the timings.
   - Measure B4 again.
5. **Verify F5.** Confirm that a context in the chain serves `Value`'s run-time types through the `object` converter.
6. **Exit.** Record the numbers and a new D-entry: go if B4, B9 or B6 passes the gate and B5 confirms it.
   - **Go:** mark #701 D6 superseded in `reflection_source_generators_PRD.md`, with a pointer to the new D-entry.
   - **No-go:** revert, and record that D6 is confirmed with the new numbers.

## M2 — Plain fixes: reading, the save mapping, the allocation sites

Each item is measured alone, before and after, on its own micro-benchmark, and passes the gate. Then the whole request
is measured once for the milestone.

**Done (2026-12-07):**
- S2 shipped (PRD D9).
- S3 was withdrawn: its round-trips are not on the wire path (PRD D8).
- T4 and T5 were not pursued: no site reaches the gate, and T5 has no benchmark (PRD D10).
- The milestone's whole-request run is the final one (M4). S2 is the milestone's only change.

1. **S2, the attribute's read path (T2, PRD F2).**
   - Bind from the `Utf8JsonReader` instead of a `JsonDocument`, peeking at `dataType` through a copy of the reader.
   - Take `Value` with `JsonElement.ParseValue(ref reader)`, one copy instead of a parse and a clone.
   - Measured on B9 and B5 save.
   - `PersistentObjectAttributeJsonConverterTests` and the wire guard stay green.
2. **S3, the save mapping (T3, PRD F3).** Remove the serialize-then-deserialize round trips at `EntityMapper.cs`:1437,
   :1563 and :1330. Deserialize from the element that arrived, or convert directly. Measured on B2b and B5 save.
3. **The allocation sites M0 ranked (T4).** Work down the list one site at a time, with the `Span<T>` techniques of PRD
   T4, until a site's share of its request falls below the gate.
4. **T5:** `Queries/Get.cs`:65-68 writes without a `JsonNode` tree, if M0's profile shows it.
5. **Measure the milestone:** B5 load, save and query, alternated against M0's build in one session.

## M3 — Conditional work

1. *Withdrawn (2026-12-07, PRD D4):* "S5, app-defined value types". No app type reaches `Value`, so the framework
   context of M1 covers every app.
2. **T7, null cell fields**, only if the owner allows it in Q3. ~~*Not done: Q3 is open.*~~ The bytes are measured (PRD
   Q3: 45,450 of a page's 218,014), and the question goes to the owner with the pull request.
   - **Done (2026-12-07, PRD D11).** The owner answered "Q3: yes".
   - The page is 20.8 % smaller, with no measurable change in write time.
   - ng-spark needed no change: it already declares the four fields optional.
   - The step's own wording ("the wire guard's golden is regenerated") no longer applies: no golden pins a cell.
     `QueryCellWireTests` pins the new shape. ng-spark reads an absent field as `null` in the same
   pull request, and the wire guard's golden is regenerated in the same commit.

## M4 — Final numbers and the pull request

**Done (2026-12-07):**
- The final pass is the PRD's "Final numbers". It alternated M0's build and the final build in one session.
- #701's PRD records D6 as re-examined and confirmed.
- The pull request opens ready, and its CI is the test run.

1. Run the final B4, B9, B2/B2b, B5 and B6, in one session, at the final commit. Record them in the PRD next to M0's
   numbers.
2. Update #701's PRD where D6 changed (M1 step 6).
3. Push, and open the pull request, marked ready at once. Its CI is the test run. Fix failures by cause, from the log.
