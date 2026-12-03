using Mercator.Services;

namespace Mercator.Tests;

/// <summary>
/// The editing lease (docs/mercator_PRD.md D4, §5.36): one tab per drawing holds it, renews it every 30 s, and loses it
/// two minutes after its last renewal; any other tab is refused until then or until the holder lets it go.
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
        first.Held.Should().BeTrue();
        first.Expires.Should().Be(clock.Now + DrawingLeases.Duration);

        var second = leases.Take("d", "tab-b");
        second.Held.Should().BeFalse();
        second.Expires.Should().Be(first.Expires, "the refused tab learns when it may try again");
        leases.HeldByAnother("d", "tab-b").Should().BeTrue();
        leases.HeldByAnother("d", "tab-a").Should().BeFalse();

        // Another drawing's lease is its own.
        leases.Take("e", "tab-b").Held.Should().BeTrue();

        clock.Now = first.Expires;
        leases.HeldByAnother("d", "tab-b").Should().BeFalse("an expired lease holds nothing");
        leases.Take("d", "tab-b").Held.Should().BeTrue();
        leases.Take("d", "tab-a").Held.Should().BeFalse();
    }

    [Fact]
    public void The_holder_renews_it_and_releases_it_and_no_one_else_can_release_it()
    {
        var leases = Leases();
        leases.Take("d", "tab-a");

        clock.Now += DrawingLeases.Renewal;
        var renewed = leases.Take("d", "tab-a");
        renewed.Held.Should().BeTrue();
        renewed.Expires.Should().Be(clock.Now + DrawingLeases.Duration);

        leases.Release("d", "tab-b");
        leases.HeldByAnother("d", "tab-b").Should().BeTrue("only the holder lets it go");

        leases.Release("d", "tab-a");
        leases.HeldByAnother("d", "tab-b").Should().BeFalse();
        leases.Take("d", "tab-b").Held.Should().BeTrue();
    }

    [Fact]
    public void A_tab_without_a_name_never_holds_it()
    {
        var leases = Leases();

        leases.HeldByAnother("d", null).Should().BeFalse("a free lease refuses no one");
        leases.Take("d", "tab-a");
        leases.HeldByAnother("d", null).Should().BeTrue();
    }
}
