using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// The editing leases (docs/mercator_PRD.md D4, §5.36; per part: docs/mercator_multi_board_PRD.md §8.2): one tab holds a part of
/// a drawing, renews it every 30 s, and loses it two minutes after its last renewal; any other tab is refused until then or until
/// the holder lets it go.
/// </summary>
public sealed class DrawingLeasesTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 10, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly Clock clock = new();
    private DrawingLeases Leases() => new(clock);

    [Fact]
    public void A_free_lease_goes_to_the_first_tab_and_another_is_refused_until_it_expires()
    {
        var leases = Leases();

        var first = leases.Take("d", "tab-a");
        first.Held.Should().Equal("");
        first.Gained.Should().Equal("");
        first.Expires.Should().Be(clock.Now + DrawingLeases.Duration);

        var second = leases.Take("d", "tab-b");
        second.Held.Should().BeEmpty();
        second.Elsewhere.Should().Equal([new PartElsewhere("", first.Expires)], "the refused tab learns when it may try again");
        leases.HeldByAnother("d", "tab-b").Should().BeTrue();
        leases.HeldByAnother("d", "tab-a").Should().BeFalse();

        // Another drawing's lease is its own.
        leases.Take("e", "tab-b").Held.Should().Equal("");

        clock.Now = first.Expires;
        leases.HeldByAnother("d", "tab-b").Should().BeFalse("an expired lease holds nothing");
        leases.Take("d", "tab-b").Held.Should().Equal("");
        leases.Take("d", "tab-a").Held.Should().BeEmpty();
    }

    [Fact]
    public void The_holder_renews_it_and_releases_it_and_no_one_else_can_release_it()
    {
        var leases = Leases();
        leases.Take("d", "tab-a");

        clock.Now += DrawingLeases.Renewal;
        var renewed = leases.Take("d", "tab-a");
        renewed.Held.Should().Equal("");
        renewed.Gained.Should().BeEmpty("it held it already");
        renewed.Expires.Should().Be(clock.Now + DrawingLeases.Duration);

        leases.Release("d", "tab-b").Should().BeEmpty();
        leases.HeldByAnother("d", "tab-b").Should().BeTrue("only the holder lets it go");

        leases.Release("d", "tab-a").Should().Equal("");
        leases.HeldByAnother("d", "tab-b").Should().BeFalse();
        leases.Take("d", "tab-b").Held.Should().Equal("");
    }

    [Fact]
    public void A_tab_without_a_name_never_holds_it()
    {
        var leases = Leases();

        leases.HeldByAnother("d", null).Should().BeFalse("a free lease refuses no one");
        leases.Take("d", "tab-a");
        leases.HeldByAnother("d", null).Should().BeTrue();
    }

    [Fact]
    public void Each_part_has_its_own_holder_and_the_whole_drawing_excludes_every_part()
    {
        var leases = Leases();

        leases.Take("d", "tab-a", ["s", "b1", "b2"]).Held.Should().Equal("s", "b1", "b2");
        leases.Release("d", "tab-a", ["b2", "b9"]).Should().Equal("b2");

        var second = leases.Take("d", "tab-b", ["s", "b1", "b2"]);
        second.Held.Should().Equal("b2");
        second.Gained.Should().Equal("b2");
        second.Elsewhere.Select(other => other.Part).Should().Equal("s", "b1");

        // A save of one part asks for that part alone.
        leases.HeldByAnother("d", "tab-b", ["b2"]).Should().BeFalse();
        leases.HeldByAnother("d", "tab-b", ["b2", "s"]).Should().BeTrue();
        leases.HeldByAnother("d", "tab-a", ["s", "b1"]).Should().BeFalse();

        // What needs the whole drawing, a snapshot say, is refused while another tab holds any part of it.
        leases.HeldByAnother("d", "tab-a").Should().BeTrue();
        leases.Take("d", "tab-c").Held.Should().BeEmpty();

        leases.Release("d", "tab-a").Should().Equal("s", "b1");
        leases.Release("d", "tab-b");
        leases.Take("d", "tab-c").Held.Should().Equal("");
        leases.Take("d", "tab-a", ["s"]).Held.Should().BeEmpty();
    }

    [Fact]
    public void A_tab_alone_goes_on_from_the_seed_and_one_beside_it_gets_handles_further_on()
    {
        var leases = Leases();

        leases.Take("d", "tab-a", ["s"], next: 1000, seed: 1000).Handles.Should().Be(new HandleRange(1000, null));
        leases.Take("d", "tab-a", ["s"], next: 1500, seed: 1500).Handles.Should().Be(new HandleRange(1500, null));

        // The second tab opened the drawing before the last save of the first.
        var second = leases.Take("d", "tab-b", ["s"], next: 1400, seed: 1400).Handles;
        second.Should().Be(new HandleRange(1500 + DrawingLeases.Room, null));
        // The first hears where its own end.
        leases.Take("d", "tab-a", ["s"], next: 1600, seed: 1600).Handles.Should().Be(new HandleRange(1600, second.From));

        var third = leases.Take("d", "tab-c", ["s"], next: 1600, seed: 1600).Handles;
        third.Should().Be(new HandleRange(second.From + DrawingLeases.Room, null));
        leases.Take("d", "tab-b", ["s"], next: second.From + 5, seed: second.From + 5).Handles.Should().Be(new HandleRange(second.From + 5, third.From));
    }

    [Fact]
    public void A_range_that_is_nearly_used_up_is_followed_by_one_above_every_handle_there_is()
    {
        var leases = Leases();
        leases.Take("d", "tab-a", ["s"], next: 1000, seed: 1000);
        var second = leases.Take("d", "tab-b", ["s"], next: 1000, seed: 1000).Handles;
        var end = leases.Take("d", "tab-a", ["s"], next: 1000, seed: 1000).Handles.End!.Value;
        leases.Release("d", "tab-b");

        // The second tab saved handles of its range before it went; the seed says so.
        var seed = second.From + 70;
        leases.Take("d", "tab-a", ["s"], next: end - 10, end: end, seed: seed).Handles.Should().Be(new HandleRange(seed, null));
    }

    [Fact]
    public void After_a_restart_of_the_server_each_tab_keeps_the_handles_it_had()
    {
        var before = Leases();
        before.Take("d", "tab-a", ["s"], next: 1000, seed: 1000);
        var second = before.Take("d", "tab-b", ["b2"], next: 1000, seed: 1000).Handles;
        var first = before.Take("d", "tab-a", ["s"], next: 1010, seed: 1010).Handles;

        var after = Leases();
        after.Take("d", "tab-b", ["b2"], next: second.From + 3, seed: second.From + 3).Handles.Should().Be(new HandleRange(second.From + 3, null));
        after.Take("d", "tab-a", ["s"], next: first.From, end: first.End, seed: second.From + 3).Handles.Should().Be(first);
        // And a third comes above both.
        after.Take("d", "tab-c", ["b3"], next: 1010, seed: 1010).Handles.From.Should().Be(second.From + 3 + DrawingLeases.Room);
    }
}
