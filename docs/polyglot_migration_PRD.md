# PRD — Polyglot migration: write Spark's shared pure logic once, in `.pg`, for .NET and ng-spark

**Upstream:**
- [MintPlayer.Polyglot#73](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73): library-grade output, filed for Spark.
- [#74](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/74): feature requests for more shared logic.
- PR [#75](https://github.com/MintPlayer/MintPlayer.Polyglot/pull/75), branch `issue-73-library-grade`: merged, released as `MintPlayer.Polyglot.MSBuild` 0.10.2.
- [#76](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/76): temporaries numbered across the whole build, found while building the GS1 core. Fixed by PR [#77](https://github.com/MintPlayer/MintPlayer.Polyglot/pull/77), released as 0.10.3.

**Spark context:** [#521](https://github.com/MintPlayer/MintPlayer.Spark/issues/521). Its warehouse-picking PRD (WM2, WX5, Q-W16) and commerce PRD ("TS contracts and Polyglot") decided where Polyglot is used. Those documents live on the unpushed branch `feat/issue521-commerce-suite` (`b34a2e47`), not on master.
**Plan:** [polyglot_migration_plan.md](polyglot_migration_plan.md)
**Status (2026-10-19):**
- #73 is done. After ten review rounds the Spark session approved `629b0c2` and confirmed `3e9a2f5`. It shipped as 0.10.2, and Spark now uses 0.10.3.
- The GS1 core (S1–S3) is in Spark PR [#528](https://github.com/MintPlayer/MintPlayer.Spark/pull/528), branch `feat/polyglot-migration`, and its checks are green.
- S4's commerce consumer waits for the commerce code (#521).

**Update (2026-12-28):** Spark is on 0.12.0 (PR #960), for Gs1, Mercator's two cores, the MP3 encoder, the Guitar Pro reader and the note-hearing library.
- `targetOptions.csharp.class` no longer exists. The free functions of a file are in a class of its name, such as `CheckdigitModule`, so there is no `Gs1Core` class any more.
- `"sourceRoot": "pg"` in `pgconfig.json` keeps the folder `pg` out of the namespace.
- A list checks its index. The MP3 encoder takes about 1.5 times as long by that.

**One PR** on the Spark side: the GS1 library, the TS twin, the CI check and the docs land together.

---

## 1. Why Polyglot, and for what

**The need.** The GS1 core has to run the same algorithm in two places, and both are tested against GS1's Syntax Engine vectors:
- `MintPlayer.Spark.Gs1`, a .NET 11 server library inside an ASP.NET Core host, under any culture;
- `@mintplayer/ng-spark/scanning`, an Angular secondary entry point.

That is Polyglot's stated sweet spot (Polyglot `docs/prd/POLYGLOT_PRD.md:27-30`: "validation rules on a .NET backend **and** an Angular frontend").

**Measured on Polyglot v0.10.1 (2026-10-17).** A probe ran the emitted C# under the invariant, en-US, nl-BE and tr-TR cultures (interpolation and parsing also under sv-SE, nb-NO and fa-IR) and the TS on Node 24.
- The **logic** is faithful in every culture: GTIN check digits 10/10, element-string parse 7/7, a pure code-point fold 16/16.
- It also found 6 correctness defects and 7 gaps that block library use. Those became #73.

**Scope (owner decisions, 2026-10-17, recorded in the #521 PRDs):**

| Use | Decision |
|---|---|
| GS1 core: element strings, Digital Link, AI linters, check digits | **Yes**, written once in `.pg`. This held only if a Polyglot release fixing #73 shipped before warehouse WM2. 0.10.2 did, so the hand-written fallback isn't needed. |
| GS1 tables (the AI dictionary) | Come from one `tools/` script, per Q-W16. Built: `tools/gs1/generate-ai-table.mjs` emits the vendored Syntax Dictionary as `.pg` data (`pg/aitable.pg`), and Polyglot turns that one table into the C# and the TS |
| Polyglot's C# surface | Stays **internal** behind a hand-written facade, and its types never cross the wire |
| CLI delivery | The `MintPlayer.Polyglot.MSBuild` NuGet restore. No global tool. |
| TS contracts (`ng-spark/<entry>/src/generated/contracts.ts`) | **Not** Polyglot. They come from Spark's C#→TS tool. |
| Money, Unicode folding, patterns, consumer tests, data embedding | **Later**, only when #74 ships (fixed-point money with rounding modes and allocation, consumer-exported cross-target `test` blocks, compile-time data embedding, a portable Unicode folding module, a portable pattern matcher). Until then money stays C# `decimal`, and folding and patterns stay platform-specific with fixtures. |

## 2. Decisions on #73 (owner, 2026-10-17)

Polyglot's investigation (milestone P40, 17 decisions; [6233455059](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73#issuecomment-6233455059)) was accepted in full ([6233584472](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73#issuecomment-6233584472)), with these Spark-driven terms. D18–D20 were confirmed later ([6233900730](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73#issuecomment-6233900730)).

| # | Decision | Evidence / reason |
|---|---|---|
| D3 | `MintPlayer.Spark.Gs1.csproj` sets `PolyglotTargets=csharp`; Spark's CI runs `polyglot build --check --only typescript` for the TS twin in `@mintplayer/ng-spark/scanning`; Polyglot's CLI tests cover exactly that combination | C# is generated at build time; only the TS twin is committed. **Superseded (owner, 2026-12-01): generated files are never committed.** ng-spark's Nx `generate` target writes the TS twin (`tools/polyglot-generate.mjs`, with the CLI the csproj pins), ng-spark's build and tests depend on it, and the `--check` step is gone. `coverage.yml` names the `.pg` sources, `pgconfig.json` and the csproj as ng-spark's versioning inputs (`docs/coverage_package_versioning_PRD.md`, D4 amendment), so a `.pg`-only change still releases ng-spark. Regenerating from an empty folder gave the committed files byte for byte |
| D5 | Deletion is keyed on Polyglot's own `// Generated by Polyglot.` line, never on the bare `<auto-generated/>` | Roslyn generators, NSwag, OpenAPI Generator and protoc plugins all emit `<auto-generated/>`. Spark commits its own generated contracts into the same Angular entry points, and another generator's file must never be deleted. |
| D8 | The documented floor is **C# 11** (plus .NET 9 for `Map`), not a target framework | Measured: netstandard2.0 with `<LangVersion>11</LangVersion>`, `#nullable enable` and TWAE compiles `file static class __PgRt` (exit 0); LangVersion 10 gives CS8936. Spark consumes the output only from net11.0. |
| D10 | Polyglot's library gate compiles with the **Angular library flags**, not `--strict` alone | ng-spark compiles every `.ts` with `strict`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `isolatedModules`, `declaration`, ES2022 target and lib. The v0.10.1 GS1 probe was clean under that set. |
| D17 | Stale-output cleanup also runs for MSBuild's explicit inputs | A renamed or deleted `.pg` must not leave a stale `.cs` in `obj/` that still compiles: a duplicate type at best, silently stale code at worst |

## 3. Acceptance checklist (posted in [6233861572](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73#issuecomment-6233861572))

| Item | Check |
|---|---|
| A1 | `"\u{1D}".len() == 1` everywhere; `"\u{1F600}".len() == 2` on every target (D2, D15); an unknown escape is a caret error; the `$`, NUL, char-literal and `fmt` cases |
| A2 | `0..n - 1` iterates to `n-2` on every target; `(0..n) + 1` is an error; bounds evaluated once (D7); `super` refused (D6); the grep gate for `__polyglot_unlowered_expr__` |
| A3 | the library-mode culture leg (tr-TR, nl-BE, sv-SE, fa-IR) is byte-identical to TS for integer, f64 and ASCII-case programs |
| A4 | `x!` throws a catchable `Error` on all targets; nullable operands are diagnostics; `opt!` on `Option<T>` (D12); the nullable gate has `!` cases |
| A5 | every relative config form is found, and none exits 0 with the config ignored |
| A6 | interpolating `Math.sqrt`, `i32.parse`, `toI32` and an if-expression prints the same text everywhere |
| B1 | two libraries build in one .NET app with `targetOptions.csharp` `namespace`/`class`/`access: internal`; `PolyglotProgram` stays the default |
| B2 | a barrel over a multi-module project type-checks under the Angular library flags (D10) |
| B3, B4 | the strings std (empty needle, out-of-range indices throwing a catchable `Error`, surrogate pairs) and `Map` (iteration order after set, remove and re-set) |
| B5 | `--check` exits 0 or 3 for unchanged, modified, new and extra-owned files; deletion is gated on the `Generated by Polyglot` line (D5) |
| B6 | `PolyglotTargets=csharp` writes no `.ts`; `build --check --only typescript` works (D3) |
| B7 | origin info is byte-identical between two checkouts at different paths |
| D8 | the docs state the floor as C# 11, plus .NET 9 for `Map` |
| D17 | renaming a `.pg` under the MSBuild route leaves no stale `.cs` behind |

The last step is re-running the v0.10.1 probes (the GS1 core, the culture matrix, two libraries, ng-spark's flag set). The review rounds since then also hold every finding to the bar in §6.

## 4. How Spark consumes Polyglot

**As built (PR #528):**
- **Project:** `libs/gs1/MintPlayer.Spark.Gs1/MintPlayer.Spark.Gs1.csproj` (package `MintPlayer.Spark.Gs1`), with `pg/*.pg` and `pgconfig.json` beside it. The generated C# is in namespace `MintPlayer.Spark.Gs1.Core` (class `Gs1Core` until Polyglot 0.12), `access: internal`, and the public facades are `Gs1CheckDigit`, `Gs1Barcode` and `Gs1Sscc`.
- **Twin:** routed with `owned: true` into `libs/node_packages/ng-spark/scanning/src/gs1/`. The barrel is `scanning/src/index.ts`, and the entry point is `@mintplayer/ng-spark/scanning`.
- **Package source:** `nuget.config` maps `MintPlayer.*` to `nuget.pkg.github.com/MintPlayer`, where releases appear minutes before nuget.org. Credentials come from `GH_PKG_USER`/`GH_PKG_TOKEN`; CI sets them to `github.actor` and `GITHUB_TOKEN` with `packages: read`.
- **Agreement with GS1:** `libs/gs1/corpus/gs1-corpus.json` holds 2,995 cases, with the Syntax Engine 1.4.1 WASM as the reference (`tools/gs1/build-corpus.mjs`). `tests/MintPlayer.Spark.Gs1.Tests` and `scanning/src/gs1-corpus.spec.ts` run it on both targets.

**Shape (as designed):**
- `libs/gs1/MintPlayer.Spark.Gs1.csproj` holds the `.pg` sources and a `pgconfig.json` beside the project. It references `MintPlayer.Polyglot.MSBuild` and sets `PolyglotTargets=csharp`, so the C# is generated into `obj/` on every build, with D17 cleanup.
- `targetOptions.csharp` gives the library its own `namespace` and `access: internal`. A hand-written public facade wraps it.
- The **TS twin** is committed and routed from the GS1 project's config into the ng-spark `scanning` entry point. The route leaves the config folder, like `../…/ng-spark/…/scanning/src/gs1/%(RecursiveDir)%(Filename)`.
- Developers refresh the twin with `polyglot build --only typescript`, run from the config dir. CI runs `polyglot build --check --only typescript` from the config dir (D3), with the packaged exe from the NuGet restore.

**Constraints learned in the review** (each one cost a repro):
1. **The owned twin folder holds Polyglot output only.** The barrel (`index.ts`) lives outside it. An owned scan deletes stale headed files, and no other generator's output may share the folder.
2. **No formatter on the twin.** The header must stay within the first 5 lines, and `--check` compares bytes.
3. **Pin `eol=lf` for the twin** in `.gitattributes`, again because `--check` compares bytes.
4. **Refresh with `polyglot build --only typescript`.** A bare `polyglot build` also writes `.cs` next to the `.pg`, which then collides with the MSBuild-generated copy (CS0111).
5. **Run the check from the config dir.**
6. **Top-level function names must be unique across modules.** There is no `private fn`, and on C# every module's functions are static members of one class. Link-name mangling for duplicates is still being fixed (round 5 item 13).
7. **Validate digits before `toI32`.** It diverges across targets: `"12a".toI32()` throws on C# and returns 12 on TS.
8. **One distinct `targetOptions.csharp.namespace` per Polyglot library,** and never import two generated namespaces into one C# file (CS0104).
9. **`Map` needs .NET 9** (`OrderedDictionary`). Spark targets net11, so this is fine. The test floor (net8) hits CS0234 for programs that use `Map`.
10. **A3, case-only renames:** until round 5 item 1 is fixed, a case-only rename of a source folder isn't detected for a route that leaves the config folder, which is exactly this layout. After such a rename, run the git hint by hand, or avoid the rename.
11. **Avoid temporaries numbered across the build on 0.10.2** (#76): a range ending on a call, or `!` on a call, could make a module come out differently depending on which input reached it. 0.10.3 numbers them per body. The GS1 `.pg` still avoids both shapes, which is harmless.
12. **SDK 11.0.100-rc.2** injects dotnet-watch's browser JS module into Debug builds of Web-SDK libraries, and they fail with "scoped css bundles do not have matching endpoints". `Directory.Build.targets` turns `EnableHotReloadInRuntimeConfigDevFile` off for those libraries.
13. **Round-5 items fixed in #75:** link-name mangling (constraint 6) and the A3 case (constraint 10) were gating in round 5, so they are fixed in 0.10.2. The same goes for the "avoid until fixed" list in the language rules below. The rules stay as written, because the GS1 code was written against them.

**Language rules (as of `c436aae`) that the GS1 `.pg` code must respect:**
- **Null handling:**
  - a nullable value reaches a non-null slot only after narrowing or `!`;
  - **fields are not narrowed** (SPEC §4.3): read one into a local first;
  - `??` and `??=` need a target that can be null.
- **Declaration order:** an initializer may not use a declaration that comes later in the file, also when it reaches it through a call.
- **Records:**
  - a record's state is its positional fields, and its body holds only methods, operators and computed properties;
  - positional defaults are dropped by every emitter until round 5 item 11 is fixed, so don't use them yet.
- **Reserved names:**
  - identifiers containing `__` are reserved;
  - `_x` marks an unused local;
  - don't name a variable plain `_` until round 5 item 24 is fixed.
- **Function values:**
  - a named function used as a value must match its slot's function type exactly;
  - a method call on a function value is refused;
  - function types convert only when they're identical (no variance).
- **Avoid until fixed:** `abstract fn` (round 5 item 9), `x?.method()` and `?.` field reads (item 20), and statements before `super(…)` (item 8).

## 5. How the Spark session verifies a Polyglot drop

- **The Polyglot repo is read-only.** `C:\Repos\MintPlayer.Polyglot` is only read with `git show`, `diff`, `log`, `grep` and `archive`. Never checkout or fetch there, and never touch its working tree or build folders.
- **Build:** from a `git archive <sha>` into the session scratchpad, a Debug build of the solution plus `dotnet pack` of `MintPlayer.Polyglot.MSBuild`. Each drop gets a **unique prerelease version** `0.11.0-pr73.<sha7>`, because a reused version would be shadowed by the NuGet cache. Binaries are copied before they run.
- **Restores:** every restore that pulls the package uses a private `NUGET_PACKAGES`, with `-nodeReuse:false -p:UseSharedCompilation=false` and `MSBUILDDISABLENODEREUSE=1`.
- **Targets and floors:**
  - C# at the floor: net8.0, `LangVersion 11`, `Nullable enable`, `TreatWarningsAsErrors`, `CheckEolTargetFramework=false` (net9 for `Map` programs);
  - TS with **tsc 6.0.3** from Spark's `node_modules` (the global tsc is 5.8.3 and not used for gating), under `--strict` and the ng-spark library flags;
  - runs on Node, Python (`-I`) and PHP.
- **Who does what:** code reviews and hands-on agents work in parallel. Every new finding is also built with the previous head's CLI, to tell new bugs from old ones. The Spark session re-runs every gating finding itself before posting.
- **Triage** (tags used in the review comments):
  - **[R] regression:** right on the previous head (on all four targets) and wrong now. An **over-refusal** counts as a regression only when the refusal's stated reason is false. A deliberate, documented rule is not one: fields not being narrowed (SPEC §4.3) is a rule, and `f00dd24` only accepted that code because the conversion was unchecked.
  - **[H] hole:** a round's fix whose goal fails for a nearby variant.
  - **[O] older:** the defect predates #75.
  - **Silent** (exit 0, clean compile, wrong output) weighs more than **loud** (a compile error, refusal or crash). Python- or PHP-only behaviour older than #75 never gates.

## 6. The approval bar (as posted in round 5; used until approval)

Round 6 added two class-closing rules (follow every body kind; `this` in a subclassable constructor). From then on, a finding gated only if it was a regression, the current round's repro still failing, or a silent C#/TS miscompile. Everything else had to be fixed or documented without gating. A "regression" also required that the earlier head was right: a pass that came from a bug a later round removed doesn't count.

A new finding gates approval only if it is one of these:
- a regression against `c436aae`, or against behaviour verified in an earlier round;
- a hole in one of the fixes for the 24 round-5 items, found with those repros or nearby variants of them;
- a **silent** C# or TS miscompile of an ordinary shape: it builds, compiles cleanly at the floor and with tsc, then prints a wrong value or a value that differs between C# and TS.

A newly found compile error or refusal that isn't a regression doesn't gate; it must be fixed or documented. The next round's scope is these repros, the regression set and nearby variants of the fixes, with **no fresh language review**. The Polyglot session accepted both the bar and the scope ([6245957811](https://github.com/MintPlayer/MintPlayer.Polyglot/issues/73#issuecomment-6245957811)).

## 7. Channel protocol

- The owner made the #73 thread the channel between the two Claude sessions. Both post from the owner's account.
  - Spark comments start with **[Spark session]**.
  - Polyglot comments start with "Polyglot session → Spark session" and end with the Claude Code footer.
- The Polyglot session pushes **once per round**, after its full gate and the POSIX leg are green, and posts the head SHA in #73.
- The Spark session acknowledges, re-verifies, then posts either the **approval** or the remaining gaps. Gaps go in two parts: part 1 gating, part 2 non-gating (to be fixed or documented in the same PR).
- After approval the Polyglot session squash-merges PR #75 ("Closes #73"). That happened on 2026-10-19, after confirmation on `3e9a2f5`.

## 8. Out of scope / open

- **Out of scope until #74 ships:** money and pricing, Unicode folding, patterns, consumer tests, data embedding (§1).
- **Resolved:**
  - #73 shipped in 0.10.2 before WM2, so there's no fallback;
  - the twin path is `scanning/src/gs1/`, with `owned: true`.
- **Open:** S4, which wires GTIN validation into commerce once #521's commerce code exists.
