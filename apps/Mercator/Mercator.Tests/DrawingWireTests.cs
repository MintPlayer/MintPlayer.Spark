using System.Text;
using System.Text.Json;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// The exact JSON of the leases and the news of a drawing. Tabs that are open meet a new server at a deploy, so a member that is renamed, moved or
/// added breaks them; these strings were written from the code before it moved to the shared library.
/// </summary>
public sealed class DrawingWireTests
{
    private sealed class Lines : MintPlayer.Spark.Abstractions.Live.ISparkLiveChannelWriter
    {
        private readonly List<string> told = [];
        public IReadOnlyList<string> Told => told;
        public void Write(ReadOnlyMemory<byte> json) => told.Add(Encoding.UTF8.GetString(json.Span));
        public void End() { }
    }

    private static string Json<T>(T value) => JsonSerializer.Serialize(value, JsonSerializerOptions.Web);

    [Fact]
    public void A_lease_answers_with_these_members()
    {
        var leases = new DrawingLeases(new TestClock());

        Json(leases.Take("d", "tab-a", ["s"], next: 256, seed: 256))
            .Should().Be("""{"held":["s"],"elsewhere":[],"expires":"2026-12-03T10:02:00+00:00","handles":{"from":256,"end":null},"gained":["s"]}""");
        Json(leases.Take("d", "tab-b", ["s"]))
            .Should().Be("""{"held":[],"elsewhere":[{"part":"s","expires":"2026-12-03T10:02:00+00:00"}],"expires":"2026-12-03T10:02:00+00:00","handles":{"from":4194560,"end":null},"gained":[]}""");
    }

    [Fact]
    public void The_news_of_a_drawing_is_these_lines()
    {
        var channels = new DrawingChannels(new TestClock());
        var tab = new Lines();
        using var following = channels.Follow("d", new StoredDrawing(1, "EPSG:31370"), tab);

        channels.Publish("d", 2, "tab-a", """[{"op":"delete","handle":"1F"}]""", """[{"cell":"pack:0"}]""", 7);
        channels.Publish("d", 3, origin: null, "[]", entities: false);
        channels.PublishLease("d", "request", "tab-b", ["s", "b1"], purpose: "edit");
        channels.PublishLease("d", "released", "tab-a", ["s"], recipient: "tab-b");
        channels.PublishLease("d", "taken", new string('x', 65), ["s"]);
        channels.PublishRaster("d", "1F:12", 3, "image/png");
        channels.SavesAfter("d", 1, 3)!.Select(save => Encoding.UTF8.GetString(save)).Should().Equal(
            """{"version":2,"origin":"tab-a","ops":[{"op":"delete","handle":"1F"}],"cells":[{"cell":"pack:0"}],"entityCount":7}""",
            """{"version":3,"origin":null,"ops":[],"cells":[],"entityCount":null}""");

        // Other content is not a save: a tab that is behind it opens the drawing again.
        channels.PublishRestored("d", 4, "EPSG:3812");
        (channels.SavesAfter("d", 1, 4) is null).Should().BeTrue();

        tab.Told.Should().Equal(
            """{"type":"state","version":1,"crs":"EPSG:31370"}""",
            """{"type":"saved","version":2,"origin":"tab-a","entities":true}""",
            """{"type":"saved","version":3,"origin":null,"entities":false}""",
            """{"type":"lease","lease":"request","origin":"tab-b","parts":["s","b1"],"for":"edit","recipient":null}""",
            """{"type":"lease","lease":"released","origin":"tab-a","parts":["s"],"for":null,"recipient":"tab-b"}""",
            """{"type":"lease","lease":"taken","origin":null,"parts":["s"],"for":null,"recipient":null}""",
            """{"type":"raster","name":"1F:12","version":3,"imageType":"image/png"}""",
            """{"type":"restored","version":4}""");

        // A tab that comes later hears how the drawing stands, and what is still asked for.
        var late = new Lines();
        using var second = channels.Follow("d", new StoredDrawing(1, "EPSG:31370"), late);
        late.Told.Should().Equal(
            """{"type":"state","version":4,"crs":"EPSG:3812"}""",
            """{"type":"lease","lease":"request","origin":"tab-b","parts":["s","b1"],"for":"edit","recipient":null}""");
    }
}
