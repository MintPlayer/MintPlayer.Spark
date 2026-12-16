using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests.Messaging;

/// <summary>
/// Claim renewal and release, which decide whether a message is being worked on and by whom.
/// Another owner is simulated by writing its id onto the message — the same data another host
/// would leave behind.
/// </summary>
public class MessageClaimsTests : MessagingTestDriver
{
    private const string Us = "this-node/0001";
    private const string Them = "other-node/0002";

    private async Task<string> SeedMessageAsync(string? owner, EMessageStatus status = EMessageStatus.Processing, int attempts = 1)
    {
        var message = new SparkMessage
        {
            QueueName = "claims-tests",
            MessageType = "irrelevant",
            PayloadJson = "{}",
            Status = status,
            OwnerId = owner,
            AttemptCount = attempts,
            ClaimExpiresAtUtc = DateTime.UtcNow.AddSeconds(5),
        };
        await SeedAsync(session => session.StoreAsync(message));
        return message.Id!;
    }

    private async Task<SparkMessage> LoadAsync(string id)
    {
        using var session = OpenSession();
        return await session.LoadAsync<SparkMessage>(id);
    }

    [Fact]
    public async Task Renewing_our_own_claim_extends_it()
    {
        var id = await SeedMessageAsync(Us);
        var before = (await LoadAsync(id)).ClaimExpiresAtUtc;

        (await MessageClaims.TryRenewAsync(Store, id, Us, TimeSpan.FromMinutes(5), CancellationToken.None)).Should().BeTrue();

        (await LoadAsync(id)).ClaimExpiresAtUtc!.Value.Should().BeAfter(before!.Value);
    }

    /// <summary>
    /// A renewal that fails because the processor has just saved the outcome must not be reported as
    /// a lost claim. The router asks this question before it warns "may be handled twice".
    /// </summary>
    [Theory]
    [InlineData(null, EMessageStatus.Completed, false)]
    [InlineData(null, EMessageStatus.Failed, false)]
    [InlineData(null, EMessageStatus.DeadLettered, false)]
    [InlineData(Us, EMessageStatus.Processing, false)]
    [InlineData(null, EMessageStatus.Pending, true)]
    [InlineData(Them, EMessageStatus.Processing, true)]
    public async Task Only_a_requeued_or_foreign_claim_counts_as_reclaimed(string? owner, EMessageStatus status, bool reclaimed)
    {
        var id = await SeedMessageAsync(owner, status);

        (await MessageClaims.WasReclaimedAsync(Store, id, Us, CancellationToken.None)).Should().Be(reclaimed);
    }

    [Theory]
    [InlineData(Them, EMessageStatus.Processing)]
    [InlineData(Us, EMessageStatus.Failed)]
    [InlineData(null, EMessageStatus.Pending)]
    public async Task A_claim_that_is_no_longer_ours_is_not_renewed(string? owner, EMessageStatus status)
    {
        var id = await SeedMessageAsync(owner, status);
        var before = (await LoadAsync(id)).ClaimExpiresAtUtc;

        (await MessageClaims.TryRenewAsync(Store, id, Us, TimeSpan.FromMinutes(5), CancellationToken.None)).Should().BeFalse();

        ((await LoadAsync(id)).ClaimExpiresAtUtc == before).Should().BeTrue("nothing was written");
    }

    [Fact]
    public async Task Renewing_a_deleted_message_reports_the_claim_lost()
        => (await MessageClaims.TryRenewAsync(Store, "SparkMessages/gone", Us, TimeSpan.FromMinutes(5), CancellationToken.None))
            .Should().BeFalse();

    [Fact]
    public async Task Releasing_an_unstarted_claim_requeues_it_without_spending_an_attempt()
    {
        var id = await SeedMessageAsync(Us, attempts: 2);

        await MessageClaims.ReleaseUnstartedAsync(Store, id, Us, CancellationToken.None);

        var message = await LoadAsync(id);
        message.Status.Should().Be(EMessageStatus.Pending);
        message.OwnerId.Should().BeNull();
        message.ClaimExpiresAtUtc.Should().NotHaveValue();
        message.WakeUp.Should().BeTrue("the feeder must see it again");
        message.AttemptCount.Should().Be(1);
    }

    [Fact]
    public async Task Releasing_never_takes_an_attempt_below_zero()
    {
        var id = await SeedMessageAsync(Us, attempts: 0);

        await MessageClaims.ReleaseUnstartedAsync(Store, id, Us, CancellationToken.None);

        (await LoadAsync(id)).AttemptCount.Should().Be(0);
    }

