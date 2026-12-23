# Generated inputs (#932): plan

The evidence, options and proposals (P1–P6) are in [versioning_generated_inputs_PRD.md](versioning_generated_inputs_PRD.md). One
pull request, with this plan and the PRD in it. Code and tests are written first; CI runs the tests.

**Start:** the owner's answers to Q1–Q4, then the spikes. A milestone starts when the spikes it names are done.

## Spikes

Each spike ends with its result written here, also when it fails.

| # | Question | How | Passes when | If it fails | Decides |
|---|---|---|---|---|---|
| S1 | Do folder-level inputs from Nx replace the hand-written lists? | Derive them for the 5 packages. Replay the last 100 commits of mintplayer-ng-bootstrap and 200 of Spark against the hand-written lists | No release fewer than the hand list, and at most 5 in 100 more. `overlay/src/anchored.ts` and `polyglot-generate.mjs` are covered. A published sibling is not pulled in whole: `react-bootstrap` must not release on every ng-bootstrap change | Record files where a sibling is published, folders elsewhere | M2 |
| S2 | Is the npm content hash quiet and complete? | Run the normalisation over the versions compared in PRD §3.2 | It sees #513 and #518; `ng-spark` 22.61.1–22.61.4 give one hash; the only false alarms are the reordering and the stale files | Extend the normalisation; if it stays noisy, only `warn` exists | M4 |
| S3 | Is the PDB hash quiet and complete for .NET? | Release builds of a small library with a source generator: the same source at two commits and two versions; a changed generator body; a changed `.pg` file; a changed embedded resource; an embedded PDB; Windows against Linux | The first pair is equal; each change differs; no generated file but `AssemblyInfo.cs` holds the version (`SearchIndexGenerator` writes a fixed `1.0`; check the generators that come from packages) | Leave the offending files out by name; as a last resort hash the DLL with the settings of the reproducibility test | M4 |
| S4 | Can the server use the inputs in the tag? | Read a tag with an `inputs:` header with today's engine and the new one. Measure the extra tag fetch in the promote and ecosystems jobs on Spark (1,081 tags) | The old engine ignores the header; the fetch adds less than 5 s | Fetch only the last tag of each package on the line | M3 |
| S5 | Does the wider .NET reader stay correct? | Read Spark and MintPlayer.Dotnet.Tools with both versions of the reader and compare references and inputs | Dotnet.Tools gains exactly the `ValueComparerGenerator` edges; every other new input is explained; no cycle appears | Limit it to the import depth that is needed | M1 |
| S6 | Can the default branch's run check a line's packages? | In Spark's master build, compare with the last line tag without releasing | It names a package changed only through an undeclared input, and is silent on a normal commit | The check runs on the line only, and P4 is dropped with a note in the PRD | M5 |

Already answered during the investigation (PRD §3): TypeScript's reordering and its cause, the precision of file-level Nx
inputs, the coverage of the API hash, and all uses of the release decision.

**Order:** S5 and S2 first, because they need no new build. S1 and S3 next, then S4 and S6.

## M1. The .NET reader (P2) — after S5

- [ ] `ProjectReference` and linked items from imported `.props` and `.targets`; `AdditionalFiles`; `;` lists; conditional items.
- [ ] On a line where a packable analyzer reference does not release, its inputs count as its dependents' own
      (`ReleasePlanner.InputsOf`).
- [ ] Tests: `ProjectGraphTests` for each reference form in PRD §3.5; `ReleaseLinesTests` for a generator fix on an older line.

## M2. The derived inputs (P1) — after S1

- [ ] The action reads the generating tasks from Nx after the build. Without Nx, or when Nx fails or takes longer than
      60 s: a note, and no derived inputs.
- [ ] `ManifestPackage.Inputs`, with the rules of PRD §6: union only, `IsInputPath`, no control characters, a cap.
- [ ] The planner adds them, and they reach the notes.
- [ ] Tests: `BuildManifestTests`, `ReleasePlannerTests`, `ReleaseNotesTests`, a refused manifest per rule, and
      `versioning-action`'s own tests.

## M3. The inputs in the tag (P1) — after S4

- [ ] `TagAnnotation` writes and reads `inputs:` before `notes:`, through the server's and the local engine's wire types.
- [ ] `ChangedEcosystems` takes the inputs of the last tag on the line. The promote and ecosystems jobs fetch those tags.
- [ ] Bot dispatch and the upcoming changelog use them too.
- [ ] Tests: `VersionTagTests`, `TagWriterTests`, `ChangedEcosystemsTests`, and the GitWriter's promote, ecosystems and
      conformance tests: both hosts must give the same answer.

## M4. The content hash (P3) — after S2 and S3

- [ ] The npm and .NET fingerprints in `CodeCoverage.Versioning`, without package references (the engine builds on a consumer's runner).
- [ ] `content-hash: <scheme> sha256:…` in the manifest and the tag.
- [ ] `versioning.contentCheck: warn | release`, validated and carried to the server.
- [ ] A warning or a reason names the files that differ. For npm they come from the registry's copy of the last version.
      For .NET only the generator's name can be given.
- [ ] With Q3 answered yes: under `release`, a package with the same content and no other reason is skipped, and the run says so.
      A package that follows a dependency still releases.
- [ ] Tests: missing hashes never release; another scheme never releases; reordering, line endings and versions; a second
      run on the same commit.

## M5. The check on the default branch (P4) — after S6

- [ ] With `versioning.lines`, the run on the default branch warns about packages whose content differs from their last tag on the line.
- [ ] Tests: `ReleaseLinesTests`.

## M6. Documentation and rollout

- [ ] `docs/code-coverage/versioning.md`: how a generated input is found, `contentCheck`, `stableTypeOrdering`.
- [ ] `coverage_package_versioning_PRD.md`: D4 and D6 point here.
- [ ] Rebuild `versioning-action/dist` in the main checkout, and release the action.
- [ ] A check on a real repository before the hand-written lists go: `inputs` stays, `contentCheck: warn` runs, and every warning is explained.

**After the merge**, in this order:

1. mintplayer-ng-bootstrap: a clean build without stale files, and `stableTypeOrdering`. Expect one extra release of the
   packages whose declarations are reordered.
2. mintplayer-ng-bootstrap moves its action pin (three places in `publish-master.yml`).
3. One release of each package, so that its tag holds the new headers. An existing tag has none, and never triggers anything.
4. Remove the `inputs` entries there and in Spark, after the replay in PRD §9.

## Risks

| Risk | Answer |
|---|---|
| A build that is not reproducible releases on every push | `warn` is the default; the scheme number; S2 and S3 |
| A new generated source is unknown until the first release that records it | Its declaration is a change in the package or its project file, which releases by itself; P3 covers the rest |
| Nx's internal API changes | Prefer the `nx show target inputs` command; a failure costs only the derived inputs |
| More inputs release more often | S1's limit, and Q3 removes the releases without content |

## Log

- **2026-12-23:** investigated by four agents, then the main claims were checked by hand: the stale files in the published
  `web-components`, the identical `ng-spark` releases, the version steps against the API hashes, the PDB documents, and the
  generator reference in MintPlayer.Dotnet.Tools. The owner added the .NET source generators and the version rules (PRD §2).
