using MintPlayer.Spark.EditorHosting;

namespace MintPlayer.Spark.Tests.EditorHosting;

/// <summary>The leases between people: two users, their tabs, and what one of them may not do to the other.</summary>
public sealed class EditorLeasesTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 3, 10, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static readonly EditorHolder Ann = new("tab-a", "users/ann");
    private static readonly EditorHolder Bob = new("tab-b", "users/bob");

    private readonly Clock clock = new();

    private EditorLeases<object> Leases(TimeSpan reservation = default)
        => new(clock) { Options = new() { Reservation = reservation } };

    [Fact]
    public void A_tab_name_alone_does_not_make_one_user_another()
    {
        var leases = Leases();
        leases.Take("d", Ann, ["s"]).Held.Should().Equal("s");
        var impostor = new EditorHolder(Ann.Tab, Bob.UserId);

        leases.Take("d", impostor, ["s"]).Held.Should().BeEmpty();
        leases.Release("d", impostor, ["s"]).Should().BeEmpty();
        leases.Release("d", impostor).Should().BeEmpty();
        leases.ClaimForSave("d", impostor, ["s"]).Should().BeNull();
        leases.HeldByAnother("d", impostor, ["s"]).Should().BeTrue();
        leases.HeldByAnother("d", Ann, ["s"]).Should().BeFalse();
        leases.ClaimForSave("d", Ann, ["s"]).Should().BeEmpty("it has it already");
    }

    [Fact]
    public void A_display_name_goes_along_only_when_one_was_given()
    {
        var leases = Leases();
        leases.Take("d", Ann, ["s"], name: "Ann");
        leases.Take("d", Ann, ["t"]);

        var refused = leases.Take("d", Bob, ["s", "t"]);

        refused.Elsewhere.Select(part => part.Name).Should().Equal("Ann", null);
        System.Text.Json.JsonSerializer.Serialize(refused.Elsewhere[1], System.Text.Json.JsonSerializerOptions.Web)
            .Should().Be("""{"part":"t","expires":"2026-12-03T10:02:00+00:00"}""");
    }

    [Fact]
    public void A_part_released_for_somebody_is_kept_for_them_for_a_moment()
    {
        var leases = Leases(TimeSpan.FromSeconds(5));
        var third = new EditorHolder("tab-c", "users/cat");
        leases.Take("d", Ann, ["s"]);
        leases.Take("d", Bob, ["s"]).Held.Should().BeEmpty("Bob asks for it");

        leases.Release("d", Ann, ["s"], recipient: Bob.Tab).Should().Equal("s");

        leases.Take("d", third, ["s"]).Held.Should().BeEmpty();
        leases.Take("d", new EditorHolder(Bob.Tab, third.UserId), ["s"]).Held.Should().BeEmpty("the name alone is not Bob");
        leases.Take("d", Bob, ["s"]).Held.Should().Equal("s");

        leases.Release("d", Bob, ["s"], recipient: Ann.Tab);
        clock.Now += TimeSpan.FromSeconds(6);
        leases.Take("d", third, ["s"]).Held.Should().Equal("s");
    }

    [Fact]
    public void Without_a_reservation_a_released_part_is_free_at_once()
    {
        var leases = Leases();
        leases.Take("d", Ann, ["s"]);
        leases.Take("d", Bob, ["s"]);
        leases.Release("d", Ann, ["s"], recipient: Bob.Tab);

        leases.Take("d", new EditorHolder("tab-c", "users/cat"), ["s"]).Held.Should().Equal("s");
    }

    [Fact]
    public void Force_takes_a_part_from_its_holder()
    {
        var leases = Leases();
        leases.Take("d", Ann, ["s", "t"]);

        var taken = leases.Take("d", Bob, ["s"], force: true);

        taken.Held.Should().Equal("s");
        taken.Gained.Should().Equal("s");
        leases.ClaimForSave("d", Ann, ["s"]).Should().BeNull();
        leases.ClaimForSave("d", Ann, ["t"]).Should().BeEmpty();
    }

    [Fact]
    public void Dropping_a_user_ends_the_leases_of_all_their_tabs()
    {
        var leases = Leases();
        leases.Take("d", Ann, ["s"]);
        leases.Take("d", new EditorHolder("tab-a2", Ann.UserId), ["t"]);
        leases.Take("d", Bob, ["u"]);

        leases.DropUser("d", Ann.UserId!).Should().Equal("s", "t");

        leases.Elsewhere("d", null).Select(part => part.Part).Should().Equal("u");
        leases.Take("d", Bob, ["s", "t"]).Held.Should().Equal("s", "t");
    }
}
