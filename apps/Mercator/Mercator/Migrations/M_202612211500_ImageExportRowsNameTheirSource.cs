using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Migrations;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Queries;

namespace Mercator.Migrations;

/// <summary>
/// An export's row had a <c>Size</c> and a <c>Zone</c>; it has a width, a height and a source with a kind now, because a camera is one too
/// (docs/mercator_3d_views_PRD.md D8). The exports that users made keep working.
/// </summary>
/// <remarks>
/// Only RavenDB ever held the old form. A row that was carried over already is left alone, so it can run again.
/// </remarks>
public partial class M_202612211500_ImageExportRowsNameTheirSource : ISparkMigration
{
    public static long Version => 202612211500;

    public static string? Description => "Image export rows: Size and Zone become Width, Height and Source";

    [Inject] private readonly IDocumentStore? raven;

    public async Task UpAsync(CancellationToken cancellationToken)
    {
        if (raven is null) return;

        var operation = await raven.Operations.SendAsync(
            new PatchByQueryOperation(
                new IndexQuery
                {
                    Query = """
                        from DrawingImageSetups
                        update {
                            for (const one of this.Exports || []) {
                                for (const row of one.Rows || []) {
                                    if (row.Zone === undefined) continue;
                                    row.Width = row.Size;
                                    row.Height = row.Size;
                                    row.Source = { Kind: "zone", Id: row.Zone };
                                    delete row.Size;
                                    delete row.Zone;
                                }
                            }
                        }
                        """,
                },
                new QueryOperationOptions { StaleTimeout = TimeSpan.FromMinutes(5) }),
            token: cancellationToken);

        // Waited for, so that a failure stops the start and it is tried again, not marked as done.
        await operation.WaitForCompletionAsync(TimeSpan.FromMinutes(5));
    }
}
