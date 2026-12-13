# Mercator: folders on My drawings, and uploads into a folder (#819)

PRD and plan in one file. Issue: [#819](https://github.com/MintPlayer/MintPlayer.Spark/issues/819). Branch:
`feat/819-mercator-drawing-folders`. Started 2026-12-10.

**Status (2026-12-10):** M0–M7 built: folders on My drawings, uploads into them, the E2E suite and the docs.
- **Decided:** the component, `<bs-file-manager>` (Q1, the owner). Its fixes come first, in
  [MintPlayer/mintplayer-ng-bootstrap#479](https://github.com/MintPlayer/mintplayer-ng-bootstrap/issues/479), which the
  owner works on before this pull request. They are implemented in ng-bootstrap PR #480, and D3 needs its new
  `namesClash` input.
- **Answered:** Q2 A, Q3 (b), Q4 (a), Q5 (a), all on 2026-12-10 (§5). Q6 is settled by S5's findings. With A, M5 moves
  the upload off the `UploadDrawing` action: the 8 E2E classes and the storage line of the main PRD's D29 move with it
  (S4's findings).
- **M0:** ng-bootstrap 22.38.0 (ui-core 1.13.0) is in `package.json`, with #481's fixes.
- **M1:** the `Folder` entity and its rules on the server (D1–D4): `FolderActions`, `FolderService` and `DrawingActions`'
  before-save hook, with `FolderTests`. Nothing in the browser yet.
- **M2:** the folder operations on the server: the move endpoint (S5, D5), Q3 (b)'s delete, and the account's folders
  (D12). Still nothing in the browser.
- **M3:** ng-spark's `SPARK_QUERY_VIEWS` (`withQueryViews`, S2, D13), with its guide entry. No app registers a view
  yet.
- **M4:** My drawings is a file manager (D14, D15): folders, the starter in "Shared with me", new folder, rename, move
  and delete.
- **M5:** the file manager's Upload, into the open folder (D16), and New and New style drawing there (D17). The
  `UploadDrawing` action is gone.
- **M6:** the E2E classes upload with the file manager's Upload, and two new tests upload into a folder: a drawing, and
  the owner's `PYTHAGOR.LIB`, now a fixture of the E2E project.
- **M7:** the main PRD's §5.26 and the styles PRD's D48 point here.
- **Spikes (§7):** S2, S3 and S5 are read in the code. S1 and S4 ran on a dev-only bench, `lab/folders`. S1 confirmed
  D4 and filed four component gaps as ng-bootstrap#481, fixed by ng-bootstrap PR #482 and released in 22.38.0. S4's
  counts were in hand when the owner answered Q2 and Q5.
- **D1–D15** are Claude's, from the evidence below, and open to the owner's override.

It amends `docs/mercator_PRD.md` §5.26 (the drawing list and Upload) and the styles PRD's D48 (where a `.lib` upload's
style drawings land); both get a pointer here in M7.

## 1. The ask

The owner, 2026-12-10:
- "At the moment https://mercator.mintplayer.com/query/my-drawings just renders a plain list of drawings. I want to let
  the user group the drawings into a folder structure."
- "When 'Upload'ing a pythagoras lib file, the web-app creates a style-drawing document per group of symbols. So if the
  user selects a folder (before or after the upload), all these style-drawings inside a lib file can be grouped in that
  folder."
- Not yet known: does the user pick the folder first and then the file, or the file first and then a folder (or a new
  one) in a `<bs-modal>`, or something else (§4)?
- The datatable's tree mode was the first idea. Then: "we may also be able to use the `<bs-file-manager>` component
  instead", and "We can make some changes to the file-manager component first".

## 2. Findings

From three read-only investigations (the datatable's tree mode, Spark's query page, Mercator's list and upload), then
checks by hand on 2026-12-10:
- at master `2b3ef23ba`;
- in the installed `@mintplayer/ng-bootstrap` 22.36.0 (`package.json:49`, `^22.36.0`) and `@mintplayer/ui-core` 1.11.0;
- in the local ng-bootstrap checkout at `master` `3dcdf7923` (= `origin/master`).

Mercator paths are under `apps/Mercator/Mercator/` unless they say otherwise.

**Mercator today**

- **F1 — The drawing.** `Drawing` (`apps/Mercator/Mercator.Library/Entities/Drawing.cs:25-53`) holds:
  - Name, Crs, VerticalDatum, Linework, EntityCount and ContentBytes;
  - Kind, `Drawing` or `StyleDrawing`, set once (`:44-45`);
  - the audit fields from `IAuditable`. `CreatedBy` is the owner.

  Ids are `Drawings/{key}` (`Services/DrawingService.cs:158,167`). There is no folder, group, tag or category field,
  index or API.
- **F2 — The list is Spark's generic query page.**
  - `My_Drawings` (`App_Data/Model/Drawing.json:154-165`, alias `my-drawings`, `Pagination`, ModifiedAt descending) is a
    custom query: `session.Query<Drawing>().Where(d => d.CreatedBy == userId)` (`Actions/DrawingActions.cs:79-86`).
  - Its columns are Name, Crs, Linework, EntityCount, ModifiedAt and Kind. Mercator has no component of its own for it;
    `sparkRoutes()` serves it (`ClientApp/src/app/app.routes.ts:61`).
- **F3 — Upload, New style drawing and New are Spark actions on the query page.**
  - Upload and New style drawing are in `App_Data/actions.json:3-15`; their rights are in `security.json`.
  - Upload is a server action (`CustomActions/UploadDrawingAction.cs`) whose browser half is the client method
    `mercator.uploadDrawing`. That method opens Spark.Files' one-file task dialog with
    `accept: '.dwg,.dxf,.pyt,.lib'` (`ClientApp/src/app/import/upload-drawing.ts:41`).
  - The server opens the drawing the browser answers, after checking it is the caller's (`UploadDrawingAction.cs:49-54`).
- **F4 — A `.lib` becomes one style drawing per group, made in the browser one after another.**
  - `uploadLibrary` (`upload-drawing.ts:75-115`) groups the seeds (`seedsByGroup`, `libs/mercator/snap/src/style-document.ts:73`).
    Items without a group go under the file's name.
  - Per group, one create request (`POST /api/mercator/drawings` with `kind: 'StyleDrawing'`) and one import.
  - A failing group deletes its own drawing (`:107`); the groups made before it stay. On success the first style
    drawing opens.
  - The owner's library gave 19 groups (styles PRD M17).
- **F5 — Names may repeat.** `CleanName` (`DrawingService.cs:1087`) only trims, cuts to 200 characters and names an
  empty one "Untitled".
- **F6 — Owner-only, and the quotas.**
  - `DrawingActions.GetRowFilterAsync` (`:30-38`) gives the owner their own drawings. Everyone also reads the starter
    style drawing (styles PRD D46). An administrator reads all.
  - The quotas are 100 drawings (5 in Development) and 500 MB (`Services/MercatorQuotas.cs:11,17`).
  - Past a quota, New, Upload and New style drawing are withheld, with a notification above the list
    (`DrawingActions.cs:50-61`, Spark #735).
- **F7 — Eight E2E classes go through this page.** They visit `/query/my-drawings` 14 times, in:
  - MercatorAccountTests, MercatorDraftingStylesTests, MercatorDraftingTests, MercatorPointOnShapeTests;
  - MercatorStyleDrawingTests, MercatorSymbolsTests, MercatorUcsTextImportTests, MercatorViewerTests.

  They upload through Spark's action bar and the task dialog: `RunActionAsync(page, "UploadDrawing")`, then
  `.spark-file-task input[type='file']` (`tests/MintPlayer.Spark.E2E.Tests/Mercator/MercatorViewerTests.cs:30-31`).
  Nothing tests `uploadLibrary`, `seedsByGroup` or `drawingNameOf` in a unit test.

**Spark's query page**

- **F8 — One page for every query, with no hook per query.**
  - `query/:queryId` loads `SparkQueryListComponent` (`libs/node_packages/ng-spark/routes/src/spark-routes.ts:22-23`). It
    holds the action bar, title, search, notifications and URL filter chips, then `<spark-query-grid>`
    (`query-list/src/spark-query-list.component.html:100-111`).
  - The render modes are `Pagination` and `VirtualScrolling` only
    (`libs/spark/MintPlayer.Spark.Abstractions/SparkQueryRenderMode.cs:4-10`).
  - `sparkRoutes({ queryList })` swaps the page for every query at once. `SPARK_QUERY_LIST_ACTIONS` only adds buttons.
  - The detail page does have a per-object hook: `SPARK_DETAIL_LAYOUTS`, with
    `{ id, component, matches(item, entityType) }`, replaces the attribute cards and keeps the action bar
    (`panels/src/spark-panels.ts:143-151`). The query page has no equivalent.
- **F9 — Hierarchy in Spark today.**
  - No tree query or tree grid exists.
  - There is the URL parent scope: `?parentId=&parentType=` reaches a custom query as `args.Parent`. MintPlayer's
    `Tag.ParentId` and `Tag_Children` use it (`apps/MintPlayer/MintPlayer.Library/Entities/Tag.cs:17-18`,
    `apps/MintPlayer/MintPlayer/Actions/TagActions.cs:25-30`).
  - `?Attr=value` filters reach `CustomQueryArgs.Columns`, which Spark applies itself
    (`libs/spark/MintPlayer.Spark/Queries/CustomQueryArgs.cs:51-70`).
  - Row security applies to custom queries too (`Services/QueryExecutor.cs:1389-1394`).
- **F10 — Spark's New on a drawing skips the base.** `DrawingActions.OnNewAsync` says why (`:71`): "the base only fills a
  sub-query parent's reference". A folder passed as the parent would not reach a new drawing by itself.
- **F11 — The task dialog takes one file.**
  - `SparkFileTask` has a title, a message line, `accept`, an optional note box and an optional consent checkbox
    (`libs/node_packages/ng-spark/files/src/spark-file-task-dialog.ts:46-65`).
  - The drop zone is `[multiple]="false"` (`:243`). Nothing in it can show or choose a target.

**ng-bootstrap's components**

- **F12 — `<bs-datatable>`'s tree mode does not fit folders.**
  - It is switched on with `tree`, `idKey` and `childCountKey`
    (`ng-bootstrap/types/mintplayer-ng-bootstrap-datatable.d.ts:137-141`). Children come only from `fetch` with
    `parentId` (`ui-core/datatable/src/types/tree.d.ts`); local `data` loads no children.
  - A row counts as a folder only when its child count is above 0, so an empty folder draws as a drawing.
  - The pager is off in tree mode, and a node's children are fetched once, page 1 only.
  - It offers no drag and drop, new folder, rename or move.
- **F13 — `<bs-file-manager>` is built for this.** Entry `@mintplayer/ng-bootstrap/file-manager`
  (`ui-core/file-manager/src/file-manager.d.ts`) gives:
  - a folder tree (`bs-treeview`), a breadcrumb, a toolbar, search, and the folder's content as a list (`bs-datatable`)
    or as icon cards, in a splitter;
  - `nodes` as one flat `FileSystemNode { id, parentId, name, type: 'folder' | 'file', size, modifiedAt, iconKey,
    allowOperations, meta }[]`, or lazy `loadChildren`;
  - the operations rename, delete, new folder and paste (cut or copy), emitted as `operation` for the consumer to apply;
  - Upload: a toolbar button and an OS file drop, emitted as `uploadRequest { files, targetFolderId }`;
  - `nodeOpen` on double-click or Enter, two-way `currentFolderId` and `selectedIds`, per-node `allowOperations`, and
    `dialogResolver` and `conflictResolver` to replace the browser's dialogs;
  - rendering without script and on the server, through `afterNextRender`, with no zone.

  What it lacks or gets wrong for Mercator is ng-bootstrap#479. The items that matter most here:
  - a folder can be pasted into its own descendant;
  - Paste and New folder ignore a read-only folder;
  - the columns are fixed (name, size, modified, type);
  - there is no sort input and no narrow-screen layout;
  - drag to move was deferred upstream to a v2 (`docs/issue_329_PRD.md:52`, Q4).
- **F14 — `<bs-treeview>`** (`items`, `loadChildren`, two-way `expandedIds` and `selectedIds`, `selectionMode: 'single'`)
  is the folder picker for a dialog.

## 3. The component (Q1, answered)

| | `<bs-datatable>` tree mode | `<bs-file-manager>` |
|---|---|---|
| Folder vs drawing | child count > 0 only; an empty folder looks like a drawing (F12) | `type`, an icon per `iconKey` |
| Data | lazy `fetch` per parent, page 1 only, pager off | flat `nodes`; Mercator's ≤ 100 drawings fit at once |
| New folder, rename, delete, move | none: all ours | built in, emitted as `operation`; move by cut and paste |
| Upload into a folder | none | Upload button and OS drop, with `targetFolderId` |
| Breadcrumb, folder pane | none | yes |
| On Spark's query page | already there: `spark-query-grid` uses it with `fetch` | needs a view of its own on the page (Q4, S2) |

**Answer (the owner, 2026-12-10): the file manager**, fixed and extended first in ng-bootstrap#479.

## 4. The upload flow (Q2)

| Flow | How | For | Against |
|---|---|---|---|
| **A — folder first** (chosen, Q2) | Open the folder, press Upload, pick the file | No extra step; how file managers work (`uploadRequest.targetFolderId` is the open folder) | The target is implicit: easy to upload into the wrong folder. A new folder must exist before the upload |
| **B — file first** | Press Upload, pick the file, then choose a folder (or make one) in a `<bs-modal>` with the tree | Explicit; works from any folder | One more dialog on every upload, even from the right folder. The file is read before the target is known |
| **C — A, shown and changeable** (recommended before S4) | Upload uses the open folder, and the dialog names it ("Into: Home › Gent › 2026") with a Change… button: a `bs-treeview` with New folder, inside the same dialog. A `.lib` of several groups makes its own folder there (D7) | A's speed, B's safety. A `.lib` needs no folder made beforehand | Spark.Files' task dialog needs a generic place for the target (F11, S4) |
| **D — move afterwards** | Upload anywhere, then select the drawings, Cut, open the folder, Paste (or drag, once ng-bootstrap#479 item 12 lands) | Needs nothing new | Not a flow on its own; it comes with the file manager anyway |

S4 builds A, B and C as prototypes for the owner to try on a desktop and a phone, before Q2 is answered.

## 5. Questions for the owner

| # | Question | Options | Recommended |
|---|---|---|---|
| Q1 | Which component? | Datatable tree mode; file manager | **Answered:** the file manager, after ng-bootstrap#479 |
| Q2 | The upload flow (§4) | A, B, C | **Answered (the owner, 2026-12-10): A**, the file manager's own Upload into the open folder. S4 counted it cheapest: 1 click and 1 dialog per file |
| Q3 | Delete a folder that holds drawings | (a) refuse until it is empty; (b) delete everything inside, after a confirmation that names the counts ("the folder Gent, 2 folders and 12 drawings in it"); (c) move its content up one level, then delete it | **Answered (the owner, 2026-12-10): (b)**. One action clears a library's 19 style drawings, and the confirmation says what goes |
| Q4 | Where the file manager lives | (a) a generic ng-spark hook, `SPARK_QUERY_VIEWS`, that replaces the grid of the queries it matches and keeps the rest of the page, as `SPARK_DETAIL_LAYOUTS` does on detail pages (F8); (b) Mercator's own page on the route `query/my-drawings`, before `sparkRoutes()` | **Answered (the owner, 2026-12-10): (a)**. The action bar, the quota notification (F6) and the URL handling stay. Spark is generic: the hook is the framework's, the folders stay Mercator's |
| Q5 | Several files at once, and OS drops into a folder | (a) in this pull request; (b) later | **Answered (the owner, 2026-12-10): (a)**. With A, the file manager's picker already takes several files, and an OS drop lands in the folder it is dropped on |
| Q6 | Drag to move | (a) wait for ng-bootstrap#479 item 12; (b) ship with cut and paste, and add dragging when ng-bootstrap releases it | **Moot:** item 12 shipped in ng-bootstrap 22.37.0, so drag to move comes with the rest (S5) |

## 6. Claude's decisions

- **D1 — A folder is a Spark entity of Mercator's.**
  - `Folder { Id, Name, ParentId }` with the audit fields; `CreatedBy` is the owner. Ids are `folders/<key>`, lower case,
    on every store.
  - `Drawing.FolderId` is null at the top level.
  - The model JSON comes from `--spark-synchronize-model`, never by hand; the rights from synchronize and
    verify-security.
  - Store-neutral: no `Raven.*` type, and its tests derive from `SparkTestDriver`.
- **D2 — Folders are owner-only, as drawings are.**
  - `FolderActions.GetRowFilterAsync` is `DrawingActions`' rule (F6).
  - A drawing or folder may be filed only into a folder of its owner's. Every write checks that on the server: the
    browser's folder id is its word, not proof (as `UploadDrawingAction.cs:48` says of a key).
  - M1: `FolderService.IsOwnersFolderAsync` is that check, for every write path. A missing folder, another user's and a
    document of another collection under that id all get the same message, so a refusal never tells whether someone
    else's folder exists. Spark's own reference check (`ReferenceTargetValidation`) refuses only a missing target: it
    does not know owners.
  - M1: an administrator files only into the owner's folders, not the administrator's own: the owner is the drawing's
    or folder's `CreatedBy`, and the caller only for a new one.
- **D3 — Names.**
  - A folder's name is unique among its siblings, case-insensitively. It is trimmed, 1 to 200 characters.
  - M1: the server compares as the browser does. `'case-insensitive'` is `localeCompare` with sensitivity `'accent'`:
    case is ignored and accents are not, so "Gënt" is free beside "Gent". The server's equivalent is
    `CompareInfo.Compare(a, b, CompareOptions.IgnoreCase)` in the invariant culture (`FolderService.SameName`). Renaming
    a folder to its own name in another case is allowed.
  - Drawings keep F5: names may repeat. A folder may be named like a drawing.
  - In the browser: `<bs-file-manager>` binds `nameComparison: 'case-insensitive'` and
    `namesClash: (a, b) => a.type === 'folder' && b.type === 'folder'`. The owner chose this (option (b) of the review of
    ng-bootstrap PR #480, 2026-12-10) over making drawing names unique as well. Without `namesClash`, the component
    refuses any sibling's name, files included, which would break F5. A pair that does not clash is neither refused
    (Rename, New folder) nor asked about (`conflictResolver` on paste, move and upload).
- **D4 — A folder quota: 200 folders per user, which take no storage.**
  - Past it, New folder is withheld with the reason, as #735 does for drawings.
  - With at most 100 drawings (F6) and 200 folders, the page loads the whole tree in one request. There is no lazy
    loading and no paging.
- **D5 — No cycles.**
  - Moving a folder into itself or below itself is refused on the server, even after ng-bootstrap#479 item 1 refuses it
    in the browser.
  - The check loads the user's folders in one query (≤ 200) and walks them in memory, never one load per level: a
    session takes 30 requests.
  - M1: a Spark save never moves a folder. An edit that changes `ParentId` is refused, so the move endpoint (M2) is the
    only way to move one, and the cycle check has one place to live. A new folder may still be made inside a folder.
  - M2, the move: `POST /api/mercator/library/move`, body `{ sourceIds, targetFolderId }` (null for the top level),
    antiforgery and the per-user save limit, as a drawing's own writes have. All or nothing. It answers:
    - 204 when everything moved;
    - 400 `move.sources` for no items, or more than the two quotas together;
    - 400 `folder.cycle` for a folder moved into itself or below it;
    - 404 when an item or the target is not the caller's, or is missing, or is of the wrong kind (a folder's id given as
      a drawing's): the same answer for all, as for a drawing (main PRD D26);
    - 409 `folder.name` when a moved folder's name clashes with a folder already in the target, or with another moved
      folder (D3). Names that already clash among the folders staying there are not the move's to refuse.
    - 401 for an anonymous caller.

    `FolderTests` asserts S5's count: 100 drawings and a folder move in at most 3 requests. A move does not touch
    `ModifiedAt`: the folder's or drawing's own content did not change, as a file manager on a disk has it.
- **D12 — Deleting a folder deletes everything inside it (Q3 (b)), in one commit** (M2).
  - It is Spark's delete of the folder. `FolderActions`' before-delete hook runs after Spark's gates (the Delete right and
    the row filter). In the same commit it deletes the folders below and the owner's drawings filed in any of them. Each
    drawing's content goes after the commit, in its own sessions. That is the order a drawing's own delete has
    (`DrawingActions.OnAfterDeleteAsync`), so the commit decides, and a failure in it leaves every drawing whole.
  - The drawings are deleted directly, as an account's are (`MercatorAccountDeletionHandler`), not through Spark's delete
    of each: that would commit each row on its own. The cost is that a drawing's own delete hooks do not run, so no
    revision records it. Mercator's drawings keep none (main PRD §5.27).
  - The hook reads the owner's folders and drawings once per request, 2 requests. Spark's bulk delete runs every
    selected row's before-delete in one session before its one commit. Reading per folder would spend the session's
    30 requests at 15 folders; `FolderTests` deletes 21.
  - The confirmation's counts come from the browser, which holds the whole library (D4).
  - An account's deletion deletes its folders too, and "Download my data" lists them, under `folders`, as paths of
    names from the top, with each drawing's `folder` path.
- **D6 — The starter style drawing sits in a read-only folder.**
  - The folder is virtual, "Shared with me", at the top level. Stage 4's sharing (D26 of the main PRD) will use it too.
  - Nothing in it can be renamed, moved or deleted, and nothing can be pasted or uploaded into it (per-node
    `allowOperations`, ng-bootstrap#479 item 2).
- **D7 — A `.lib` of more than one group lands in a new folder.**
  - The folder is named after the file (`drawingNameOf`) and made inside the target. A clash among the siblings gets
    " (2)".
  - A `.lib` of one group goes straight into the target.
  - Afterwards the list opens that folder with the new style drawings selected, instead of opening the first one (F4).
  - A DWG, DXF or PYT upload still opens its drawing.
- **D8 — The open folder is in the URL.**
  - Reload, back and a shared link keep it, and `?lang` and the fragment survive every rebuilt URL.
  - The parameter is Spark's parent scope, `?parentId=folders/<key>&parentType=Folder` (S3's findings).
- **D9 — The kind is shown by an icon** (`iconKey` per Kind) **and a column.** The list keeps today's columns (F2):
  - through ng-bootstrap#479 item 6;
  - default sort newest change first (item 7);
  - folders first (item 3).
  - The columns are the query's own. The model's `showedOn` makes an attribute a column (`Drawing.json`), and a
    `QueryRead/Drawing/{Attribute}` right in `security.json` hides one from a user
    (`docs/guide-authorization.md:98-114`).
  - **No column is hidden by the list's width** (owner, 2026-12-10). A column dropped on a small screen hides its
    information from that user for good. The list already scrolls sideways: on the bench at 390 px, the datatable
    (`overflow-x: auto`) holds all six columns in 741 px of content and 349 px of width, and the page itself does not
    overflow.
- **D10 — Opening a drawing.** Double-click or Enter opens `/d/{key}` (`nodeOpen`), and the name is a link once
  ng-bootstrap#479 item 15 lands.
- **D11 — Copy is off.** Copying a drawing copies its content, which is a feature of its own. `allowOperations.copy` is
  false; Cut and Paste move.
- **D13 — A query view that owns the parent scope keeps it as the page's state** (M3, `ownsParentScope`).
  - **A new parent keeps the grid and the view.** Opening a folder must not resolve the query, its type, rights and
    actions again: that is four requests and the spinner per folder, and the spinner would destroy the file manager
    with its tree state. The grid swaps only the fetch, and drops the selection, which named the old folder's rows.
    Another query, or a load still running or failed, still loads in full.
  - **New creates inside it,** as a sub-query card's New does: the query page forwards the URL's parent and the query
    id. It does so only under such a view. A parent that is a filter, as the History link's is, is left behind: its
    query is not one of the parent type's sub-queries, so the server would refuse it (`SubQueryNewParent.cs:21-50`).
  - "Filtered by" does not show that parent, and Clear filters keeps it.
  - **The grid's `viewHost` defaults to `'card'`.** Only the query page says `'page'`, so a grid host added later
    never draws a page-only view by accident.
- **D14 — Where the view's library and its open folder come from** (M4).
  - **The folders come from a query of their own, `My_Folders`** (`FolderActions`), which lists the caller's folders
    only. `GetFolders` would do for a user, but an administrator's row filter lets every user's folders through, and
    those belong in no one's library.
  - **`Drawing.FolderId` and `Folder.ParentId` are `showedOn: Query` now** (M1 had `None`). A query row carries only the
    `ShowedOn.Query` attributes, and the view places every row by them. They are no column: the view skips `FolderId`,
    and `ParentId` is on no drawing query.
  - **"Shared with me" open is `?shared=1`.** It is no reserved parameter, so it reaches the grid as a preset filter
    that names no attribute. The grid now leaves an unchanged set of applied preset filters alone, so `?shared=1`
    fetches nothing again.
  - **A folder in the URL that is gone opens Home**, replacing the URL. The drawings' fetch under it failed: a query run
    with a parent resolves the parent first, and a missing one answers 404 (`QueryReadPath.ResolveParentAsync`,
    `SubQueryParent.cs`). The view fetches again once the URL no longer names it.
- **D15 — The toolbar's selection, and how the view saves** (M4).
  - **The toolbar sees a selection only when it holds drawings alone.** Drawing's actions (Delete, Export, Report)
    take drawing rows. With a folder or the starter in it, the view hands the grid none.
  - **Every operation shows at once, then saves, then the library loads again.** A refusal shows in the grid's alert
    with the server's own reason: Mercator's endpoints answer `{ code, message }`, Spark's its envelope.
  - **Rename goes through Spark's update** (load, then save) for a folder and a drawing alike, under the same hooks as
    the edit page. The meta endpoint stays the editor's.
  - **Delete sends the folders first**, through delete-many on `My_Folders`, then the drawings, through delete-many on
    the drawing query. It names no parent: the open folder may be among the deleted, and delete-many resolves a named
    parent before anything else.
  - **Past the folder quota** `FolderActions.OnDisableActionsAsync` withholds New on the folder query, with a notice, as
    `DrawingActions` does for drawings. The view turns New folder off and shows the notice above the list.
  - **New and New style drawing inside a folder waited for M5.** Under D13 the query page forwards the open folder, and
    the server refuses a parent whose type does not list the query as a sub-query (`SubQueryNewParent.cs`). M5 lifts
    that (D17).
- **D16 — Upload is the file manager's, and the `UploadDrawing` action goes** (M5, Q2 A, Q5 (a)).
  - **One Upload on the page.** The file manager's Upload and OS drops take several files into the open folder, or
    into the folder they are dropped on. The toolbar's `UploadDrawing` action, its client method and Spark.Files' task
    dialog go: two Upload buttons on one page would do the same thing two ways. The 8 E2E classes move to the file
    manager's Upload (M6).
  - **Upload follows New.** Upload makes drawings, as New does. The view offers it only while the drawing list offers
    New: the grid's `offersCreate`, the right minus a withheld `New`, which `DrawingActions` withholds past either
    quota. The context hands it to the view. The browser must also have workers and OPFS, as the action required.
  - **The files go one at a time.** An import holds a worker and an OPFS spool (D33 of the main PRD); several at once
    would multiply the memory a large drawing already takes. Each file's phases show in the file manager's upload
    panel as text with their figures ("Reading 12 MB / 40 MB"). A failed file shows the server's reason and the next
    one goes on; Cancel aborts the file under way.
  - **The create files the drawing.** `POST /api/mercator/drawings` takes a `folderId`, refused unless it is a folder of
    the caller's (D2). The drawing is never stored outside its folder first.
  - **Afterwards (D7):** one DWG, DXF or PYT opens its drawing, as before. A `.lib` of several groups opens its new
    folder; a `.lib` of one group stays in the target. Several files stay in the folder. In each case the new
    drawings are selected.
  - **The storage line moves under the list.** The task dialog said "Storage: 12 MB / 500 MB" (D29 of the main PRD).
    Without the dialog, the view says it below the file manager. It loads `GET /api/mercator/drawings`, which answers
    the usage and the starter together, in place of `GET /api/mercator/starter`.
- **D17 — New and New style drawing in the open folder** (M5).
  - **New:** `My_Drawings` is listed among Folder's sub-queries, so the server accepts the open folder as the new
    drawing's parent (`SubQueryNewParent.cs`). `DrawingActions` files the drawing there on the create, from the parent
    the save receives, and checks it is the caller's (D2). `OnNewAsync` fills the reference too, as the base would.
  - **The cost:** a folder's detail page, which nothing links to, shows `My_Drawings` as a card, and the query ignores
    its parent (D4), so the card lists every drawing. A parent-aware query would break the view, which loads the whole
    library under any open folder.
  - **New style drawing** reads the open folder from the action's `QueryParent` and passes it to the create, under
    the same check.

## 7. Spikes

Each spike ends with its findings written into this file, with their evidence. Lab routes exist in dev builds only (main
PRD §5.20).

- **S1 — The file manager over Mercator's data.**
  - **Setup:** a lab route fed from `My_Drawings` and a folder query, at the scale D4 allows: 100 drawings and 200
    folders, nested 6 deep.
  - **Measure:**
    - the first render's time;
    - `nodeOpen` to `/d/{key}`;
    - each operation's event against the server's answer;
    - the starter's read-only folder.
  - **Look at it:** in dark mode, prerendered, and on the E2E host's three devices (main PRD §5.30).
  - **Output:** D4's "load at once" confirmed, and anything missing from ng-bootstrap#479 added there.
  - Can start on 22.36.0; repeat on #479's release.
  - **Findings (2026-12-10, on 22.37.0, the lab route `lab/folders`; Chromium through Playwright, the dev build):**
    - **The bench** (`ClientApp/src/app/lab/folders-bench.component.*`, dev builds only, D31):
      - It generates the library at D4's scale (`?folders=200&depth=6&drawings=100&seed=1`): one chain 6 deep, the
        rest spread at random, and "Shared with me" holding the starter (D6). `?real=1` lists the user's own drawings
        from `GET /api/mercator/drawings` instead, over the same generated folders.
      - Every operation is applied to the bench's own nodes; nothing reaches the server. "Each operation's event against
        the server's answer" therefore waits for M2's endpoints. S5 counted their store requests.
      - It binds what D3, D6, D7, D9 and D10 ask:
        - `nameComparison` and `namesClash`;
        - per-node `allowOperations`, `hrefFor` and the locale;
        - a `conflictResolver` that renames a moved folder to the first free " (n)", D7's rule.
    - **D4's "load at once" holds.** The first render of 302 nodes took 935 elements in the page, measured from setting
      `nodes` to `afterNextRender` and to the next animation frame. Medians of 5 loads each:
      | Size (the E2E host's) | Rendered | Painted |
      |---|---|---|
      | Desktop 1280 × 800 | 64 ms | 82 ms |
      | Tablet 820 × 1180 | 58 ms | 71 ms |
      | Phone 390 × 844 | 43 ms | 52 ms |
      These were viewport sizes on this machine's Chromium, not real devices, and a dev build. The tree draws only
      its open levels (34 tree items in the page at Home, of 201 folders), so the 200 folders cost little until they
      are expanded.
    - **`nodeOpen` → `/d/{key}`:** Enter and double-click emit `nodeOpen`, which D10 sends through the router. A plain
      click on a drawing's link (`hrefFor`) selects it and does not navigate, so there is no full page load. The link
      is there for a new tab and for the server render.
    - **The operations, each checked in the page:**
      - New folder with a sibling folder's name in another case ("bRUGGE" beside "Brugge"): refused.
      - Renaming a drawing to another drawing's name: allowed (F5).
      - Renaming a folder to a sibling folder's name: refused, and the editor stays open.
      - Deleting "Level 1": `deleteConfirm` named 89 folders and 31 drawings, and they all went.
      - Cut and Paste, and dragging a drawing onto a folder: moved.
      - Moving "Survey" into a folder that holds "survey": it arrived as "Survey (2)".
    - **The starter's folder (D6):**
      - Inside "Shared with me", New folder, Rename, Delete, Cut and Paste are disabled. F2 and Delete do nothing.
      - Dropping a drawing on it is refused.
      - The consumer's own Upload command stayed enabled at first. A custom command's `enabled` gets the selection,
        not the open folder, so the bench rebuilds `commands` from `currentFolderId`, and M4 does the same.
    - **Looked at:**
      - Dark (Mercator's default) and light both read correctly.
      - Below 36rem the tree becomes the Folders drawer, and a six-level breadcrumb wraps onto two lines without
        overflowing.
      - Mercator should pass its own folder and drawing glyphs through `iconResolver` (M4): the built-in folder glyph
        is a heavy filled shape, mostly in the icons view.
      - "Prerendered" does not apply: Mercator has no server render.
    - **Four gaps, filed as
      [ng-bootstrap#481](https://github.com/MintPlayer/mintplayer-ng-bootstrap/issues/481)** (#479 was closed by #480):
      1. Opening a folder with Enter or a double-click leaves focus on `<body>`, so Ctrl+V, F2, Delete and the
         arrows stop working until the next click.
      2. The breadcrumb draws "/ ›": the breadcrumb's own stylesheet
         (`.breadcrumb-item:where([data-mps], …) + .breadcrumb-item::before`) matches the file manager's
         `span.breadcrumb-item`.
      3. A refused name is only announced to screen readers:
         - the New folder prompt asks again with the same label, and the `dialogResolver` request has no field for the
           reason;
         - the rename editor gets no `aria-invalid`;
         - no `errorReported` is emitted.
      4. The tree pane opens at half the width and has no input for it. At 1280 px the list's six columns overflow.
         Also asked there: the open folder passed to a command's `enabled`.
    - **Corrected by the ng-bootstrap session's reading of #481 (2026-12-10).** The two points marked "checked" were
      checked again on the bench:
      - **Item 2, checked:** the "/" shows on every page. The file manager loads Bootstrap's breadcrumb styles itself,
        so no other breadcrumb is needed: the bench page has none.
        - #481's first suggested fix, scoping the rule to the breadcrumb's own elements, would break every component
          that renders another's markup, so ng-bootstrap rejects it.
        - The code snippet's "Copied" notice (Bootstrap's toast class) and the hierarchy chart (breadcrumb) collide
          the same way. ng-bootstrap adds a test that fails on such a collision.
      - **Item 4:** `bs-splitter-panel`'s `size` would pin the tree and stop the dividers, so `treeSize` needs a new
        panel input, `initialSize`: a starting width that the user can still drag.
      - **Item 1:**
        - Opening a folder from the breadcrumb or the tree already keeps focus. #481 had not checked these.
        - An empty folder has nothing to focus. #481's own example (cut, open the target, Ctrl+V) often lands there.
      - **New, checked:** Rename does nothing in the icons view. The button is enabled, but neither it nor F2 opens
        an editor: only the list has one. S1's renames above were all in the list view.
    - None of the four blocks M4. Items 1 and 3 do bear on its E2E checks, so M4 takes the release that fixes them.
    - **Fixed in ng-bootstrap 22.38.0 (ui-core 1.13.0), by PR #482**, reviewed against #481 by reading its code and
      tests:
      - **Focus:** opening a folder from the content focuses its first row or card, or the content pane when it is
        empty. Alt+↑ goes up.
      - **Breadcrumb:** one divider, from the composed `bs-breadcrumb`.
      - **Refused names:**
        - A prompt asked again carries `error`.
        - The rename editor gets `aria-invalid` and a visible message.
        - The icons view renames through `dialogResolver` (`intent: 'rename'`, with `nodeId`).
        - A name an edit gives up is reported as `errorReported` `name-taken`.
      - **Tree width:** `treeSize`, two-way.
      - **Commands:** `enabled(selection, context)` gets the open folder (`context.allows('upload')`).
      - M4's dialog resolver shows `error` beside its field and handles the `rename` intent. The bench already binds
        `treeSize`, shows `error` and uses `context.allows('upload')`.
      - **Checked on the bench with 22.38.0** (2026-12-10, 1280 × 800):
        - **By Claude, through Playwright:**
          - the tree starts at 320 px;
          - the breadcrumb draws one "›", which screen readers skip;
          - Enter on "Level 1" and on "Shared with me" focuses the folder's first row;
          - New folder with a taken name asks again with the reason;
          - the Upload command is disabled in "Shared with me".
          - Focus arrived about 1 s after the folder opened, because the automated browser's window drew a frame
            only every ~323 ms and the focus waits a few frames.
        - **By the owner, by hand:** the rest works as expected:
          - #481's own case (cut, Enter on an empty folder, Ctrl+V);
          - the refused rename's message, cleared by typing;
          - the icons view's rename prompt;
          - Alt+↑;
          - a divider drag writing the width back.
- **S2 — A per-query view in ng-spark (Q4).**
  - **The hook:** `SPARK_QUERY_VIEWS`, `{ id, component, matches(query, entityType) }`. It replaces
    `<spark-query-grid>` for the queries it matches; the action bar, title, notifications and URL scope stay.
  - **Check:**
    - Spark's search box against the file manager's own (one must go);
    - selection-based custom actions (`selectionRule`) seeing the view's selection;
    - the reload after an action (`refreshOnCompleted`, `gridReloadToken`).
  - **Output:** the hook's contract and its guide entry, or Q4 (b) if it cannot hold.
  - **Findings (2026-12-10, read in the code; no prototype yet). Q4 (a) holds, with the view inside the grid, not
    the page:**
    - **The page is chrome, and the grid is the state.** `SparkQueryListComponent` reads everything from
      `<spark-query-grid>`: the query, type, permissions, toolbar model, enabled rules, custom actions and live
      state (`spark-query-list.component.ts:94-193`). It also runs every action through it (`:326-328`).
      Replacing the grid would mean re-implementing all of that, so the view replaces only the grid's **body**: the
      selection bar and `<bs-datatable>` (`spark-query-grid.component.html:44-173`).
    - **What stays, unchanged:**
      - the loading spinner and the error;
      - `<spark-page-notifications>`, which carries Mercator's quota warning (`:14-26`);
      - the action bar and the toolbar model;
      - running actions with the URL's parent and the query id (`spark-query-grid.component.ts:1229-1257`).
      The 8 E2E classes' `RunActionAsync(page, "UploadDrawing")` clicks a toolbar button, so it keeps working. Their
      other steps that touch grid rows are M6's to check.
    - **The selection drives the toolbar.** `selection` is a two-way `model<QueryResultItem[]>`
      (`spark-query-grid.component.ts:297`). Every enabled rule reads only `selection()` (`:554-556`, `:839-842`),
      and Edit, Delete and the custom actions act on it (`:559-573`). A view that writes the selection therefore
      drives the whole action bar. The file manager passes the selected drawings' rows, so a folder in the selection
      counts for nothing. Whether a folder in the selection should disable the drawing actions is M4's call.
    - **Rows come from Spark's own fetch.** `makeFetch(query, parentId, parentType)` is the grid's query execution:
      parent, deleted mode, preset filters and the live transport. The grid keeps it in `fetchFn`
      (`:963-970`, `:1356`), so the view calls it for its rows.
    - **Reload has no datatable to reach.** Without a datatable, `reload()` swaps `fetchFn` (`:1031-1039`).
      With a view, it bumps a token the view watches instead. That serves `refreshOnCompleted` (`:1252`) and the
      page's `context.reload()` (`spark-query-list.component.ts:122-138`).
    - **Search and the parent bar:**
      - `bs-file-manager` has its own search box and no input to hide it, so Spark's box must go: a view that
        declares `ownsSearch` hides the page's `<spark-search-box>`.
      - A view that declares `ownsParentScope` hides the "Filtered by" bar (S3).
    - **The same grid renders sub-query cards,** and S3 makes `My_Drawings` a sub-query of Folder. `matches` is
      therefore told where the grid is (`'page' | 'card'`), so the file manager can stay off a folder's detail page.
    - **The contract, mirroring `SPARK_DETAIL_LAYOUTS` (`spark-panels.ts:137-151`) beside `SPARK_QUERY_ROW_ACTIONS`,
      which the grid already reads:**
      ```ts
      export interface SparkQueryView {
        id: string;
        /** Drawn in place of the grid's selection bar and datatable; declares `context = input.required<SparkQueryViewContext>()`. */
        component: Type<unknown>;
        matches(query: SparkQuery, entityType: EntityType, host: 'page' | 'card'): boolean;
        /** The view has its own search: the query page hides Spark's box. */
        ownsSearch?: boolean;
        /** The view reads the URL's parent as its own state (an open folder): the page hides "Filtered by". */
        ownsParentScope?: boolean;
      }
      export const SPARK_QUERY_VIEWS = new InjectionToken<SparkQueryView[]>('SparkQueryViews');

      export interface SparkQueryViewContext {
        query: SparkQuery;
        entityType: EntityType;
        permissions: EntityPermissions | null;
        parent: { id: string; type: string } | null;
        selection: Signal<QueryResultItem[]>;
        setSelection(rows: QueryResultItem[]): void;
        fetch: DatatableFetch<QueryResultItem>;
        reloadToken: Signal<number>;
        rowRoute(row: QueryResultItem): unknown[] | null;
      }
      ```
      Ordered and replaced by id through `orderSparkExtensions`; the first match wins. The grid resolves the active
      view, and the page reads `grid().activeView()` for the two flags.
    - **Not covered in v1:** following a live query in a view. `My_Drawings` is not live.
    - **Proven in M3,** red test first (`SparkQueryGridComponent query views`, 8 tests; `SparkQueryListComponent query
      views`, 3 tests):
      - a matching view replaces the body, and the notifications stay;
      - the view's rows come from Spark's fetch, with the parent, and its notifications reach the page;
      - the toolbar's rules follow `setSelection`;
      - a reload and `refreshOnCompleted` bump `reloadToken`;
      - a non-matching query, and a card when the view says `'page'` only, keep the datatable;
      - `ownsSearch` hides the search box, and `ownsParentScope` behaves as D13 says.
    - **As built,** the context also carries `deleted`, `selectionMode` and `openRow(row)`, and `rowLink(row)` (a
      `UrlTree` or a route, or null) replaces `rowRoute`. The contract is in `panels/src/spark-panels.ts`.
- **S3 — How the open folder reaches the server.**
  - **Compare:** Spark's parent scope (`?parentId=&parentType=Folder`, `args.Parent`, F9) with a parameter of
    Mercator's own.
  - **Check:**
    - whether a query page's custom action (UploadDrawing, NewStyleDrawing) receives the parent;
    - how Spark's New fills `FolderId` when `OnNewAsync` skips the base (F10);
    - whether the client method can read the open folder from the page instead.
  - **Output:** D8's parameter, and how New, New style drawing and Upload get the folder.
  - **Findings (2026-12-10, read in the code; nothing run):**
    - **Custom actions get the open folder, proven.** The grid sends the URL's `parentId`/`parentType` with every custom
      action (`spark-query-grid.component.ts:1240-1250`). The server loads it through the parent type's own read gate
      and hands it over as `args.QueryParent` / `QueryParentType` (`CustomActionExecution.cs:251-270`, `:381-382`); a
      folder the caller may not read refuses the request. `OnDisableActionsAsync` sees it too (`:366-367`,
      `:476-477`). UploadDrawing and NewStyleDrawing therefore get the folder with D2's ownership check for free.
    - **The query gets it, and may ignore it.** `QueryReadPath.cs:210-226` resolves the parent the same way and
      passes it as `args.Parent`. `My_Drawings` ignores it (`DrawingActions.cs:79-86`), so the whole tree still
      loads at once (D4).
    - **The page shows it as a filter.** With a parent in the URL, the query list shows "Filtered by … Clear filters"
      (`spark-query-list.component.html:82-97`), and Clear drops the parent (`spark-query-list.component.ts:257-261`).
      A folder is not a filter: S2's hook must let a view own the scope and hide that bar.
    - **New drops it, and the server would refuse it anyway.**
      - The query list's New goes to `/po/<type>/new` without the scope (`spark-query-list.component.ts:330-334`).
      - The create page already takes `parentId`/`parentType`/`queryId` (`spark-po-create.component.ts:103-113`).
        But the server accepts that parent only from a query that is one of the parent type's sub-queries and lists
        the new object's type (`SubQueryNewParent.cs:21-50`).
      - New in a folder therefore needs two things:
        - ng-spark's query list forwarding its URL scope and query id on New (generic, with M3);
        - `My_Drawings` listed among Folder's sub-queries.
      - `OnNewAsync` then reads `args.Parent` (`SparkNewArgs.cs:33`) and sets `FolderId` itself, as it calls no base
        (`DrawingActions.cs:71`).
    - **The client method needs nothing from the page.** The server already has the folder. `UploadDrawingAction`
      can pass its key to `mercator.uploadDrawing` and check it again at the end, as it already checks the drawing's key
      (`UploadDrawingAction.cs:48-49`).
    - **Outcome for D8:** Spark's parent scope, `?parentId=folders/<key>&parentType=Folder`. A parameter of Mercator's
      own would lose the read-gated `QueryParent`, and every action would check ownership itself.
    - **Open:** the virtual "Shared with me" folder (D6) is no entity, so it has no `parentId`. S1 picks how its open
      state reaches the URL.
- **S4 — The upload flows, tried by the owner (Q2, Q5).**
  - **Prototypes:** A, B and C on S1's lab route, on a desktop and a phone.
  - **Three cases:**
    - one DWG into a folder three deep;
    - a `.lib` of 19 groups into a new folder;
    - five DXFs at once.
  - **Count** the clicks and the dialogs per flow and case.
  - **Also settle where the target sits:** a generic part of Spark.Files' task dialog (a `target` with a label, a
    Change… callback and the tree), or Mercator's own `<bs-modal>` before it (F11).
  - **Output:** the owner answers Q2 and Q5 from the prototypes.
  - **Findings (2026-12-10, S1's bench with `?flow=a|b|c`; for the owner to try at `https://localhost:5021/lab/folders`
    on a desktop and a phone):**
    - **What the prototypes do:**
      - **A:** the file manager's own Upload (and OS drops) into the open folder, with progress in its upload panel.
      - **B:** a command opens the file picker first, then Mercator's `<bs-modal>` with the folder tree, New folder
        and Home. The tree starts at the open folder.
      - **C:** the same modal, shaped like Spark.Files' task dialog: the file is chosen inside it, and "Into: Home ›
        Gent" names the open folder, with Change… for the tree.
      - Nothing is uploaded: each upload's progress is played back. A `.lib` is read in the browser for its groups,
        so case 2 used the owner's real `PYTHAGOR.LIB` (19 groups), read from its own folder and never committed.
    - **How it counted:** the bench counts the user's (trusted) clicks from the press on Upload, and the dialogs, the
      OS picker included. Opening the folder before pressing Upload is counted apart. Every case started at Home.
      | Case | A | B | C |
      |---|---|---|---|
      | 1. One DWG into Level 1 › 2 › 3 | 3 opens + 1 click, 1 dialog | 5 clicks, 2 dialogs, plus scrolling the tree to "Level 1" | 7 clicks, 2 dialogs (through Change…) |
      | 2. A `.lib` of 19 groups (D7's new folder) at Home | 1 click, 1 dialog | 2 clicks, 2 dialogs | 3 clicks, 2 dialogs |
      | 3. Five DXFs into Level 3 | 3 opens + 1 click, 1 dialog (one pick of five) | 3 opens + 10 clicks, 10 dialogs* | 3 opens + 15 clicks, 10 dialogs* |
      \* Computed as 5 × the measured count for one file into the open folder (B: 2 clicks; C: 3). B and C take one
      file per dialog, as Spark.Files' task dialog does (F11).
    - **D7 worked in all three flows.** The library made the folder "PYTHAGOR" in the target and opened it, with its
      19 style drawings selected.
    - **The target:**
      - A shows it only in the breadcrumb above the list. The upload panel names the file, not the folder.
      - B's tree lists 33 top-level folders in numeric order, with no filter. Reaching a folder three deep took 2
        expands and a select, after scrolling.
      - C hides the tree until Change…, so an upload into the open folder never sees it.
    - **On a phone (390 × 844)** the B/C dialog, with the tree open, measured 344 × 730, scrolled inside, and did not
      overflow. A was not tried at that size.
    - **Several files (Q5):** A takes them already: the component's picker is always `multiple`, and OS drops land in
      the folder they are dropped on. For B or C, Spark.Files' task dialog would need to take several files.
    - **Where the target sits:**
      - With C, it belongs in Spark.Files' task dialog: a generic `target` with a label, a Change… callback and the
        tree. Mercator's own modal before it would make a third dialog, because the task dialog already shows the
        phases.
      - With A, no dialog is needed. The file manager's upload panel shows progress and phases
        (`reportUploadProgress`, `phase`).
      - But A's uploads arrive as `uploadRequest`, not through the `UploadDrawing` custom action. The 8 E2E classes'
        `RunActionAsync(page, "UploadDrawing")` would have to move to the file manager's Upload (M6). The storage line
        the action passes to the dialog (the main PRD's D29) would need another place. The quota itself stays where it is enforced,
        in `POST /api/mercator/drawings`.
    - **Claude's reading:**
      - The counts favour A: per upload, C costs 2 more clicks and 1 more dialog.
      - A's risk, the implicit target, is softened by the breadcrumb directly above the list, and by dragging a
        wrong upload to its folder (S5).
      - The recommendation in §4 stays C only if the owner, having tried both, wants the target named in a dialog.
- **S5 — Moving.**
  - **Check:**
    - a paste of mixed folders and drawings (`operation` kind `paste`, `sourceIds`, `targetFolderId`) as one server
      request;
    - D5's cycle check;
    - the 30-request session cap with 100 drawings moved at once.
  - **Output:** the move action's contract, and Q6 once ng-bootstrap#479 item 12's state is known.
  - **Findings (2026-12-10, read in the code; nothing run):**
    - **Not a Spark custom action.** A custom action's selection is rows of its own entity type, rebuilt from the query
      (`CustomActionExecution.cs:291-293`). A paste of folders and drawings together cannot be one Drawing action.
    - **One Mercator endpoint:** `POST /api/mercator/library/move` with `{ sourceIds, targetFolderId }`. It is a
      generator endpoint class like the others, antiforgery included (`MercatorEndpoints.cs:17-58`,
      `MercatorEndpoint.Mutation`). As a new endpoint it changes the route snapshot and `CsrfSurfaceTests` (M6).
    - **Three store requests for 100 drawings,** well under the cap of 30:
      - one query for the user's folders (≤ 200), which D5's cycle walk then uses in memory;
      - one batch load of the named drawings (`ISparkSession.LoadAsync<T>(IEnumerable<string>)`,
        `ISparkSession.cs:55`);
      - one save.
      M2's test asserts the count; it is not measured yet.
    - **Folders' own operations need no endpoint.** New, rename and delete are Spark's create, update and delete of
      the Folder entity (D1). Their rules sit in `FolderActions`: D3's unique name and D4's quota. Only the move, which
      spans two types, is Mercator's.
    - **Q6 no longer needs an answer:** drag to move shipped in ng-bootstrap 22.37.0 (#479 item 12, PR #480). A drag
      arrives as the same cut `paste` event.
    - **A risk for Q3 (b), outside S5:** deleting a folder deletes each drawing's content
      (`DrawingActions.cs:75-76`, `DeleteContentAsync`). M2 must count its requests for a library of 19 drawings
      against the cap.

## 8. Plan

The order:
1. ng-bootstrap#479 ships, by the owner.
2. The spikes.
3. The milestones, TDD: a red test first for every behaviour. From M5 on, on the owner's word (2026-12-10), the tests
   are written with the code and run once at the end (§11).

Who writes what:
- By the owner's Mercator rule, agents may write the Mercator milestones in worktrees.
- M3 is ng-spark, a library every app uses: the main thread writes it.
- The shared files (`translations.json`, `security.json`, this PRD) are written by one hand at a time.

The checks: one build and test run at the end, then the pull request, whose checks are the sweep.

| # | Milestone | Depends on | Red tests first |
|---|---|---|---|
| M0 | ng-bootstrap#479 released; `@mintplayer/ng-bootstrap` raised in `package.json`. Spikes S1–S5, findings here | — | — |
| M1 | `Folder`, `Drawing.FolderId`, row filter, folder quota, synchronize and verify-security (D1–D4) | S3 | Neutral class: folders are the owner's; a sibling name clash refused, case-insensitively; past 200 refused; filing into another user's folder refused |
| M2 | Folder operations on the server: new, rename, move (paste), delete per Q3 (D5) | M1, S5 | Each operation; a move into a descendant refused; 100 drawings moved in one request; delete per Q3, with the drawings' content (`OnAfterDeleteAsync`) |
| M3 | ng-spark: `SPARK_QUERY_VIEWS` (Q4), with its guide entry | S2 | The query list's spec: a matching view replaces the grid; the action bar and the notification stay; a non-matching query keeps the grid |
| M4 | Mercator's file-manager view: the tree and list from the queries, open, kinds, columns, the starter's folder, the operations wired, translations (D6, D9–D11) | M2, M3, S1 | Component spec over a fake server. E2E: make a folder, rename it, cut a drawing into it |
| M5 | Upload into the open folder by Q2's flow; a `.lib` into a new folder (D7); New and New style drawing in the open folder | M4, S4 | Unit: `uploadLibrary` files every group into the new folder; `drawingNameOf`. E2E: a `.lib` makes one folder holding its style drawings; a drawing (the suite's DXF) uploaded inside a folder opens and is filed there |
| M6 | The rest of the suite: the 8 E2E classes (F7); the route snapshot and CSRF surface if an endpoint is added; the translation golden (`SPARK_UPDATE_GOLDEN`) in the same commit as `translations.json` | M5 | — |
| M7 | Docs: pointers in `mercator_PRD.md` §5.26 and the styles PRD's D48, this file's log; the one build and test run; the pull request ready | all | — |

## 9. Out of scope

- **Sharing a folder** with other users: Stage 4 (D26 of the main PRD). D6 only gives shared drawings a place.
- **Folders in other apps.** M3's hook is generic, while the folders stay Mercator's.
- **Tags, colours or icons per folder**, and search across folders beyond ng-bootstrap#479 item 17.
- **Copying drawings** (D11).
- **The datatable's tree mode** (Q1). Its gaps (F12) stay unfiled unless another use needs them.

## 10. Risks

- **Another repository goes first.** This waits on ng-bootstrap#479 and its release. Mitigation:
  - S2–S5 can run on 22.36.0;
  - Q6 lets dragging follow later.
- **The page changes under 8 E2E classes** (F7). Q4 (a) keeps their `RunActionAsync(page, "UploadDrawing")` path working.
- **Two panes on a phone.** The file manager has no narrow layout yet (ng-bootstrap#479 item 8); S1 looks at all three
  devices.
- **Deleting a folder deletes drawings** (Q3 (b)). The confirmation must name the counts, and the deletion takes each
  drawing's content with it.
- **A `.lib` that fails half-way** leaves the groups made before the failure (F4). With D7 they stay together in their
  new folder, which is easy to find and delete.
- **The quota is more visible:** a 19-group library takes 19 of 100 drawings (5 in Development). Nothing changes there,
  but folders make libraries easier to keep around.

## 11. Log

- 2026-12-10:
  - The owner's ask (§1).
  - Three read-only investigators: the datatable's tree mode, then the file manager on the owner's word; Spark's query
    page; Mercator's list and upload.
  - Checked by hand in the installed packages, in the local ng-bootstrap checkout, and in Mercator's and ng-spark's
    source (§2).
  - The owner chose the file manager and will fix it first. Its gaps were filed as ng-bootstrap#479: 5 defects,
    13 additions.
  - Issue #819 and this file, on `feat/819-mercator-drawing-folders`.
  - Reviewed ng-bootstrap PR #480, which implements all 18 items of #479. Rename and New folder refused any
    sibling's name, which broke D3. The owner chose a `namesClash` input (option (b)) over unique drawing names. It
    came in commit 2a300ce03, and D3 now names the binding. Also from the review:
    - The Upload picker and OS drops always take several files, with no input to limit them. If the component's own
      Upload is used, Q5 is in effect "yes".
    - The server render's time zone is already sent by `withSparkTimezone()`, as `X-Spark-Timezone` and the
      `spark-timezone` cookie.
  - M0's version raise: ng-bootstrap `^22.37.0` (`ui-core` 1.12.0 comes with it). The exact `ng-animations` pin moved
    from 22.1.1 to 22.1.2, because 22.37.0 requires `^22.1.2`; #555 moved it alongside ng-bootstrap the same way.
  - S3 and S5 read in the code (§7): D8's parameter is Spark's parent scope, the move is one Mercator endpoint, and Q6
    is settled.
  - S2 read in the code (§7): Q4 (a) holds. A `SPARK_QUERY_VIEWS` view replaces the grid's body (the selection bar
    and the datatable) and keeps the grid's state. It writes the grid's two-way selection, takes Spark's fetch for its
    rows, and gets a reload token. `ownsSearch` and `ownsParentScope` hide the page's search box and "Filtered by"
    bar.
  - S1 and S4 on the bench `lab/folders` (§7):
    - D4's "load at once" holds: 43–64 ms to the first render at the three E2E sizes.
    - Every operation and D6's read-only folder behave as specified.
    - Four component gaps were filed as ng-bootstrap#481: focus after opening a folder, a double breadcrumb
      separator, refused names shown only to screen readers, and the tree's width.
    - S4 counted the clicks and dialogs of flows A, B and C over the three cases, using the owner's real
      `PYTHAGOR.LIB` for case 2.
  - The ng-bootstrap session's reading of #481 corrected four of its points and added Rename in the icons view (§7,
    S1). The two that could be seen on the bench were checked there.
  - ng-bootstrap's PRD asked whether a narrow list should drop columns by priority. Neither #479 nor #481 asked for
    that. The owner's answer: no, a narrow list scrolls sideways, as it already does (D9).
  - ng-bootstrap PR #482 fixed #481. I reviewed it in its thread and queued it on the owner's standing order. It
    released as ng-bootstrap 22.38.0 with ui-core 1.13.0, and both are raised here. The bench now uses `treeSize`,
    the prompt's `error` and a command's `context`.
  - The owner checked #481's fixes on the bench by hand, then answered Q2–Q5 (§5): A, (b), (a), (a). M1 starts.
  - M1, by TDD. `FolderTests` has 7 store-neutral tests. Before the rules existed, all 7 failed on their own assertions,
    not on setup. With the rules, they pass, and so do the two `DrawingActions` tests whose containers now register
    `FolderService`. What M1 settled is recorded under D2, D3 and D5. The model comes from the synchronize, which
    keeps three hand-editable fields set here:
    - `Folder.Name` is required;
    - `Folder.ParentId` and `Drawing.FolderId` are `showedOn: None`, because the file manager shows the place, not a
      column.

    The Folder rights mirror Drawing's:
    - signed-in users get QueryReadEdit, New and Delete;
    - the Administrator group gets QueryReadEdit and Delete.

    The row filter narrows both to the owner's folders.
  - M2, by TDD. Before the operations existed, the 8 new tests all failed on their own assertions. Writing them showed
    that a bulk delete would run out of requests: Spark runs every selected row's before-delete hook in one session
    before one commit. A ninth test, which deletes 21 folders, failed on the session's 30-request cap. With the library
    read once per request it passes (D12).
    - The move endpoint adds a line to Mercator's route snapshot.
    - Mercator has no CSRF surface test (only CodeCoverage has one) and no translation golden.
  - M3, by TDD, in ng-spark. With the token and stubs in place, the 8 view tests that need a drawn view failed: no view
    was drawn. The 3 that keep the datatable passed, as they should. With the view drawn, the grid's and the query
    page's spec files pass, 145 of 145, and the specs' type-check (`tsconfig.spec.json`, CI's gate) is clean. Two
    choices went beyond S2's contract and are recorded as D13: a new parent under the view keeps the grid, and New
    forwards the parent only under such a view.
  - M4, by TDD, in three parts.
    - **The server:** `My_Folders` and the folder quota on the folder list. Both new tests failed on their assertions
      against a stub, then passed with the 17 other `FolderTests`. The model's verify then pointed at `Folder.json`'s
      hash, and the synchronize kept the hand-set `showedOn` and the new query.
    - **ng-spark:** the view's context gained `columns`, `cellValue` and `showError`. A preset filter that names no
      attribute no longer refetches (D14). The 2 new tests failed first; the grid's and the query page's spec files then
      pass, 147 of 147, and the library build is clean.
    - **Mercator's view** (`library/`): the spec mounts it over a stubbed grid and Spark. Its 17 tests failed against a
      stub component, on their assertions, and pass with the view. An 18th test came while wiring the template: the
      file manager empties its selection without telling when its folder is set from outside, so the view now empties
      its own too. That test failed first as well.
    - **The view is deferred.** Registered directly, the file manager and its dialogs were in every page's first
      bundle, the editor's included: 1.56 MB, 333 kB transferred, against 1.41 MB and 301 kB on 2026-12-08. A host
      component registers instead and defers the view (`@defer (on immediate)`): 1.42 MB and 306 kB, and the view is a
      chunk of 113 kB (29 kB) that only My drawings loads. Both builds pass; the 1 MB budget was exceeded before #819.
    - **Checked in the browser** (dev host, a new account):
      - New folder, a folder inside it, cut and paste of a style drawing into it, and its URL with `?lang` kept;
      - the toolbar's Edit on for a selected drawing and off for a folder;
      - delete asking "This also deletes what is inside: 1 folder and 1 drawing." and leaving nothing on the server;
      - the texts in Dutch.

      One defect came up: the prompt opened with focus on the modal's close button, because its focus trap takes the
      first focusable element. The view now focuses its field, name selected, once per opening. A 19th test failed
      first on that, then passed with the 18 others; the browser then showed the field focused with "New folder"
      selected.
    - **Not this pull request's:** CI's model and security verify loops leave Mercator out, and Mercator's model fails
      the verify on `MercatorShape`'s refresh triggers, which nothing implements. Filed as #821.
    - The E2E test (`MercatorLibraryTests`) makes a folder, renames it, and cuts a drawing into it. It compiles, and
      runs in CI: no local sweep.
  - M5, by TDD, in three parts.
    - **The server:** the create takes a `folderId`, New files the drawing in the open folder, and New style drawing
      reads it from `QueryParent` (D16, D17). Their 3 new `FolderTests` failed on their assertions, with `FolderId`
      null. They pass, and so do `DrawingServiceTests` and `StarterStyleDrawingTests`: 83 of 83.
      - The quota tests now expect `New` and `NewStyleDrawing` withheld, not `UploadDrawing`. They failed first.
      - The `UploadDrawing` action, its right and its posture line are gone, written by the synchronize and
        `--spark-synchronize-security`.
      - A trap on the way: a query in a store-neutral test must wait for the store first. The first test passed only by
        timing; `DrawingsOfAsync` now waits.
    - **ng-spark:** the view's context gained `offersCreate`, the grid's own New. The new test failed against a stub
      that answered the right alone; the grid's and the query list's spec files pass, 148 of 148.
    - **Mercator's view:**
      - The client method became `DrawingUploadService`. It files each drawing in the target and makes a library's
        folder through a callback from the view. Its 6 tests failed on the folder, 3 of them, then passed.
      - The view's 9 new tests failed first: Upload offered or not, files one at a time, what opens afterwards, a
        library's folder, a failure, Cancel, the phase text, the storage line. So did the 2 starter tests, once the stub
        answered `GET /api/mercator/drawings`. All 28 pass.
      - One defect came up in the view's own code: `PendingTasks.run` answers `void`, so awaiting it did not wait for
        the reload, and a single upload found no row to open. The view awaits the load itself.
      - The unused `app.uploadTitle` text is gone.
    - The app's build passes: the initial bundle is 1.42 MB (305 kB transferred), as after M4. The upload code is in the
      view's deferred chunk.
  - M6, the E2E suite.
    - The 12 uploads in 8 classes went through the `UploadDrawing` action's task dialog. They now use the file manager's
      Upload (`UploadAsync`, in `MercatorBrowserTest`): its button opens the browser's file chooser.
    - The cancel test presses Cancel in the file's row of the upload panel. The drawing goes once the import has
      stopped, so the test waits for the store to lose it.
    - Two new tests in `MercatorLibraryTests`:
      - a drawing uploaded inside a new folder opens, and is stored in that folder;
      - `PYTHAGOR.LIB` uploaded at Home makes one folder, `PYTHAGOR`, which opens holding the 19 style drawings
        (21 since #802: two groups hold one item each, which the reader did not read then).
    - The owner's `PYTHAGOR.LIB` (1.18 MB, 19 groups) is in `tests/MintPlayer.Spark.E2E.Tests/Mercator/Fixtures`, on
      the owner's word (2026-12-10: "You can include the pythagoras .lib file we've used always for the e2e tests").
      It was read from its own folder until now (S4).
    - No endpoint was added, so the route snapshot stays. The E2E suite runs in CI, not locally.
    - On the owner's word (2026-12-10), the build and the tests ran once after all the code and tests were written,
      not after each step.
  - M7: the main PRD's §5.26 and the styles PRD's D48 point here.
