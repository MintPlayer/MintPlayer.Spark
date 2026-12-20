using System.Text.Json;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>The live channel per drawing (D4, §5.36, §5.45): what it sends, and to whom.</summary>
public sealed class DrawingChannelsTests
{
    [Fact]
    public async Task A_raster_is_published_to_every_tab_on_its_drawing_and_no_other()
    {
        var channels = new DrawingChannels();
        var (first, second, elsewhere) = (new LiveSocket(), new LiveSocket(), new LiveSocket());
        var runs = new[]
        {
            channels.RunAsync("a", first, default),
            channels.RunAsync("a", second, default),
            channels.RunAsync("b", elsewhere, default),
        };
        channels.Count("a").Should().Be(2);

        channels.PublishRaster("a", "1F:12:134217728:134217728", 7, "image/png");

        foreach (var socket in new[] { first, second })
        {
            using var message = JsonDocument.Parse(await socket.NextAsync());
            message.RootElement.GetProperty("type").GetString().Should().Be("raster");
            message.RootElement.GetProperty("name").GetString().Should().Be("1F:12:134217728:134217728");
            message.RootElement.GetProperty("version").GetInt64().Should().Be(7);
            // A tab that holds no copy takes the raster up with it (§5.45).
            message.RootElement.GetProperty("imageType").GetString().Should().Be("image/png");
            // No tab is named: the tab that put it ignores the news by the version it holds (§5.45).
            message.RootElement.GetProperty("origin").ValueKind.Should().Be(JsonValueKind.Null);
        }
        elsewhere.HasMessage.Should().BeFalse("another drawing's tabs hear nothing of it");

        // A closed tab leaves the channel; a drawing nobody has open publishes to nobody.
        foreach (var socket in new[] { first, second, elsewhere }) socket.Close();
        await Task.WhenAll(runs);
        channels.Count("a").Should().Be(0);
        channels.PublishRaster("a", "1F:12:134217728:134217728", 8, "image/webp");
        first.HasMessage.Should().BeFalse();
    }

    [Fact]
    public async Task A_tab_gets_the_saves_in_the_order_they_were_made()
    {
        // docs/mercator_multi_board_PRD.md §8.2: a tab makes its own save anew on the version the channel brought it to.
        var channels = new DrawingChannels();
        var tab = new LiveSocket();
        var run = channels.RunAsync("a", tab, default);

        for (var version = 1; version <= 200; version++) channels.Publish("a", version, "tab", "[]");

        for (var version = 1; version <= 200; version++)
        {
            using var message = JsonDocument.Parse(await tab.NextAsync());
            message.RootElement.GetProperty("version").GetInt64().Should().Be(version);
        }
        tab.Close();
        await run;
    }
}