    [Fact]
    public async Task Releasing_someone_elses_claim_or_a_missing_message_changes_nothing()
    {
        var id = await SeedMessageAsync(Them);

        await MessageClaims.ReleaseUnstartedAsync(Store, id, Us, CancellationToken.None);
        await MessageClaims.ReleaseUnstartedAsync(Store, "SparkMessages/gone", Us, CancellationToken.None);

        var message = await LoadAsync(id);
        message.OwnerId.Should().Be(Them);
        message.Status.Should().Be(EMessageStatus.Processing);
    }

    [Fact]
    public async Task Of_two_concurrent_claims_exactly_one_wins()
    {
        var id = await SeedMessageAsync(owner: null, status: EMessageStatus.Pending, attempts: 0);

        using var first = OpenSession();
        using var second = OpenSession();
        first.OptimisticConcurrency = true;
        second.OptimisticConcurrency = true;
        var a = await first.LoadAsync<SparkMessage>(id);
        var b = await second.LoadAsync<SparkMessage>(id);

        var won = await MessageClaims.TryClaimAsync(first, a, Us, TimeSpan.FromMinutes(1), CancellationToken.None);
        var lost = await MessageClaims.TryClaimAsync(second, b, Them, TimeSpan.FromMinutes(1), CancellationToken.None);

        won.Should().BeTrue();
        lost.Should().BeFalse("the second writer read a version the first has already replaced");
        (await LoadAsync(id)).OwnerId.Should().Be(Us);
    }

    [Fact]
    public async Task Deferring_an_unstarted_message_parks_it_unwoken_at_its_slot_in_one_write()
    {
        var id = await SeedMessageAsync(Us, attempts: 2);
        var slot = DateTime.UtcNow.AddMinutes(3);

        using (var session = OpenSession())
        {
            var message = await session.LoadAsync<SparkMessage>(id);
            message.WakeUp = true;
            (await MessageClaims.DeferUnstartedAsync(new MessageSession(Store, session, message, Us), message, slot, CancellationToken.None))
                .Should().BeTrue();
            session.NumberOfRequests.Should().Be(2, "one load, one write");
        }

        var parked = await LoadAsync(id);
        parked.Status.Should().Be(EMessageStatus.Pending);
        parked.OwnerId.Should().BeNull();
        parked.ClaimExpiresAtUtc.Should().NotHaveValue();
        parked.WakeUp.Should().BeFalse("true would redeliver it at once, in a tight loop");
        // PostgreSQL keeps a timestamp to the microsecond, .NET to the tick (#777).
        parked.NextAttemptAtUtc!.Value.Should().BeCloseTo(slot, TimeSpan.FromMilliseconds(1));
        parked.AttemptCount.Should().Be(1, "the pickup that did not start is not an attempt");
        (await MessageClaims.WasReclaimedAsync(Store, id, Us, CancellationToken.None))
            .Should().BeFalse("the owner deferred it itself; that is not a lost claim");
    }

    [Fact]
    public async Task Deferring_loses_to_a_concurrent_reclaim()
    {
        var id = await SeedMessageAsync(Us);

        using var session = OpenSession();
        var message = await session.LoadAsync<SparkMessage>(id);
        using (var sweeper = OpenSession())
        {
            (await sweeper.LoadAsync<SparkMessage>(id)).OwnerId = Them;
            await sweeper.SaveChangesAsync();
        }

        (await MessageClaims.DeferUnstartedAsync(new MessageSession(Store, session, message, Us), message, DateTime.UtcNow.AddMinutes(1), CancellationToken.None))
            .Should().BeFalse();
        (await LoadAsync(id)).OwnerId.Should().Be(Them, "the reclaim wins");
    }

    /// <summary>
    /// #839: the owner's own renewal, written between the load and the deferral, is not a reclaim. Through the bare
    /// session the deferral read it as one, gave up, and left the message at Processing until its claim expired.
    /// </summary>
    [Fact]
    public async Task Deferring_wins_over_the_owners_own_renewal()
    {
        var id = await SeedMessageAsync(Us, attempts: 2);
        var slot = DateTime.UtcNow.AddMinutes(3);

        using var session = OpenSession();
        var message = await session.LoadAsync<SparkMessage>(id);
        (await MessageClaims.TryRenewAsync(Store, id, Us, TimeSpan.FromMinutes(5), CancellationToken.None)).Should().BeTrue();

        (await MessageClaims.DeferUnstartedAsync(new MessageSession(Store, session, message, Us), message, slot, CancellationToken.None))
            .Should().BeTrue("only the owner's renewal wrote the message");
        var parked = await LoadAsync(id);
        parked.Status.Should().Be(EMessageStatus.Pending);
        parked.OwnerId.Should().BeNull();
        parked.NextAttemptAtUtc!.Value.Should().BeCloseTo(slot, TimeSpan.FromMilliseconds(1));
    }
}
