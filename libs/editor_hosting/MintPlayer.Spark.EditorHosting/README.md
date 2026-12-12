# MintPlayer.Spark.EditorHosting

Server blocks that document editors built on Spark share. Today: **named snapshots with restore**.

The library knows nothing of drawings or icons. The application plugs in three interfaces:

- `IEditorSnapshotContent`: capture the document's current content (a reference and its size in bytes), restore a
  reference, delete a reference.
- `IEditorSnapshotAccess`: who may list, take, rename, restore and delete (the application decides what "owner" and
  "editing lease" mean).
- `IEditorSnapshotQuota` (optional): whether the owner has room for more bytes.

The snapshot documents are kept through Spark's `ISparkSession`, so the library runs on any store Spark runs on; on
RavenDB that is the request's own session, shared with the application's content.

```csharp
builder.Services.AddEditorSnapshots(options =>
{
    options.RoutePrefix = "/api/my-editor/documents";
    options.ConfigureEndpoint = route => route.RequireRateLimiting("my-save-policy");
});
builder.Services.AddScoped<IEditorSnapshotContent, MyContent>();
builder.Services.AddScoped<IEditorSnapshotAccess, MyAccess>();

endpoints.MapEditorSnapshots();
```

Endpoints under `{RoutePrefix}/{key}/snapshots` (default prefix `/spark/editor/documents`): `GET` (list, newest
first), `POST` (take; body `{ name, origin }`), `PUT /{id}` (rename; body `{ name }`), `POST /{id}/restore` (body
`{ origin }`) and `DELETE /{id}`. They are generator endpoint classes, so a body is bound as JSON and one that does not
bind is a 400. Every state-changing call requires the antiforgery header; `ConfigureEndpoint` runs for each endpoint.

A restore first takes an automatic snapshot of the current state (`Before restore`, with the date), so it can be undone.
A document keeps at most `MaxSnapshotsPerDocument` snapshots; a take or a restore beyond it answers 409.
