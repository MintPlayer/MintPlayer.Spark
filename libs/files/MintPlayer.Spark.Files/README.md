# MintPlayer.Spark.Files

File and image attributes for MintPlayer.Spark: `BinaryFile` and `Image`.

```csharp
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.AddFiles();
});

public class Car
{
    public List<SparkImage> Photos { get; set; } = [];     // Image, a list
    public SparkFile? RegistrationDocument { get; set; }   // BinaryFile
}
```

A `BinaryFile` accepts nothing until its model JSON declares what it accepts:

```json
{ "name": "RegistrationDocument", "dataType": "BinaryFile", "fileOptions": { "accept": [".pdf"], "maxBytes": 5000000 } }
```

How it works:

- **Upload first, then save.** The browser asks `/spark/files/prepare` for a slot per file, posts the bytes, and
  commits them (`/spark/files/commit`). The commit sniffs the content, checks the size, runs your
  `IFileUploadHandler`s and scans. The save then carries the upload token, which is single-use and bound to the user,
  the type, the attribute and the object.
- **Fail closed.** Types are recognised by their magic bytes, never by the client's name or MIME type. Markup (HTML,
  SVG, XML) is refused. `*` is refused. An unusual format needs `files.AddSignature(…)`.
- **Stores.** RavenDB attachments are built in, and are the default on RavenDB. The file-system, Azure Blob and S3 stores
  are separate packages. SQL Server and PostgreSQL have no attachments, so there one of them is required: without it the
  app refuses to start.
- **Scanning.** Register an `IFileScanner` (`files.UseClamAV(…)` from `MintPlayer.Spark.Files.ClamAV`, or
  `files.UseScanner<T>()`). Only a file the scanner calls clean can be claimed and served. Infected files are deleted.
  A failed scan (a timeout, a reset, an exception) is never treated as a pass. Scanning runs during the commit by default; set
  `o.ScanMode = SparkFileScanMode.Deferred` to scan in the background, in which case the commit answers `Pending` until the verdict.
  **Outside Development the app refuses to start without a scanner** unless `Spark:Files:AllowUnscannedFiles` is set,
  and then it logs a warning on every start. A model without a file attribute takes no upload, so it needs no scanner:
  an app that only keeps files of its own (SeoTester's report PDFs, #756 M6) starts without one.
- **Images.** Register an `IImageProcessor` (`files.UseSkiaSharpImages()` from `MintPlayer.Spark.Files.Images.SkiaSharp`, or
  `files.UseNetVipsImages()` from `MintPlayer.Spark.Files.Images.NetVips`). Every uploaded image is then decoded and re-encoded:
  the pixel count is checked from the header first (`Spark:Files:MaxImagePixels`, 40 million, or `fileOptions.maxPixels`), the
  EXIF orientation is applied, metadata (GPS) is dropped, only the first frame is kept, and a GIF becomes a PNG. Variants
  (`fileOptions.variants`, default `thumb` 160 and `medium` 800) are stored as WebP beside the image. After changing the variants,
  run the app once with `--spark-regenerate-variants` (add `--force` to remake all of them):

  ```csharp
  var app = builder.Build();
  if (await app.RunSparkCommandIfRequestedAsync(args))
      return;
  ```

  That one line runs every Spark command (`--spark-help` lists them); `AddFiles` registers this one.

  Without a processor, an image is stored as uploaded, with no variants, and startup logs a warning.
- **The client.** Add `withFileAttributes()` from `@mintplayer/ng-spark/files` to `provideSpark(...)`. It renders every
  `BinaryFile` and `Image` attribute: an upload control in the form (progress, "Scanning for malware…", the server's reason
  for a refusal; a list adds, removes and reorders), the name, size and download link on the detail page (an image drawn at
  its nearest larger variant), and the name or a thumbnail in a grid. Without it, the form shows "File attributes are not
  enabled in this app." where the attribute would be.

## Upload sessions

For an upload too large for one request, such as a drawing of thousands of parts, opt in apart from `AddFiles` (which
it does not need):

```csharp
spark.AddUploadSessions(sessions => sessions.AddHandler<DrawingUploadHandler>());
```

- **Your handler stores the parts.** An `ISparkUploadSessionHandler` names its `Kind`, and is called on the open, for each
  part of a batch as it streams, at the end of each batch (`FlushAsync`), on the commit and on the abort. The library keeps
  only the session: its user, kind and target, and the handler's state.
- **Bound to the user.** Another user's session, an unknown one and an idle one all answer 404. Opening a session for the
  same kind and target aborts the user's earlier one, and at most `MaxOpenSessionsPerUser` (8) are open at once.
- **Retries.** A failed batch is sent again whole, so a handler stores each part under its name and counts only what a
  part replaces. A commit's answer is kept, so a retried commit gets the same one. A sweeper aborts idle sessions (`IdleTimeout`, 1 hour) through the handler.
- **The client.** `SparkUploadSessionsService` from `@mintplayer/ng-spark/files` opens a session, sends the parts in
  batches of about 8 MB, three at once, retries a failed or throttled batch, and reports the acknowledged bytes. An
  `AbortSignal` aborts the session on the server. `SparkProgress` and `<spark-progress>` show a long task's phases.

## An entity's own objects, written by the server

Bytes your server produces or receives, which belong to an entity but are not a file attribute: a CI report on its build,
a drawing's records, a PDF it renders. They are not sniffed, scanned or served. Write them with `ISparkEntityFiles`, in
the save that stores the entity, on any store:

```csharp
var buildId = build.Id.Value;
await session.StoreAsync(build, buildId);
await entityFiles.StoreAsync(session, buildId, "s-1a2b-0-coverage.xml", report, "application/xml", ct);
await session.SaveChangesAsync(ct);

await using var bytes = await fileStore.OpenReadAsync(fileStore.EntityKey(buildId, "s-1a2b-0-coverage.xml"), ct);
await foreach (var item in fileStore.ListAsync(fileStore.EntityPrefix(buildId), ct)) { /* item.Key, item.Length */ }
```

- **RavenDB** writes the attachment in the save's batch: it appears when the entity commits, and a failed commit leaves
  nothing. The stream must be seekable and stay open until the commit.
- **Any other store** writes the bytes to a pending object of the entity before the commit, and moves them to their name
  after it (`ISparkSession.AfterSaveChanges`). A save that fails, or loses its concurrency check, leaves the object as
  readers saw it, and the reconcile removes the pending bytes after its grace.
- **Deleting:** `entityFiles.DeleteAsync(session, entityId, fileId, ct)` deletes after the commit, on every store.
  `CopyAsync` copies another entity's object within the save; on RavenDB a copy shares the stored bytes.
- **The reconcile** removes a gone entity's objects after its grace, and keeps an existing entity's own objects.
- A file id is ASCII letters, digits, `_`, `.` and `-`, at most 128, starting with a letter or digit. Don't name one
  as an attribute's file is named (32 lower-case hex digits): the reconcile would take it for a file nothing holds.
- **Keeping them on the documents:** `services.GetDocumentFileStore()` is RavenDB's attachments on RavenDB, whatever
  store `AddFiles` chose for uploads, and that store elsewhere. An app whose uploads go to S3 keeps its own objects with
  its documents this way; `store.EntityFiles()` gives the matching `ISparkEntityFiles`.

The full guide is `docs/guide-file-attributes.md` in the repository; upload sessions are its section 11.
