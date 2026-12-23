# A change that reaches a package through generated files must release it (#932)

- **Status:** proposed, 2026-12-23. The rules in §2 are the owner's. The choices in §7 wait for the owner.
- **Plan and spikes:** [versioning_generated_inputs_plan.md](versioning_generated_inputs_plan.md).
- **Extends:** [coverage_package_versioning_PRD.md](coverage_package_versioning_PRD.md) D4 (what releases), D5 (the server runs no
  consumer code), D6 (the API hash in the tag) and D8 (minor or patch).
- **App:** `apps/CodeCoverage` (production): the engine `CodeCoverage.Versioning`, the server and `versioning-action`.

## 1. The problem

The engine answers two questions from two sources:

| Question | Source | Sees generated files |
|---|---|---|
| Does the package release at all? | `git diff-tree` between the last tag and HEAD, over the package's known input paths | No: git ignores them |
| Minor or patch? | The API hash of the build | Yes |

A package without a reason to release is skipped (`ReleasePlanner.PassAsync`) before its API hash is compared. So a change
that arrives only through a generated, gitignored file releases nothing, and nothing says so.

`versioning.packages.<id>.inputs` works around it by hand. Such a list goes wrong silently, and **both lists we have are
incomplete today**:

| List | Missing |
|---|---|
| `@mintplayer/ng-spark` (this repository) | `tools/polyglot-generate.mjs`, the script that writes the files |
| the fronts in mintplayer-ng-bootstrap | `tools/scripts/build-web-components.mjs` and its `lib/`, `tools/vite/copy-package-json.mts` and `multi-entry.mts` |

## 2. The rules (owner, 2026-12-23)

| What changed since the last release | Version step |
|---|---|
| The target framework, or the major of Angular, React or Vue | major |
| The public API | minor |
| Other code, with the same API | patch |
| Only a dependency | never a major or a minor by itself |

**The version step already follows these rules.** Over all consecutive stable tags of this repository (2026-12-23): 88 minors,
all with a changed API hash; 529 patches, all with the same hash; 1 patch where a hash was missing.

A dependency-only release is a patch. It becomes more only when the dependency changes the package's own public API, or
when it resolves to a prerelease, whose label the package takes on the next minor (D8).

**The defect is the step before it: noticing that something changed.** Two rules are broken there:

1. "Other code → patch" fails for generated code: no change is seen, so there is no release.
2. "Public API → minor" can fire when no API changed, because a compiler wrote the same members in another order (§3.2).

## 3. What was measured

### 3.1 The misses

- **An API change:** mintplayer-ng-bootstrap#518 changed only ui-core. None of the four fronts was released until #520.
- **A markup change:** #513 changed `priority-nav.view.vue`. In `vue-bootstrap` 3.42.0 → 3.43.0, `priority-nav/index.mjs`
  differs and its `.d.ts` does not. The API hash cannot see this one.

### 3.2 Are the builds reproducible?

The last 8 versions of five npm packages were downloaded and compared pair by pair, ignoring the version and the in-repo
ranges in `package.json`.

| Finding | Evidence |
|---|---|
| Two builds of one commit are byte-identical | `vue-bootstrap`, built twice in a clean clone |
| Most differences follow the source | `ng-bootstrap` and `ng-spark`: no unexplained difference in 7 pairs each |
| **TypeScript reorders inferred members** | Proven: one added line in the unrelated `ui-core/accordion` moved a member in `BsAlert…vue.d.ts`. TypeScript 6 orders them by the moment the type was created |
| `stableTypeOrdering: true` removes that | 3.42.0 against 3.43.0: 0 reordered files, only the 3 real changes left. One pair tested |
| **`web-components` publishes stale files** | 3.17.0 has 580 files; 3.18.1 and 3.19.0 have 788. Of the extra files, 207 are under `phone-core/`, which git does not have. Releases built from a remote Nx cache hit have them, fresh builds do not |

The stale files are a defect of their own in mintplayer-ng-bootstrap. The likely cause (inferred, not proven) is that a local
build with leftover files filled the shared cache. A content check would release that package each time the build switches
between a cache hit and a fresh build.

### 3.3 The opposite defect: releases with nothing in them

`ng-spark` 22.61.2, 22.61.3 and 22.61.4 have exactly the content of 22.61.1. Each was released because `package-lock.json`
changed for Mercator, and their notes announce Mercator's 3D features. By the rules in §2 none of them should exist.

### 3.4 What the public API hash covers

The hash is our own code in `CodeCoverage.Versioning/Api`; it uses no package. Both listings are text lines, hashed with SHA-256.

| | .NET (`DotnetApiListing`) | npm (`TypeScriptApiListing`) |
|---|---|---|
| Read from | the metadata of the package's main DLL, per target framework | every `.d.ts` file |
| Order | sorted | as written, so a reordered member changes the hash |
| Left out | method bodies, internal types, attributes, parameter names, nullability | comments, whitespace, private members |

**Generated .NET code:** a public member written by a source generator counts like any other. These do not:

