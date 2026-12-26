using System.Text;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.EditorHosting;

namespace MintPlayer.Spark.Tests.EditorHosting;

/// <summary>The news of a document between two users.</summary>
public sealed class EditorNewsTests
{
    private sealed class Lines : ISparkLiveChannelWriter
    {
        private readonly List<string> told = [];
        public IReadOnlyList<string> Told => told;
        public bool Ended { get; private set; }
        public void Write(ReadOnlyMemory<byte> json) => told.Add(Encoding.UTF8.GetString(json.Span));
        public void End() => Ended = true;
    }

    private readonly EditorNews<string> news = new(TimeProvider.System);

    [Fact]
    public void Ending_a_user_tells_their_tabs_and_no_other()
    {
        var (ann, bob) = (new Lines(), new Lines());
        news.Follow("d", 1, null, ann, "users/ann");
        news.Follow("d", 1, null, bob, "users/bob");
        news.PublishLease("d", "request", "tab-a", ["s"], userId: "users/ann");

        news.End("d", "users/ann");
        news.PublishRestored("d", 2);

        ann.Ended.Should().BeTrue();
        ann.Told[^1].Should().Be("""{"type":"access-lost"}""");
        bob.Ended.Should().BeFalse();
        bob.Told[^1].Should().Be("""{"type":"restored","version":2}""");
        news.Count("d").Should().Be(1);

        var late = new Lines();
        news.Follow("d", 2, null, late, "users/bob");
        late.Told.Should().Equal("""{"type":"state","version":2}""");
    }

    [Fact]
    public void One_users_tab_cannot_drop_what_another_asked_for_under_the_same_name()
    {
        news.PublishLease("d", "request", "tab-a", ["s"], userId: "users/ann", name: "Ann");
        news.PublishLease("d", "taken", "tab-a", ["s"], userId: "users/bob");

        var late = new Lines();
        news.Follow("d", 1, null, late);

        late.Told[^1].Should().Be("""{"type":"lease","lease":"request","origin":"tab-a","parts":["s"],"for":null,"recipient":null,"name":"Ann"}""");
    }
}
