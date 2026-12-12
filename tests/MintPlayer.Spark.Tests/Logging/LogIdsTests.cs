using MintPlayer.Spark.Logging;

namespace MintPlayer.Spark.Tests.Logging;

/// <summary>
/// <see cref="LogIds.ForKey"/>: a log document's id from a feature's key (#660). No store: the rule alone. It lived beside
/// <see cref="LogScopeTests"/> until #777 M4 rewrote that file and dropped it; restored as it was.
/// </summary>
public class LogIdsTests
{
    [Theory]
    [InlineData("commands/github/123/456")]
    [InlineData("merge-queue/MergeQueueEntries/1-A")]
    [InlineData("a/b")]
    [InlineData("runs/v1.2:3")]
    public void A_feature_prefix_and_an_id_is_a_key(string key)
        => LogIds.ForKey(key).Value.Should().Be("logs/" + key.ToLowerInvariant(), "every id is lower case (#536 D7)");

    [Theory]
    [InlineData("")]
    [InlineData("no-prefix")]
    [InlineData("/leading")]
    [InlineData("trailing/")]
    [InlineData("double//slash")]
    [InlineData("a/../b")]
    [InlineData("a/./b")]
    [InlineData("a/b c")]
    [InlineData("a/b'c")]
    [InlineData("a/b\nc")]
    public void Anything_else_is_refused(string key)
        => ((Action)(() => LogIds.ForKey(key))).Should().Throw<ArgumentException>();

    [Fact]
    public void A_key_is_at_most_200_characters()
    {
        LogIds.ForKey("a/" + new string('b', 198)).IsEmpty.Should().BeFalse();
        ((Action)(() => LogIds.ForKey("a/" + new string('b', 199)))).Should().Throw<ArgumentException>();
    }
}
