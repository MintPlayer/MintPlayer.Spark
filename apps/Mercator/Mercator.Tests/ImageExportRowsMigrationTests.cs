using Mercator.Entities;
using Mercator.Migrations;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// An export's row that had a size and a zone gets a width, a height and a source (docs/mercator_3d_views_PRD.md D8). RavenDB only: no other
/// store was ever written with the old rows.
/// </summary>
public sealed class ImageExportRowsMigrationTests : RavenSparkTestDriver
{
    private sealed record OldRow(int Size, string Zone, string? ImageFormat);

    private sealed record OldExport(string Id, string Name, string Format, OldRow[] Rows);

    private sealed record OldSetup(string DrawingId, ImageZone[] Zones, OldExport[] Exports);

    [Fact]
    public async Task Old_rows_name_their_source_and_a_second_run_changes_nothing()
    {
        const string old = "DrawingImageSetups/a";
        const string bare = "DrawingImageSetups/b";
        using (var seed = Store.OpenAsyncSession())
        {
            var setup = new OldSetup("Drawings/a", [new ImageZone { Id = "z1", Name = "Logo", Width = 5, Height = 5 }],
                [new OldExport("e1", "app", "ico", [new OldRow(16, "z1", "bmp"), new OldRow(256, "gone", "png")]), new OldExport("e2", "none", "png", [])]);
            await seed.StoreAsync(setup, old);
            seed.Advanced.GetMetadataFor(setup)["@collection"] = "DrawingImageSetups";
            await seed.StoreAsync(new DrawingImageSetup { DrawingId = "Drawings/b" }, bare);
            await seed.SaveChangesAsync();
        }

        for (var run = 1; run <= 2; run++)
        {
            await new M_202612211500_ImageExportRowsNameTheirSource(raven: Store).UpAsync(CancellationToken.None);

            using var session = Store.OpenAsyncSession();
            var setup = await session.LoadAsync<DrawingImageSetup>(old);
            setup.Zones.Should().ContainSingle().Which.Name.Should().Be("Logo");
            setup.Exports.Select(e => e.Name).Should().Equal("app", "none");
            setup.Exports[0].Rows.Select(r => (r.Width, r.Height, r.Source.Kind, r.Source.Id, r.ImageFormat))
                .Should().Equal((16, 16, "zone", "z1", "bmp"), (256, 256, "zone", "gone", "png"));
            (await session.LoadAsync<DrawingImageSetup>(bare)).Exports.Should().BeEmpty();
        }
    }

    [Fact]
    public Task Without_RavenDB_it_does_nothing() => new M_202612211500_ImageExportRowsNameTheirSource(raven: null).UpAsync(CancellationToken.None);
}
