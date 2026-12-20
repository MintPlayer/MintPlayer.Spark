using System.Text.Json;
using Mercator.Services;

namespace Mercator.Tests;

/// <summary>The news of a drawing (D4, §5.36, §5.45, docs/spark_live_channels_PRD.md §6.4): what is told, to whom, and which saves are kept.</summary>
public sealed class DrawingChannelsTests
{
    private const string Lambert72 = "EPSG:31370";

    private static Follower Follow(DrawingChannels channels, string key, long version = 1, string crs = Lambert72)
    {
        var follower = new Follower();
        follower.Following = channels.Follow(key, new StoredDrawing(version, crs), follower);
        return follower;
    }

    private static (long Version, string? Crs) State(Follower follower)
    {
        var state = follower.Next();
        state.GetProperty("type").GetString().Should().Be("state");
        return (state.GetProperty("version").GetInt64(), state.GetProperty("crs").GetString());
    }

    private static long[]? Versions(IReadOnlyList<byte[]>? saves)
        => saves?.Select(save => JsonDocument.Parse(save).RootElement.GetProperty("version").GetInt64()).ToArray();

    [Fact]
    public void A_raster_is_published_to_every_tab_on_its_drawing_and_no_other()
    {
        var channels = new DrawingChannels(TimeProvider.System);
        var (first, second, elsewhere) = (Follow(channels, "a"), Follow(channels, "a"), Follow(channels, "b"));
        channels.Count("a").Should().Be(2);
        foreach (var tab in new[] { first, second, elsewhere }) State(tab).Should().Be((1, Lambert72));

        channels.PublishRaster("a", "1F:12:134217728:134217728", 7, "image/png");

        foreach (var tab in new[] { first, second })
        {
            var message = tab.Next();
            message.GetProperty("type").GetString().Should().Be("raster");
            message.GetProperty("name").GetString().Should().Be("1F:12:134217728:134217728");
            message.GetProperty("version").GetInt64().Should().Be(7);
            // A tab that holds no copy takes the raster up with it (§5.45).
            message.GetProperty("imageType").GetString().Should().Be("image/png");
        }
        elsewhere.HasMessage.Should().BeFalse("another drawing's tabs hear nothing of it");

        // A closed tab leaves the channel; a drawing nobody has open publishes to nobody.
        foreach (var tab in new[] { first, second, elsewhere }) tab.Dispose();
        channels.Count("a").Should().Be(0);
        channels.PublishRaster("a", "1F:12:134217728:134217728", 8, "image/webp");
        first.HasMessage.Should().BeFalse();
    }

    [Fact]
    public void A_save_is_told_in_a_line_and_fetched()
    {
        var channels = new DrawingChannels(TimeProvider.System);
        var tab = Follow(channels, "a");
        tab.NextType().Should().Be("state");

        channels.Publish("a", 2, "tab-a", """[{"op":"upsert","handle":"1F","cell":null,"value":{}}]""", """[{"cell":"pack:0"}]""", 7, entities: false);

        var news = tab.Next();
        news.EnumerateObject().Select(member => member.Name).Should().Equal("type", "version", "origin", "entities");
        news.GetProperty("type").GetString().Should().Be("saved");
        news.GetProperty("version").GetInt64().Should().Be(2);
        news.GetProperty("origin").GetString().Should().Be("tab-a");
        news.GetProperty("entities").GetBoolean().Should().BeFalse();
        var save = JsonDocument.Parse(channels.SavesAfter("a", 1, 2)!.Single()).RootElement;
        save.GetProperty("version").GetInt64().Should().Be(2);
        save.GetProperty("origin").GetString().Should().Be("tab-a");
        save.GetProperty("ops")[0].GetProperty("handle").GetString().Should().Be("1F");
        save.GetProperty("cells")[0].GetProperty("cell").GetString().Should().Be("pack:0");
        save.GetProperty("entityCount").GetInt64().Should().Be(7);
    }

    [Fact]
    public void A_tab_hears_of_the_saves_in_the_order_they_were_made_and_fetches_what_it_lacks()
    {
        // docs/mercator_multi_board_PRD.md §8.2: a tab makes its own save anew on the version of the last one.
        var channels = new DrawingChannels(TimeProvider.System);
        var tab = Follow(channels, "a");
        tab.NextType().Should().Be("state");

        for (var version = 2; version <= 200; version++) channels.Publish("a", version, "tab", "[]");

        for (var version = 2; version <= 200; version++) tab.Next().GetProperty("version").GetInt64().Should().Be(version);
        Versions(channels.SavesAfter("a", 197, 200)).Should().Equal(198, 199, 200);
        Versions(channels.SavesAfter("a", 200, 200)).Should().BeEmpty();
    }

    [Fact]
    public void A_tab_that_comes_back_hears_how_the_drawing_stands_also_when_the_store_was_read_before_the_last_save()
    {
        var channels = new DrawingChannels(TimeProvider.System);
        // Nobody followed when they were made.
        for (var version = 5; version <= 8; version++) channels.Publish("a", version, "other", "[]");

        State(Follow(channels, "a", version: 7)).Should().Be((8, Lambert72));
        State(Follow(channels, "a", version: 9)).Should().Be((9, Lambert72), "that one is stored, and is about to be told");
        Versions(channels.SavesAfter("a", 6, 8)).Should().Equal(7, 8);
        channels.SavesAfter("a", 3, 8).Should().BeNull("the fourth is not kept");
        channels.SavesAfter("a", 8, 9).Should().BeNull("the ninth is not told yet");
        channels.SavesAfter("b", 1, 1).Should().BeEmpty();
    }

