# Mercator: plan

The PRD is [mercator_PRD.md](mercator_PRD.md). **Each stage is its own pull request** (D2, owner 2026-11-29). Stage *n* is
on the branch `feat/mercator-stage-<n>`. Each milestone ends type-checked and demoable. The tests run once, at the end of
the stage (D25). The stage pull requests form the GitHub stack [#737](https://github.com/MintPlayer/MintPlayer.Spark/stack/737)
on master: #730 (Stage 0), then #732 (Stage 1); a later stage joins it on top (PRD §6).

### Log

- 2026-11-29:
  - Research by three agents: Pythagoras and the Belgian deliverables, file formats and licences, and web CAD
    engines (PRD §2).
  - Grill Q1–Q8 (PRD §8), giving D1–D8.
  - Mine: D9–D27, spikes S1–S12, stages 0–9.
  - PRD and plan written on `feat/mercator-stage-0`.
  - Owner: overlap with Iconic may be split off. Measured on `feat/iconic` (PRD §2.5): document hosting and touch
    interaction overlap, and the engine does not. That became D28 and the "Editor blocks" piece of work below.
  - ~~**NEXT:** the owner answers PRD §9.~~ Superseded by the grill round below.
- 2026-11-29, grill round 2 (Q9–Q15, PRD §8):
  - D11: linked (Pythagoras, the default) or free (AutoCAD) linework, per drawing.
  - §6: surveying moves before annotation.
  - D26: public from Stage 1, drawings owner-only, sharing in Stage 4.
  - D29: small quotas.
  - S4: public and generated samples.
  - D30: one command registry with three views.
  - D10: the default angle unit follows the regional pack.
  - D15: organisations come from `MintPlayer.Spark.Organizations`.
  - ~~**NEXT:** Stage 0 starts with S1 and S4. The only open item in §9 is the trademark and domain check.~~
    Superseded by the rename below.
- 2026-11-29, rename (owner): Jalon becomes **Mercator**, always hosted at `mercator.mintplayer.com` (D8). The docs,
  libraries (`libs/mercator/*`, `@mintplayer/mercator-*`), the xdata name and the branch (`feat/mercator-stage-0`)
  follow.
  - ~~**NEXT:** Stage 0 starts with S1 and S4, the two spikes that can change D7 and D9. §9 has no open questions.~~
- 2026-11-29, Stage 0 built (owner: "Run the spikes and implement all milestones"):
  - App skeleton, drawing service, live channel, the four libraries and the lab pages.
  - Spikes S1, S2, S3, S4, S6 and S7 run. The results are in PRD §5.1, and all six are a go. D9, D13, D16, D18 and
    D20 were revised from them:
    - S3 replaced spatial chunks and patch scripts with id-prefix chunks and an in-memory merge.
    - S6 rejected SharpProj, so transformations move to the browser (proj4js with geotiff.js and NGI's grid,
      0.064 mm from PROJ).
    - S4 found ACadSharp's DXF attribute and SEQEND gap (PRD §9 item 7).
  - Moved out of Stage 0, each into the stage where its feature lands:
    - **S3:** the load from IndexedDB → Stage 1; viewer latency → Stage 4.
    - **S6:** NGI's own test points and hBG18 → Stage 3.
    - **S7:** stroke and outline text, linetypes with shapes, hatch patterns → Stage 4.
  - ~~**NEXT:** the owner's steps and the upstream question; me: the Editor blocks once #699 merges, then Stage 1.~~
    Superseded by the grill round below.
- 2026-11-29, grill round 3 (Q16–Q28, PRD §8):
  - **D28, the Editor blocks (SC):**
    - SC is its own PR from master, written anew with Iconic's code as the reference, and it holds all of D28.
    - #699 adopts SC by rebasing onto master.
    - After SC merges, this branch is rebased onto master. That is a force-push, so it needs the owner's word.
  - **D9, our own DWG/DXF library** in Polyglot (`.pg` → TS + C#), in Stage 1's PR:
    - Import and export run in the browser only.
    - ACadSharp is the reference and no longer a dependency.
    - It waits for MintPlayer/MintPlayer.Polyglot#83 (filed 2026-11-29); items 1–3 block the first module.
    - CI checks what we write with ezdxf and LibreDWG; the owner checks it in TrueView/ODA once per stage.
  - **D13:** a full replace is sent gzip'd, with a cap on the decompressed size.
  - **D16:**
    - Point symbols have a fixed screen size (0.25rem) and a fixed paper size in print.
    - Stage 1's frame gate is at 100k entities; 1M is best-effort, with the raster worker in Stage 5.
  - **D20:** the NGI grids are downloaded at build time against a pinned SHA-256.
  - **D31:** the lab pages exist in dev builds only.
  - **S13:** our TS DWG reader on a phone, first in Stage 1.
  - **NEXT:**
    - Me: the SC PR from master (below).
    - Polyglot: #83's blockers, worked in that repository.
    - Then: rebase this branch onto master once SC merges (the owner's word for the force-push), then Stage 1.
    - The owner: the phone measurements and TrueView/ODA (PRD §9 item 8).
- 2026-11-30, S13 on desktop (PRD §5.2):
  - Our reader reads a 1M-entity DWG R2018 (86.4 MB) in a Chrome worker in 11–13 s. The worker heap peaks at 761 MB,
    and the document holds 479 MB.
  - Handles stay `i53`: with `bigint` the read is about 20 % slower and the peak 22 % higher.
  - ~~**NEXT:** the owner: S13 on a phone; me: the rest of the reader, then S4's conformance.~~ Carried into the entry
    below.
- 2026-11-30, the DWG reader, batches 1–3 (`6443494bc`, `688ace825`, `5034b94a8`; local commits, not pushed). The
  state, the ACadSharp defects it fixes and the Polyglot gaps are in PRD §5.3.
  - Polyglot#83 closed. The library builds on Polyglot 0.10.8. The gaps found since, #89–#99, are filed and worked
    around.
  - Batch 1: ELLIPSE, SPLINE, SOLID, TRACE, 3DFACE, RAY, XLINE, the heavy POLYLINEs and their VERTEXes.
  - Batch 2: the DIMSTYLE, UCS, VIEW, VPORT and VP_ENT_HDR tables, and MLINESTYLE.
  - Batch 3: LAYOUT, PLOTSETTINGS, GROUP, XRECORD, MLEADERSTYLE, ACDBDICTIONARYWDFLT, ACDBPLACEHOLDER, DICTIONARYVAR,
    SCALE, SORTENTSTABLE, DBCOLOR, IMAGEDEF, IMAGEDEF_REACTOR and RASTERVARIABLES.
  - Checked against the five DXF twins: every entity of the types read, and every object reached from the tables,
    block records and root dictionary.
  - The owner: "I'll do the phone test later" (S13 on a phone). I walk them through it when they ask, the dev host's
    LAN or tunnel access included.
  - ~~Batch 4 started, not committed.~~ Done in the entry below.
  - ~~**NEXT:** me: batch 4, then batch 5; the owner: S13 on a phone.~~ Carried into the entry below.
- 2026-11-30, the DWG reader, batch 4 (`8698297b9`; local, not pushed). It adds the seven DIMENSIONs and ARC_DIMENSION,
  LEADER, TOLERANCE, SHAPE, MLINE, VIEWPORT (with a layout's last active viewport) and HATCH.
  - The twins check every new type but ARC_DIMENSION, which the samples do not have.
  - The four ACadSharp readings, checked against the twins (PRD §5.3):
    - A dimension's bit 1 is DXF 70's 32, as the ODA specification has it. Every twin dimension has the 32.
    - A multiline's open/closed short is its whole 71. ACadSharp drops the cap bits.
    - ACadSharp is right that an R2010+ leader has no annotation box. Read anyway, it puts the bits after it off.
    - R13–R14's leader DIMGAP is dropped, not written into the shared style.
  - Two more ways the twins differ from the DWGs:
    - a leader's hook line start;
    - the AC1015 viewports' regenerated ACAD_XREC_ROUNDTRIP records.
  - ~~**NEXT:** me: batch 5, then R2007, the DXF reader, the writers and S4's conformance; the owner: S13 on a phone.~~
    Carried into the entry below.
- 2026-11-30, the DWG reader, batch 5 (`e009a995c`, `e9a0352e8`, `1b745db61`, `0afe5af50`; local, not pushed).
  - It adds:
    - IMAGE and WIPEOUT;
    - PDFUNDERLAY with its PDFDEFINITION;
    - MESH;
    - REGION, 3DSOLID and BODY, with their ACIS data, wireframe and GUID;
    - MULTILEADER with its own context. All 15 per sample match their twins, apart from the R2000 index-only colours
      (PRD §5.3).
  - The twins check every new type but BODY, which the samples do not have. Three findings (PRD §5.3):
    - **An image's reactor** is owned by the image, as ACadSharp's setter makes it; the builder had left it ownerless.
    - **A wipeout's boundary:** the twin closes it by repeating the first vertex, which the DWG does not store.
    - **Solids:**
      - AC1015 keeps SAT text. It matches the twin's byte for byte, except the header's date, which only that DWG keeps.
      - AC1018 and AC1024 keep binary SAB, which AutoCAD writes into the DXF as SAT. They are checked through the
        header and the end-of-data marker.
  - Polyglot#89 has a new comment: a second shape of the same dropped literal suffix.
  - ~~**NEXT:** me: the rest of batch 5 (ACAD_TABLE, with TABLESTYLE, CELLSTYLEMAP, TABLECONTENT and TABLEGEOMETRY).~~
    Done in `0afe5af50`. ACadSharp's DWG reader reads ACAD_TABLE and TABLESTYLE; it has no reader for a standalone
    CELLSTYLEMAP, TABLECONTENT or TABLEGEOMETRY, so neither has the port.
    - **ACAD_TABLE:** the older cell format until R2007, the table content from R2010. The table also keeps what
      ACadSharp's readers drop: a value's object, a cell's block and its style override.
    - **TABLESTYLE:** the row styles until R2007, the cell styles from R2010.
    - The twins write the older format in every version. Every sample's two tables and its table style match them,
      with three allowances (PRD §5.3):
      - the 16-bit 177;
      - visibility overrides AutoCAD leaves out;
      - R2010's None fill colour, which reads as RGB 0 as in ACadSharp.
    - Also fixed: the multileader's arrowheads are read through R2007 (ACadSharp's R2007Pre), not only before it.
    - Polyglot#99 (an enum member named String) is worked around.
  - ~~**NEXT:** me: R2007 (AC1021), then the DXF reader, the writers, and S4's conformance.~~
    Done in `103c5560f`: R2007's file header, page map and section map, LZ77 AC21 and the de-interleaving.
    - sample_AC1021 reads without an error, and its twin joins the header, entity and object comparisons.
    - The R2007 twin writes a table cell's override flags as the 32-bit group 91, not the 16-bit 177 (PRD §5.3).
- 2026-12-01, Polyglot 0.10.9 (MintPlayer/MintPlayer.Polyglot#100, P43), which fixes #85–#99.
  - `2606c9ed7`: the upgrade alone. The C# `class` option is gone, the TS std helpers moved to `src/generated`, and
    the 52 tests pass unchanged.
  - `2b8a01abc` removes the workarounds for #89 and #91–#99 (PRD §5.3).
- 2026-12-01, the DXF reader, batch 1 (PRD §5.4): the stream readers, the header and the classes.
  - The mapping goes through Polyglot's `Meta.members` over ACadSharp's attributes (`attributes.pg`), not hand-written
    assign functions. `CadHeader` carries `CadSystemVariable` on every member ACadSharp maps, 249, 15 of them new.
  - The six twins' header and classes read as the files have them, ASCII and binary.
  - Also fixed: the DWG builder put DIMLDRBLK's block into `dimensionBlockName` (ACadSharp's defect); it is
    `arrowBlockName` now.
  - Polyglot#101 filed: a cross-namespace call in a C# string interpolation.
- 2026-12-01, ACadSharp's defects reported upstream (owner: "for decency", only those certainly genuine).
  - ACadSharp master was still `4ef6c6a`. A throwaway console that references its csproj ran it on its own samples,
    which `samples/sample_base/save_samples.lsp` saves from AutoCAD 2025. Every claim and every repro snippet was
    checked that way first.
  - Three of PRD §5.3's rows did not hold, and `a94b43ebd` corrects them: ACadSharp reads PDFDEFINITION right; it
    drops a leader's DIMGAP, as we do; no sample tells the multileader style's 272/273 order.
  - Filed: DomCR/ACadSharp#1434–#1439, and a comment on #1255 (MLINE, closed while master still has it). The owner
    asked for "Authored by Claude Code" at the bottom of each issue. Recorded in `394744ec5`.
- 2026-12-01, the DXF reader, batch 2, steps 1 and 2 (PRD §5.4).
  - `2c203213c` splits the builder as ACadSharp does:
    - `io/documentbuilder.pg` holds the templates and the shared `CadDocumentBuilder`; they use each other, so they
      stay one module.
    - `DwgDocumentBuilder` adds the header handles and the block records' BLOCK and ENDBLK.
    - `DxfDocumentBuilder` adds a missing `*Model_Space`, the model space entities and the orphan owners.
    - The DWG object reader tests pass unchanged.
  - `b714efe52` puts ACadSharp's DXF attributes on the model (894, by script, member by member) and builds a map for
    each of the 84 concrete object classes. Checked against ACadSharp's own `DxfMap.Create<T>()` dump: same subclasses,
    order and members, less what PRD §5.4 lists.
  - Polyglot#102 filed (an unqueried attribute's TypeScript import) and worked around; #103 filed (the maps' setter
    size, 435 KB minified).
  - ~~**NEXT:** me: the TABLES section, then BLOCKS, ENTITIES and OBJECTS.~~ Carried into the entry below.
- 2026-12-01, generated files are never committed (owner: "all generated files need to be gitignored everywhere").
  - `f0d02404e`: Mercator's TypeScript twin, `libs/mercator/cad/src/generated`, is gitignored.
    - The Nx target `@mintplayer/mercator-cad:generate` writes it, through `tools/polyglot-generate.mjs` with the CLI
      that `Mercator.Cad.csproj` pins.
    - The library's new `build` (a type-check) and its `test` depend on that target. The app's build reaches it
      through `^build`, and its serve through `^generate`.
    - The library has `implicitDependencies: ["Mercator.Cad"]`, so a `.pg` change still makes it affected.
    - CI's freshness check is gone.
  - `042087384` and `ecb685baa` did the same for the GS1 twin in ng-spark, on this branch, as the owner chose.
    - The versioning engine counted only ng-spark's own folder as its inputs, so it gained
      `versioning.packages.<id>.inputs`. Without it, a GS1 `.pg`-only fix would not have released ng-spark.
  - Regenerating each twin from an empty folder gave the committed files byte for byte.
  - Rules: CLAUDE.md, "Generated files are never committed".
- 2026-12-01, the DXF reader, batch 2, step 3a: the TABLES section (`ee2802d09`, PRD §5.4).
  - The section reader base, the nine table readers, the orphan TABLE recovery, and the document built through
    `DxfDocumentBuilder`.
  - The twin comparison found four ACadSharp defects (PRD §5.4) and fixes them:
    - DIMSTYLE's omitted AutoCAD defaults;
    - the layer plot style the DWG reader drops;
    - the line type segment style;
    - the block record preview cut to its last 310 chunk.
  - `dxftables.test.ts` compares all 632 table entries of the six twins with their DWG. It allows only the
    differences inherent to the files.
  - Polyglot#104 filed: TypeScript keeps a field narrowed across a method call (TS2367). Worked around with a local.
- 2026-12-01, the DXF reader, batch 2, step 3b: the BLOCKS and ENTITIES sections (`7aaf768b1`, PRD §5.4).
  - Every entity type's reader, ACAD_TABLE included. DIMENSION, POLYLINE and VERTEX look ahead for their class (the
    typed design), with ACadSharp's rules, before R13's included.
  - Deviations, each recorded at the code and in PRD §5.4:
    - the measurement (42) is read;
    - a cell value's object (330) is found;
    - an entity without a layer, line type or style gets 0, ByLayer or Standard, which ACadSharp's default objects
      become in its document.
  - `dxfentities.test.ts` compares 2,154 entities with their DWG twins. Every remaining difference has a recorded cause,
    and the test pins its count:
    - OBJECTS not read yet;
    - ACadSharp's own DXF behaviour, kept;
    - ACadSharp's DWG reader;
    - AutoCAD's omitted defaults;
    - format differences.
  - The R12 sample is counted where ACadSharp puts its entities. The twins' notifications are ACadSharp's.
  - Two port defects found by the twin check and fixed: the measurement was skipped as ACadSharp does, although the
    model keeps it; and entities without a layer, line type or text style were left null.
- 2026-12-01, ACadSharp #1426 ported (`39a8d66a4`, owner: "yes"): a blank table entry name is passed over with a
  warning, and the table names the entry. `isBlank` follows .NET's white space.
  - That commit left `dxfreader.test.ts` red: the shape files' two text styles have no name, so every sample now warns
    twice. `a1c60f2fd` fixes it (the object families, below).
- 2026-12-01, step 3c, OBJECTS, and ACadSharp's field defects fixed: `a1c60f2fd` (PRD §5.4).
  - The owner, asked whether to fix or keep ACadSharp's field-level DXF defects: "fix the defects in our code".
    Each fix follows the DWG twins; the list is in PRD §5.4.
  - What it holds:
    - `dxfobjectsreader.pg`: the 18 types the model has (the DWG reader's set). Every other type, TABLECONTENT
      included, reads as an unknown object. `dxfreader.pg` reads OBJECTS; ACDSDATA is still skipped.
    - The reader takes in its own code what `attributes.pg` leaves to the readers: layout name (1), multiline style name
      (2) and count (71), scale name (300), multileader block scale (47/49/140), paper image origin (148/149).
    - It also ports the plot settings setter checks (142 and 143 must be > 0, 78 must be ≥ 100), with ACadSharp's
      error notification.
    - `documentbuilder.pg`:
      - a dictionary's entries are read as a name, then the handle (`addEntry(name, null)`, `setLastEntryHandle`);
      - a multiline element's line type by name;
      - a content format's text style by name (`textStyleName`);
      - the table style's `createCurrentCellStyleTemplate`.
    - `dxfentities.test.ts`: the "objects unread" allowance is gone, and it passes. Every entity matches its DWG twin.
    - `dxfreader.test.ts`: the OBJECTS notifications are checked by family against the file itself:
      - each unknown type once per object;
      - each named handle an object the model lacks, or absent;
      - the counts pinned per twin.
      It passes.
    - `dxfobjects.test.ts` (new): the objects reached from the root dictionary and the extension dictionaries, paired
      by path. 1,051 are compared and all of them pair. Each known difference is counted and checked where it can be.
      From R2010 the DWG holds its own cell style format, the DXF only the legacy rows: `format: r2010 cell styles`.
    - `dxfentities.test.ts`: 2,166 entities, no ACadSharp allowance left.
  - Evidence: ACadSharp's own DXF notifications came from a throwaway console at the pin
    (`<scratchpad>/acadnotes`, with modes `handles` and `xrecord`). `notediff.mjs` diffs them against ours, and every
    difference has a cause (PRD §5.4).
- 2026-12-01, R12's defects fixed, by the same decision (PRD §5.4, "R12"). R12 has no DWG twin, but sample_AC1009 is
  sample_AC1015's drawing, and its entities keep their handles. A throwaway probe paired them with the R2000 DWG by
  handle and class, member by member, and every difference left is R12's format.
  - Fixed: a base subclass's groups (arc centre, dimension 13/14), the dimension class from the flags' low four bits
    (131 read), polylines and vertices in the classes their flags name, an insert's ATTRIBs and SEQEND, templates for
    the handle-less vertices and SEQENDs, the VIEWPORT's MVIEW data, line types BYBLOCK and BYLAYER, the DIMSTYLE's
    DIMBLK name (typed as a handle: `valueAsHandleText`) and R12's arrow names without their underscore.
  - Every version: a 2D polyline's vertex starts with the polyline's default widths.
  - `dxfentities.test.ts`'s R12 test now compares with the DWG: 224 entities field by field and 23 LWPOLYLINEs vertex
    by vertex, with R12's conversions and missing groups counted, and the warnings pinned.
  - `dxfreader.test.ts`: the version test's title said R12 is refused; it refuses versions before AC1002.
  - Checks: the Mercator CAD suite (12 files, 70 tests), `tsc` and `dotnet build Mercator.Cad` pass.
  - Committed: `27d60d035` (code), `b3549d09a` (docs).
- 2026-12-01, step 3d, the data storage (PRD §5.4): `datastorage.pg` (the model), `dxfacdsdatareader.pg` (ACDSDATA;
  `skipSection` is gone) and `prototype1breader.pg` (the DWG's AcDsPrototype_1b, which the DWG reader skipped). The
  builder's `buildDataStorage` gives the 3D solids and regions their ACIS data from R2013.
  - Scope: the plan named the DXF section only. Reading it alone would have made the R2013+ twins differ by our own
    omission, so the DWG side came in the same step.
  - Evidence, from a throwaway probe: the DXF's and the DWG's records have the same length for all six R2013/R2018
    geometries, and the same bytes from the SAB's asmheader record on. Only each save's header differs: its date, and
    R2018's region, which the DXF keeps in R2013's ACIS format and the DWG in ASM 230's.
  - ACadSharp defects fixed: a schema's second property taken into its first; ASM's SAB ("ASM BinaryFile") taken for
    SAT text by `IsBinary`. The DWG reader warns where ACadSharp's throws and drops the whole storage.
  - Tests: `dxfentities.test.ts` counts the 6 SAB headers as `save: sab header`; `objectreader.test.ts` compares each
    R2013+ DWG geometry with its twin's ACDSDATA record (`acdsAsmData`). `vitest.config.ts` sets a 30 s timeout: the
    entity twin check took 2.6 s alone and 5.5 s beside the object reader's test, past the 5 s default.
  - Committed: `723add101` (code), `699ba394a` (docs).
- 2026-12-01, step 4, the whole-document twin check (PRD §5.4, "The whole document"): `dxfdocument.test.ts` (new)
  compares the header member by member, and walks everything the document reaches. Each object reached is either
  compared by a twin test, or embedded in an owner and compared there (486 roots).
  - Throwaway probes compared the header, all reachable objects by handle and class, and the embedded objects
    leaf by leaf (`<scratchpad>/zz-doc.test.ts`, deleted).
  - Defects fixed, each with its evidence at the code and in PRD §5.4:
    - Header: the DWG's universal dates, INTERSECTIONCOLOR, the DIMLTYPE/DIMLTEX names, MEASUREMENT (template
      section) and LASTSAVEDBY (summary info). The model's four unmapped R2004+ variables, DIMMZF/DIMALTMZF at 100,
      and dates rounded to the millisecond.
    - Multileader: the text rotation is radians, and the leader line defaults are straight and ByBlock.
    - Tables before R2010: the DXF cell groups 140, 144, 170, 177, 91 and 284–289, the DWG cell visibility polarity,
      and the DWG override bits.
    - The date cell value, and the DWG block's has-attributes bit.
  - Test changes:
    - `dxfobjects.test.ts` also walks the tables' and the attributes' extension dictionaries: 1,051 → 1,102, all
      equal.
    - `dxfentities.test.ts`: `format: table` 18 → 15; the pre-R2010 override flag now matches.
    - `dxfreader.test.ts`: ACadSharp's 92/310 notifications are gone.
    - `dxftables.test.ts`: the mzf skip is gone.
  - Left open, for the owner: the R2010+ table content. The DXF keeps it as AutoCAD round-trip data (TABLECONTENT and
    TABLEGEOMETRY through ACAD_XREC_ROUNDTRIP, CELLSTYLEMAP for the style), and nothing reads it: 4,293 leaves,
    `dxf: r2010 table content`.
  - Checks: the Mercator CAD suite (13 files, 72 tests), `tsc` and `dotnet build Mercator.Cad` pass.
  - Committed: `70bab14e3` (code), `aeff3b401` (docs).
- 2026-12-01: the R2010+ table content's round-trip objects, read before the squash as the owner asked. The work in
  progress was pushed as `c868e1c8e` (draft PR #732, based on `feat/mercator-stage-0`); the rest is in the commit
  after it. PRD §5.4, "The table content from R2010".
  - The DXF: `dxftablecontentreader.pg` reads TABLECONTENT, TABLEGEOMETRY and CELLSTYLEMAP from R2010, each block
    stopping at its END or the object's end. `readCadValue` moved to `DxfSectionReaderBase` and stops at a 0.
  - Shared: `CadTableContentTemplate` and `buildTableContentParts`. `TableEntity.content` is a `var`, and
    `TableGeometry` and `CellStyleMap` are new models. `applyRoundTripTables` (documentbuilder.pg) embeds the content
    and gives the cells their geometry; both builders call it.
  - Found: every DWG twin holds the same ACAD_XREC_ROUNDTRIP records and its own TABLECONTENT/TABLEGEOMETRY objects
    (sample_AC1024: 1863/1864). The DWG table's own content differs from the round-trip one in two ways:
    - a multi-content cell is one anonymous block (A35 cell 1,4: `*U25` = MTEXT "Cell with 2 blocks" plus two
      my_block inserts; the round-trip has the three contents);
    - merge-covered cells (528 rows 4–5) keep an empty value content.
  - So the DWG reader applies its round-trip objects too (`readTableContentObject`, `readTableGeometry`). It reaches
    them by enqueuing an XRecord's object handles, which were read from its data and never queued (ACadSharp's
    defect too); that was why 1863/1864 were "not found".
  - The DWG has no CELLSTYLEMAP (class 509, 0 instances; the style's extension dictionary is empty): its TABLESTYLE
    holds the cell styles itself. Only the DXF reads the map, and its table style takes the map's cell styles in place
    of its legacy rows (`CadTableStyleTemplate.useRoundTripCellStyles`). A DWG reader for it was written and removed,
    since no sample can check its format.
  - The colour "None": CMC method 0xC8 reads as index 257 (kACInone), as the DXF writes it, not as true-colour black.
  - Tests:
    - `dxfdocument.test.ts`: `dxf: r2010 table content` (4,293) is gone. The round-trip TABLEGEOMETRY is a new root,
      compared, so 492 roots.
    - `dxfobjects.test.ts`: `format: r2010 cell styles` (12) became `format: r2010 table cell style` (3); the map is
      one save's own (round trip 18 → 21).
    - `dxfreader.test.ts`: from R2010 the round-trip types are the model's; families 52/70/no XRecord references.
    - `objectreader.test.ts`: cell 1,4's contents are checked against the DWG's `*U25`; the fill exception is 257.
  - Checks: the Mercator CAD suite (13 files, 72 tests), `tsc` and `dotnet build Mercator.Cad` pass.
- 2026-12-01: the DXF writer, batch 1: the stream writers (ASCII, binary), the writer configuration, and the HEADER and
  CLASSES sections. PRD §5.5.
  - New: `io/dxf/dxfstreamwriter.pg`, `io/writerconfiguration.pg`, `io/dxf/dxfwriter.pg` (`writeDxf`).
  - Departures from ACadSharp, each at the code and in PRD §5.5: the doubles' text, CR LF everywhere, an empty chunk, no
    version before R13, a header true colour as its nearest index, an unset date left out.
  - Test: `dxfwriter.test.ts` (7 tests). Each twin's header and classes, written as ASCII and binary and read back, are
    the same in all six versions.
  - Polyglot: MintPlayer.Polyglot#106 (a statement `match` with `_` on C#, worked around) and #107 (`for` over a `Set`).
  - Checks: `dxfwriter.test.ts`, `tsc` and `dotnet build Mercator.Cad` pass.
- 2026-12-01: the DXF writer, batch 2: TABLES. PRD §5.5, "Batch 2".
  - New: `io/dxf/dxfsectionwriter.pg` (the section base, `writeMap` through the class maps), `io/dxf/dxftableswriter.pg`.
    `Color.toCmValue` and `Transparency.toAlphaValue` (color.pg).
  - Departures from ACadSharp, at the code and in PRD §5.5: every group the reader reads, AutoCAD's R2007 groups from
    R2007, the layer's plot style, the table's extended data, a segment's text, the dimension style's 90 and 69/70,
    the shape files, an extended data layer, the CMC colour, an owner of 0.
  - Test: each twin's TABLES, spliced into AutoCAD's file, reads to the same document (`dxfwriter.test.ts`, 9 tests).
  - Checks: `dxfwriter.test.ts`, `tsc` and `dotnet build Mercator.Cad` pass.
- 2026-12-01: the DXF writer, batch 3a: BLOCKS and ENTITIES. PRD §5.5, "Batch 3a".
  - New: `io/dxf/dxfentitywriter.pg` (the entity writer, `DxfBlocksSectionWriter`, `DxfEntitiesSectionWriter`);
    `writeLayout`, `writeMembers` and `dxfValueKey` in `dxfsectionwriter.pg`; `writeShapes` defaults to true.
  - Each entity in AutoCAD's layout, group by group as the six twins have it. The MULTILEADER's context data and the
    ACAD_TABLE's cells are not written yet (3b, 3c).
  - Fixed on the way, at the code and in PRD §5.5:
    - a reactor added twice;
    - a mesh's zero counts and crease count;
    - a gradient colour's 421;
    - an R2018 attribute's 72;
    - a polyface mesh's 71.
  - Tests:
    - `dxfwriter.test.ts` (10 tests): each twin's TABLES, BLOCKS and ENTITIES, spliced into AutoCAD's file, read to the
      same document.
    - `dxfreader.test.ts`: ACadSharp's polyface 71 report is gone.
    - `dxfentities.test.ts`: 10 fewer gradient differences against the DWG.
  - Checks:
    - pass: the writer, reader, entities, document, objects, tables and DWG object reader tests;
    - `tsc` and `dotnet build Mercator.Cad` pass.
- 2026-12-01: the DXF writer, batch 3b: MULTILEADER. PRD §5.5, "Batch 3b".
  - The context data, leaders and lines in AutoCAD's order, with its version gates (270, 271–273 from R2010; 295 from
    R2013).
  - Written, and now read by the DXF reader as the DWG reader reads them:
    - the block content and its attributes;
    - the arrowhead;
    - the breaks;
    - the column sizes;
    - the lines' own properties.
  - The context's block colour has its DXF code (93).
  - Tests (`dxfwriter.test.ts`, 11 tests):
    - the splice test compares the multileaders' context data;
    - a new test changes two twins' multileaders and reads them back.
  - Checks: pass: the writer, map, reader, entities, document and DWG object reader tests.
- 2026-12-01: Polyglot 0.10.11 (MintPlayer/MintPlayer.Polyglot#109 and #110, P44). It fixes the gaps found on 0.10.9:
  #101–#104 and #106–#108. PRD §5.3.
  - #108 filed: a TypeScript narrowing cast split a binary operand: `(i16)(flags & 0xFFFF)` gave 61152 where C#
    gives -4384. The ACAD_TABLE writer's 177 hit it.
  - Every workaround is gone:
    - #101: the version name's local;
    - #104: the three locals;
    - #106: the match expression and the eight named cases;
    - #102: the lists carry ACadSharp's `DxfCollectionCodeValue`. 13 lists have one; ACadSharp's other 13 are on
      classes the model does not have.
  - `"sourceRoot": "pg"`: the C# namespaces lose the `Pg` segment (`Mercator.Cad.Io.Dxf`). Nothing outside the
    generated code named them.
  - #103: `dxfmaps.ts` is 243 KB minified (was 438 KB), 17 KB gzipped (esbuild 0.28.2).
  - Checks: pass: the reader, tables, entities, objects, writer, map and document tests; `tsc`; `dotnet build`.
- 2026-12-01: the DXF writer, batch 3c: ACAD_TABLE. PRD §5.5, "Batch 3c"; what is left is #733.
  - The table and its cells in AutoCAD's layout. Before R2010 the twins' tables 528 and A35 equal AutoCAD's group for
    group; from R2010 the older cells are derived from the content where the twins show how.
  - The table's overrides (93–96) are their flags, with their values in the content's style override before R2010
    (owner: "Keep them"). The DWG reader keeps all of them, the DXF reader the margins and the rows' text heights; from
    R2010 neither keeps them. The DXF lists the heights data, title, header, against their bits' title, header, data.
  - Before R2010 the builder makes the merged ranges from the cells' spans.
  - Tests: the splice test compares the table's content (the `notYet` skip is gone); the 41 is no longer reported;
    the entities test's exemption for the R2010+ override flag is gone (15 → 12).
  - #733 tracks the rest (owner: "Derive the clear parts, but probably create an issue"): the R2010 table-level and
    cell-style overrides (a cell style's own flags are overwritten by its content format's, in both readers), the rows'
    heights on the cells, a merged range's outer borders, a cell of several contents, the overrides with no DXF
    sample, and the TrueView check.
  - Checks: pass: the writer, entities, document, reader, objects, tables, map and DWG object reader tests (34); `tsc`;
    `dotnet build`. The probe (each twin written whole and read back) finds no differences in all six versions.
- 2026-12-02: the DXF writer, batch 4: OBJECTS. PRD §5.5, "Batch 4".
  - `dxfobjectswriter.pg`: every object type the model keeps, in AutoCAD's order and layout.
  - `writerupdates.pg`: the classes, copied and counted from what the writers write, and the images' reactors.
  - `dxftablecontentwriter.pg`: the R2010 TABLECONTENT, TABLEGEOMETRY and CELLSTYLEMAP. ACadSharp writes none of them.
  - Two reader defects fixed on the way:
    - a dictionary's entries keep the file's keys (the twins' scales A0, … came back as 1:1, …);
    - a cell style keeps its own override flags apart from its content format's: the cause of #733 items 1 and 2.
  - Tests (`dxfwriter.test.ts`, 13 tests): a new splice test with OBJECTS spliced too; a new test compares the R2010
    table objects with AutoCAD's group for group; the classes test checks each class's count against the file.
  - Checks: pass: the writer, document, objects, DWG object reader, entities, reader, tables and map tests; `tsc`;
    `dotnet build`. The splice probe finds no differences in all six versions.
- 2026-12-02: the DXF writer's ACDSDATA. PRD §5.5, "ACDSDATA".
  - `dxfacdsdatawriter.pg`: from R2013, the ACIS data of the solids, regions and bodies, in AutoCAD's schemas.
    ACadSharp numbers them otherwise and writes no attribute records.
  - Tests (`dxfwriter.test.ts`, 14 tests): the splice test splices ACDSDATA too; a new test compares the section with
    AutoCAD's group for group.
  - Checks: pass: the writer tests; `tsc`; `dotnet build`.
- 2026-12-02: the DXF writer, step 5: each twin written whole, ASCII and binary, reads back to the same document. PRD
  §5.5, "Step 5". The DXF writer is complete.
  - By design, three things differ and the test puts them back: $ACADMAINTVER and $LASTSAVEDBY (the saving
    program's, not written) and the classes' counts (counted from what is written).
  - A new document has no default entries (`document.pg`), so its OBJECTS is empty. Exporting a drawing made in
    Mercator needs them: Stage 2's export (D9).
  - Tests (`dxfwriter.test.ts`, 15 tests).
- 2026-12-02: the DWG writer, batch W1: the bit writers (`io/dwg/bitwriter.pg`). PRD §5.6, "Batch W1".
  - The AC12 to AC24 writers and the merged writers, the inverse of `bitreader.pg`.
  - `Color.toCmValue` writes AutoCAD's colour methods (an index under 0xC3, ByBlock 0xC1000000), as both twins hold
    them; the DXF writer's 90–94 groups change with it.
  - Four ACadSharp writer defects not ported: the bit double with a default, the TU before R2007, the 8-byte BLL and
    the ENC's true and book colours.
  - Tests (`bitwriter.test.ts`, 10 tests): every code read back by our reader in R14, R2000, R2004, R2007 and R2010;
    the colours' bytes as AutoCAD's; a merged object's size, text and handles where the readers find them.
  - Checks: pass: the bit writer and DXF writer tests (25); `tsc`; `dotnet build`.
- 2026-12-02: the DWG writer, batch W2a: the AC18 compressor and the file containers. PRD §5.6, "Batch W2a".
  - `lz77ac18.pg`: the compressor, next to its decompressor. `filewriter.pg`: R2000's locator file, and R2004+'s pages,
    section map, page map and metadata, laid out as AutoCAD's twins are (section ids, one stored page per section).
  - R2007 and R14 are not written (D9); the AC21 compressor, Reed-Solomon and the CRC64 check data are not ported.
  - Tests (`lz77ac18.test.ts`, 12 tests; `filewriter.test.ts`, 6 tests): every input round-trips through the
    decompressor, AutoCAD's bytes among them; every CRC and page checksum passes a checker that first passes on the
    twins; the R2004 twin's summary info page comes out byte for byte.
  - Checks: pass: those two test files; `tsc`; `dotnet build`.
- 2026-12-02: the DWG writer, batch W2b: the sections. PRD §5.6, "Batch W2b".
  - `headerwriter.pg`: the header section, variable for variable against `headerreader.pg`, with AutoCAD's unknowns.
    `sectionwriters.pg`: the shared sentinel frame, the classes, the object map, the aux header, summary info, app
    info, preview, rev history, template and object free space. `prototype1bwriter.pg`: the R2013+ data storage.
  - The bit writer's TV before R2007 ends with a 0 and counts bytes; the classes reader reads the R2004 fields from
    R2007; the header reader drops the R2013+ unknown handle.
  - Tests (`headerwriter.test.ts` 3, `sectionwriters.test.ts` 10, `prototype1bwriter.test.ts` 3): each twin's header
    and handles read back the same; the object map is AutoCAD's byte for byte; the classes, summary info and template
    are AutoCAD's; the data storage's records and schemas read back, a blob among them.
  - Open for W3: CMATERIAL and the two INTERFERE visual styles are 0 while the model keeps no materials or visual styles.
  - Checks: pass: those three test files, `bitwriter`, `headerreader` and `filereader` tests; `tsc`; `dotnet build`.
- 2026-12-02: the DWG writer, batch W3: the tables and objects. PRD §5.6, "Batch W3".
  - `objectwriter.pg`: the control objects and their entries, BLOCK and ENDBLK, and every object the model keeps, the
    inverse of `objectreader.pg`; the entities notify "not written" until W4.
  - Materials and visual styles are not written (decided for W2b's open item): the model keeps neither, as in the DXF
    writer. CMATERIAL and INTERFERE* stay 0 until S4's conformance says otherwise.
  - Found at the twins and fixed: an XRecord's and the extended data's R2007+ strings without a terminator, the model
    layout's *Active viewport, *U for an anonymous block without a *, DBCOLOR's index 0, a view's ambient colour, a
    table style's BL 101, a shape file style's empty name. The object reader's UCS icon is now its two bits.
  - Tests (`objectwriter.test.ts`, 3 tests): each twin (R2000 to R2018, R2007 among them) reads back the same, entities
    aside; every object's CRC; each object's bits and handles are AutoCAD's but for the departures it lists by handle
    (218 to 314 identical per twin); the four UCS icon values read back.
  - Checks: pass: `objectwriter`, `objectreader`, `bitwriter`, `sectionwriters`, `headerwriter` and `dxfwriter` tests
    (44); `tsc`; `dotnet build`.
- 2026-12-02: the ACI palette and a true colour's index. PRD §5.3, "The ACI palette". `indexRgb` is now AutoCAD's
  classic table, generated by `tools/gen-color-palette.mjs` from dxf-parser's `AutoCadColorIndex.ts` @`0df7a37a` (MIT,
  added to `NOTICE.md`); `Color.approxIndex` is the nearest entry 1–255 by RGB distance, lowest index on a tie. It gives
  all 11 (420, 62) pairs of the twins (ACadSharp's palette 6/11). The header test now compares $CECOLOR's 62 and the
  object reader test a true colour's 62. This closes the Stage 1 item "the ACI palette's index 250".
- 2026-12-02: Pythagoras can be driven from the session through the Windows-MCP server (`windows-mcp`, local scope).
  Bestand → Openen..., the path in "Bestandsnaam:", the "DXF / DWG Import" dialog's defaults, "Nee op Alles" on the
  shx prompt, OK on the missing-xrefs message. Our whole-file DXF of the R2000 sample (`readDxf` → `writeDxf`) opens,
  with AutoCAD's 415 entities. It needs an unlocked desktop: the owner's PC locks after 2 minutes (screen off) and a
  machine policy after 5 minutes without input. The owner also cleared a local folder of real surveys
  (dwg/dxf/pyt) as a test corpus: read in place, copies in the scratchpad for anything written, never committed or
  quoted in the repo.
- 2026-12-02: the DWG writer, batch W4a: the entities. PRD §5.6, "Batch W4a".
  - `objectwriter.pg`: `writeEntity` writes the common entity data, the type's data, then an insert's attributes or a
    polyline's vertices (a polyface mesh's faces after them), linked to each other before R2004, and their SEQEND
    (`writeChildEntities`). Written: every type but W4b's (`isEntityWritten`; ACAD_TABLE, an Insert subclass, is
    excluded explicitly). `entitiesOf` leaves W4b's types out of the block headers and the R2000 links.
  - Decoded at the twins and fixed: a SPLINE from R2013 stores the scenario 1 (all three R2013+ splines do).
    Departures (the model does not keep them): DIMASSOC reactors, materials (POINT 664, circles 3584–3587), CIRCLE
    2463's book colour, MTEXT extents, R2018 multiline attributes' MTEXT line type and material handles, extension
    dictionary entries of types not written.
  - Tests (`objectwriter.test.ts`): each twin reads back the same but for W4b's entities; objects identical to
    AutoCAD's 612/702 (R2000), 610/676, 558/651, 558/650, 544/640, 527/625 (R2018); the rest listed by handle, the
    W4b-caused ones (block headers, R2000 neighbours) computed.
  - Checks: pass: `objectwriter`, `headerreader`, `objectreader`, `bitwriter`, `bitreader`, `dxfwriter`,
    `dxfdocument`, `sectionwriters`, `headerwriter`, `filewriter` tests (78); `tsc`; `dotnet build`.
  - The probe scripts stay in the session scratchpad (`zz-entity-probe.test.ts`: `PROBE_TWINS`, `PROBE_DUMP`,
    `PROBE_BITS`, `PROBE_BITS_TYPES`, `PROBE_FULL`; `bitdiff.mjs`, `decode-spline.mjs`), not in the repo.
- 2026-12-02: the DWG writer, batch W4b: the remaining entities. PRD §5.6, "Batch W4b".
  - `objectwriter.pg`: VIEWPORT, HATCH, IMAGE/WIPEOUT (with the IMAGEDEF_REACTOR), PDFUNDERLAY, MESH,
    REGION/3DSOLID/BODY, MULTILEADER, ACAD_TABLE (the older format before R2010, the inline content from R2010) and the
    table's round-trip TABLECONTENT/TABLEGEOMETRY, which an ACAD_XREC_ROUNDTRIP record queues (`roundTrips`) and which
    are written under the record's handles. `isEntityWritten` is now "not unknown". The writer's table round-trip
    helpers moved to `tableentity.pg` (`tableRoundTripReference`, `TableRoundTripObject`), shared with the DXF writer
    and `documentbuilder.pg`.
  - Decoded at the twins and fixed in the reader: a modeler geometry's isolines (`ModelerGeometry.isolines`, which
    ACadSharp reads as the wires' count again); the R2010+ table's unknown BS after its content
    (`TableEntity.unknownFlags`: 22 in 528, 6 in A35; ACadSharp drops it and writes 38). It is not the value flag, as
    it first looked: A35's DXF 90 is 22. The reader's and writer's "Where ACadSharp differs" lists name both.
  - Tests: `objectwriter.test.ts`: no notification; each twin reads back the same; objects identical to AutoCAD's
    692/777 (R2000), 663/747, 593/712, 594/713, 580/703, 563/688 (R2018); the new departures: the graphics of MESH,
    WIPEOUT, IMAGE, PDFUNDERLAY, MULTILEADER and ACAD_TABLE, R2000's viewports' VP_ENT_HDR, R2007+ viewports' visual
    style and solids' history, R2010+ tables' own content (the model's is the round-trip one) and A35's round-trip
    TABLECONTENT (#733 item 5). The W4b-computed departures (block headers, R2000 neighbours) are gone.
    `dxfentities.test.ts`: `unknownFlags` joins 'format: table' (12 → 18) and the isolines 'format: acis' (30 → 48),
    neither having a DXF group.
  - Checks: pass: `objectwriter`, `objectreader`, `headerreader`, `bitwriter`, `bitreader`, `dxfwriter`,
    `dxfdocument`, `dxfentities`, `dxfreader`, `sectionwriters`, `headerwriter`, `filewriter` tests (86); `tsc`;
    `dotnet build`.
  - Probes (scratchpad, not the repo): `zz-entity-probe.test.ts` gained `PROBE_GRAPHICS` (strips AutoCAD's graphics),
    `PROBE_OWN` (keeps AutoCAD's own table content), `PROBE_POSITIONS` (writer methods' bit ranges), the identical
    count; `zz-table-probe.test.ts` dumps the tables (`PROBE_FORMATS`, `PROBE_GEOM`).
- 2026-12-02: the DWG writer, batch W5: the whole file. PRD §5.6, "Batch W5".
  - `io/dwg/dwgwriter.pg`: `writeDwg(document, configuration)` → `DwgWriteResult(data, notifications)`; the image
    reactors and classes updated, each section written, laid out by `writeFileAC15` / `DwgFileWriterAC18`.
    `DwgWriterConfiguration` (`writerconfiguration.pg`) adds the app info's application name and version. The object
    writer takes the configuration: `writeShapes`, `writeXData`, `writeXRecords`, and `writeAcisData` gates the R2013+
    data storage bit. The header writer moves R2000's HANDSEED past the VP_ENT_HDR control the writer adds at the seed.
  - Decided (PRD §5.6): the maintenance version per version as AutoCAD's twins have it (104, 226, 125, 0); R2007
    refused (D9); a new document waits for Stage 2's default entries.
  - Tests (`dwgwriter.test.ts`, 3): each twin (R2000, R2004, R2010, R2013, R2018) written whole reads back to the same
    document, R2000's HANDSEED aside, its file header as the twin's; the configuration's omissions; R14, R12 and R2007
    refused. `objectwriter.test.ts` passes the configuration.
  - Measured: our files are a tenth of AutoCAD's; 1.08 MB of AutoCAD's R2000 objects are eight XRecords under the
    materials' dictionaries (#3501–#3573), which the model does not keep.
  - Pythagoras: the session was locked when the files were ready (not circumvented). The files wait in the scratchpad
    (`pythagoras/mercator_whole_<version>.dwg` beside `autocad_original_<version>.dwg`).
- 2026-12-02: conformance. PRD §5.6, "Conformance".
  - `AcadRoundTripTests` runs on our library's C# build (`Mercator.Tests` references `Mercator.Cad.csproj`; ACadSharp's
    package reference is gone). The S4 zip moved to `libs/mercator/cad/conformance/`. The coverage golden has 249 of
    297 rows unchanged, the rest format limits; ACadSharp's had 192 and 42 failed R2007 writes.
  - The C# run writes `conformance/s4-written.golden.txt` (size and SHA-256 of each of 294 written files), and
    `src/conformance.test.ts` checks the TypeScript build against it: the same bytes for every file.
  - The one cross-build difference was .NET's and V8's sine (one ULP at 45°): `math/trig.pg` is the library's own
    (degree reduction, musl's kernels; Sun's notice in `NOTICE.md`), with `trig.test.ts`.
  - The real-survey corpus (384 DWGs, 158 MB, 2.7M entities; counts only, nothing committed): each read, written as
    DWG and DXF, and read back. Every defect it showed is fixed, each with its count (PRD §5.6); the format limits
    are listed; a table style's R2010 cell styles through DXF (113 files) stay #733's.
  - Tests: the library's 23 files (133 tests) with AutoCAD's twins; the C# round trip.
  - The corpus probe had a blind spot in reruns 3 and 4: it skipped every `byName`, a dictionary's entries included,
    so nothing reached only through a dictionary was compared (PRD §5.6, "Conformance"). Fixed in the probe; rerun 5
    compares them, with a table style's R2010 cell styles put back and counted as #733's.
  - The owner asked when a deployable MVP comes (2026-12-02). Per D26 it is Stage 1, the viewer. My estimate: 1½–3
    weeks of work at this pace, plus the owner's merges (SC, Stage 0's rebase and merge) and server steps for the
    deploy. A smaller first deploy (open, render, layers, pan/zoom, distance, library, legal) was offered; it would
    change §6, so it is the owner's call. No answer yet.
  - Rerun 5 (dictionaries compared): DWG clean; DXF 113 files with #733's table-style cell styles, and two format
    limits (an R2000 DBCOLOR holds no colour; an XRecord binary entry over 127 bytes splits). PRD §5.6.
  - Committed and pushed: `e1656b600`.
  - Header repairs started (TDD: `headerrepair.test.ts` red, then `repairHeaderNames()` in the shared builder, green).
    Held back until measured: the owner asked (2026-12-02) whether the headers are really wrong: "we started with an
    dwg/dxf interpretation of our own, so the files we created from that code may not be correct. The files I provided
    [their real surveys] should be accurate". The requirement came from S4's samples, which the spike's own
    script made with ezdxf (`ezdxf.new(..., setup=False)`), not from real drawings. Measured (2026-12-02):
    - the owner's corpus: no file names a missing entry. The repair fired on none of the 382 real DWGs. Of the 2,381
      DXFs, 405 carry the five header variables, each naming an entry its table has; the other 1,976 have none of them;
    - S4: 33 of the 42 samples name `$DIMSTYLE` ISO-25 without the style, which is ezdxf's minimal setup.

    So the owner is right: the "broken header" is an ezdxf artefact that came in through our own sample generator,
    and no AutoCAD-made file has it. What remains is our DWG writer: for a name without an entry it writes a null
    handle (`entryHandle`), which a real reader may refuse.
  - **Decided (owner, 2026-12-02): repair on import**, as written. Offered with it: a writer-side fallback (the reader
    keeps the file's name, the DWG writer writes the default's handle), which I recommended, and dropping it. The repair
    never fires on the owner's files and gives every name an entry before any writer runs.
- 2026-12-02: opaque round-tripping. PRD §5.7.
  - Kept: a DWG's bytes from the type on, its type number, handle-stream size and handles; a DXF's groups after the
    first subclass marker. The builder keeps the unknown objects in dictionaries, groups and blocks, with the objects
    they name, and owns an orphan they own (a DATATABLE's cells).
  - Written into the format and version they came from; anywhere else left out, with one warning per type. The DWG
    writer rebuilds the type number (by DXF name) and the extended data (the model's), so `writeXData` applies.
  - Fixed on the way:
    - the DXF reader gave unknown objects new handles (it never read their 5);
    - the DWG header's CMATERIAL and INTERFERE* would have named materials and visual styles left out of the file;
    - two test walks used `queue.shift()`, quadratic, and timed out once the unknown objects were kept.
  - Tests:
    - `opaque.test.ts` (11);
    - the twin tests moved with it: `dxfobjects` (1,102 → 2,169 pairs), `dxfreader` (no missing entries, reactors or
      references), `dxfwriter` (the same reports both ways but the ACSH history), `dwgwriter` (no extended data with
      `writeXData` off), `objectwriter` (19 departures gone per twin);
    - C#: S13 expects the MATERIAL warning its DXF template gives; goldens: `s4-written` 48 lines, `RoundTripCoverage`
      42.
    - The library's 25 files (148 tests) with the twins, and C#'s round trip and S13: all passed.
  - The corpus: 353 DWGs written in their own version and read back, 19,710 unknown objects, none lost; 4 files' 6,216
    objects differ only in their type number (their CLASSES have gaps). 150 s, DWGs only.
  - ~~Open: a known object's references to unknown ones~~ Done, the next entry.
- 2026-12-02: links to unknown objects. PRD §5.7, "Links to unknown objects".
  - The model: `Entity.material`, `Layer.material`, `VPort`/`View`/`Viewport` `background`, `visualStyle`, `sun`,
    `Viewport.shadePlot`, `Solid3D.history`, each a `NonGraphicalObject` (`io/links.pg`).
  - Read from the DWG (R2007+; an entity's material flags 01 ByBlock become the drawing's ByBlock material, which
    ACadSharp drops) and the DXF (347, 332, 333, 348, 361, a solid's 350). The builder owns a history or sun that
    nothing else owns.
  - Written when the target is: the DWG writer's handles and an entity's material flags, the DXF writer's groups in
    AutoCAD's order; else 0 (DWG, a solid's 350) or nothing. Their objects go after the rest, so the dictionaries keep
    their order; the class counts visit them.
  - MATERIAL and VISUALSTYLE stay opaque (Stage 1 list).
  - Fixed on the way:
    - an R2018 multiline attribute's MTEXT names the ByLayer material by handle, so that material is flags 3, not 0;
    - a ByBlock material the target file does not hold is written ByLayer (flags 01 would name a missing material).
  - Tests:
    - `links.test.ts` (8);
    - `objectwriter`: the departures for materials, visual styles and histories are gone;
    - `dxfwriter`: the four ACSH reports come both ways;
    - `dxfdocument`: the solid's history is a root, and the MTEXT's ByLayer material a known twin difference (2);
    - `dxfmap`: the 347 members;
    - goldens: `s4-written` (84 DXF 2018 lines), `RoundTripCoverage` (`Layer.material` changed where the materials are
      left out).
    - The library's suite and C#'s round trip with the public samples: all passed.
  - The corpus: 382 DWGs, 10,298 links; 353 written in their own version and read back, none lost or gained, no new
    report. 168 s, DWGs only.
- 2026-12-02: independent audits. PRD §5.8.
  - `IndependentAuditTests` (Mercator.Tests) writes every S4 sample to every target. `Acad/audit.py`, moved from
    `spikes/s4`, then checks each file:
    - each DXF: ezdxf's recover and auditor;
    - each DWG: `dwgread`, twice. Without `-O` for the read's error bits, since with `-O` it reports the dump writer's
      code. With `-O JSON` to count the entities against the sample.
  - It skips without `MERCATOR_AUDIT_PYTHON` and `MERCATOR_DWGREAD`.
  - CI's App suites job sets both, with no new job:
    - ezdxf 1.4.3 in a venv;
    - `dwgread` from `tools/ci/build-libredwg.sh`: GNU 0.15, pinned by SHA-256, static and read-only, the library and
      `dwgread` only, cached by the script's hash. 292 s on 4 cores, against 15 min on 8 for the full default build.
  - The Nx inputs carry both variables and the script.
  - Fixed, our defects:
    - a TRACE read as a SOLID (`Trace` is a `Solid` of its own type and name);
    - the R2004+ metadata's section page amount, which is every page in the page map. All 334 R2004+ corpus DWGs say
      so, and §5.6 had it 2 short.
  - Known and open: dwgread's silent 0x40 on the PDF underlay, in every version (AutoCAD's twins have it too).
  - Results: 294 files audited in 6 s, all passing, 5 of them as known. Before the fixes, 171 failed.
  - Tests:
    - `filewriter` (the amount, 14);
    - goldens: `s4-written` (171 lines: every R2004+ DWG, and TRACE's R2000 and DXF files); `RoundTripCoverage`
      unchanged.
    - The library's suite: 156 passed. The C# round trip and the audit's DXF half pass; the DWG half ran in the
      container.
- 2026-12-02: the model is the library's (D32).
  - Asked how an import keeps what the model doesn't hold, the owner answered: "Mercator's model needs to be
    modified/adjusted so that it can hold all relevant information", with no backward compatibility, since nothing of
    the Mercator PR is merged and it will be squashed.
  - Asked which shape, the owner left it to me: "as long as it's done properly and doesn't choke us in the future on
    incompatibilities".
  - Mine: the library's `CadDocument` is the model, stored as one JSON record per handle, written and read by
    reflection, with a schema golden and migrations. References are handles, and ids are handles. The rejected
    shapes are in D32.
- 2026-12-02: the records (D32, PRD §5.9).
  - `records.ts` stores a `CadDocument` as one JSON record per handle and loads it back, by reflection over the
    library's exported classes. A record holds only the members that differ from a fresh object's. An object without
    a handle is stored in place, in its one holder.
  - The schema golden (162 classes, 37 union variants) comes from the generated declarations. A changed line needs a
    new `recordSchema` and a migration.
  - Two library defects found and fixed in the `.pg`: an R12 DXF's missing tables now get handles, and the
    round-trip TABLECONTENT keeps its handle. One reader test followed: a header-only DXF's seed now moves past
    the 11 handles the reader numbers.
  - Proof, byte for byte: S4 (42 × 7 targets), the 21 twins, and all 382 corpus DWGs. The other 2 `.dwg` files are
    a PDF and a Mac rich-text file.
  - The corpus DXFs, every 20th: all 118 read pass (5.1M entities, 197 B of JSON and 23 B gzip'd per entity; the
    largest, 499,831 entities, 94.6 MB and 13.3 MB). 2 over 100 MB were left out.
  - The server: chunks by FNV-1a plus MurmurHash3's finalizer of the handle, after FNV-1a alone crowded the
    chunks (χ²/df 10 at depth 1). Saves of `upsert`/`delete` by handle plus `head`. A streamed, gzip'd import
    under the request decompression's cap. A record quota of 1M. `DrawingServiceTests`: 35 passed.
  - Sizes: 480 B of JSON and 43 B gzip'd per entity over the corpus; 310 and 31 in drawings past 100,000
    entities. The largest: 85 MB of JSON and 8 MB gzip'd, read 3.0 s, encoded 3.9 s, loaded 3.2 s.
- 2026-12-02: New on the drawing list (owner).
  - The owner asked for something to try in the app. The list had no New: `security.json` left creating to the
    editor's `/api/mercator`, which has no UI yet.
  - The owner: "We just grant the New right to Everyone, we override the DrawingActions.OnNew, we check the quota
    [...] If exceeded => throw [...] Which should already properly render as a <bs-alert>", and "The framework already
    supports all of that, there's no need for other mechanics".
  - Done that way. `New/Drawing` is granted to signed-in users. `OnNewAsync` throws `SparkValidationException` past
    the quota, and `spark-po-create` shows it in its alert, as checked in the browser.
  - My first cut added a before-save (owner, key, empty content). It went:
    - **Owner:** History's `CreatedBy`. `Drawing.OwnerId` and its PO attribute are removed (owner: "you can just
      remove the OwnerId property and PO-attribute everywhere").
    - **Key:** the GUID Spark's id convention gives (`SparkDocumentStoreConventions`).
    - **Content:** stored by the first save; until then the drawing reads as version 1, empty.
  - The development quota is 5 drawings (`appsettings.Development.json`); production keeps D29's 100.
  - Found on the way:
    - The quota's count read a stale index, so quick creates passed it (6 of 5). It now waits for non-stale
      results.
    - The account `demo` had 6 drawings: one came from my API call that the owner had rejected, which had run.
  - **Open, asked the owner:**
    - After a refused New, `spark-po-create` still renders the form under the alert, so Save would store the
      drawing.
    - `/po/create` checks the New right but not `OnNewAsync`.
    - My proposal: fix it in ng-spark (no form after a refused New), and optionally have the create endpoint call
      `OnNewAsync` too.
- 2026-12-02: the quota as withheld New plus a notification (owner; Spark #735, PR #736).
  - The two findings above are Spark #734, parked (owner: "refused-new (throwing exceptions) is currently
    out-of-scope"). Instead, the owner: "handle the quota like this: more than 5 ? => disableActions and
    AddNotification()".
  - `DrawingActions.OnDisableActionsAsync` asks the quota for New alone:
    - at load, on a query target: past it, New is withheld and the reason is added as a Warning notification, which
      the grid draws as a `<bs-alert>` above "My drawings";
    - at submit, for a create: New is withheld, so `/po/create` answers 403 (which closes the second finding).
  - `OnNewAsync` no longer throws: past the quota it adds the same reason to the blank object, shown above the create
    form when the page is opened by its address. Its Save gets the 403.
  - Red, then green: `DrawingServiceTests.Past_the_drawing_quota_the_list_withholds_New_and_says_why_and_a_create_is_refused`
    (38 of 38 in the class). `OnNewAsync` isn't unit-tested: `SparkNewArgs` can't be built outside Spark.
  - Built and tested on a local scratch branch (stage-1 with #736 merged in, never pushed) until #736 was on master
    (55f56c146). Then, per the owner ("rebase the current branch onto the master branch again"), stage-0 was rebased
    onto master and stage-1 onto stage-0, and the commit was cherry-picked. Each branch differs from its old tip by
    exactly #736's diff (compared byte for byte); `DrawingServiceTests` 38 of 38 on the rebased branch.
  - In the browser (dev, account `demo`, 6 drawings, quota 5): "My drawings" shows the warning alert and no New;
    `/po/drawing/new` by its address shows the same warning above the form.
- 2026-12-02: the import worker, its gate, and drawings of any size (D33; PRD §5.10).
  - Built (`2f0d2a92d`): `content.ts` in the library (format detection, the import body's lines, gzip as a stream,
    GET's chunks back to records), the app's `import.worker.ts` and `DrawingImportService`, and `/lab/import`, which
    measures an import into a new drawing. `content.test.ts`: every S4 sample through the body and back writes the
    same bytes.
  - The gate, measured (PRD §5.10): S13's 100k DWG imports in 7 s with a 127 MB heap. S13's 1M DWG peaks at 1.25 GB,
    and the corpus's largest DXF (818 MB, 6.85M entities) at 2.7 GB. Both were refused by the 1M-record quota. A
    103 MB DXF was refused because its model space's block record lists every entity: one record of 12.9 MB.
    `/lab/import` now reports a refusal beside the worker's numbers.
  - The owner: no cap on a drawing at all; large drawings upload and open, and the view rasterizes what it can't
    draw (Q29, Q30). That is D33: cells, stored rasters, a streaming import, a view that loads what it shows. Its
    spikes are S14–S17, and the Stage 1 list below now follows it.
  - A culture defect in the quota message ("1.000.000", the machine's culture in an English sentence) goes away with
    the quota, so its fix was dropped before it ran.
- 2026-12-02: records schema 2 (D33; `376de5f47`).
  - A block record no longer stores its entities; each entity holds its place (`$k`). A reference that can lead out
    of its cell names its target's class, `{ $h, $t }`. `PartialDocument` opens a head and loads cells in any order,
    filling typed stubs in place. The migration 1 → 2 builds the places from the lists.
  - Red, then green (`records.test.ts`, 4 new): S4 split into two cells loads in both orders and writes the same DWG
    2018 bytes as a whole load.
- 2026-12-02: S15, cells on the corpus (PRD §5.11). 21 files, 19 read; one is a PDF under a `.dwg` name and one DXF is
  cut off mid-entity, and both are refused. C = 4,096: model-space cells at most 2.1 MB of records. A byte bound
  (2 MB) is added for blocks of huge hatches (one cell was 27 MB), and blocks under 64 KB are packed (one drawing had
  1,606 blocks and 1,622 cells). The head is at most 2 MB gzip'd, with at most 1,666 crossing references.
- 2026-12-02: the library's classes drawn (PRD §5.12). Core's own model, ops, ids and synthetic survey are gone;
  `draw.ts` draws every common entity type through a sink that the scene, the boxes and snapping share.
  `draw.test.ts` has 24 tests; render 39, snap 11, core 30 and formats 5 pass. `/lab/render` draws the synthetic survey
  with hatches. The libraries now check with the app's strictness: the dev server had refused schema 2's decoder
  (`value.$h` on an index signature), which the library's own check had let through.
  - The S15 docs commit (`f325fc14b`) took `colors.ts`'s staged removal with it, so the render library doesn't compile
    at that one commit; the next restores it. The history stays as it is (a force-push needs the owner).
- 2026-12-02: S14, the streaming import (PRD §5.13; `31b4affb0`, `bb10e5d8c`).
  - The readers read in two passes into one builder. The worker spools each entity's records into OPFS, then builds
    the trees and packs, and gzips the cells.
  - The corpus's largest DXF: 138.5 s against the 145 s gate, heap peak 51 MB (was 2.7 GB). The first run took
    169.5 s; three speed-ups brought it under: values skipped undecoded, four gzips at once, and no copy of a lone
    model space's index.
  - S13's 1M DWG: 34.7 s against 35.3 s, heap peak 226 MB (was 1.25 GB).
  - `entitystream.test.ts`: the two passes equal the whole read on every DXF and DWG sample. `cells.test.ts` (7) checks
    the tree against a naive builder, the byte bound, the packs and the boxes through inserts.
  - Found: a DWG's heap still grows with the drawing. The file and its objects section are read whole, and the handle
    map is a JS `Map`. D33 caps nothing, so this goes next.
  - The owner, 2026-12-02: "You're losing too much time by doing typechecks and test-runs all the time. Can you reduce
    these runs by a factor of 5 please." Since then, one regenerate and one targeted test or type-check per milestone,
    with at most one rerun.
- 2026-12-02: S14's DWG through slices (PRD §5.13).
  - The file reader reads a byte source. The objects section is read through pages, decompressed on demand into a
    cache of 512, and an object is read in place in its page. The handle map is three sorted lists.
  - S13's 1M DWG: 33.6 s against 35.3 s, heap peak 106 MB (was 226 MB). The first run took 51.2 s. Four changes
    brought it under:
    - objects read in place;
    - the worker's 4 MB read-ahead, which brought the head pass from 12.7 s to 6.3 s;
    - LZ77's short copies as byte loops, since the second pass decompresses all 120 MB again;
    - the page served last kept.
  - Every library test passes (175), with `entitystream.test.ts` reading the DWG samples through a cache of two pages.
  - What still grows: the handle map, about 12 bytes per object (calculated), which reaches 512 MB at about 40M
    objects.
- 2026-12-02: the server's cells and sessions, designed (PRD §5.14), and D34.
  - The owner, mid-way: "Can we also include progress-reporting into the plan? Try to ship as much generic code as
    possible into the libraries (Spark core or a new file-uploads specific library)". Asked where, they chose to extend
    `MintPlayer.Spark.Files` (D34). Then: "Keep the PRD/Plan files up-to-date (first) - if necessary, launch a team to
    investigate next".
  - Mercator's half is begun and not built yet: the entities (`DrawingContent` with a generation, `DrawingChunk`,
    `DrawingCell`, `DrawingImport`), the quotas without the caps, and `CellRecords`, which reads and merges a cell's
    gzip'd lines as they stream. `DrawingImport` and Mercator's own session endpoints give way to D34's sessions.
  - Two read-only investigators looked at `MintPlayer.Spark.Files`, server and client. Their findings, and the design
    that follows from them, are PRD §5.15:
    - Files' routes are mapped only by `AddFiles`, so the sessions get a group of their own, gated.
    - Nothing runs when a document expires, so the sweeper is a hosted service of its own.
    - Angular 22's Fetch backend reports no upload progress, so progress counts acknowledged batches, and the file
      field's bar, which never moved, gets an indeterminate state.
  - Mercator's side, written and not built: `DrawingService` with generations, cells and saves by cell (the replace,
    the record quota and the chunk cap are gone), and the head chunks' TypeScript port with a golden
    (`libs/mercator/render/src/chunks.ts`).
- 2026-12-02: D34 built, and Mercator's import on it.
  - `MintPlayer.Spark.Files`' upload sessions: 22 server tests and 33 client specs green, the README and the guide's
    section 11 (PRD §5.15).
  - Mercator's server: `DrawingUploadHandler` (`mercator.drawing`) stores chunk and cell parts under the import's
    generation, and the commit swaps it in. The cell `GET` serves a cell's gzip'd records with an ETag. The `PUT`
    replace is gone. `DrawingServiceTests`: 38 green with the route snapshot, in three runs: two compile fixes (a
    `using` each), then the old replace tests, still in the file, were removed.
  - The browser: the worker chunks the head (`chunkHead`, golden-equal to the server's hash, both sides tested) into an
    OPFS `chunks` file beside `head.json`, `cells` and `manifest.json`; the page names the directory, so an abort can
    remove it. `DrawingImportService.import` streams, uploads each part as an OPFS slice, and commits `{ head }`; a
    failure aborts the session. The old `import.worker.ts`, its protocol, and `importLines`/`gzipText` are gone;
    `content.test.ts` keeps its round trip on the records themselves. The bench runs the whole import with
    `<spark-progress>` and a Stop button; `?stream=1` still runs the worker alone.
  - Progress, as built: a DXF is read front to back twice, so its two passes are two phases in bytes of the file
    ("tables and blocks", "entities"). A DWG is read by pages on demand through a bounded cache, so its furthest
    position jumps and says little: it has one reading phase, counting entities, indeterminate. The plan had said
    "bytes of the file, both passes" for both.
  - One pre-existing type error fixed in the worker (`window` typed `Uint8Array`; `tsc -p tsconfig.worker.json`).
  - The owner made the stage pull requests a GitHub stack, [#737](https://github.com/MintPlayer/MintPlayer.Spark/stack/737):
    "I created a pull-request stack". On master: #730 (Stage 0), then #732 (Stage 1).
- 2026-12-02: the import measured end to end (PRD §5.15, "Measured end to end").
  - The corpus's largest DWG (14.1 MB, 222,509 entities): worker 23.9 s, upload 26.8 MB in 4.5 s, commit 0.87 s, open
    16.0 MB in 444 ms. Its largest DXF (817.9 MB, 6,848,191 entities): worker 181.9 s, upload 219.2 MB in 4,021 parts
    in 7.5 s, commit 0.25 s, open 824 KB in 132 ms, the largest cell 11 ms. Each drawing read back, then deleted.
  - Two defects found, both fixed:
    - Opening a drawing failed in the browser: the usage was written with a synchronous flush. It predated this work.
      The tests' body now refuses synchronous writes; red at that line, then 37 green.
    - A tab closed or reloaded mid-import left its OPFS directory behind. Imports now hold a Web Lock per directory and
      sweep the unheld ones first. Checked in the browser: two stale directories swept, none left after.
  - The commit phase showed "0 / 0": `SparkProgressUnit` gained `none` (Spark.Files' client).
  - Open: 91% of the DWG's 15.6 MB head is one `SortEntitiesTable` (the draw order, an entry per entity), so the head
    grows with the entities, against D33.
  - Not checked: Stop during the worker's reading (not run). Stop during the upload: checked, the session aborted.
  - The DXF worker took 181.9 s against S14's 138.5 s; the cause is not measured.
  - The owner: "Update the PRD/Plan files".
- 2026-12-02: Stop during the worker's reading, checked on the corpus DWG: "Stopped" 114 ms after the click, nothing on
  the server, the lock released. The directory stays until the next import sweeps it: the worker still held its files.
- 2026-12-02: the draw order travels with the entities (PRD §5.15, "The draw order"), records schema 3.
  - Each entity its block record's draw order names holds its sorter, `$d`: [position, sort handle]. The table keeps
    only the sorters that cannot travel, at their positions (`$p`). A load merges them by position, as it merges `$k`.
  - TDD: 5 tests red first (the format, odd sorters, loading by cells, the schema 2 upgrade, the import's parts equal
    to the whole read); then 14 green in `records.test.ts` and `entitystream.test.ts`, and the schema golden moves to 3.
    No S4 sample has a draw order, so `testing/draworder.ts` gives one to the first that can hold it.
  - The corpus DWG again: head 15.6 MB to 1.36 MB (252 chunks, depth 2), its open 16.0 MB in 444 ms to 1.7 MB in
    58 ms; cells 11.16 to 12.55 MB gzip'd (the sorters); upload 26.8 to 13.9 MB.
- **2026-12-02, S16's rasters built and measured (PRD §5.16):**
  - Built:
    - the render library's layer mode, hard shader, read-back and `RasterDrawer`;
    - the plan, batches and composition in `rasters.ts`, tested without a GPU;
    - the import worker's `raster-pass.ts`;
    - `/lab/rasters` for the comparison;
    - the import bench's `?rasters=`, with several candidates on one read.
  - One defect on the way: the dev server dropped the worker's bundle after two rebuilds that did not touch it (the
    page asked for `worker-5KPVMHXE.js`, which answered 404). The documented stale-watcher case; restarting the host
    fixed it.
  - The 818 MB DXF:
    - all four candidates measured;
    - the pass takes 59–97 s, 48 s of it loading cells;
    - the heap peaked at 94–109 MB;
    - lossless WebP is 39 % under PNG.
  - The DWG draws 18.1 primitives per entity, so the counts move to primitives (D33 amended).
  - The comparison: a composed raster halves line widths and point symbols (37 % of pixels off), so a child drawn for
    composition gets doubled pixel sizes.
  - Chosen: T = 4,096, R = 16T, B = 262,144, lossless WebP.
- **2026-12-02, S16's counts in primitives and its composition (PRD §5.16):**
  - My "doubled pixel sizes" answer was wrong. The synthetic node's children are kept rasters, drawn at their own
    size, so the doubling could not reach them. Reverted before it was committed.
  - Composition: each 2×2 block's pixels are laid over each other instead of averaged, so a one-pixel line stays one
    pixel at every composed level.
    - TDD: 3 tests red first (a line kept whole, the coverage and colour of the laying over, the margin), then green.
    - The comparison page gained coverage and 4×4-block measures, and the averaged composition beside the new one.
      Laying over is closer on every measure; the point symbols are most of what remains.
  - The margin: a cell is drawn into every square it comes within `rasterMargin` pixels of.
  - Counts in primitives:
    - `importMeasure` counts in the walk that takes the box;
    - `BlockBoxes` keeps each block's count;
    - the index entry has `ENTRY_PRIMITIVES`, the manifest's cell `primitives`, and the plan counts them;
    - the raster stats set `countedPrimitives` beside the scenes' own count.
    - The two counting tests were written after the code, not red first.
  - A defect found on the way: a block whose own entity waited for a later block gave the INSERTs met meanwhile a box
    that was not whole. It now waits as well (`BlockBoxes.wait`/`settled`).
  - The dev server served a 404 for the worker's bundle again after a rebuild, this time with the worker changed too.
    Restarting the host fixed it.
- **2026-12-02, S16's batching measured, a hang found and fixed, and the server's side (PRD §5.16):**
  - On the DWG, counting primitives turned one batch into 106 (47.6 s). Packing consecutive subtrees by what they
    load brought it to 29 batches (23.1 s), the largest a single unit of 395,779.
  - The DXF hung after the cells.
    - Paused over CDP, its worker was loading one batch of the whole drawing into a partial document: a 1,370 MB heap,
      still loading after 30 minutes.
    - The cause: a stray entity across the origin made the top node the root. At level 39 the margin is 10¹⁰ units,
      so the stray quadrant's node drew every cell.
    - Fixed: a node whose margin would load more than B draws what its box reaches. Its test went red first.
    - The DXF again: 49 batches, the pass 102.7 s, the heap at 112 MB.
  - The first DXF attempt was lost to my own client edits: the dev server reloaded the page mid-run. Since then I make
    no client edit while a bench runs.
  - The server's side: `DrawingRaster`, the `raster:` parts and their refusals, the index in the load, the image
    endpoint, deletes by generation and with the drawing, the cells' primitives, and the route snapshot. The client
    sends the parts, and the import draws with the chosen limits.
    - Mercator.Tests: 39 of 39 pass.
    - The server's tests were written before its code, but not run red: the running host locked the build.
- **2026-12-03, S17's viewer built and measured (PRD §5.17):**
  - The tile plan, the page's tiled view, the renderer's tile sets and rasters under the stencil, the worker's cell
    scenes, the OPFS cache and the gestures are in the render library (22 tests: view tiles 8, tiled view 5, cell
    scenes 5, cache 4). The worker and the viewer component are the app's; `/d/:key` shows the drawing.
  - The server answers a cell as stored for `Accept: application/gzip`: its test went red (`Vary` missing), then
    Mercator.Tests' DrawingServiceTests passed 38 of 38.
  - Two design points changed, with their evidence in PRD §5.17:
    - the stencil marks the vector tiles' squares;
    - the worker keeps one document, since loading the blocks per batch cost 177–450 ms on the DWG.
  - The largest DWG was imported (222,509 entities, 45.4 s) and kept beside the DXF.
  - At 1080p, the first complete frame takes 630–1,200 ms and the frame interval's p95 is 8.4–12.4 ms, both gates
    held (PRD §5.17's table).
  - One iframe run timed out uncaptured. A failed batch now retries (before, the view would have waited forever), and
    the bench reports the viewer's state when a wait runs out.
  - TDD slip: the tiled view's and the cache's tests were written first but not run red, since their modules did not
    exist yet. The builder's kept document did go red first.
- **2026-12-03, point symbols (PRD §5.18):**
  - A POINT is drawn as the drawing's `$PDMODE` symbol at 0.25rem, and `$PDSIZE` is not used. The kept DXF uses mode
    0 (a dot) and the largest DWG mode 35 (a cross in a circle); both had drawn as one cross in a circle.
  - 5 tests, red first, then green. Each mode was drawn at 21 pixels in the browser and read back.
- **2026-12-03, the frame gate (PRD §5.19):**
  - The gate holds at every zoom of both kept drawings by S1's measure: CPU + GPU p95 at most 12.2 ms (DWG, 21 zooms
    from 1,110 m to 1 mm per pixel) and 6.7 ms (DXF, 7 zooms). The interval as seen is within 16.9 ms at 26 of the
    28 zooms.
  - Found and fixed on the way:
    - the server refused the viewer with 429 (Spark's shared per-IP bucket, 150 per 10 s). Spark gained named
      budgets; Mercator's content reads have their own, and the viewer waits out a 429. This was S17's unexplained
      timeout.
    - uploads stalled frames: the GPU process copied a whole batch before the next frame (Chrome trace). The page now
      uploads 4 MB per frame. A cold path's worst interval fell from 37.7–146 ms to 25–71 ms.
    - a stand-in looks down too.
  - Tests: Spark's limiter 4 new (the separate bucket and the route snapshot's budget red first; 24 of 24 pass;
    Mercator's route snapshot passes with the budget on its three content routes); render library 7 new (the stand-in, the upload
    queue's 2 and `tileBytes` red first; `GpuTimer`'s 3 were written with the code, not run red: a TDD slip).
  - Open: one 170.8 ms stall at 1.09 m per pixel, not located; the phone.
- **2026-12-03, the lab routes in dev builds only (PRD §5.20):**
  - The lab routes live in `lab/lab.routes.ts`, which production replaces with none. The production build compiles
    only what `main.ts` reaches: the src glob had let the Angular compiler bundle the lab's DWG worker (660 kB) and
    the import worker (1.46 MB, used by the lab alone so far) with nothing to load them.
  - `production-build.test.mjs` (the app's new `test` target, after the production build): the lab check went red
    first (six chunks and `main`), then the orphan check (the two workers); three of three green after.
- **2026-12-03, layers (PRD §5.21):** the layer state on the GPU, for vectors and rasters, and the panel.
  - Every primitive carries 8 bytes, its colour and then its layers. Off and frozen layers are drawn and hidden in the
    shaders; a raster draws them under the shown ones.
  - Render tests: 110 of 110 green. Red first: the draw modes (3), the layer bytes (2), and `layers.test.ts`; the
    arc-order test was written after its fix (a TDD slip, recorded in the PRD).
  - On the DWG: the layer bytes are 13.9 % of the vertex data held at 1/8 of extents (+16.1 % over before). A toggle
    is under 0.01 ms plus an ordinary frame.
  - Found in the browser: hidden lines left a faint fringe in the rasters (1,548 pixels with every layer off). The
    raster shader now takes a neighbour's layer there: 0 after.
- **2026-12-03, navigation (PRD §5.22):** zoom window and named views, on one `fitView`.
  - Render tests: 116 of 116 green, the 6 new ones red first.
  - In the browser on the DWG: a quarter-canvas window zooms ×3.81 (4 / 1.05) about its centre; 3 named views, each
    centred when picked.
- **2026-12-03, model space and layouts (PRD §5.23):** a tab per layout; a paper layout shows model space through its
  viewports.
  - Render tests: 126 of 126 green, the 10 new ones red first.
  - On the DWG: 9 tabs. 7 of the 8 paper layouts show model space through their one viewport (scales 30 to 500),
    complete 76–259 ms after their tab opens. The eighth has only its sheet's own viewport, and shows paper space alone.
    No model pixel outside a viewport; every layer frozen in a viewport leaves its paper-space pixels alone.
  - Found in the browser: a tab reported itself complete before its first frame (fixed: opening a tab clears
    `complete`); the DXF's layouts keep no block (fixed: the block record's `layoutHandle` names it).
- **2026-12-03, measuring and object snaps (PRD §5.24):** Distance (the inverse), Area, Angle and Point, on the
  object snaps of the cells the view draws as vectors.
  - Tests: core 12, snap 22, render's new and touched files 42, all green; each new test red first.
  - In the browser on the DWG, with real mouse events: a segment measured end to end reads 3.280 m, its length;
    a drag pans and picks nothing; F3 drops the marker and brings it back; with the segment's layer off it no longer
    snaps; the area of three picks reads 2.26 m², the shoelace of the points; a paper tab measures its own cells;
    Escape and a tab change let go of the snaps (9.1 MB for 19 cells, 0 after). No console errors or warnings.
  - The snaps of 18 cells came in 5 batches of up to 8, 8–174 ms each in the worker, all within 275 ms of the frame.
  - Found in the browser: 3 px from a line's end the marker said Nearest. 59 of the 65 boxes in the aperture held the
    cursor, and the cap of 48 by box left the line out. Snaps now rank by their geometry (red test first).
- **2026-12-03, the CRS and the live coordinate readout (PRD §5.25):**
  - What it shows: the drawing's CRS and the cursor's X and Y, with the same point in a second CRS.
  - The second CRS: the other Belgian Lambert by default, or ETRS89 in DMS, or none.
  - BD72 goes through NGI's grid, which a cached Nx `generate` target downloads with its SHA-256 pinned. The app
    serves it at `/grids/` and loads it on first use.
  - Tests: the core's 47 are green, each new one red first. S6's 168 points through the grid are within 1 mm of PROJ
    both ways.
  - In the browser on the DWG: three S6 points read within 0.5 mm of PROJ's grid result (the rounding) once the grid
    was in. Before that, "≈" and the seven-parameter numbers, 0.4 mm from PROJ's.
    - The grid: 8 ms to fetch, in use 275 ms after the first move.
    - Also checked: ETRS89, "none", a paper tab (bare numbers), and measuring (the snapped point).
    - An update costs 15 µs.
  - Found in the browser: the drawing's own area lies outside the grid, where proj4js returns nothing, and the page
    threw. Outside the grid the readout now falls back to the seven parameters, marked "≈", as PROJ falls back to
    another operation (red test first).
- **NEXT:**
  - Me: the rest of Stage 1, in the plan's order: ~~point symbols~~, ~~the frame gate~~, ~~the lab routes in dev
    builds only~~, ~~the layers panel~~, ~~navigation and named views~~, ~~model space and layouts~~, ~~measuring
    tools and object snaps~~, ~~the CRS display and the live coordinate readout~~ (all done), then the drawing list,
    upload, quotas and the cache (D26, D33).
  - The owner: S13 and S14 on a phone, when they're ready.
- **2026-12-03, the library: the drawing list, upload, quotas and the cache (PRD §5.26):**
  - A row of My drawings opens the viewer: Drawing's model route `d/{id}`, without a slug.
  - Upload, beside New: the server's `UploadDrawing` action asks the browser through `mercator.uploadDrawing`. The
    browser makes the drawing, imports it with its progress, and answers its key, and the action opens it.
    **Replaced by #819 (2026-12-10):** Upload is the file manager's, into the open folder
    (`docs/mercator_drawing_folders_PRD.md` D16); the action and its client method are gone.
  - Both quotas withhold New and Upload on the list, and the API's create refuses past either.
  - The drawing caches belong to the signed-in account.
  - Generic parts went into ng-spark:
    - `SparkFileTaskDialogService` (files): choose a file, run a task with its progress, cancel;
    - `provideSparkAccountScope` (auth/core), with `SparkAuthService.settled`.
  - Tests: Mercator's `DrawingServiceTests` 42 green; ng-spark's dialog (6) and scope (2) specs.
  - In the browser: open from the list; a 1.15 MB synthetic DXF uploaded in 3.4 s and opened; the quota's notice.
    - Found there: the upload that reached the quota was refused at the end (403), because Spark asks the disable hook
      again for the browser's answer. Upload is now withheld on the list only; the API's create is its gate.
    - Not yet in the browser: Cancel and the cache's emptying (the Playwright server disconnected).
- ~~**NEXT:**~~
  - ~~Me: the rest of Stage 1: privacy policy, terms and account deletion (with the About page's credits);~~ (done,
    below) the "didn't open right" report; touch and the loupe; the E2E host; deployment.
  - The browser checks still open: Cancel mid-import, the caches emptied on an account change.
  - The owner: S13 and S14 on a phone, when they're ready.
- **2026-12-03, legal: privacy policy, terms, account deletion and the About page (PRD §5.27):**
  - Deleting an account deletes its drawings, content first (`MercatorAccountDeletionHandler`); "Download my data"
    lists them without their content (`MercatorPersonalData`).
  - `/privacy`, `/terms` (with the liability disclaimer) and `/about` (NGI's grid, CC BY 4.0, and the libraries), in
    English, French and Dutch: server pages, linked from the shell's footer and the viewer's grid credit.
  - Generic part into Spark's core: `MintPlayer.Spark.Legal` (`AddLegal()`, `SparkLegalOptions` from `Spark:Legal`,
    the `SparkLegalPage` writer with `LanguageFor` and `Result`, the production warning).
  - Tests: `DrawingServiceTests` 44, `MercatorLegalPagesTests` 5, Spark's `SparkLegalPageTests` 3, the route snapshot
    (+3 GETs). The empty-nav defect was caught red.
- ~~**NEXT:**~~
  - ~~Me: the "didn't open right" report (Q13);~~ (done, below) touch and the loupe (D5); the E2E host; deployment.
- **2026-12-03, "This file didn't open right" (PRD §5.28):** an `ImportReport` holds the file as its attachments, one
  per part, sent through an upload session of kind `mercator.report` (no size cap, D33). It expires after 30 days
  (`IExpiring`); only the Administrator group queries, reads, deletes and downloads it; at most 3 per user at a time.
  - Two ways in: "Report a file" on My drawings (a query action asking the browser) and "Didn't open right?" in the
    viewer. The dialog asks for consent before the file can be chosen, and for a note.
  - Generic parts into ng-spark: the file-task dialog's `consent` and `note`; the core `download-link` renderer.
  - An account's reports go with it, and "Download my data" lists them; the privacy policy names them.
  - Tests: `ImportReportTests` 4, Mercator.Tests 55 green; ng-spark specs 12. Written with the code, not red first.
- ~~**NEXT:**~~
  - ~~Me: touch and the loupe (D5);~~ (done, below) the E2E host; deployment.
- **2026-12-03, touch: two fingers, the long press and the loupe (PRD §5.29):**
  - **Defect found:** two fingers moving together did not pan. They now pan and zoom at once, with Iconic's arithmetic.
  - **One pointer path:** `attachPointPicker` folded into `attachViewGestures`, which takes `pick`, `hover` and `aim`.
  - **A finger held still for 500 ms** (within 10 px) aims: the view stays, and the cursor, the band, the snap and the
    coordinates follow it. A 120 px loupe magnifies twice, and lifting the finger picks.
  - **A press pans once it leaves its slop.**
  - Built in the render library, framework-free, so SC can take it over. **Owner: confirm, or move it into SC first.**
  - Tests: `gestures.test.ts` 11, red first (8 failed on the old code).
  - Open: a real phone and tablet; the loupe in a browser.
- ~~**NEXT:**~~
  - ~~Me: the E2E host;~~ (done, below) deployment.
- **2026-12-03, the E2E host (PRD §5.30):** `MercatorTestHost` and `MercatorViewerTests`, in headless Chromium.
  - At desktop (1280 × 800, mouse), tablet (820 × 1180, touch) and phone (390 × 844, touch): upload from the list,
    open, fit the screen, then measure 5.590 m between two snaps. On touch it uses the long press, the loupe and the
    coordinates.
  - The report end to end: consent first, the thanks, the administrator's download, and 404 for the reporter.
  - **Four defects found, each red first:**
    - §5.29's production build failed (`#loupe` hid the `loupe` signal);
    - Mercator had no notification bell, so no `Notify` was ever seen;
    - the administrator's report list never opened (the query had no `file-reports` alias);
    - the phone's toolbar did not wrap.
  - Also: a finger held on the canvas no longer opens the browser's menu or selects text (red first in
    `gestures.test.ts`, now 12).
  - Tests: 4 of 4 E2E green locally; not yet run on CI.
- ~~**NEXT:**~~
  - ~~Me: deployment.~~ (done, below)
- **2026-12-03, deployment (PRD §5.31):** the Dockerfile, compose, deploy and image-check workflows, `.env.example`,
  and the guards.
  - Mercator's pair of networks is added to CodeCoverage's and the relay's stacks.
  - CodeCoverage's deploy registers its certificate, and `raven-cert-renew` renews it.
  - CLAUDE.md marks it as production.
  - Mail is sent as `noreply@mintplayer.com` (the relay already signs the apex).
  - Guards 22 of 22 green, written with the files.
  - **Defect found by the image check:** no app image had built on this branch since 2026-12-01. Once the twins were
    no longer committed, every image's generate restored Polyglot from GitHub Packages, which gives 401 without a token.
    `tools/polyglot-generate.mjs` now restores from nuget.org alone when there is no token. Red, then green, locally;
    PRD §5.31.
  - **The pull-request run on the same push:** the Mercator E2E class is green on CI. Five other defects had piled up
    on the branch, unread, and each is fixed at its cause (PRD §5.31):
    - Mercator registers the service worker and keeps `/connect/**` off it (the repo's PWA guard);
    - the production-build test's control follows the `d/:id` route;
    - geotiff's loader is its own entry point, so the viewer's worker no longer emits an orphan chunk;
    - the upload-session endpoints use typed binding;
    - `ImportReport.json` points at the local schema;
    - ng-spark's coverage leaves out the gitignored GS1 twin.
  - On the next run every image built. Two more defects:
    - the Dockerfile count control did not yet include Mercator's image;
    - a cad round-trip test ran on vitest's default 30 s with under 2× headroom over its fixed work, and every test
      in its file slowed 2–4× beside ng-spark's suite and a production build. It now declares 120 s, like its
      sibling (PRD §5.31).
  - Nothing ran on the VPS: the owner's six steps (DNS, database, certificate, `.env`, merge, package visibility) are in
    the PRD.
  - **Owner, open:** a cap on the total disk before sign-up is opened widely (500 MB per account, on a shared disk).
- **2026-12-03, the open browser checks as E2E tests (PRD §5.30):**
  - `MercatorAccountTests` covers four checks: an upload cancelled mid-import leaves no drawing; the caches are emptied
    on sign-out; the legal pages and footer; "Delete account" deletes the drawings.
  - Every absence is a point load after an existence control.
  - The page helpers moved into `MercatorBrowserTest`.
  - 8 of 8 green locally.
  - On CI the legal-pages test once timed out waiting for `/privacy` to load (run 47048741810). It now reports the
    page's state on a timeout. The next run was all green (47050728064), and the cause is still not located (PRD
    §5.30).
  - The progress-reporting item is ticked: the drawing list's upload shows the phases through
    `SparkFileTaskDialogService`.
- **2026-12-03, Stage 2 begins: S8, geometry robustness (PRD §5.32):**
  - Stage 2 is branch `feat/mercator-stage-2`, off Stage 1's (D2, the stack #737).
  - The kernel is in `mercator-core`: `curves.ts` (segments), `intersect.ts`, `offset.ts`, and `modify.ts` (trim,
    extend, fillet).
  - The corpus is 65 tests at Lambert coordinates, all green. It covers collinear overlaps, tangent arcs,
    zero-length segments, self-intersecting offsets, nearly parallel lines, and 11 offsets against Clipper2 at 0.1 mm.
  - Measured against Clipper2:
    - the same loops;
    - within 0.117 mm both ways;
    - areas within 7.5·10⁻⁴ m²;
    - 8–20 vertices against 318–1 890;
    - 0.12–0.62 ms against 0.22–1.9 ms.
  - Decided:
    - one tolerance (10⁻⁶ units) in local coordinates, no exact predicates;
    - Clipper2 (`clipper2-ts` 3.0.0, BSL-1.0) for area booleans and hatch islands only, a dev dependency until then.
  - Not red first: written with its corpus; the first run's two failures were test mistakes.
  - Also fixed: §5.31's commit (`19251d481`) had dropped the PRD's "## 6. Scope by stage" heading; it is back.
- **2026-12-03, Stage 2's order, and M1, the edit foundation (PRD §5.33):**
  - The order (asked by the owner, "When will we see the tools?"): M1 the edit foundation, M2 the command registry,
    M3 the drawing tools, M4 saving, M5 the modify tools.
  - M1 is in the three libraries, with the worker and the page only routing: commands of record operations with their
    inverses, the history, new handles from HANDSEED at places above everything (2⁴⁰ + handle), and the edit layer
    (tiles over the rasters, snaps where rasters show).
  - Tests, all green: 7 in `edits.test.ts`, 3 in `cell-scenes.test.ts` (a new document keeps the edit layer, and an edited
    record of a cell draws in the edit layer, not its cell) and 1 in `cell-snaps.test.ts`. `records.test.ts` is unchanged
    and green. The three libraries, the app and the worker type-check.
  - Red first: the snap test only. The command and builder code came before their tests.
  - The page's part is checked in the browser with M3's first tool, which draws through the UI. (It came with M2's
    LINE, below.)
- **2026-12-03, M2, the command registry (PRD §5.34):**
  - The registry, typed points and the palette's ranking in `mercator-core`; the command session, LINE and POINT in
    `mercator-snap`; the page only names the commands and shows the prompts.
  - Tests: 8 in `commands.test.ts` and 7 in `command-session.test.ts`, red first on their missing modules, then green.
    The app builds through `nx run @spark-apps/mercator:build` (templates included).
  - `MercatorDraftingTests` (E2E) green locally on its first run: LINE typed into the command line draws, the canvas
    shows it, DI snaps to its ends (16.000 m), Undo and Ctrl+Y, Ctrl+K runs POINT, Escape cancels it. It is M1's browser
    check too, except over a raster.
  - Also: in the palette and the command line a measuring tool is "Measure: Point", since POINT is "Point" too. A new
    command cancels the running one before its name is logged.
- **2026-12-03, M3, the drawing tools (PRD §5.35):**
  - The constructions in `mercator-core`. TTR is closed form; TTT is Newton's method over the eight sign choices. Both
    solve relative to the first pick.
  - The session's new requests, the object pick, the last drawn end and the point constraint in `mercator-snap`.
  - 17 new commands. The page only derives the translation keys and shows defaults and the highlight.
  - Tests, each red first: 14 constructions, 5 session, 1 pick, 14 commands. Both libraries' Nx targets pass (core
    134, snap 50).
  - The first E2E run failed to compile: my helper returned `ElementHandleBoundingBoxResult`, where a locator gives
    `LocatorBoundingBoxResult`. After the fix, 2 of 2 green (11 s).
- **2026-12-03, M4, saving (PRD §5.36):**
  - M4a, the lease: `DrawingLeases`, its three endpoints, the save's refusal, and the page's bars ("Edit here", the
    hand-over).
  - M4b, the save: the cell placement, `EditSaves`, autosave with its status, and another tab's saves applied live.
  - M4c, the rasters: the redraw after a save, the raster `PUT` and `DELETE`, and the rule against a raster older than
    its cells.
  - Server tests: 10 of 10 green in one filtered run (the leases, the save's refusal, the raster endpoints and the
    route snapshot). The raster test was red first.
  - Library tests:
    - red first: `redrawRasters` (3), `TiledView.rasterChanged` (1), `EditSaves.saved` and `cellsOf` (1);
    - written with their code and never run red: `staleRasters` (2), M4b's placement (3) and saves (5);
    - the render library's Nx target: `tsc`, then 16 of 17 files green (see the triangulation note below).
  - The app builds through `nx run @spark-apps/mercator:build`.
  - E2E (`MercatorDraftingTests`):
    - The first run: 2 of 3. The hand-over test never saw the holder's prompt, because the live socket refused HTTP/2's
      `CONNECT` with a 405. The endpoint takes `GET` and `CONNECT` now, as `/spark/live` does.
    - The second: 3 of 4. The hand-over passed. The new raster test failed on its own key: the route names the document
      (`d/Drawings%2F{key}`), so it reads the viewer's `data-drawing` now.
    - The third, the raster test alone: green (11 s). After a save of 6,000 imported lines plus one, the top raster
      comes back at the save's version, with the new line's pixels in its colour image.
  - The triangulation note: `scene.test.ts`'s "10,000-vertex boundary … quickly" failed its 1,000 ms bound at 1,053 ms
    in the Nx run, which I ran beside an E2E run. Measured alone: 48 ms without coverage and 397 ms with v8 coverage,
    the default configuration's. Its bound mostly measures the instrumentation, about 8× here. M4 doesn't touch it.
    Left as it is; see Open.
- **2026-12-03, M5a, selection and ERASE (PRD §5.37):**
  - The selection (pick, implied window and crossing, Shift, Escape) in `mercator-snap`, both orders through
    `CommandIo.select`, ERASE and the Delete key; the loaded entity's records from its cell, `eraseCommand`, the
    changed cells drawn again, loaded records saved to their cells, saves of at most 10,000 operations.
  - Changed from the design: implied windowing instead of a drag (a drag pans), and the page names each handle's cell.
  - Library tests red first except two (named in the PRD's Evidence); snap 61, render 162, cad's edit and record files
    19, all green. The app builds through Nx.
  - E2E: 3 runs to green. The page asked for snaps only after a frame, and none followed the lease; then a clip lay
    under the command line's panel. Details in the PRD.
- **2026-12-03, M5b, the transforms (PRD §5.37):**
  - `transformEntity` and the similarities in `mercator-cad`, `PartialDocument.detached`, `replaceCommand`,
    `newEntitiesCommand`; `EditSaves.reshaped`; MOVE, COPY, ROTATE, SCALE and MIRROR with previews; the worker's
    transform.
  - Library tests red first, then green; the app builds through Nx after one cast. E2E: the class's other 5 green; the
    new MOVE/COPY test's Undo now clicks the button (details in the PRD).
- **The owner's workflow from here (2026-12-03):** sub-agents in git worktrees write the code (Mercator only); the
  build and the tests run once, after all the code is written and merged into this branch.
- **2026-12-03, wave 1 of worktree agents (owner's workflow):** M5c, M5d, M6, M7 and M11 run as five agents, each in
  a worktree from this branch; each writes code and unit tests only. The main thread designs ahead (PRD §5.38–§5.44),
  merges each branch by cherry-pick, then builds and tests once when all are in.
  - ⚠️ A worktree may start on **master**, not this branch (M5d's did; its agent reset it to `3fd54e86e`). Check each
    branch's base (`git merge-base --is-ancestor <base> <branch>`) before taking it.
  - ⚠️ A worktree has no `node_modules` and no `libs/mercator/cad/src/generated` (gitignored): the agents link the five
    `mercator-*` packages to the worktree by junctions and generate or copy the twin.
- **2026-12-03, M5d merged** (`ec155913f`, cherry-picked): `interpolateSpline`, `evaluateSpline`, `splineOutline`,
  `ellipseOutline` in `mercator-core` (`splines.ts`); the `ellipse` and `spline` drafts in `draftEntity` and
  `transformDraft`; ELLIPSE (`EL`, Arc, Center) and SPLINE (`SPL`, Close, Undo) with previews through
  `previewOutlines`; 14 strings. Unit tests: cad +5 and snap +9 red first, core's 9 written with the code (green on
  their first run). `mercator-cad` now imports `mercator-core` (for `interpolateSpline`; no cycle). Not yet built or
  E2E-tested (with the wave). Its deviations go into PRD §5.37 at integration:
  - degree 1 for two fit points, 2 for three;
  - a closed spline is periodic (n+3 control points, n+7 knots);
  - the other axis may exceed the first (ratio ≤ 1);
  - arc angles are measured from +x, not from the first axis;
  - left out: Rotation, Parameter and Included angle, the spline's tangents;
  - `flags1.Closed` is unverified.
  - An existing type error in snap's `command-session.test.ts` (M5a's host mock lacks `modify` and `selection`) is
    fixed at integration.
- **2026-12-03, D35 (owner, Q31):** snapshots go into the shared Editor blocks library in this PR (§5.44, M10).
- **2026-12-03, M5c merged** (`21db5d741` → `7959eae61`, two additive conflicts with M5d: the core import line and
  `cmdSpline`/`cmdTrim`, both kept). Built and deviations in PRD §5.37 ("Built, M5c and M5d"). Its worktree also
  started on master.
- **2026-12-03, M7 merged** (`b68da70ca`, `ca7952d71`, no conflicts; its worktree started on master too). PRD §5.39
  "Built, M7". M5e started as an agent from `880a26179`, with its own `stretchEntity` instead of M6's `gripEdit`
  (STRETCH moves the defining points inside the window, which is not a grip edit), and told to write tests red first:
  M5c's and M7's agents wrote theirs after the code.
- **2026-12-03, M11 merged** (`6b51726ec` → `b46a7f450`; the page's toolbar conflicted with M7's removal of the old
  snaps toggle: the Export button kept, the toggle gone; the imports kept all three components). PRD §5.43 "Built,
  M11". Its worktree started on master too.
- **2026-12-03, M6 merged** (`913c8f1f8`, `825a45e8b`). Conflicts with M5c, M7 and M11 were all additive and
  were resolved:
  - the `Modification` union, the imports, the host's `edgesNear` with `quickSelect`, the worker's modify branches;
  - the aids' and the grips' clean-up on command end;
  - the page's dialogs.
  - M6's own palette line had lost a space, so ours was kept.
  - M6 re-added the old F3 → `setSnapping` handler, which M7 replaced; it was dropped and only M6's Space branch kept.
  - Translations were merged by `merge-translations.mjs` in the scratchpad (key union, sorted, format checked;
    no clashes).
  - PRD §5.38 "Built, M6". M9 (nodes) started as an agent from `825a45e8b`.
- **2026-12-03, M10 merged** (`4c4500c48` → `587efa04a`): the icons, the toolbar, the imports and the constructor's
  effects resolved by union. PRD §5.44 "Built, M10". Its C# has never been compiled.
- **2026-12-03, M5e merged** (`836958441` → `3d0d5e066`; the worker's import list joined, the translations by the
  script). PRD §5.40 "Built, M5e". M12 (Stage 2's loose ends, PRD §5.45) designed and started as an agent.
- **2026-12-03, M8 merged** (`fd741dcb8`, `f218fd56f`; from the oldest base, so the most conflicts). All were
  resolved by union, with these exceptions:
  - M8's copy of the old snaps toggle and its `snapping = signal(true)` were dropped (M7 replaced them);
  - the protocol's `modify` takes `Exclude<Modification, OrganiseChange>`;
  - the worker's two blocks of new functions (M5c/M6's and M8's) were joined by `join-worker-hunk.mjs`, keeping one
    `handleKeyOf`.
  - PRD §5.41 "Built, M8".
- **2026-12-03, M12 merged** (`a068ba7c5`, no conflicts). PRD §5.45 "Built, M12". The offset at 10⁵ vertices
  takes 2.5 s; the design aimed under 1 s, so it is open.
- **2026-12-03, M9 merged** (`2eac14823`, `6646bab4b`). Resolved by union, except that M5e's local `copy` replaced
  M9's `change.copy`; the worker's function blocks were joined by `join-worker-hunk.mjs … plain`. PRD §5.42 "Built,
  M9" lists the gaps. **M9b** started as an agent to close them.
- **2026-12-03, M9b merged** (`e6d02232d` → `cf7d01847`, no conflicts): the LINK mode in the drawing (an XRecord
  `MERCATOR`, `link-mode.ts`) with the user's default (`MercatorUserSettings`, `GET`/`PUT /api/mercator/settings`); the
  APPID registered with the first link; DETACHALL over the drawing; Alt at a grip; the linked-vertex marks; the
  import's stale-link count (in the import-bench lab's JSON only); the bug where a selected neighbour kept its vertex.
  It differs from the design in two ways: DETACHALL covers layout cells and edit layers, not block cells; the real
  import UI shows no count. **All of Stage 2's code is now written; the build and the tests run next.**
- **2026-12-03, the integration (PRD §5.46).** One build and one test pass over everything:
  - **Build fixes:** three where milestones meet (M8's selection context against M6's quick select and M12's Select
    All; the Export dialog's dropdown value).
  - **Rule fix:** quick select's native selects became `<bs-select>`.
  - **Test files:** two that did not type-check.
  - **E2E, 4 runs:**
    - M9's and M6's aliases that repeated their ids made the command registry throw, so no viewer opened. The
      registry takes such an alias now, and `command-lists.test.ts` guards the lists together.
    - The E2E base reports the page's errors.
    - The viewer fails instead of hanging on a dead worker.
    - M5c's and M5d's promised E2Es were missing and are written. The offset's first version left the drawing's
      extents, so the reload framed it differently; the index dump and a screenshot showed the save was right.
  - **Result:** the 14 existing Mercator E2E tests green in one run, and the two new ones each green in their own.
  - **Pushed** to PR #738, stacked on #732 (the owner's choice). The full pull-request workflow runs on it all the same,
    E2E included (as on #732).
  - **CI, run 47103837713:** E2E and the images green; four repository guards red, all Stage 2's (PRD §5.46, "CI on
    PR #738"). Fixed: EditorHosting in the Mercator Dockerfile, its workflows and `features.json`; its endpoints are
    generator classes under the app's prefix (`GetPath`); `DeleteRasterEndpoint`'s `version` is a `[QueryParam]`; six
    components import `BsFormControlDirective`.
  - **CI, run 47109098089** (`d45eaadf6`): all green, 32 checks.
- **2026-12-03, the offset at 10⁵ vertices profiled** (PRD §5.47): 98 % of the self-intersection search's pairs were
  neighbours; `BoxGrid` allocated per cell and per query; `arcOf` ran a dozen times per intersection; `Math.hypot`
  took an eighth. Fixed without changing a result: a typed-array grid, arcs passed down, `Math.sqrt`. Outward
  1.45–1.90 s → 0.89–0.93 s cold (0.66–0.71 s warm); vitest 2.5 s → 1.33 s. The five libraries' tests green.
- **2026-12-03, EditorHosting on `ISparkSession`** (`c45830c5d`, PRD §5.44): no RavenDB reference left in the library.
- **2026-12-03, Stage 2's last open items** (PRD §5.48), closed:
  - groups: the dictionary a drawing lacks, erased members, another tab's changes (and its link mode);
  - the storage total, now one map-reduce row (`Storage_ByOwner`);
  - live rasters: a raster new to a tab, with `imageType` on the message; the cache owns its version format;
    the channel push tested.
  - The groups and raster code is one agent's, in the main checkout. Its per-session cache versions were replaced,
    since they lost a past session's files.
  - Two E2E timing faults in the sign-out cache test (runs 47114020299, 47115738906) are fixed in the test.
- **2026-12-03, #730 made green and the stack rebased** (PRD §6, owner's call: GitHub squashes no stack with a red
  pull request):
  - Stage 0's fix is `fbf263640`: Stage 1's service-worker lines, and no npm `test` script while the client has no
    tests.
  - `feat/mercator-stage-1` was rebased onto it (two import/navigationUrls conflicts, both sides kept), and its npm
    script came back at its tip (`a51a50ef4`). Its tree is byte-identical to the old tip `af2c4ae87`.
  - `feat/mercator-stage-2` was rebased onto that, with no conflicts. Its tree is the old one plus this log and the
    PRD note.
  - Both branches were force-pushed with a lease.
  - Runs: 47124554057 (#730), 47124887690 (#732) and 47124891466 (#738), all green, 22 of 22 jobs each.
- **2026-12-03, the offset's neighbours that meet only at their joint are passed by** (`joint.ts`, PRD §5.47):
  - The outputs are bit for bit unchanged.
  - Cold outward 0.825 → 0.72 s (median), warm 0.695 → 0.47 s.
  - Core: tsc clean; joint, offset, box-index and intersect tests 61/61.
- **2026-12-03, flat corners (D36, the owner's call; PRD §5.47):** a round join within the tolerance of its sharp
  corner is that corner.
  - The 10⁵ contour's outward offset: 100,000 vertices (was 191,168).
  - Under vitest 0.58–0.70 s (was 0.88–1.02 s); plain Node cold median 0.43 s.
  - "Well under a second" holds. Core 65/65 and snap 43/43 on the offset tests; both type-check clean.
- **2026-12-03:** M10 (snapshots, from `1219efc4b`) and M8 (draw order, groups, isolate, in its own
  `organise-commands.ts`) started as agents too, while the owner is away for an hour.
- **2026-12-03, the server steps and the merges:**
  - §5.31's steps 2–4 were done over SSH (PRD §5.31): the database, the certificate and `.env`.
  - **GitHub's stack "Squash and merge" can't merge on Spark.** The "merge-queue: restrict updates" ruleset lets
    only the queue App update master ("Cannot update this protected ref"). The owner unstacked the PRs; each goes
    through `/queue`.
  - **#730 merged** at 15:04 (`588ced69f`).
  - **The App then deleted `feat/mercator-stage-0`, which closed #732.** `DeleteHeadBranchIfEnabledAsync` deletes
    through the API, and that closes the pull requests based on the branch, where GitHub's own deletion retargets them.
    Filed as #742.
  - Recovery:
    - the branch was pushed back at `fbf263640`;
    - #732 was reopened and retargeted to master;
    - #738 was retargeted to master *before* #732's merge, against the same close.
  - #732 was rebased with `git rebase --onto origin/master fbf263640`: 116 commits, no conflicts. Its tree is
    `a1f5ec84f`, exactly the `git merge-tree --merge-base fbf263640` simulation. It was force-pushed (`3284238a1`),
    then `/queue`.
  - **#732 merged** at 15:19 (`24cabd0bd`). #738 was rebased the same way from `a51a50ef4`: 48 commits, tree
    `43a204dd8` as simulated. It was force-pushed (`ffb86c3dd`), then `/queue`. **#738 merged** at 15:29
    (`1436461c3`). Master's tree is Stage 2's exactly, so Stages 0–2 are on master.
  - **The first Mercator deploy failed on its image pull** (run 47137211154): containerd's `rename .../ingest/...:
    no such file or directory`, at 15:27:08.68.
    - mintplayer-deploy's `docker image prune -f` ran from 15:27:08.4 to 15:27:09.5, outside the pull lock, and
      deleted the download.
    - Every deploy's prune now takes the same lock; spark-schemas' pull too. A busy lock skips the prune with a warning.
      This fix is its own pull request, because #738 merged before it could go in.
    - The failed job was re-run once nothing else was deploying. #738's merge then started a newer run (47139236561),
      which cancelled the re-run.
- **2026-12-03, PR #744: the owner's findings on the live site, and the editor's UI** (one pull request):
  - A drawing made with New opens, from a DXF template imported into it, and the editor stays inside the shell (PRD
    §5.49).
  - The tools come in dockable windows of icons, as Pythagoras has them (§5.50): Navigate + Measure, Draw, and
    Modify + Organise, through ng-bootstrap's dock. The menus, the command line and Ctrl+K stay.
  - The toolbar is a dock pane above the drawing, and the status bar stands below the dock. Both use the windows'
    buttons, and the opening fit follows the canvas until the user chooses a view (§5.51).
- **2026-12-04: the dock's own toolbars and tool windows** (ng-bootstrap#474, its plan's M13; PRD §5.52):
  - The owner had the dock's gaps filed as ng-bootstrap#474, and the dock gained them in its PR #475
    (`@mintplayer/ng-bootstrap` 22.36.0).
  - Mercator drops every workaround of §5.50–§5.51:
    - The toolbar and the status bar are toolbars of the dock, in its top and bottom trays.
    - The palettes are tool panes that the dock sizes.
    - The drawing has no chrome.
    - The Windows menu runs on the dock's open and close functions.
  - The CSS rule that stranded a merged window's palettes went with them.
- **2026-12-04: the select tool, points first, and a top bar without the windows' tools** (#750; PRD §5.53), one pull
  request:
  - The top bar's buttons toggle the tool windows (the owner's), in place of their command menus, and its menus
    scroll.
  - Select and Pan are its first buttons. With a mouse, a click replaces, Shift adds, Ctrl toggles, a click on nothing
    clears, and a drag draws the window; the middle button pans. With a finger, tap + tap draws the rectangle, a drag
    pans, and Add and Remove toggles stand for the keys (the owner's split).
  - In linked mode the nodes always show, and a node dragged with Select moves the shapes through it.
  - On a phone the windows dock as tabs below the drawing.
  - **Built,** with its tests, and checked in the browser with a mouse and with touch emulated (PRD §5.53, "Built" and
    "Checked in the browser"). The E2E tests that used the top bar's tools now use the windows.
- **2026-12-04: styles by gesture and by dialog, the status bar in three toolbars, Licenses, and a command strip on
  demand** (the owner's, into #751; PRD §5.54):
  - Ctrl+Shift+double click copies a shape's style, and Ctrl+double click pastes it. A right click on a shape opens
    its menu: Style…, Copy style, Paste style and Properties. The keyboard opens it with Shift+F10, a finger by holding
    still.
  - The Style dialog has tabs for Point, Line and Plane, showing only the kinds selected. OK is one undo step.
    Per-point symbols, linetypes and hatch patterns are #752.
  - The status bar is split into three toolbars of the dock: the layouts as pills, the drafting aids, and the
    coordinates.
  - The grid's credit moved to /licenses, generated from the builds by core Spark.
  - The command strip is hidden until the toolbar's button, a typed key or a command's prompt shows it. It has
    suggestions and an (i) help.
  - **Built,** with unit and E2E tests (PRD §5.54, "Built").
- **2026-12-04, late: #751 rebased onto master after #754 (client objects) merged; #753's Stage 3 comes here** (PRD
  §5.55):
  - **The rebase:**
    - The two conflicts were resolved: the sidebar keeps master's client-object form, and `translations.json` merges
      the keys.
    - Mercator builds through Nx at the rebased tip.
  - **A three-agent re-investigation** covered the Style dialog, copy and paste style, and the ByLayer/ByBlock modes.
    It gave F1–F6 and D70–D78.
  - **Built in this order, all five on 2026-12-04** (PRD §5.55, "Built"):
    - **M-a, the generic part first (D76):**
      - a `dirty` signal on `spark-client-object-form`;
      - `SparkClientCustomActions` keeps the list per caller (`SPARK_AUTH_STATE`);
      - specs for each; the `isEnabled` hook was dropped (D76: no consumer in the library).
    - **M-b, the mode groups (D72–D74):**
      - the `MercatorStyleMode` and `MercatorLineweightMode` lookups, replacing `MercatorLineweight` and
        `MercatorTransparency`;
      - `MercatorShape`'s attributes: a mode before Linetype, Lineweight and Transparency;
      - one mode-group table for colour, linetype, lineweight and transparency; the Linetype reference's options
        without ByLayer and ByBlock;
      - a typed lineweight rounded to the nearest supported one (`nearestLineWeight` in snap, used by
        `parseLineWeight` and the worker's setter), and the DWG writer's nearest index for a DXF's non-standard
        weight (D74);
      - the drift test;
      - the sidebar's E2E with a linetype and a lineweight set through their modes.
    - **M-c, the Style dialog on three client objects (D70, D71, D77, D78):**
      - the three model files and their grants (synchronize and verify-security);
      - the client actions with the collector;
      - the renderers provided by the viewer;
      - `property-text.ts` and the dialog's rows removed;
      - the E2E migrated.
    - **M-d, Copy style and Paste style as client custom actions (D75):**
      - `actions.json`, `security.json` and the translations;
      - the menu's items from the list;
      - the gestures by name.
    - **M-e, the plane's Border:** the worker reads and writes a hatch's boundary entities, and a borderless plane is
      read-only (#753 D10).
  - **The owner, same evening:** Linetype too gets a mode dropdown (ByLayer/ByBlock/Specific value), with ByLayer
    and ByBlock no longer in its list, and so does every other ByLayer/ByBlock property (F5, D72, D73).
  - **The owner, D74:** a typed lineweight rounds to the nearest supported weight ("In that case, yes you can round
    the line widths as rounded to the nearest supported value"), after learning DWG holds only the 24. The branch
    moved from the worktree into the main checkout, and the build started with M-a.
  - **2026-12-04, M-a to M-e built** (PRD §5.55, "Built"):
    - M-d added a third generic piece, `SparkClientActions`' `TActionContext` (D76 (c)).
    - M-e found the boundary entities by the handles the hatch holds, in the cells whose box meets the hatch's (D79).
    - M-e keeps #753 D10's read-only Border for a plane without one, and puts the "no border" note below the tab.
  - **2026-12-04, coverage and the first CI run's findings** (PRD §5.55, "Built"):
    - The owner's answers: upload the Mercator libraries' and the production apps' coverage (the demo apps stay
      excluded), give the app a unit-test runner with tests for the client objects, and fix the triangulation test's
      measurement. The allocation test (`EntityMapperAllocationTests`, which #751 does not touch) failed once (352
      bytes, run 47392312845) and is left as it is: the next runs say whether it fails again.
    - The triangulation test times the fastest of three calls after a warm-up one. One cold call measured 304, 634 and
      1,062 ms on CI (runs 47398862985, 47433136215, 47439462289) against its 1,000 ms bound.
    - Four E2E failures, all in the tests: the tab pane, a hatch's outlines, the Properties button in the dock, and a
      response body Chromium did not keep.
    - The app's unit tests: 34, in `shape-object.spec.ts` and `style-objects.spec.ts` (`shape-object.ts` 99% of its
      lines, `style-objects.ts` and `style-mode-fields.ts` 100%). The four new reports resolve in
      `verify-coverage-paths.mjs` locally.
  - **2026-12-05, two more E2E failures, both in the tests** (PRD §5.55, "Built"). The sidebar's test took the middle
    line's lineweight for ByLayer, but it is 0.35 mm. A double click right after the Style dialog closed landed on
    bs-modal fading out, so the tests press the canvas through its locator.
  - **2026-12-05, S6 checked** (PRD §5.55, "Still open"): a decimal comma reaches the value in Chromium and in Firefox
    under nl and fr. Firefox refuses it under en, where the form says "Enter a value". Nothing to build.
  - **2026-12-05, S7 measured** (#753's last spike in #751's scope): a quarter of the corpus's 24,156 hatches are
    associative; the other three quarters and all 4,259 SOLIDs have no border. The read-only Border is the common case
    (`docs/spark_client_objects_PRD.md` §5.1).
  - **What #751 leaves open:**
    - One browser check (PRD §5.54, "Open"): where the bottom tray puts a toolbar that no longer fits its row on a
      phone. The dock decides that, so a finding is an ng-bootstrap issue, not a change here.
    - Not in #751: per-point symbols, designed linetypes and hatch patterns (#752); a drag that moves a selected shape
      (PRD §5.53, "Open").
- **2026-12-05, PR #763 (#761): per-user keyboard shortcuts, the shape clipboard, and the style double-click fixes.**
  The design, the decisions (D1–D35) and the log are in `docs/mercator_shortcuts_PRD.md`; this PRD's §5.39, §5.53 and
  §5.54 point there.
  - **Keys:**
    - a per-user keymap with AutoCAD and Pythagoras presets (visitors get Pythagoras);
    - an `account/shortcuts` page that also edits typed aliases and double-click gestures;
    - one keyboard dispatcher;
    - keys shown live;
    - alike on AZERTY and QWERTY, and on a Mac with ⌘.
  - **The shape clipboard:** copy, cut and paste between drawings and tabs, through IndexedDB, written by the worker.
  - **Bugs:**
    - the Ctrl+double click on a grip that swallowed the style gesture;
    - Ctrl+1 on AZERTY;
    - messages lost while the command strip was hidden.
  - **Take current properties** sets a per-user current style that new shapes take. The drawing's header is untouched
    (D35, the owner).
- **2026-12-05, PR #765 (#760): Lasso select, with Select, Lasso and Pan in the Navigate window.** The design, the
  decisions (D1–D22), the spikes and the log are in `docs/mercator_lasso_select_PRD.md`; this PRD's §5.37 and §5.53
  point there.
  - **Navigate's first row** is Select, Lasso, Pan, the groups toggle and the touch Add and Remove. The palette shows
    modes pressed, and the toolbar's pointer block is gone. A phone opens with Navigate in front.
  - **The icons:** Pan is Lucide's hand and Lasso Lucide's lasso (`lucide-static`, ISC). Move keeps `arrows-move`.
  - **The lasso:**
    - a mouse drags a freehand loop; a finger taps a polygon, closed by ✓ or a tap on its first vertex;
    - window or crossing by direction;
    - inside by the nonzero rule, exact per primitive;
    - a command's "Select objects" takes a lasso when Lasso is armed.
  - On the densest surveys a lasso, like the rectangle, takes 60–300 ms; the owner accepts it, as Pythagoras behaves
    the same.
  - **Its first CI run** failed three lasso E2E tests, whose loops lay off the canvas at zoom extents; they now zoom out
    first. It also tripped ng-spark's form-control guard on the shortcuts page (#763), now fixed.
  - **S3's emulated half** (390 × 844, touch): ✓ and ✕ stay clear of the command line's ↵ and of the finger. A phone
    E2E test keeps that. It also found the Lasso and Pan icons drawn filled under `<spark-icon>`'s `fill`, now fixed.
- **2026-12-07 to 2026-12-08, PR #801 (#770, #771, #778, #752, #757): styles, symbols, planes, the drafting tools and
  the Pythagoras imports**, one pull request. Its PRD and plan in one: `docs/mercator_styles_symbols_PRD.md`
  (decisions D1–D57, spikes S1–S12, milestones M1–M18, its own log); `mercator_PRD.md` points there from each section
  it amends.
  - **Built:** the ISO 128 linetypes; style drawings of symbols, line styles and fill patterns, with a shared starter;
    Insert symbol and a point's symbol, both an INSERT; planes as associative hatches; user coordinate systems; TEXT and
    MTEXT; PAR, PERP and Draw parallel; extend, trim and connect; comments; four saved layer states; Import into; `.lin`
    and `.pat` import; and Pythagoras' `PYTHAGOR.LIB` and `.pyt` imports.
  - **The owner's review in the browser (2026-12-08)** added D53–D57: the style drawing's dialogs, the Layers window in
    an ordinary drawing, line weights drawn per user (a Display page), round line ends and joins, and the library's
    pen widths and paper-size line styles.
  - **Open, from its PRD:** S8 (Pythagoras opening our files: the PC was locked); the library's 21 undecoded objects,
    262 texts and line styles of two or three lines; a print-size library symbol's unit (none in the library to check);
    what S12's table leaves out of a `.pyt` (sheet layout, raster images, text boxes, dimensions). **Closed by #802** (below)
    but for the sheet layout and the raster images.
- **2026-12-08, PR #805: a point on a shape, placed by its distances, in every tool; and the tools re-grouped.** It
  widens #778's first item (the styles PRD's D40) to every point request, the way Pythagoras does it. Its PRD and plan
  in one: `docs/mercator_point_on_shape_PRD.md` (decisions D1–D25, grilled Q1–Q16; spikes S1–S6; milestones M0–M8;
  its own log). `mercator_PRD.md` §5.24, §5.34, §5.39 and §5.50–§5.54 point there, as do the styles PRD's D40 and the
  lasso PRD's D1.
  - **Built:**
    - Hovering a shape shows the distances to its two neighbouring points in a panel at the cursor.
    - A click on a plain spot holds the point; typing moves it, and Enter places it. A well-known snap places at once.
    - PERP and PAR take two clicks, with D first.
    - POINT splits a shape with Ctrl+Enter; `/n` gives division points.
    - On touch, a tap previews and a tap on the marker holds.
    - The switch "Confirm a point on a shape" (Pythagoras' Puntenbevestiging) turns it off.
    - The tools are re-grouped into nine windows, one job each, and the top bar into three groups.
  - **The owner's later choices:**
    - D22: while the switch is on, the centre snaps near the centre alone.
    - D23: S6's map, as posted.
    - Q16: the default windows wrap into two columns; accepted, since a window scrolls.
    - D26: line endings of the App_Data JSON.
      - On Windows, the synchronize used to rewrite the LF checkout as CRLF, so `git status` listed unchanged files.
      - Now the App_Data JSON is `eol=crlf`, and the synchronize keeps the line endings a file already has. That is a
        library fix in `MintPlayer.Spark` and `MintPlayer.Spark.Abstractions`.
      - Every app was synchronized once to normalize.
  - **Open, from its PRD:**
    - S1, watching Pythagoras side by side, which needs the owner's go.
    - The E2E classes the re-group changed, left to the pull request's checks.
    - #803, Spark's `delete-many` answering 204 with a body, found on the way.
    - Mercator's `--spark-verify-model` fails on master (the style entities' refresh triggers). CI's verify step leaves
      Mercator out.
- **2026-12-12, #802: the Pythagoras leftovers.** Its PRD and plan in one: `docs/mercator_pythagoras_PRD.md` (findings F1–F22,
  decisions D1–D10).
  - **Our files opened in Pythagoras 2025** (S8's second half), and its four line tools watched (#804's S1).
  - **Fixed:** a DWG from an imported `.pyt` was refused; the import lost its points' numbers, codes and heights; a plane's
    fill colour; a library's filled areas were never drawn; a line style sized on paper was far too short.
  - **Extend leaves the lines that share its end,** as Pythagoras does (the owner's answer to Q1; line tools D18, revised).
  - **Read now:** the symbol library whole (texts, arcs, line styles of several lines, patterns), and a `.pyt`'s circles,
    coordinate systems, text boxes and complex line styles.
  - **No migration:** what earlier imports lost comes back only with a new import, and the stored data is not important (the
    owner).
- **2026-12-12, a dock pane per sketch: the design (PRD §5.56, D80–D90), on `feat/mercator-sketch-panes`.** The owner
  confirmed the order: this first, then Stage 3.
  - **S18 decided the drawing:** copying every pane makes one pane 6 times slower in Chromium and 24 times in Firefox, so
    the one WebGL canvas stands in the active pane and only the others get copies, when they change.
  - **Built the same day** (M1–M5), with what differs from the design written into its decisions.
  - **Found while showing it to the owner:** a closed sketch's room went to the docked tool windows (D81), and the command
    line's message was cut off in a narrow pane (D92). The owner asked for a button group instead of nav pills (D91).
  - **Found by the owner:** the panes could not be dragged (D82), and the docked tool windows had become one row with "More"
    (D93). Both came from making the panes the dock's tools, for the × in a tool's caption. They are documents with the
    dock's own tabs now.
  - **The × on a layout's tab (2026-12-13):** asked for in ng-bootstrap#487, and here with `@mintplayer/ng-bootstrap` 22.40.0.
    Delete on a tab closes it too, but erases the selected shapes first (D82). In the tool windows, Delete and Backspace
    now remove a button while customizing (`docs/mercator_tool_customization_PRD.md` D16).
    - Left for later: the catalog's `note`, saying where a command already stands, and dropping `inside` from
      `tool-windows.ts`.
  - **Found beside it:** a narrower pane's copy was stretched (D85), and a moved sketch resized the docked windows (D81).
- **2026-12-13, Stage 3 is merged and live (#832).** What comes next (the owner agreed to 1 and 2):
  1. placed symbols that follow their library, with #833 (the tool windows) and the deploys' database check:
     [mercator_library_update_PRD.md](mercator_library_update_PRD.md), on `feat/mercator-library-update`;
  2. #831, the older Pythagoras drawings, in a pull request of its own;
  3. Stage 4, below.
- **2026-12-14, the older Pythagoras drawings (#831),** on `feat/mercator-old-pythagoras`:
  [mercator_old_pythagoras_PRD.md](mercator_old_pythagoras_PRD.md). Built: all 1,428 older drawings of the office are read. Comparing them with
  Pythagoras' own conversion also showed mistakes in how the newer ones were read (paths drawn as filled areas, dashed lines drawn solid); they are
  corrected with it. After it comes Stage 4, below.
- **2026-12-14, the leftovers before Stage 4,** on `feat/mercator-leftovers`: [mercator_leftovers_PRD.md](mercator_leftovers_PRD.md), PRD and plan in
  one; its §4 holds the owner's answers. Built:
  - **Heights.** Every tool keeps them (#842), and takes 3D polylines. A corner takes the height of the point it is drawn on and follows it, and
    heights are shown and typed for every shape, corner by corner for a polyline. The lines of a `.pyt` have the heights that are in the file.
  - **Picking** by the kind of shape, and a symbol anywhere inside its box.
  - **Connect:** a double-click brings both lines, in one undo step. With a mouse it never had (D40).
  - **Surveys:** the messages after an upload name only what matters (#840).
  - **The editor:** what is calculated can't be typed, refusals are in the user's language, the legal texts are at version 2, and the notification
    bell announces them.
  - **Spark:** #803, #755, #723, #825 and #808, and more evidence for #839 and #745.
  - **Coverage** of what runs in the browser, in one of the two browser test jobs.
  - **Open:** three tests in Pythagoras itself, on the heights its DXF export writes and on joining different slopes (S1).
- **2026-12-14, Stage 4: styles, annotation and plotting,** on `feat/mercator-annotation-plotting`, merged (#852) and deployed on 2026-12-15:
  [mercator_annotation_plotting_PRD.md](mercator_annotation_plotting_PRD.md), PRD and plan in one (its §7). Sharing is #849. The owner's
  grill settled D2 and D20 to D26, and six spikes (S1 to S6) came first. The owner's go-ahead (2026-12-14): every milestone, in one pull
  request (#852).
  - **Built (M1 to M14):**
    - one place that decides who may read and edit a drawing;
    - fonts and text styles, with Newstroke for the stroke fonts, and formatted text;
    - labels on a boundary;
    - sheets and views;
    - blocks with attributes, the title block, the north arrow, the scale bar, the legend and templates of sheets;
    - our own PDF writer;
    - images in tiles, and PDF underlays;
    - dimensions with their styles, and the panel of typed numbers;
    - the table of coordinates, and leaders;
    - pens, SVG, PNG, and all sheets at once;
    - the check of a boundary plan.
  - **Found and corrected since,** by the tests here and on CI and by the check by hand in the browser: the PRD's §10, D30 to D47. D32 came
    from the owner: a shape erased far away kept zoom extents for good, so a save now measures its cell again. D33: on a phone, the command
    line's lines took a tap meant for the drawing. D34: a sheet's own viewport stood above every sheet in landscape, and a sheet
    from a template looked at the model's origin. D35: 77 tools had no tooltip. D36: a sheet from a
    template kept the template's 1:500 north arrow, and the plot check's "Show" could not bring another sheet into a pane. D37: a scale bar's numbers crossed the bar. D38: a
    view changed after a reload was saved in the head too, and the drawing no longer opened. D39: tables and labels named their APPID by a copy, and were
    not found again after a reload. D40: a DXF gave every view of a sheet id 1, the paper's own (older than Stage 4). D41: a sheet
    deleted after a reload was not saved, its cell's count of primitives below 0. D42: UPDATEFIELD wrote the drawing's scale in a title block, and a view's
    new scale left it; both now take the sheet's first view. D43: any new, renamed or deleted sheet set every title block's date to today. D44: a plot of a
    sheet in landscape drew the paper's own viewport, a frame up past the page and the model at 1:1 inside it. D45: a save that measured a sheet's cell
    again counted that viewport too, and zoom extents fitted it. D46: the points list showed "Checked" done before the page counted the edit as
    unsaved, so a reload in that moment lost it. D47 came from the owner: AROUND, a toggle that shows a sheet on white with what lies around its page.
  - **Left after the merge:**
    - the rest of the check by hand, and a try on a real phone (M8);
    - the samples opened in Pythagoras, AutoCAD and Acrobat;
    - the owner's answers (2026-12-15): the Tiles project is in the solution and not packed; version 3 of the legal texts is in the
      app, in force from 2026-12-28 (the PRD's §11; live since the deploy of 2026-12-15, so the date stands); Ctrl+V keeps the coordinates.
- **2026-12-16, the newer ng-bootstrap,** on `chore/ng-bootstrap-22.41`, pull request #862: `@mintplayer/ng-bootstrap` 22.41.1,
  `@mintplayer/ui-core` 1.19.0 and `@mintplayer/web-components` 3.15.2. Recorded as M10 of
  [mercator_library_update_PRD.md](mercator_library_update_PRD.md), whose `styles.scss` rule it removes (#492):
  - auto-hidden windows (ng-bootstrap#494) are kept through every layout change the editor makes (`snapshotOf`);
  - a phone's tools below the drawing are fitted to their content again (D23, ng-bootstrap#498): `splitOf` no longer writes even
    weights, and the even weights a browser kept from before are dropped once.
- **NEXT:**
  - ~~**#857**, found by #852's CI: an App or a webhook changed right after a delivery answered 409 "changed meanwhile".~~ Merged
    (#859): the change is done again on what is stored (`docs/apps_webhooks_PRD.md` D42). ~~**#858**, the relational stores' delete
    by id that can still conflict.~~ Merged (#860).
  - ~~The Spark issues #726, #742, #734, #774, #772 and #297, in a pull request of their own (owner, 2026-12-14), and then Stage 4.~~
    Merged (#846). Stage 4 is being built: see above.
  - ~~**Survey files in Upload, and the `.job` files Mercator refuses**~~ Built and merged (#838) (#836; the owner, 2026-12-14, before #831):
    [mercator_survey_upload_PRD.md](mercator_survey_upload_PRD.md), on `feat/mercator-survey-upload`. Built on 2026-12-14,
    M2 to M8: all 246 real jobs are read. Left for later: the 19 `.job` files of Trimble's older Survey Controller.
  - ~~**Placed symbols that follow their library.**~~ Built and merged (#835).
  - ~~**The sketch panes' build** (PRD §5.56, M1–M5).~~ Built.
  - ~~**Stage 3** (PR 4).~~ Built on 2026-12-13, all ten milestones, and merged (#832):
    [mercator_surveying_PRD.md](mercator_surveying_PRD.md). Left for later: GSI, SDR33 and LandXML until there is a real
    file of each (its D29), and the parametric constraints (D19, S11), with the solver #850 brings to master (its D20).
  - The sketch panes' gaps in the dock are ng-bootstrap#490.
  - ~~CI's model and security checks leave Mercator out (#813, #814, #821).~~ They include it now (#830).
  - ~~#804 (the owner, 2026-12-08): the line tools.~~ Built and merged (#823). #822, the tool windows' customisation, is
    merged too (#824), and #802's Pythagoras items (#827).
  - #815, fill styles for every closed shape, is parked in draft #816 until the owner answers its Q1–Q3.
  - **#850, images, icons and animations from areas of a drawing, absorbing Iconic** (#699): pull request #861,
    [mercator_image_icon_export_PRD.md](mercator_image_icon_export_PRD.md), PRD and plan in one. Grilled on 2026-12-15 and 2026-12-16
    (D3–D20; the owner's rule: "The most advanced experience"). Built on 2026-12-16: the spikes and M1–M11, the tests once, and the
    check by hand. Left to the owner: Windows Explorer, the taskbar, the cursor under Windows, WebKit, and AutoCAD on a save (its
    §7).
  - **#851, PCB design:** "More or less like Eagle or Ultiboard, but without any simulation". The PRD and plan are one file,
    [mercator_pcb_PRD.md](mercator_pcb_PRD.md), on `feat/851-mercator-pcb`. Researched and grilled on 2026-12-16 (D1–D24).
    - **Menu groups:** Projects (Mercator's .sln) and PCB (PCB designs, components, schematic symbols, footprints).
    - **Model:** PCB data in Mercator's model, isolated; one design keeps schematic and board in step live, with Freeze.
    - **Parts and code:** LibrePCB's and KiCad's libraries built in; shove from day one; the PCB core and our own autorouter in
      Polyglot.
    - **Links:** a two-way enclosure link through a generic xref.
    - **Stages:** P0–P8, one pull request each, behind a flag until P4 (the MVP).
    - P0–P8 are merged (#864–#875), and so are the follow-ups (#902, #905) and the tools (#907, #908).
  - **Several boards from one schematic** (the owner, 2026-12-19), with their connections, the enclosure in 3D and a better project page:
    [mercator_multi_board_PRD.md](mercator_multi_board_PRD.md), PRD and plan in one. M1–M8 are merged (#910–#923, 2026-12-20). What is left is the owner's (its §7).
  - **From the field controller to a drawing, without Trimble Business Center** (#928, 2026-12-21): [mercator_field_data_PRD.md](mercator_field_data_PRD.md), PRD and
    plan in one. Its first phase is built (#928): a survey and its code file in one step, on Upload, in the import window and as a new project. Its second takes the scans, and since the grill of 2026-12-22 the corrections and the adjustment of the stations too: [mercator_field_scans_PRD.md](mercator_field_scans_PRD.md), merged in #931. All of it is built, M1–M12 and M5b: the scans as one cloud of the project from a folder, the conversion between systems, the job kept with its drawing, the corrections computed again and switched on and off in the drawing, the scans matched and the stations adjusted to them, and the colours from the photographs. What is left are the surveyor's questions (Q5, Q6) and S14 in Edge and Firefox. Its phase 5, what the surveyor noted in the field and a report of the job, is planned in [mercator_field_notes_PRD.md](mercator_field_notes_PRD.md). Its phase 4 is the export for setting out of
    Stage 8. What a controller delivers, file by file: [mercator_trimble_files.md](mercator_trimble_files.md). Its fifth phase, what the surveyor noted in
    the field and a report, is built in one pull request: [mercator_field_notes_PRD.md](mercator_field_notes_PRD.md), M1–M11. Every surveyed point names
    its source and record; Properties and the points window show its attributes, notes, time, GPS quality, setting out and photographs; a JobXML is
    a source; every photograph and the point clouds are on the server; and *Report of the job…* writes a PDF. S26 and S28 wait for the owner (Q8).
  - **Cameras, views and sections in 3D, for the whole project** (#911, 2026-12-21): [mercator_3d_views_PRD.md](mercator_3d_views_PRD.md), PRD and plan in one. Its spikes and
    cameras (M0, M1) are merged (#925), ordinary drawings and the whole project in 3D (M2, #926) and cutting in 3D (M3, #927) too. It takes the 3D view and the profiles over from Stage 6, and went the road to the point clouds
    (Stage 7) first: they are merged (#929).
  - #760's S3: the owner checks the lasso's ✓ and ✕ on their own phone; the emulated check passed.
  - #751 is complete: §5.53, §5.54 and §5.55 are built, and #753's last spikes in its scope (S6, S7) are done. Left:
    the phone tray's check above. ~~Then #752 (custom styles),~~ (#801, above) and creating a plane's border (#753 D10,
    its own issue), which S7 says three planes in four lack.
  - Stage 2 is complete but for S5 (the owner's touch prototype).
  - Stages 0–2 are merged (#730, #732, #738), and **mercator.mintplayer.com is live** (PRD §5.31: every step done, the
    image public, the startup log at the other apps' baseline).
  - Open:
    - S5, the owner's touch prototype.
  - The offset at 10⁵ vertices meets "well under a second": 0.58–0.70 s under vitest, 0.43 s cold in plain Node
    (§5.47, D36).
  - M8's, M10's and M12's listed gaps are closed (§5.48); M9b listed none. EditorHosting is on Spark's
    `ISparkSession` now (§5.44), no longer RavenDB's own session.
  - ~~Open from M4: the triangulation test's time bound runs under coverage on CI's configuration.~~ It failed there
    once (1,062 ms, run 47439462289) and times the fastest of three warm calls now (#751). (Other tabs now learn of a
    redrawn raster live: M12.)
  - Stage 1's checklist is complete except the owner's checks and server steps. S5, the touch CAD prototype, is the
    owner's decision.
  - ~~The browser checks still open: Cancel mid-import, the caches emptied on an account change, the legal pages,
    "Delete account".~~ All four are E2E tests now (`MercatorAccountTests`, PRD §5.30). So are the report's dialog and
    administrator page, and the loupe.
  - The owner:
    - review the legal texts and set `Spark:Legal` on the server;
    - S13 and S14 on a phone, and the touch gestures on a phone and a tablet;
    - confirm touch in the render library, or ask for SC first (PRD §5.29).

- **NEXT (2026-12-02, before D33):**
  - ~~Me: decide the header repair from the counts (above), with the owner.~~ Repair on import (owner). The written
    files' golden regenerated (231 lines); `.gitattributes`/`.editorconfig` give `libs/mercator/cad/conformance` its
    LF and binary rules (the zip's had stayed on its old folder). The export-side S4 findings are superseded (PRD
    §5.6). The repair leaves a header that names the default alone (the first cut failed four reader and writer
    tests on table-less DXFs); two older tests moved from `$CLAYER` to the free-text `$PROJECTNAME`. The library's
    tests with the twins: 137 passed; the C# goldens unchanged. Committed and pushed with this entry.
  - ~~Me, next: **opaque round-tripping**~~ Done (log 2026-12-02, PRD §5.7). What led to it (D9: what Mercator
    doesn't model is kept and written back). Before it, both writers
    drop unknown entities and objects (`objectwriter.pg` skips `UnknownEntity`/`UnknownNonGraphicalObject`, as
    ACadSharp does). Measured on the corpus's 384 DWGs (rerun 5's read errors): 378 lose dictionary entries on
    reading, because the objects behind them aren't modelled:
    - ACAD_MATERIAL in 368 files (ByBlock, ByLayer, Global);
    - ACAD_VISUALSTYLE in 361 (Flat, FlatWithEdges, 2dWireframe, …);
    - the named-object dictionary in 15 (ACAD_WIPEOUT_VARS, ACAD_FIELDLIST, render settings, …);
    - ACAD_DETAILVIEWSTYLE in 10, ACAD_SECTIONVIEWSTYLE in 5, ACAD_ASSOCNETWORK in 1.

    The unknown types themselves (probe over the 382 readable DWGs, 36 s in all, the slowest file 2.4 s):
    - objects: MATERIAL and VISUALSTYLE in 378 files, SUN in 353, CELLSTYLEMAP in 41 (before R2010), the detail- and
      section-view styles in 35, DIMASSOC in 15, the proxy object (type 499) in 10, and 458 object types in all, most of
      them AEC/Civil 3D display objects in 2–8 files each;
    - entities: only OLE2FRAME (type 74), in 6 files, all R2007 or later. None in an R2000 DWG, whose entities are
      chained by handle (a raw copy would carry stale links): that stays a limit, not handled.

    Read speed, measured on the way (the owner found a 35-minute probe "waaaaaaaaay too long"): the corpus's 382
    DWGs, 146 MB, read in 25 s (5.8 MB/s; the largest, 13 MB, in 2.4 s). Its 2,383 DXFs are 21 GB (440 over 10 MB hold
    18 GB; the largest is 780 MB), read at 7–9 MB/s: about 45 minutes in all, 3–4 s for a 25 MB DXF. The probe should
    have stopped at the DWGs. The DXF read speed is for the import-worker item below, which needs a speed and memory
    gate (a 780 MB DXF would take ~100 s and several GB at today's rate).

    Plan: the DWG reader keeps an unknown object's or entity's bytes (from its type on) and its handle-stream size; the
    DXF reader keeps its groups. Both writers write them back into the same format and version, the DWG one with the
    class number re-encoded; any other target leaves them out with one notification per type, as today.
    Then the Polyglot gaps, then the CI audits (ezdxf, LibreDWG).
  - ~~Me, next: **the references to unknown objects**~~ Done (log 2026-12-02, "links to unknown objects"; PRD §5.7).
    MATERIAL and VISUALSTYLE stay opaque, not types (Stage 1 list).
  - ~~The Polyglot gaps~~: done in 0.10.11 (log 2026-12-01); the Stage 1 list had not been ticked.
  - ~~Me, next: **the CI audits**~~ Done (log 2026-12-02, "independent audits"; PRD §5.8). They found two defects of
    ours, both fixed.
  - The import worker (Stage 1 list) turned into D32 (log 2026-12-02, "the model is the library's"). ~~Me, next: **the
    records**, then the server~~ Done (log 2026-12-02, "the records"; PRD §5.9). Me, next: **the import worker**
    (a file to a `CadDocument`, to records, to one gzip'd PUT, with its speed and memory gate), then removing the old
    model together with "render every common entity type".
  - ~~Me: commit and push the conformance batch.~~ Done, `e1656b600`. ~~The corpus DXFs' longest binary line.~~ 254 hexadecimal digits in
    all 2,381, as in the twins (PRD §5.6). ~~The #733 comment (113 files).~~ Posted (issuecomment-7338337137): the table style's
    CELLSTYLEMAP, which AutoCAD's R2010 DXF names from the style's extension dictionary
    (`ACAD_ROUNDTRIP_2008_TABLESTYLE_CELLSTYLEMAP`), is read but not yet written.
  - Me: S4's findings as requirements (D9) that are not done yet:
    - the header repairs, the spike's five: a header naming a missing entry falls back to it, with a notification:
      DIMSTYLE, TEXTSTYLE and DIMTXSTY to Standard, CLAYER to 0, CELTYPE to ByLayer. Our DWG writer writes a null handle
      there today (`entryHandle`), where ACadSharp's threw;
    - the export side: shapes, 2D polylines as LWPOLYLINE, the wipeout's closing vertex, exploding tables and
      multileaders for the old targets.

    Done: an INSERT's 66 and SEQEND, a POLYLINE's xdata, colour-book colours. Then the rest of Stage 1 in order
    (CI audits, import, render, …).
  - The owner: open `mercator_whole_<version>.dwg` in Pythagoras (or let me, with the session unlocked), and S13 on a
    phone (PRD §9 item 8).
- **NEXT (older):**
  - Me: the DXF reader's remaining sections, in ACadSharp's order (`DxfReader.read`, `DxfSectionReaderBase` and its
    subclasses, `DxfDocumentBuilder`):
    1. ~~Split the builder.~~ Done, `2c203213c`.
    2. ~~The DXF attributes on the model, read through `Meta.memberGroups`.~~ Done, `b714efe52`.
    3. The sections, with ACadSharp's per-type special cases; `skipSection` goes when the last one lands.
       - a. ~~TABLES, with the orphan TABLE recovery.~~ Done, `ee2802d09`.
       - b. ~~BLOCKS and ENTITIES.~~ Done, `7aaf768b1`.
       - c. ~~OBJECTS.~~ Done, `a1c60f2fd`; R12's defects fixed after it (log above).
       - d. ~~ACDSDATA, and the DWG's AcDsPrototype_1b with it.~~ Done (log above); `skipSection` is gone.
    4. ~~Check that each twin's DXF reads to the same model as its DWG.~~ Done (log above): `dxfdocument.test.ts`.
       ~~The R2010+ table content's round-trip objects.~~ Done (log above); no R2010+ table differs.
  - The four table defects stay unfiled, and the #1255 comment stays as it is (owner, 2026-12-01: "let's just leave
    it as-is"). The fixes and their evidence stay in the `.pg` comments and PRD §5.4.
  - ~~The owner: whether to port ACadSharp #1426.~~ Yes (owner, 2026-12-01); ported (PRD §5.4). The owner's clone at
    `C:\Repos\ACadSharp` is 4 commits past `4ef6c6a`, and #1426 is its only change.
  - The writers, then S4's conformance and the ACI palette's index 250. The DXF writer comes first, in ACadSharp's
    section order:
    1. ~~The stream writers, the configuration, HEADER and CLASSES.~~ Done (log above).
    2. ~~TABLES, with `DxfSectionWriterBase`'s common object data and the extended data.~~ Done (log above).
    3. BLOCKS and ENTITIES (`DxfSectionWriterBase.Entities`, with the common entity data).
       - a. ~~Every entity in AutoCAD's layout.~~ Done (log above).
       - b. ~~The MULTILEADER's context data (`CONTEXT_DATA{`, `LEADER{`, `LEADER_LINE{`) in AutoCAD's order.~~ Done
         (log above).
       - c. ~~The ACAD_TABLE's cells; then the splice test compares both again.~~ Done (log above); the rest is #733.
    4. ~~OBJECTS, with `UpdateDxfClasses` and `UpdateImageReactors`; then ACDSDATA.~~ Done (log above).
    5. ~~Each twin written whole and read back to the same model.~~ Done (log above).
    Then the DWG writer (PRD §5.6), in batches:
    - W1. ~~The bit writers.~~ Done (log above).
    - W2a. ~~The AC18 compressor and the file containers (R2000, R2004+; not R2007, D9).~~ Done (log above).
    - W2b. ~~The sections: header, classes, handles, aux header, summary info, app info, preview, rev history,
      template, object free space and AcDsPrototype_1b.~~ Done (log above).
    - W3. ~~The object writer: the tables and objects.~~ Done (log above).
    - W4. ~~The object writer: the entities. W4a: every type but W4b's. W4b: VIEWPORT, HATCH, IMAGE/WIPEOUT +
      IMAGEDEF_REACTOR, PDFUNDERLAY, MESH, REGION/3DSOLID/BODY, MULTILEADER, ACAD_TABLE (+ its TableContent/
      TableGeometry objects).~~ Done (log above).
    - W5. ~~Each twin's DWG written whole and read back to the same model. The object writer takes the writer
      configuration (`writeShapes` false leaves shapes out).~~ Done (log above). Left: open our DWGs in Pythagoras
      (driven through Windows-MCP, when the owner's session is unlocked) beside AutoCAD's originals, and the
      real-survey corpus (read, written, read back).
  - The owner: S13 on a phone (PRD §9 item 8), when they are ready.

## Stage 0: foundations and spikes (PR 1, `feat/mercator-stage-0`)

- [x] PRD and plan.
- [x] **S1** renderer at scale and precision (`libs/mercator/render`, bench). Result in PRD §5.1. Phone: owner step.
- [x] **S2** snapping and picking at 1M entities (`libs/mercator/snap`, bench). Phone: owner step.
- [x] **S3** storage of large drawings: chunk shape, load time, operation size, the version check. IndexedDB moved to
      Stage 1 and viewer latency to Stage 4.
- [x] **S4** ACadSharp round trip on generated (ezdxf) and public samples, audited with ezdxf; the generator script and
      the coverage golden committed. Owner step: the DWG TrueView/ODA audit and ODA's conversion into DWG.
- [x] **S6** proj4js with NGI's grid against PROJ; SharpProj is a no-go. NGI's test points and hBG18 moved to Stage 3.
- [x] **S7** SDF text, shader linetypes and earcut hatches. Stroke and outline text, linetype shapes, hatch patterns and
      the side-by-side with DWG TrueView moved to Stage 4.
- [x] `apps/Mercator/{Mercator,Mercator.Library,Mercator.Tests}`, ports https 5021 and http 5022, database `Mercator`.
- [x] Nx: the `project.json` files, `@spark-apps/mercator`, and the root `package.json` `workspaces`. CI: `Mercator.Tests`
      joins "App suites", `@mintplayer/mercator-*` joins "Angular suites".
- [x] `libs/mercator/{core,render,snap,formats}` scaffolds with vitest.
- [x] Accounts (D15): `LocalCredentials.Full` plus the external providers.
- [x] The `Drawing` persistent object, its query page, row security, the model and security synchronized.
- [x] An empty editor route (`/d/:key`), plus the lab pages `/lab/render` and `/lab/snap`.

## Editor blocks (SC), shared with Iconic (own PR from master; D28, grill Q16–Q18)

- [ ] Server library, written anew with `ProjectService.cs:287-563` on `feat/iconic` as the reference: attachments with
      magic-byte checks, quotas, snapshots, share tokens and Remix, report and takedown, behind an app interface. Its
      tests carry over `ProjectServiceTests`' expectations.
- [ ] Client package, written anew with `editor-canvas.component.ts` as the reference: pointer path, pinch, pan, long
      press, loupe, over a viewport interface.
- ~~After SC merges, #699 adopts both by rebasing onto master; `ProjectServiceTests` and the route snapshot stay
      unchanged and green. That lands in #699.~~ Dropped: #850 absorbs Iconic into Mercator (its D20), and #699 closes
      on the owner's word.
- [ ] After SC merges, rebase `feat/mercator-stage-0` onto master (a force-push, with the owner's word). Stage 0's quota
      code switches to SC's.

## Stage 1: viewer (PR 2; waits for SC; MintPlayer/MintPlayer.Polyglot#83 closed 2026-11-30)

- [x] **S13** first: the TS build of the reader on a 1M-entity DWG in a Web Worker, desktop and phone (parse time, peak
      memory, `bigint` against 53-bit handles). A no-go reopens Q21. Result in PRD §5.2: go on desktop, handles are
      `i53`. Phone: owner step, at `/lab/dwg`.
- [ ] **Our DWG/DXF library** `libs/mercator/cad` in `.pg`, built into TS and C# (D9):
  - [x] a rewrite of ACadSharp at `4ef6c6a`, with its MIT notice kept. State in PRD §5.3:
    - [x] scaffold, CRCs, the AC18 LZ77 decompressor, types, colour, code pages and the bit reader;
    - [x] DWG sections: file header, page and section maps, classes, handles, header (the samples' AC1014–AC1018 and AC1024–AC1032);
    - [x] DWG objects, first slice: the document model, the tables, DICTIONARY and the common entities;
    - [x] batches 1–3 (log, 2026-11-30);
    - [x] batch 4: dimensions, leaders, tolerances, shapes, multilines, viewports, hatches (log, 2026-11-30);
    - [x] batch 5: multileaders, images, wipeouts, PDF underlays, meshes, regions and 3D solids, tables (log,
          2026-11-30);
    - [x] R2007 (AC1021): its file header, LZ77 AC21 and Reed-Solomon (log, 2026-11-30);
    - [x] the DXF reader (PRD §5.4):
      - [x] batch 1: the stream readers (ASCII, binary, R12 binary), the version and encoding, the header and the classes
            (`87febae3c`);
      - [x] the builder split (`2c203213c`), and ACadSharp's DXF attributes on the model with a map per object class
            (`b714efe52`);
      - [x] the TABLES section, with four ACadSharp defects fixed (`ee2802d09`);
      - [x] the BLOCKS and ENTITIES sections, checked against the DWG twins (`7aaf768b1`);
      - [x] the OBJECTS section, and ACadSharp's field defects fixed (`a1c60f2fd`), R12's too (log);
      - [x] the ACDSDATA section, and the DWG's data storage with it (log);
      - [x] the whole-document twin check (log);
      - [x] **before the squash:** the R2010+ table content's round-trip objects (TABLECONTENT, TABLEGEOMETRY,
            CELLSTYLEMAP) read into the table and the table style, so `dxf: r2010 table content` and
            `format: r2010 cell styles` are gone (owner, 2026-12-01; log);
    - [x] the DWG and DXF writers (the DWG writer writes index 257 as CMC 0xC8, PRD §5.4):
      - [x] the DXF stream writers, the configuration, HEADER and CLASSES (PRD §5.5);
      - [x] the DXF TABLES section (PRD §5.5);
      - [x] the DXF BLOCKS, ENTITIES, OBJECTS and ACDSDATA sections, and each twin written whole (PRD §5.5);
      - [x] the DWG writer (PRD §5.6; a real reader's check waits on the owner: Pythagoras in their unlocked
            session, TrueView in §9 item 8);
    - [x] the ACI palette's index 250 (51,51,51), before the renderer uses it: AutoCAD's table and nearest index
          (PRD §5.3, "The ACI palette"; log 2026-12-02);
  - [x] S4's findings as requirements, attributes with 66 and SEQEND included:
    - [x] an INSERT's attributes with 66 and SEQEND, a POLYLINE's xdata on the POLYLINE, colour-book colours;
    - [x] header repairs on import (owner's decision, 2026-12-02; PRD §5.6, "S4's header repair");
    - [x] ~~the export side: shapes, 2D polylines as LWPOLYLINE, a wipeout's closing vertex, tables exploded for DXF
          and DWG R2000/2004, multileaders for R2000/2004~~: superseded in D9, since they were workarounds for
          ACadSharp's writers that ours don't need (PRD §5.6, "S4's export findings");
  - [x] opaque round-tripping: unknown objects and entities kept and written back into their own format and version
        (PRD §5.7; log 2026-12-02);
    - [x] the references to unknown objects that known ones hold: a 3D solid's history (350), the SUN, background
          and visual style of a VPORT, VIEW and viewport, a viewport's shade plot, a layer's and an entity's material
          (PRD §5.7, "Links to unknown objects"; log 2026-12-02);
      - [x] ~~MATERIAL and VISUALSTYLE as types, as ACadSharp has them~~: not needed, kept opaque (mine, 2026-12-02).
            D9 asks only that they go back into their own format and version, which they now do, links and all, bit
            for bit. Typed, they would also cross versions and formats, and Mercator renders neither (PRD §5.7);
  - [x] every Polyglot gap filed as an issue there: #89–#99 are fixed in 0.10.9, #101–#104 and #106–#108 in 0.10.11,
    and their workarounds are gone (log 2026-12-01, "Polyglot 0.10.11"; checked 2026-12-02: all closed before
    0.10.11's release, which the library pins).
  - [x] ACadSharp's defects reported upstream: DomCR/ACadSharp#1434–#1439 and a comment on #1255 (PRD §5.3).
- [x] Conformance: both builds read the S4 corpus to the same model and write it back identically. `AcadRoundTripTests`
      and its golden move onto our library, and the ACadSharp package reference goes (PRD §5.6, "Conformance").
- [x] CI: ezdxf audits our DXF and LibreDWG's `dwgread` reads our DWG, as separate test tools (D9, D1). In
      `IndependentAuditTests` and `audit.py`, which run in the App suites job with no new job. They found TRACE read as
      SOLID and the R2004+ section page amount 2 short, both fixed. The PDF underlay's silent 0x40 is known and open
      (PRD §5.8).
- [x] Import in the browser (a Web Worker); a large import goes up as one gzip'd replace, and the server caps the
      decompressed size (D13). Since D32 (owner, 2026-12-02) the model is the CAD library's. *Replaced by D33's
      streaming import below; the steps that led to it:*
  - [x] the records (`libs/mercator/cad/src/records.ts`): the document to records and back by reflection, with the
        schema golden. Proof: the twins, S4 and the real-survey corpus written from both, byte for byte (D32). Done
        (log 2026-12-02, "the records"; PRD §5.9);
  - [x] the server: content on records, keyed by handle, chunked by the handle's hash; a replace streams through gzip
        and stops past the decompressed cap (D13, D29). Done (log 2026-12-02, "the records"; PRD §5.9);
  - [x] the import worker: a file to a `CadDocument`, to records, to one gzip'd PUT. The speed and memory gate: DXF
        reads at 7–9 MB/s today, so a 780 MB DXF takes ~100 s and several GB. Built and measured (log 2026-12-02;
        PRD §5.10): fast enough, but its memory grows with the file and the caps refused the large drawings, so D33
        replaces it below;
- [ ] **Drawings of any size (D33; owner, Q29–Q30)**, in this order:
  - [x] **S15**, cells on the corpus: C, the tree's shape, the head and how much of it is per entity, the references
        that cross cells. Done (PRD §5.11): C = 4,096 or 2 MB of records, small blocks packed, the head at most 2 MB
        gzip'd, at most 1,666 crossing references;
  - [x] the records: no entity list in a block record (each entity has its owner and an order key), typed references
        out of a cell, and partial documents with stubs filled in place. Done (schema 2, log 2026-12-02);
  - [x] `libs/mercator/core`'s `model.ts`, `ops.ts` and `synthetic.ts` go. The render and snap libraries and the lab
        pages move onto the library's classes, and every common entity type renders (PRD §6, Stage 1), with its box.
        Done (PRD §5.12): one geometry path, `draw.ts`, for tiles, boxes and snapping. Left for later: images'
        pixels, MLINE elements and underlays (Stage 4), and the per-entity linetype scale (S17);
  - [ ] **S14**, the streaming import: the readers on a slice source with 53-bit positions, and the worker's spool,
        tree and cells in OPFS. Done for DXF and DWG on desktop, within both gates (PRD §5.13: 138.5 s and 51 MB, and
        33.6 s and 106 MB, the DWG through slices with a bounded page cache and a sorted handle map). Left: the phone
        (owner);
  - [x] **Upload sessions in `MintPlayer.Spark.Files` (D34, PRD §5.15)**, generic:
    - [x] the server: `AddUploadSessions` with its own gated group, so `AddFiles` alone keeps its routes; a session bound to
          its user, kind and target; parts in multipart batches streamed to the app's handler, then its flush; a commit
          whose answer a retry gets again; an abort; a sweeper that aborts idle sessions through the handler; tests in
          `MintPlayer.Spark.Tests/Files` (10, with the route snapshots: 22 green), a `files-sessions` route snapshot, the
          README and the guide's section 11;
    - [x] the client in `@mintplayer/ng-spark/files`: batches up to a target size, a few in flight, retries of a failed
          or throttled batch (`Retry-After`), progress in acknowledged bytes and parts, abort; specs (33 green);
    - [x] found along the way: the file field's upload bar never moves under Angular 22's Fetch backend (no upload
          progress). It shows an indeterminate bar until a first progress event;
  - [x] **Progress reporting (D34):** a progress model and a component of phases in `@mintplayer/ng-spark/files`. The
        import worker reports reading and the cells; the upload reports bytes acknowledged; then the commit. Shown on the
        import bench, and in the drawing list's upload through `SparkFileTaskDialogService`'s dialog (§5.26). A DXF's
        two passes each count its bytes; a DWG is read by pages on demand, so a position says little, and its reading
        counts entities on an indeterminate bar (log 2026-12-02). The labels are translated (2026-12-03);
  - [x] the server: cells as gzip'd attachments, the index, saves by cell, and Mercator's import handler on the upload
        sessions (a part is a cell or a head chunk; the commit swaps the generation). The caps on a drawing and their
        code went: the record quota, the import cap, the chunk cap, the one-`PUT` replace, the import worker that fed it,
        and the cad library's one-body helpers (`importLines`, `gzipText`). `DrawingServiceTests` rewritten for cells,
        generations and the handler (38 green with the route snapshot, which loses the `PUT` and gains the cell `GET`
        and the four session routes). The browser: the worker chunks the head as the server stores it and writes a
        manifest; `DrawingImportService.import` streams, uploads the OPFS slices as parts and commits;
  - [x] the import measured end to end on the corpus (worker, upload, commit), PRD §5.15: the largest DWG and DXF, read
        back; two defects fixed (the open's synchronous write, OPFS leftovers after a closed tab);
  - [x] the draw order (`SortEntitiesTable`) out of the head, which grew with the entities: each entity holds its sorter
        (`$d`), as it holds its place (`$k`); records schema 3 with its migration (PRD §5.15, "The draw order"). The
        corpus DWG's head: 15.6 MB to 1.36 MB;
  - [x] **S16**, the rasters: colour and layer, drawn in a worker at import and after a save. Design in PRD §5.16:
    - [x] the render library: a layer mode in the tile builder (index and ByLayer flag in place of the colour), a
          hard-edged shader mode with no blending, and reading a frame back;
    - [x] the raster pass in the import worker: counts per node, batches of at most B entities on a partial document,
          rasters over T from the vectors up to R and composed above, two images each, encoded into OPFS;
    - [x] measured on the corpus's 818 MB DXF: count, time, bytes and memory for each T and R; T and R chosen
          (PRD §5.16: T = 4,096, R = 16T, B = 262,144, lossless WebP);
    - [x] a synthetic drawing's raster and vectors side by side at the switch zoom, with their pixel difference
          (`/lab/rasters`: from the vectors 0 % off, composed 37 % off);
    - [x] counts in primitives, not entities: counted at import with each entity's box, an INSERT adding its block's;
          the cells carry them, and the plan, the batches and the manifest use them (D33 amended); batches packed
          by what they load; a node whose margin would load more than B draws what its box reaches (PRD §5.16);
    - [x] a composed pixel lays its four over each other, so a line keeps its pixel (averaging faded it by half per
          level); a cell drawn into every square within `rasterMargin` pixels; the comparison run again, with coverage
          and 4×4-block measures, at 100,000 and at 40,000 entities (just over R) (PRD §5.16);
    - [x] the upload parts and the server's storage: `raster:` parts checked by their magic bytes, `DrawingRaster`
          with its two images by generation, the index in the load, `GET …/rasters/{generation}/{raster}/{image}`,
          the cells' primitives on the server; the import draws at T = 4,096, R = 65,536, B = 262,144 with a
          progress phase of its own (PRD §5.16, "The server's side");
    - [x] ~~the redraw after a save~~: moved to Stage 2's "Save as operations" (PRD §5.16, decision of 2026-12-02).
          Stage 1 is the viewer and saves nothing, so the redraw would have no caller to build or test it against;
  - [x] **S17**, the viewer by tiles: a raster or vectors per tile, cells loaded for the view, and the OPFS cache.
        Design in PRD §5.17, what was built and measured in its "What was built (2026-12-03)":
    - [x] the end-to-end import of the corpus DXF with its rasters, kept as the drawing S17 opens (PRD §5.17, "The
          drawing it opens": 5,411 parts, 255 MB in 15.4 s, read back whole);
    - [x] the tile plan (render library, tested without a GPU): the level for a view, each tile a raster or its
          vectors, the cells a vector tile needs, the ancestor that stands in (`view-tiles.ts`, 8 tests);
    - [x] the renderer: tile sets by cell, raster tiles as textured quads with a crop, vectors masked by the stencil
          ~~outside them~~ inside the vector tiles' squares (PRD §5.17, changed 2026-12-03); a GPU tile keeps no arrays;
    - [x] the page's tiled view: frames, what is missing, stand-ins, eviction within the budgets (`tiled-view.ts`,
          5 tests);
    - [x] the viewer's worker: the index, cells fetched and built in batches into one kept document (PRD §5.17,
          changed when measured: the blocks loaded once, 177–450 ms a batch before), rasters decoded, the OPFS cache
          (`cell-scenes.ts`, 5 tests; `byte-cache.ts`, 4 tests); the server answers a cell as stored for
          `Accept: application/gzip` (test red first, then green);
    - [x] the page: the editor route opens a drawing with the viewer (wheel, drag, pinch, "Whole drawing"), within its
          budgets; the gestures moved into the render library;
    - [x] measured on the kept DXF and the corpus's largest DWG at 1080p: the first frame cold and cached, the frame
          times over a scripted zoom and pan, what the page holds (`/lab/view`). The worker's memory cannot be read
          (PRD §5.17).
    - [ ] Open after S17 (PRD §5.17): ~~a single large cell's upload hitches one frame~~ (uploads go 4 MB per
          frame, §5.19; a cell over 4 MB still goes alone); ~~a stand-in only looks up~~ (it looks down too,
          §5.19); every block cell loads at open.
- [x] Point symbols at a fixed screen size, 0.25rem by default and set per style (D16, Q24). Seen on `/lab/render`
      (2026-11-29): the whole 1M drawing read as one solid field. At 0.25rem it is still dense, and that is accepted.
      Built 2026-12-03 (PRD §5.18): the drawing's `$PDMODE` symbol at 0.25rem, `$PDSIZE` unused; the per-style size
      and figures come with Stage 3's point styles. The kept drawings' rasters still show the old symbol.
- [x] Frame gate: p95 ≤ 16.7 ms at every zoom on desktop, at any size (D16, Q25, D33). Held 2026-12-03 (PRD §5.19)
      by S1's measure, the frame's CPU + GPU at most 12.2 ms at every zoom of both kept drawings, measured with
      `/lab/view?gate=1`. The interval as seen passes 16.9 ms at two of the DWG's 21 zooms (20.6–20.9 ms). Open: one
      unlocated 170.8 ms stall, and the phone (the owner's step).
  - [x] Spark's named rate-limit budgets (`SparkRateLimiterOptions.Budgets`, `[SparkRateLimitBudget]`); the
        drawing's index, cells and rasters draw on `mercator-content`; the viewer waits out a 429.
  - [x] Uploads a frame's worth at a time (`UploadQueue`, 4 MB per frame).
  - [x] A stand-in looks down too: a raster tile shows its children's rasters on a zoom out.
  - [x] The GPU timer (`GpuTimer`) and the gate's sweep in the bench.
- [x] The lab routes only in dev builds, with a test that the production build leaves them out (D31). Built
      2026-12-03 (PRD §5.20): `lab/lab.routes.ts`, replaced in production by an empty list; the production program is
      what `main.ts` reaches (`tsconfig.app.production.json`), which also dropped two orphan workers (2.1 MB);
      `production-build.test.mjs` as the app's `test` target.
- [ ] Layers panel, navigation, named views, model space and layouts.
  - [x] Layers (PRD §5.21): the layer state on the GPU. Built 2026-12-03.
    - [x] Every primitive carries its layers (4 bytes); the vector shaders read a layer-state texture.
    - [x] Off and frozen layers drawn into the scenes and the rasters, the hidden ones first in a raster.
    - [x] The viewer loads each raster's layer image, and the raster shader hides and recolours by it, the
          anti-aliased fringe included.
    - [x] The worker sends the layer table; the panel: on/off, freeze, lock, colour, for the session.
    - [x] Measured on the DWG: +16.1 % vertex bytes at 1/8 of extents, rasters twice the bytes, a toggle under
          0.01 ms plus a frame.
    - [ ] A drawing whose layer starts off or frozen, through the import: neither kept drawing has one.
  - [x] Navigation (PRD §5.22): zoom window, zoom extents, named views (the VIEW table). Built 2026-12-03.
    - [x] `fitView`, and the named views from the head (`namedViewsOf`), test first.
    - [x] `attachZoomWindow` beside the view gestures, test first; the viewer's button and rectangle.
    - [x] The worker sends the named views; the viewer's "Views" menu.
    - [x] Checked in the browser on the DWG: the window zooms 4 / 1.05 for a quarter, 3 named views.
  - [x] Model space and layouts (PRD §5.23): a tab per layout, its paper space and viewports.
    - [x] `layoutTabsOf(layouts, blocks)`, `viewportViewOf(viewport)` and `viewportPass(...)`, test first (7 tests).
    - [x] The renderer draws a tiled frame into a rectangle of the canvas (`TiledPass`: scissor, no clear);
      `TiledView` keys what it draws by a prefix (the layout's owner), plans several views in one frame (`frames`),
      and lets it all go with `release()` (2 tests).
    - [x] `namedViewsOf(document, 'paper')`: a paper tab's Views menu (1 test).
    - [x] The worker: every layout's cells and rasters in `opened` (one list, by each layout's first cell; rasters
      by `owner/cellKey`), and a layout's viewports on request.
    - [x] The viewer: the tabs (`bs-tab-control`, at the bottom), model space's view kept and the open paper
      layout's, model space through each viewport, each tab's view kept.
    - [x] Checked in the browser on the DWG's 8 paper layouts and the DXF's 2 empty ones.
    - [ ] A viewport that freezes layers, in a real drawing: neither kept drawing has one (forced in the browser).
- [x] Measuring tools and object snaps (PRD §5.24). Built 2026-12-03.
  - [x] `measure.ts` in core: the inverse, a polygon's area and perimeter, the angle at a vertex, the `Measurement`,
    and `measureReadout` (D10's units); test first (12 tests).
  - [x] Snap: `snapAmong` shared by `SnapIndex` and the cells; `EntityGeometry` keeps each primitive's layers;
    `packSnaps` and `CellSnaps`; `snapCells` pools the cells; `SnapCellSet` (what to ask, what to keep);
    `MeasureTool` (the cursor, the picks, the rubber band); `SNAP_GLYPHS`. Test first.
  - [x] Snaps rank by their geometry's distance, not their boxes' (found in the browser, red test first).
  - [x] Render: `attachPointPicker` (a click picks, a drag pans), `worldAt`/`cssAt`, `TiledViewFrame.drawnCells`,
    `CellSceneBuilder.entities`; test first.
  - [x] The worker: a `snaps` request, from its builder's document, 8 cells a batch.
  - [x] The viewer: the Measure menu, the snap toggle (and F3), the marker and the rubber band in an SVG overlay, the
    readout with its angle unit, Escape and Enter, the End button.
  - [x] Checked in the browser on the DWG: each tool, the endpoint, intersection and perpendicular snaps, F3, the
    layer filter, a paper tab, Escape.
  - [ ] Every snap kind on a real drawing: the probe met endpoint, intersection, perpendicular and nearest; the unit
    tests cover the rest (centre, quadrant, node, tangent, insertion, midpoint).
- [x] CRS display and live coordinate readout (D20, PRD §5.25).
  - [x] `tools/mercator-grids.mjs` and the core's `generate` target: NGI's grid from cdn.proj.org, SHA-256 pinned,
    gitignored; the app serves it at `/grids/`.
  - [x] Core: the grid through geotiff.js (`loadBd72Grid`), within 1 mm of PROJ on S6's 168 points; outside the grid's
    area, the seven parameters marked approximate; `coordinates.ts` (the choices, the names, the rows). Test first.
  - [x] The worker passes the drawing's CRS; the viewer's strip: the CRS, X and Y, the second CRS with its menu, the
    "≈" until the grid loads, the credit; one bottom bar with the layouts' tabs.
  - [x] Checked in the browser on the DWG: the readout follows the cursor and the snap, the second CRS matches PROJ to
    the rounding, and a paper tab shows paper coordinates.
- [ ] Drawing list, upload, quotas, the cache of cells and rasters; only the owner opens a drawing (D26, D33, PRD
      §5.26).
  - [x] Only the owner opens a drawing: the row filter and the API's 404, tested (Stage 0).
  - [x] A row opens the viewer: Drawing's `route` `d/{id}`, no slug; `sparkObjectRoute` mounts the viewer.
  - [x] Upload on My drawings: the `UploadDrawing` custom action ("Upload"), the `mercator.uploadDrawing` client
    method on ng-spark's new `SparkFileTaskDialogService` (file, progress, Cancel); the browser makes and imports the
    drawing, the action opens it. Test first. Replaced by #819's file manager Upload (folders PRD D16).
  - [x] Both quotas (drawings, storage) withhold New and Upload, saying why; the API's create refuses past either.
    Test first.
  - [x] The cache belongs to one account: ng-spark's new `provideSparkAccountScope` (and `SparkAuthService.settled`)
    empties it when the signed-in account changes. Test first.
  - [x] The import's phase labels translated (the `app.import*` keys, en/fr/nl; 2026-12-03).
  - [x] Checked in the browser: open from the list, upload a synthetic DXF with its progress, the quota's notice with
    New and Upload withheld. It found the upload refused at the quota (fixed).
  - [x] Checked in the browser: Cancel mid-import, and the caches emptied on an account change. Done as E2E tests
    (`MercatorAccountTests`, PRD §5.30), because the Playwright server stayed disconnected.
  - [ ] Lenient reading of R13+ entities without subclass markers (as ezdxf does)? Seen only in my malformed synthetic
    file.
- [x] ~~S3 carry-over: the load time from IndexedDB (target under 5 s on desktop), and a 1M-entity replace through the
      gzip'd upload (D13).~~ Superseded by S14 and S17 (D33).
- [x] Privacy policy, terms with a liability disclaimer, deletion of an account with its drawings (D26; PRD §5.27,
      2026-12-03), with the About page (D20). Generic part: `MintPlayer.Spark.Legal` in Spark's core.
  - [ ] The owner reviews the texts (en, fr, nl) and sets `Spark:Legal` on the server.
  - [x] Checked in the browser: the pages, the footer, and "Delete account" with drawings, as E2E tests
    (`MercatorAccountTests`, PRD §5.30).
  - [ ] SeoTester onto `MintPlayer.Spark.Legal` (production; a later step).
- [x] Opt-in "this file didn't open right" report: consent, deleted after 30 days, admin only (Q13; PRD §5.28,
      2026-12-03). Generic parts: the file-task dialog's `consent` and `note`, and the core `download-link` renderer
      (ng-spark).
  - [ ] Checked in the browser: the dialog, a real DWG sent from the list and the viewer, the administrator's page
    (the Playwright server is disconnected). The dialog and the administrator's page are covered by the E2E host
    (§5.30) with a synthetic DXF; a real DWG from the viewer is not.
- [x] Touch navigation and the loupe (D5; PRD §5.29, 2026-12-03): two fingers pan and zoom, a held finger aims with
      the loupe, one pointer path in `libs/mercator/render` (SC takes it over; owner to confirm).
  - [ ] Checked on a real phone and tablet, and the loupe seen in a browser.
- [x] E2E host for Mercator with desktop, tablet and phone viewports (PRD §5.30, 2026-12-03).
  - [x] Green on CI (Linux, shard 2 of 2; run 47041542557, 2026-12-03).
  - [x] The whole pull-request run green: seven defects found over two runs and fixed (PRD §5.31). Green on run
        47046455033 (`b5284682e`), with all five image checks.
- [x] Deployment (D26): Dockerfile, compose, workflows, certificate; CLAUDE.md entry for production (PRD §5.31,
      2026-12-03).
  - [x] The image built by `mercator-image-check` (failed on the first push: the Polyglot restore; green after the
        fix, run 47044515133).
  - [ ] The owner's server steps (PRD §5.31), then the first deploy green, `/health` behind Traefik.
  - [ ] Owner: a cap on the total disk before sign-up is opened widely.

## Stage 2: 2D drafting (PR 3)

Milestone order (PRD §5.33): M1 the edit foundation, M2 the command registry, M3 the drawing tools, M4 saving, M5 the
modify tools, then the rest.

- [x] **M1** edit foundation (PRD §5.33, 2026-12-03): operations and their inverses, undo and redo, new handles and
      places, the edit layer drawn over the rasters, its snaps in the overlay.
  - [x] `mercator-cad`: `edits.ts` (`Operation`, `Command`, `applyOperations`, `EditHistory`, `HandleSeed`, `Draft`,
        `draftEntity`, `currentLayer`, `addEntitiesCommand`, `ownersOf`), and `PartialDocument.remove`.
  - [x] `mercator-render`: the builder's edit layer (`apply`, `editEntities`, `buildEdits`), and the frame's `overlay`
        sets, drawn after the rasters without the stencil.
  - [x] `mercator-snap`: `SnapCellSet.setEdits`, the edit layer snapping where rasters show; `MeasureContext.edits`.
  - [x] The worker's `draw`, `undo` and `redo` and its `edited` answer; the page's `draw()`, `undo()`, `redo()`,
        Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, and the edit layers in the model tab, the viewports and paper space.
  - [x] Seen in the browser: with M2's LINE (`MercatorDraftingTests`): draw, see it, snap to it, undo, redo.
  - [ ] Over a raster: `line.dxf` is too small for rasters; a dense drawing is the check.
- [x] **M2** the command registry (D30, PRD §5.34, 2026-12-03): the registry and typed points in `mercator-core`; the
      command session, LINE and POINT in `mercator-snap`; the toolbar's Draw menu with Undo and Redo, the command line,
      the Ctrl+K palette, the preview.
  - [x] `mercator-core`: `CommandRegistry`, `parsePointEntry` (8 tests).
  - [x] `mercator-snap`: `CommandSession`, `previewOutlines`, LINE and POINT (7 tests).
  - [x] The page: `CommandLineComponent`, `CommandPaletteComponent`, the Draw menu, Undo and Redo, the registry's page
        actions (ZE, LA, DI, AA, ID), the preview in the overlay; the strings in EN, FR and NL.
  - [x] E2E: `MercatorDraftingTests`, green locally.
- [x] **M3** the drawing tools (PRD §5.35, 2026-12-03): the constructions in `mercator-core`; the session's distance,
      angle, count, choice and object requests, and the object pick, in `mercator-snap`; PLINE, RECTANG, POLYGON, CIRCLE
      (2P, 3P, TTR, TTT), ARC (3P, SCE, SER, continuation), XLINE, RAY, PARALLEL, PERPENDICULAR, BISECTOR.
  - [x] `constructions.ts` (14 tests), the session's requests (5) and the object pick (1), the commands (14).
  - [x] The page: derived translation keys, 65 strings, defaults in the prompts, the highlight.
  - [x] E2E: CIRCLE's quadrants and POLYGON's defaults (`MercatorDraftingTests`, 2 of 2 green locally).
  - [x] Ellipse and spline: M5d (below).
- [x] **M4** saving (PRD §5.36, 2026-12-03): M4a the lease, M4b the save, M4c the rasters after a save.
  - [x] M4a: `DrawingLeases`, take, renew, release and request; the save refuses a tab without the lease; the page's
        read-only bar and "Edit here".
  - [x] M4b: the cell placement in `cells.ts`; the worker's unsaved operations, cell states and version; autosave and
        its status; the live channel applied in other tabs.
  - [x] M4c: the rasters redrawn over a save, the raster endpoints, and the viewer's rule against a raster older than
        its cells.
  - [x] E2E: `MercatorDraftingTests`, 4 of 4 green locally (the hand-over and the redraw are new).
  - [x] Other tabs heard of a redrawn raster only at their next open (PRD §5.36, Open): live on the drawing's channel
        since M12 (PRD §5.45, `raster { name, version }`).
- [x] **M5** selection and the modify tools (PRD §5.37):
  - [x] M5a: selection (pick, window, crossing, Shift, Escape), both orders, `CommandIo.select`, ERASE and the Delete
        key; the handle-to-cell map, the changed cells drawn again, loaded records saved to their cells, saves of at
        most 10,000 operations.
  - [x] M5b: `similarityParts` and `transformEntity` (readable mirrored text, the refused types by name),
        `PartialDocument.detached`, `replaceCommand` and `newEntitiesCommand`; MOVE, COPY, ROTATE, SCALE, MIRROR with
        previews from `CommandIo.outlines`; the worker's transform, the moved entity measured again
        (`EditSaves.reshaped`: old and new boxes); an E2E of MOVE and its undo.
  - [x] M5c: OFFSET, TRIM, EXTEND, FILLET, BREAK, JOIN, EXPLODE on the kernel (PRD §5.37, M5c's design):
        `kernel-edits.ts` in `mercator-snap` (`entityPolyline`, `polylineEntities`, the ops), `{ kind: 'kernel' }`,
        the worker's part, `edited.said`, the commands; the E2E
        `A_line_is_trimmed_and_another_offset_saved_and_undone` (green, PRD §5.46).
  - [x] M5d: ELLIPSE and SPLINE (PRD §5.37, M5d's design): the drafts, `interpolateSpline` in `mercator-core`, the
        commands and their previews; the E2E `An_ellipse_and_a_spline_are_drawn_saved_and_opened_again` (green).

- [ ] **S5** touch CAD UX prototype; the owner decides.
- [x] **S8** geometry robustness corpus (PRD §5.32, 2026-12-03): `curves`, `intersect`, `offset` and `modify` in
      `mercator-core`, 65 corpus tests at Lambert coordinates, agreeing with Clipper2 to 0.117 mm on 11 offsets.
  - [x] Decided: our kernel does intersection, offset, trim, extend and fillet with arcs kept; Clipper2 keeps area
        booleans and hatch islands (a dev dependency until then); one tolerance, 10⁻⁶ units, in local coordinates, no
        exact predicates.
  - [x] The box index for the offset's self-intersection search (long contour lines): M12 (PRD §5.45). 10⁵ vertices
        took 2.5 s then. The joint test and the flat corners (D36, PRD §5.47) bring it to 0.58–0.70 s under vitest and
        0.43 s cold in plain Node, so the design's "under a second" holds.
- [x] Drawing tools, including tangent arcs and the parallel line through a point: M3, and M5d's ellipse and spline.
- [x] Modify tools: M5a–M5d, then **M5e** (PRD §5.40): ARRAY (not associative), CHAMFER, STRETCH, LENGTHEN, REVERSE,
      ALIGN, DIVIDE, MEASURE, OVERKILL.
- [x] **M8** draw order, groups, hide and isolate (PRD §5.41): DRAWORDER and TEXTTOFRONT by places, `ACAD_GROUP`
      groups with group selection, HIDEOBJECTS/ISOLATEOBJECTS as a session view state.
- [x] **M6** grips, properties panel, quick select, match properties (PRD §5.38): `grips.ts` (`entityGrips`,
      `gripEdit`), `properties.ts` (`selectionProperties`, `applyProperties`, `matchesQuery`), the worker's `grips` and
      `properties` requests and modifications, the hot grip's modes, the panel, the QSELECT dialog, MATCHPROP.
- [x] **M7** full object snaps, polar tracking, ortho, object-snap tracking, grid, dynamic input (PRD §5.39):
      `tracking.ts`, the status bar's toggles and their settings, one-off snaps, the overlay's tracking lines, DYN.
- [x] Command registry (D30): task toolbar, command line with aliases and dynamic input, Ctrl+K palette, both
      selection orders: M2 (the registry, the command line, the palette), M5 (the selection orders), M7 (dynamic
      input).
- [x] Undo and redo (D12): M1 (PRD §5.33), with the toolbar's buttons in M2.
- [x] **M9** and **M9b** nodes (D11, PRD §5.42): `MERCATOR` xdata links, the cell chain at a node's point, linked mode
      in the drawing tools with Alt, node moves through grips, links kept by position through transforms and the
      kernel's tools, DETACH, CONNECT, DETACHALL, CHECKNODES, the LINK toggle in the drawing and the user's default.
- [x] Save as operations, lease across one user's tabs and devices (D4), snapshots. M4 built the save and the lease;
      snapshots are **M10** (D35, PRD §5.44): `MintPlayer.Spark.EditorHosting` (snapshots, endpoints, access and quota
      interfaces, restore after an automatic snapshot), Mercator's frozen generations, the Snapshots dialog.
  - [x] The rasters after a save (D33, from S16, PRD §5.16), M4c:
    - the editor redraws the rasters over what changed, at the entities' old and new boxes, and their ancestors;
    - a node that fell to T or under loses its raster, and one that rose over T gains one;
    - the server takes them at the content's version, never over a newer one, and the viewer never shows a raster
      older than its cells.
- [x] **M12** Stage 2's loose ends (PRD §5.45): Select All (Ctrl+A, `ALL`), live raster updates on the live
      channel, the offset's box index, older cell versions dropped from the cache.
- [x] **M11** DWG and DXF export in the browser, through our library (D9, PRD §5.43): the Export dialog, writing to
      disk as it goes, any size by writing the cells in turn.
- [x] **The integration** (PRD §5.46): every milestone merged, then built and tested once; PR #738, stacked on #732.

## Stage 3: surveying and coordinates (PR 4; before annotation, grill Q10)

**Built and merged (#832, 2026-12-13). Its milestones, spikes and log are in
[mercator_surveying_PRD.md](mercator_surveying_PRD.md)** (§5, §7, §10). This list is the scope it started from and isn't ticked off
here. Not built: the parametric constraints (S11, D19).

- [x] **S9** research: Belgian deliverables, field formats, angle unit (2026-12-13, surveying PRD §2).
- [ ] **S11** constraint solver at CAD scale (the solver comes to master with #850, its D20; only the parametric
      constraints below wait for S11).
- [ ] Survey points, the points grid, renumbering, duplicate checks.
- [ ] Point styles and labels (number, code, Z), label placement.
      - [x] Point styles: a point's symbol from a style drawing, placed as an INSERT (#801, styles PRD D6, D28). The
            labels and their placement stay here; they become the INSERT's ATTRIBs (D6).
- [ ] Field-data import (D22) and code tables with automatic linework.
- [ ] COGO tools (PRD §6, Stage 3).
- [ ] Helmert and affine transformations with residuals.
- [ ] Parcel division by area, area reports.
- [ ] CRS per drawing, re-projection, Lambert 72 ↔ 2008, TAW/hBG18 (D6, D20).
- [ ] S6 carry-over: NGI's published test points (1 cm horizontal and vertical) and hBG18 through geotiff.js.
- [ ] The build downloads the NGI grids from `cdn.proj.org` against a pinned SHA-256, and the app serves them; an
      About page carries the CC BY 4.0 credits (D20, Q27).
      - [x] BD72's grid, with its credit in the coordinate strip (Stage 1, PRD §5.25).
      - [ ] hBG18, with heights.
      - [x] The About page, with the BD72 grid's credit, licence and source (Stage 1, PRD §5.27).
- [ ] Grid and ground distances, angle units and bearings (D10).
- [ ] Node-aware COGO (D11) and parametric constraints (D19).

## Stage 4: styles, annotation and plotting (PR 5)

**Its PRD and plan are [mercator_annotation_plotting_PRD.md](mercator_annotation_plotting_PRD.md)** (2026-12-14). The list below is the main PRD's;
that file says what is done in which order, and which parts the owner is asked about.

- [x] Linetypes with symbols (`.lin`), hatch patterns (`.pat`): pulled into #801 (styles PRD M1, M6, M7, M14): the
      ISO 128 set, complex line styles drawn, every hatch family drawn, `.lin` and `.pat` imported into a style drawing.
- [ ] S7 carry-over: SHX/Hershey stroke text, TTF outlines (opentype.js), linetypes with shapes and text, hatch
      patterns, side by side with DWG TrueView.
- [ ] S3 carry-over: a viewer's latency on the live channel under 500 ms.
- [ ] Text styles (TTF/OTF/SHX), multiline text, dimensions and dimension styles, leaders.
      - [x] Drafting TEXT and MTEXT (#801, styles PRD D11, D39). Text styles, dimensions and leaders stay here.
- [ ] Tables and the coordinate table.
- [ ] Blocks with attributes. External references: with sharing (#849).
- [ ] Raster images and PDF underlays.
- [ ] Layouts, viewports, plot styles, title blocks, north arrow, scale bar, legend.
- [ ] PDF plot (D21), batch plot, SVG/PNG export.
- [ ] Sharing (D26): organisations with roles, share links with Remix, report and takedown, live viewers. In a pull request of its own, #849 (owner,
      2026-12-14), with S3's carry-over above.

## Stage 5: Belgian deliverables and GIS (PR 6)

- [ ] GRB as-built template, export and validator (D24).
- [ ] Waltopo/PICC, UrbIS and precadastration exports, as S9 finds them.
- [ ] WMS/WMTS backgrounds.
- [ ] Overview rasters built in a worker (OffscreenCanvas), before GRB import (D16, Q25).
- [ ] GRB, CadGIS and KLIP import.
- [ ] Shapefile, GeoPackage, GeoJSON and GML, with attribute tables (D23).
- [ ] Vector PDF import.

## Stage 6: terrain (PR 7)

- [ ] **S12** constrained Delaunay with breaklines.
- [ ] TIN, contours, spot heights.
- [ ] Profiles and cross sections: moved to `docs/mercator_3d_views_PRD.md` (D26, M6).
- [ ] Volumes, slope analysis. (The 3D view is built: `docs/mercator_3d_views_PRD.md`, M2.)
- [ ] LandXML surface and DXF 3DFACE export.

## Stage 7: point clouds (PR 8)

**Plan and state:** [mercator_point_clouds_PRD.md](mercator_point_clouds_PRD.md), PRD and plan in one (#762).

- [x] **S10** point-cloud pipeline and storage cost: its spikes C1–C3.
- [x] LAS/LAZ/COPC/E57 import into a tiled store, and in the project's 3D.
- [ ] Plan and 3D views, slices, sections, snapping to points.
- [ ] Ground filter, points to TIN.

## Stage 8: design (PR 9)

- [ ] Road design: alignments with clothoids, vertical profiles, templates, cross sections.
- [ ] Sewer design: manholes, pipes, gradients, profile drawing.
- [ ] Stake-out export to instruments: phase 4 of [mercator_field_data_PRD.md](mercator_field_data_PRD.md), for Trimble first.

## Stage 9: automation and more regions (PR 10)

- [ ] Scripting API in a sandboxed Worker, macro recorder, batch conversion (D27).
- [ ] Netherlands pack: RD New, NAP, RDNAPTRANS.
- [ ] Publish `@mintplayer/mercator-*` to npm (D7).
