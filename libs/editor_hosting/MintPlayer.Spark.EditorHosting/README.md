# MintPlayer.Spark.EditorHosting

Server blocks that document editors built on Spark share. Today: **named snapshots with restore**.

The library knows nothing of drawings or icons. The application plugs in three interfaces:

- `IEditorSnapshotContent`: capture the document's current content (a reference and its size in bytes), restore a
  reference, delete a reference.
- `IEditorSnapshotAccess`: who may list, take, rename, restore and delete (the application decides what "owner" and
  "editing lease" mean).
- `IEditorSnapshotQuota` (optional): whether the owner has room for more bytes.

```csharp
builder.Services.AddEditorSnapshots(options => options.MaxSnapshotsPerDocument = 20);
builder.Services.AddScoped<IEditorSnapshotContent, MyContent>();
builder.Services.AddScoped<IEditorSnapshotAccess, MyAccess>();

endpoints.MapEditorSnapshots("/api/my-editor/documents");
```

Endpoints under `{prefix}/{key}/snapshots`: `GET` (list, newest first), `POST` (take; body `{ name, origin }`),
`PUT /{id}` (rename), `POST /{id}/restore` and `DELETE /{id}`. Every state-changing call requires the antiforgery header.

A restore first takes an automatic snapshot of the current state (`Before restore`, with the date), so it can be undone.
A document keeps at most `MaxSnapshotsPerDocument` snapshots; a take or a restore beyond it answers 409.
