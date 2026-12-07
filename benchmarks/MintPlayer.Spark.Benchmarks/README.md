# MintPlayer.Spark.Benchmarks

The performance baseline for #701, which replaces reflection with source generators where a generator pays off. The
numbers and decisions are in [`docs/reflection_source_generators_PRD.md`](../../docs/reflection_source_generators_PRD.md);
the milestones are in [`docs/reflection_source_generators_plan.md`](../../docs/reflection_source_generators_plan.md).
The serialization and allocation work that followed (B9, B2b, `--payload-size` and B6's `first_serialize`) is in
[`docs/stj_source_generation_PRD.md`](../../docs/stj_source_generation_PRD.md).

**Local only, never in CI** (PRD Q1). Shared runners are too noisy for timings, and CI runs cost money. The project is
not named `*.Tests`, so the catch-all "Other suites" job never picks it up.

## Scenarios

| Id | Class / runner | Measures |
|---|---|---|
| B1 | `MappingBenchmarks.EntityToPo_Page50` | entity → PersistentObject for a page of 50 orders (`ISystemEntityMapper`) |
| B2 | `MappingBenchmarks.PoToEntity` | PersistentObject → entity for one order |
| B2b | `MappingBenchmarks.PoToEntity_FromWire` | B2 on the order as a request body delivers it: every value a `JsonElement` |
| B3 | `HookDispatchBenchmarks` | an actions-class hook called 50 times: today's `MethodInfo.Invoke` vs a direct call through `IPersistentObjectActions<T>` |
| B4 | `SerializationBenchmarks` | System.Text.Json writing the query endpoint's own `QueryResult` (50 rows) and one PO, with the host's HTTP JSON options |
| B5 | `WholeRequestBenchmarks` | a query page of 50, a PO load and a PO save, through TestServer: raw requests, the response read as bytes |
| B6 | `--cold-start` | host start, seed, first serialize (an order written and read back with the host's options), first and second query, each in a fresh process (median of N) |
| B7 | `MessagingBenchmarks` | one message stored and run through `MessageProcessor` (in-memory store, a recipient that does nothing), the store alone, and the processor's reflective steps against a typed dispatcher |
| B8 | `ReflectionCacheBenchmarks` | one `GetCachedProperty` hit per `Order` property, against a plain `ConcurrentDictionary` on the same key |
| B9 | `DeserializationBenchmarks` | reading a save's body (`POST /spark/po/update`, the order B4 writes) into the endpoint's own request type |

To compare two builds, publish each to its own folder and alternate their runs (A, B, A, B), so the machine's drift
lands on both. To compare two JSON option sets, build each into its own process too. In one process, two identical
option sets once measured 167 ± 31 µs and 130 ± 7 µs on B9, the first case being the slower one, and 124 and 126 µs in a
later run; the cause was never settled ([`docs/stj_source_generation_PRD.md`](../../docs/stj_source_generation_PRD.md),
D7).

`--payload-size` prints the size of B4's page, and how many bytes its null cell fields would take written as `null`.
Since T7 a cell leaves them out (D11 there).

The fixture (`Fixture/`) is one app: an `Order` with one property per mapping branch (strings, the numeric kinds,
boolean, dates, an enum, a reference, a reference list, an AsDetail collection and an AsDetail object). It runs on the
in-memory database, so the numbers are Spark's own cost, not RavenDB's. The generators are referenced as an app
references them, so the code under measurement includes what they emit.

The model (`App_Data/Model/*.json`) is written by Spark's own synchronizer, never by hand. After changing an entity in
`Fixture/`, run it again:

```shell
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --spark-synchronize-model
```

B5 seeds exactly one page (50 orders). The in-memory provider maps every row of a collection before it pages (PRD
finding F1), so a bigger collection would measure the provider rather than Spark.

## Running

Always from the repository root, in Release. Close what you can first; another host or build running on the machine
shows up in the numbers.

```shell
# Everything, ShortRun, in-process (a few minutes)
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --filter "*" --job short --inProcess

# One class
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --filter "*HookDispatch*" --job short --inProcess

# Does every benchmark still run? (one iteration each, not a timing)
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --filter "*" --job dry --inProcess

# B5: ShortRun's 3 iterations are too few for a whole request; the PRD's numbers use 20
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --filter "*WholeRequest*" --inProcess --warmupCount 5 --iterationCount 20 --launchCount 1

# B7: a whole message, so B5's settings
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --filter "*MessagingBenchmarks*" --inProcess --warmupCount 5 --iterationCount 20 --launchCount 1

# B6: cold start, median of 10 fresh processes
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --cold-start 10
```

### Finding where a request spends

Two profilers run a B5 request in a loop (`query`, `load` or `save`, N times after 20 warm-ups) and print markdown
tables:

```shell
# Which types a request allocates (the runtime's allocation ticks, by type; no stacks)
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --alloc-profile save 200

# Where in Spark it allocates (alloc) or spends CPU (cpu): the process traces itself over EventPipe
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --trace-profile save 200 alloc
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --trace-profile query 200 cpu

# The same, plus three tables for the samples charged to frames whose name contains the focus:
# by leaf frame, by the Spark frames that called it, and by sample type (1 external, 2 managed)
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --trace-profile query 200 cpu GetOrAdd
```

`--trace-profile` charges each sample to the first `MintPlayer.Spark.*` frame on its stack, and inclusively to every
Spark frame on it. It writes the trace to `%TEMP%/spark-bench-*.nettrace`, which PerfView or `dotnet-trace` can open.
Both profilers measure the code in the working tree, so they show where to look, not a baseline.

⚠️ **`cpu` over-reports small methods called in loops.** The sampler records each thread where it stops, at a safe
point, so short frequent calls and runtime helpers collect more than their share. It once charged 1.3 ms of a query
to `GetCachedProperty`, which B8 measures at about 25 ns a hit, while B1 maps the whole page in 262 µs (PRD F9).
Confirm any `cpu` hot spot with a benchmark before acting on it.

### Finding where the cold start goes

B6's table has two more columns per phase: the JIT's compile time and the number of methods it compiled
(`System.Runtime.JitInfo`). Both count the whole process, every thread, so background tier-up is in them. The first of
the N processes reads every file from disk, so its numbers are the max; compare medians.

To see what ReadyToRun would save, publish the benchmark both ways and run each publish's own `--cold-start`:

```shell
dotnet publish benchmarks/MintPlayer.Spark.Benchmarks -c Release -r win-x64 --self-contained false -p:PublishReadyToRun=true -o <dir>/r2r
dotnet publish benchmarks/MintPlayer.Spark.Benchmarks -c Release -r win-x64 --self-contained false -p:PublishReadyToRun=false -o <dir>/il
<dir>/il/MintPlayer.Spark.Benchmarks.exe --cold-start 10
<dir>/r2r/MintPlayer.Spark.Benchmarks.exe --cold-start 10
```

To see who owns the JIT and the CPU, trace one cold process from its start, then report on the trace. Run one
untraced child first, so the traced one reads from the file cache as runs 2–N of B6 do:

```shell
<dir>/il/MintPlayer.Spark.Benchmarks.exe --cold-start-child
DOTNET_EnableEventPipe=1 \
DOTNET_EventPipeOutputPath='<dir>\cold.nettrace' \
DOTNET_EventPipeConfig='Microsoft-DotNETCore-SampleProfiler:0:5,Microsoft-Windows-DotNETRuntime:0x18:5' \
  <dir>/il/MintPlayer.Spark.Benchmarks.exe --cold-start-child
dotnet run -c Release --project benchmarks/MintPlayer.Spark.Benchmarks -- --trace-report '<dir>\cold.nettrace' cpu
```

`--trace-report <file> [cpu|alloc] [focus]` prints `--trace-profile`'s tables for the whole trace. For `cpu` it adds
the JIT's compile time in three tables:
- by tier;
- by owner and tier. The owner is the compiled method's namespace, `dynamic:` for compiled expressions and other
  dynamic methods, and `<Spark type args>` for framework generics over Spark's types;
- for dynamic methods only, by the first Spark frame on the stack that made the JIT compile them: who compiled the
  expression, or who first called the delegate.

The runtime keywords `0x18` are Loader and Jit. Tracing slows the process, so take timings from B6, not from the trace.

A full BenchmarkDotNet run (no `--job short`) takes much longer and is rarely needed: every spike is judged on the
same ShortRun settings as the baseline it is compared with.

BenchmarkDotNet writes its reports to `BenchmarkDotNet.Artifacts/` in the working directory unless `--artifacts <dir>`
says otherwise; don't commit them. Copy the summary tables into the PRD instead.