    [Fact]
    public void A_save_is_kept_two_minutes()
    {
        var clock = new TestClock();
        var channels = new DrawingChannels(clock);
        channels.Publish("a", 2, "other", "[]");
        clock.Now += DrawingChannels.Kept + TimeSpan.FromSeconds(1);
        channels.Publish("a", 3, "other", "[]");

        channels.SavesAfter("a", 1, 3).Should().BeNull();
        Versions(channels.SavesAfter("a", 2, 3)).Should().Equal(3);
        clock.Now += DrawingChannels.Kept;
        channels.SavesAfter("a", 2, 3).Should().BeNull();
    }

    [Fact]
    public void The_last_save_is_kept_however_large_it_is_and_the_ones_before_it_up_to_a_number_of_bytes()
    {
        // docs/spark_live_channels_PRD.md F2: one large paste pushed all of them out, itself among them.
        var channels = new DrawingChannels(TimeProvider.System);
        var large = $"[\"{new string('x', DrawingChannels.MaxKeptBytes)}\"]";
        var half = $"[\"{new string('x', DrawingChannels.MaxKeptBytes / 2)}\"]";

        channels.Publish("a", 2, "other", "[]");
        channels.Publish("a", 3, "other", large);
        Versions(channels.SavesAfter("a", 1, 3)).Should().Equal(2, 3);

        channels.Publish("a", 4, "other", half);
        channels.SavesAfter("a", 2, 4).Should().BeNull("the large one is not the last one any more");
        channels.Publish("a", 5, "other", "[]");
        Versions(channels.SavesAfter("a", 3, 5)).Should().Equal(4, 5);
    }

    [Fact]
    public void A_drawing_with_other_content_is_opened_again_and_not_gone_on_with()
    {
        var channels = new DrawingChannels(TimeProvider.System);
        channels.Publish("a", 2, "other", "[]");
        var tab = Follow(channels, "a", version: 2);
        State(tab).Should().Be((2, Lambert72));

        channels.PublishRestored("a", 3, Lambert72);
        channels.Publish("a", 4, "other", "[]");

        var restored = tab.Next();
        restored.GetProperty("type").GetString().Should().Be("restored");
        restored.GetProperty("version").GetInt64().Should().Be(3);
        channels.SavesAfter("a", 2, 4).Should().BeNull();
        Versions(channels.SavesAfter("a", 3, 4)).Should().Equal(4);
    }

    [Fact]
    public void A_tab_that_was_away_when_the_coordinate_system_changed_hears_of_it()
    {
        // docs/spark_live_channels_PRD.md F3: the version stays the same.
        var channels = new DrawingChannels(TimeProvider.System);
        channels.PublishRestored("a", 1, "EPSG:3812");

        State(Follow(channels, "a")).Should().Be((1, "EPSG:3812"), "the store was read before the change");
        State(Follow(channels, "b", crs: "EPSG:3812")).Should().Be((1, "EPSG:3812"));
    }

    [Fact]
    public void What_a_tab_asks_for_is_told_to_a_holder_who_was_away_until_it_has_it()
    {
        // docs/spark_live_channels_PRD.md F4.
        var clock = new TestClock();
        var channels = new DrawingChannels(clock);
        channels.PublishLease("a", "request", "tab-b", ["s", "b1"], purpose: "edit");
        channels.PublishLease("a", "request", "tab-c", ["b2"], purpose: "command");

        var asked = Asked(channels);
        asked.Should().Equal("tab-b edit s,b1", "tab-c command b2");

        channels.PublishLease("a", "taken", "tab-b", ["s"]);
        Asked(channels).Should().Equal("tab-b edit b1", "tab-c command b2");

        // A command waits seconds for a part, and a user longer.
        clock.Now += TimeSpan.FromSeconds(15);
        Asked(channels).Should().Equal("tab-b edit b1");
        clock.Now += DrawingChannels.Kept;
        Asked(channels).Should().BeEmpty();
    }

    /// <summary>What a tab that comes back is asked for.</summary>
    private static List<string> Asked(DrawingChannels channels)
    {
        using var tab = Follow(channels, "a");
        tab.NextType().Should().Be("state");
        List<string> asked = [];
        while (tab.HasMessage)
        {
            var message = tab.Next();
            message.GetProperty("lease").GetString().Should().Be("request");
            asked.Add($"{message.GetProperty("origin").GetString()} {message.GetProperty("for").GetString()} {string.Join(',', message.GetProperty("parts").EnumerateArray().Select(part => part.GetString()))}");
        }
        return asked;
    }

    [Fact]
    public void A_deleted_drawing_ends_its_channel()
    {
        var channels = new DrawingChannels(TimeProvider.System);
        var (tab, other) = (Follow(channels, "a"), Follow(channels, "b"));

        channels.End("a");

        tab.Ended.Should().BeTrue();
        other.Ended.Should().BeFalse();
        channels.Count("a").Should().Be(0);
        // Its following is disposed after that.
        tab.Dispose();
        channels.Count("b").Should().Be(1);
    }
}