- the attributes a generator writes. `LibraryLayersGenerator` writes only `[assembly: SparkLayer(…)]`, so its output never
  changes the hash;
- internal generated types, such as dependency-injection registrations;
- what a generator package *emits*: its own hash covers only the generator's public classes;
- a second DLL inside the package (`MintPlayer.Spark.Contributions` packs its generator).

That is right for choosing minor or patch: attributes were left out so that an SDK update does not bump every package. It
makes the API hash too weak to decide whether to release.

### 3.5 Source generators in .NET libraries

A generator changes the DLL of every library that uses it. Whether the engine follows depends on how the generator is
referenced:

| The generator arrives by | Followed today |
|---|---|
| `ProjectReference` in the csproj (all of Spark's libraries) | Yes: a packable generator's release releases its dependents, and a non-packable one counts as the library's own source |
| `PackageReference` with a fixed version | Yes: the bump is in the csproj |
| Polyglot `.pg` files inside the project's folder (`Gs1`) | Yes |
| `ProjectReference` in an imported `.props` or `.targets` | **No.** `DotnetProjectReader` reads `ProjectReference` from the csproj only |
| An `AdditionalFiles` item outside the folder | **No**, the kind is not read |
| An item or reference with a condition, or a `;` list with `..` | **No** |

- **A real case, not yet hit:** in MintPlayer.Dotnet.Tools, `eng/valuecomparergenerator.targets` adds `ValueComparerGenerator`
  to `Mapper`, `CliGenerator` and `SourceGenerators`. No release has missed it since the engine runs there.
- **On an older release line:** a generator targets `netstandard2.0`, so it has no platform major and releases only from the
  newest line. On an older line it is skipped, and because it is packable it does not count as its dependents' source
  either. A backported generator fix would release nothing there. Spark has cut no older line yet.

### 3.6 Who needs the answer, and when

| Decision | Build output exists | Knows the last tag |
|---|---|---|
| The release itself (`ReleasePlanner`) | yes | yes |
| Moving a release line (`PromoteService`) | **no** | no |
| The `backport:` labels on a pull request (`VersioningRunService`) | **no** | no |
| Bot dispatch, and the upcoming changelog | **no** | yes |

**With release lines on, a miss is final and silent.** A line that looks unchanged is not pushed, so its workflow never
runs. Anything that needs build output would never get the chance to object. Spark works this way.

### 3.7 What Nx knows

- The inputs of a task can be read (`nx show target inputs`, or Nx's internal `HashPlanInspector`), in 3 to 5 s on a warm
  checkout and up to 277 s on a cold one (Spark).
- **Following every dependency releases too much.** Replayed on the last 100 commits, `react-bootstrap` would release 76
  times, against 64 with the hand-written list. In Spark, `ng-spark` would release 71 times in 200, against 40.
- **Following only the tasks that write into the package's folder fits.** Without Nx's shared globals it gives `ng-spark`
  exactly the releases of the hand-written list.
- **It is only as good as the declarations.** The component compiler reads ui-core files such as
  `overlay/src/anchored.ts`, and its plugin does not declare them.
- **The server cannot do this.** In mintplayer-ng-bootstrap the task exists only after a plugin has run the consumer's code (D5).

### 3.8 Other tools

Lerna, Changesets, Beachball, semantic-release-monorepo, release-please, Nx Release, Turborepo and NBGV all decide from
changed paths, from declared inputs or from change files. None of those checked compares the built package with the last
release. Rush has a plugin that finds undeclared inputs. Nix and Bazel do work from content, and need reproducible builds.

## 4. The options

| | Option | API change | Markup or body change | Release lines and labels | Weak point |
|---|---|---|---|---|---|
| A | A changed API hash releases | yes | **no** | **no** | misses #513; fires on reordering |
| B | A changed content hash releases | yes | yes | **no** | needs reproducible builds |
| C | The action finds the real inputs, for this run only | yes | yes | **no** | wrong when a declaration is wrong |
| C+ | C, and the inputs are **recorded in the release tag** | yes | yes | **yes** | the same; a new source counts from the next release |
| D | Only warn | – | – | – | someone must read it |
| E | The static .NET reader sees more | .NET | .NET | **yes** | .NET only |

No single option meets the issue's "done when":

- A is out as a release reason. It stays what it is, the choice between minor and patch.
- B is the only one that sees every change, but it needs a build.
- C+ and E are the only ones that work before a build, but they trust declarations.

## 5. The proposal: C+ and E predict, B verifies

**Inputs answer early, and the content of the package has the last word.**

### P1. The action finds the inputs, and the tag records them (C+)

- After the build, the action asks Nx which tasks write gitignored files into the package's folder. Their inputs become the
  package's *derived inputs*.
- They are recorded as **folders, not files**: the whole folder of the project that owns the generating task, plus the folders
  of the other declared inputs. This is coarser on purpose. It covers undeclared files such as `anchored.ts`, and it keeps
  the list short. The hand-written list works at this level: for `react-bootstrap` it gives 64 releases in 100 commits, and
  the file-level rule 63.
- Shared globals, `nx.json` and `.gitignore` do not count.
- The tag's annotation gets an `inputs:` header before `notes:`. Older engines ignore an unknown header.
- The planner and the server use the union of the package's own inputs, `coverage.yml`'s `inputs`, and those of the last tag on the line.
  The planner adds the ones found in this run.
- `coverage.yml`'s `inputs` stays as an override. Without Nx nothing is derived, and P3 still covers the package.

### P2. The static .NET reader closes its gaps (E)

- Read `ProjectReference` and linked items from imported `.props` and `.targets` too, and read `AdditionalFiles`.
- Split `;` lists. Count a conditional item as present: one release too many is better than a missed one.
- On a line where a packable generator does not release, its sources count as its dependents' own.

This needs no build, so it also works for release lines and labels.

### P3. A content hash in the tag, as the check on the build (B)

The tag gets a `content-hash:` next to `api-hash:`. It covers what ships, without what the release itself stamps.

- **npm:** the files of the built package. In `package.json`, the version, `publishConfig` and the in-repo ranges are left out.
  Line endings are normalised.
- **.NET: the checksums in the PDB, not the DLL.** A DLL differs on every commit, because the version and the commit are in it.
  The PDB lists every compiled source file with its checksum, **generated files included**. In the three libraries read,
  every document had one: `SparkLayers.g.cs`, `Inject.g.cs` and Polyglot's C# are all there. `AssemblyInfo.cs` is left out. The embedded
  resources, the other packed files and the dependency versions are added. Consumers change no build setting.
- **The hash carries a scheme number** (`content-hash: 1 sha256:…`). Hashes of different schemes are not compared, so an
  improvement of the scheme never releases everything.
- **Only "known, and different" counts.** A missing hash (hand tags, seed tags, every existing tag) is never a reason.

It starts as a **warning** and becomes a **release reason** per repository, once its runs show no false alarm:

| `versioning.contentCheck` | A package whose content changed, while its inputs did not |
|---|---|
| `warn` (the default) | is named in the run's summary, with the files that differ |
| `release` | is released, with that as its reason |

This matches the rules in §2: a change in any other code is a patch, wherever it came from.

### P4. The same check on the default branch, for release lines

With `versioning.lines` on, the default branch's run compares each package with its last tag on the line and warns. It is
the only place where a build exists before a line is skipped (§3.6).

### P5. A reordered declaration is not an API change

- Set `stableTypeOrdering` where the declarations are made. It is a compiler option, so it belongs in the consumer's
  `tsconfig`. The onboarding guide names it.
- Do not sort the lines in `TypeScriptApiListing`. Order means something for overloads, tuples and enum members, and a flat
  list of lines no longer knows which type a member belongs to.

### P6. The notes

- Derived inputs join `PlannedRelease.Inputs`, so the notes list the commits that changed the generator's sources.
- A release for its content alone has no commits to list. Its notes say that the built package changed, and name the files.

## 6. Rules for safety

- Derived inputs come from the branch being built, so they are untrusted: they only **add** to the inputs, never replace them.
- Every path passes `VersioningConfig.IsInputPath`. Control characters are refused too: `\x1e` separates tag records, and
  today's check lets it through.
- The count and the total length are capped. The writer's tag job accepts 256 KiB, and notes alone may be 125,000 characters.
- The manifest's `Version` stays 1: another number is refused by today's server, while an unknown member is ignored. So an
  old action with a new server, and the reverse, both keep working as today.

## 7. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| Q1 | Both halves (inputs in the tag, and the content hash), or only the first? | **Both.** The inputs alone depend on declarations, which were incomplete in both repositories |
| Q2 | Does the content check start as a warning? | **Yes.** `web-components` would release falsely until its build is clean (§3.2) |
| Q3 | Should a package whose content is **the same** be skipped, although an input changed (§3.3)? | **Yes, once the hash is trusted**, and with the same setting. It follows from the rules in §2. It is a second change of behaviour, so it is not part of the fix unless you say so |
| Q4 | May issues be filed in mintplayer-ng-bootstrap for the stale files and for `stableTypeOrdering`? | **Yes**, two issues. The first is a published defect today |

## 8. Out of scope

- The hand-written `inputs` in both repositories. They stay until the acceptance below is met, then they go.
- Undeclared inputs in the Nx cache (#774). P3 reports their effect on a package; it does not repair the cache.
- Generators that come with the .NET SDK. `global.json` rolls forward by itself, so a new SDK can change generated code
  without a commit. That is no change in this repository.

## 9. Acceptance

From the issue, made testable:

- [ ] A change to only the sources of a generated file releases every package that ships it, without a list in `coverage.yml`:
      once for an API change (minor) and once for a markup change (patch).
- [ ] The same for a source generator that a library gets through an imported `.targets` file.
- [ ] Two runs without a relevant change release nothing, also when the build order or the Nx cache differs.
- [ ] The release lines and the `backport:` labels are right for such a package.
- [ ] An undeclared input is reported by name.
- [ ] The `inputs` entries are removed in both repositories, and a replay of the last 100 commits gives no release fewer.
