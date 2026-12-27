using System.Net;
using Mintbeats.Tests._Infrastructure;

namespace Mintbeats.Tests;

/// <summary>The instrument folder under /bank (D23): content types and caching.</summary>
[Collection(MintbeatsHostCollection.Name)]
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public class BankTests(MintbeatsHostFixture host)
{
    [Fact]
    public async Task An_instrument_is_served_as_audio_and_kept_for_long()
    {
        using var client = host.Factory.CreateClient();

        using var instrument = await client.GetAsync("/bank/piano.sf3");
        using var index = await client.GetAsync("/bank/index.json");
        using var missing = await client.GetAsync("/bank/nothing.sf3");

        instrument.StatusCode.Should().Be(HttpStatusCode.OK);
        instrument.Content.Headers.ContentType!.MediaType.Should().Be("audio/x-soundfont");
        instrument.Headers.CacheControl!.MaxAge.Should().Be(TimeSpan.FromDays(365));
        index.Headers.CacheControl!.NoCache.Should().BeTrue();
        missing.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }
}
