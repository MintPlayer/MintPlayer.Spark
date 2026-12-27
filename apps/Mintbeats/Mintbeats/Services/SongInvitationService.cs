using System.Buffers.Text;
using System.Globalization;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Authorization.Identity;
using MintPlayer.Spark.MailManager;

namespace Mintbeats.Services;

/// <summary>A new membership: the song and the role it gives.</summary>
public sealed record SongAcceptance(string SongId, string Key, ESongRole Role);

/// <summary>
/// Invitations to a song (D10), as the organizations package invites (seo_analyzer_PRD D18): a mailed link with a single-use
/// token of which only the hash is stored; whoever opens it signed in joins. That package's invitations belong to an
/// organization, which a song is not, so the pattern is repeated here on the same building blocks (MailManager, expiry).
/// </summary>
[Register(ServiceLifetime.Scoped)]
public sealed partial class SongInvitationService
{
    /// <summary>The mail in Templates/Mail.</summary>
    public const string MailTemplate = "SongInvitation";

    /// <summary>The SPA page the mailed link opens.</summary>
    public const string AcceptPath = "/invitations";

    private static readonly TimeSpan Lifetime = TimeSpan.FromDays(14);

    [Inject] private readonly ISparkSession session;
    [Inject] private readonly SongAccess access;
    [Inject] private readonly SongOwnerQuotas quotas;
    [Inject] private readonly TimeProvider time;
    [Inject] private readonly IServiceProvider services;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly IConfiguration configuration;
    [Inject] private readonly IHostEnvironment environment;
    [Inject] private readonly ILogger<SongInvitationService> logger;

    /// <summary>
    /// Invites <paramref name="email"/> to the song, by its owner. The answer is the same whether or not the address has an
    /// account (#453). A pending invitation of the same address is replaced.
    /// </summary>
    public async Task<(SongRefusal? Refusal, IResult? Error)> InviteAsync(string key, string? email, string? role, CancellationToken ct)
    {
        var reach = await access.ReachAsync(key, ESongRole.Owner, ct);
        if (reach.Error is { } error)
            return (null, error);
        var song = reach.Song!;
        var ownerId = access.UserId!;

        email = email?.Trim();
        if (email is not { Length: > 0 and <= 254 } || !MailAddress.TryCreate(email, out var address) || address.Address != email)
            return (SongRefusal.Invalid("invalidEmail", "email"), null);
        if (!Enum.TryParse<ESongRole>(role, ignoreCase: true, out var memberRole) || memberRole is not (ESongRole.Viewer or ESongRole.Editor))
            return (SongRefusal.Invalid("invalidRole", "role"), null);

        // The mail goes out on the owner's behalf, so their own address must be confirmed.
        var owner = await session.LoadAsync<SparkUser>(ownerId, ct);
        if (owner is not { EmailConfirmed: true, Email.Length: > 0 })
            return (new SongRefusal(StatusCodes.Status403Forbidden, new("confirmEmailToInvite")), null);

        var wait = TimeSpan.FromSeconds(5);
        var songId = song.Id!;
        var pending = await session.ToListAsync(session.Query<SongInvitation>(wait).Where(i => i.SongId == songId), ct);
        var members = await session.CountAsync(session.Query<SongMember>(wait).Where(m => m.SongId == songId), ct);
        var replaced = pending.Where(i => string.Equals(i.Email, email, StringComparison.OrdinalIgnoreCase)).ToList();
        if (members + pending.Count - replaced.Count >= quotas.Limits.MaxMembers)
            return (SongRefusal.Quota("tooManyMembers", quotas.Limits.MaxMembers), null);
        foreach (var old in replaced)
            session.Delete(old);

        var token = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
        var now = time.GetUtcNow().UtcDateTime;
        var invitation = new SongInvitation
        {
            Id = "songinvitations/" + Guid.NewGuid().ToString("D"),
            SongId = songId,
            OwnerId = ownerId,
            Email = email,
            Role = memberRole,
            InvitedAtUtc = now,
            ExpiresAtUtc = now + Lifetime,
            TokenHash = Hash(token),
        };
        await session.StoreAsync(invitation, invitation.Id, ct);
        await session.SaveChangesAsync(ct);

        await MailAsync(song, invitation, token, access.UserName ?? owner.UserName, ct);
        return (null, null);
    }

    /// <summary>
    /// Joins the signed-in caller to the song of a mailed link. Null for every refusal alike: an unknown or expired
    /// invitation, a wrong token, a song that is gone.
    /// </summary>
    public async Task<SongAcceptance?> AcceptAsync(string? invitationId, string? token, CancellationToken ct)
    {
        if (access.UserId is not { } userId
            || invitationId is not { Length: > 0 and <= 100 } || !invitationId.StartsWith("songinvitations/", StringComparison.OrdinalIgnoreCase)
            || token is not { Length: > 0 and <= 128 })
            return null;

        // A link lets one account in, also when two open it at the same moment: the second save finds the invitation gone.
        session.OptimisticConcurrency = true;
        var invitation = await session.LoadAsync<SongInvitation>(invitationId, ct);
        if (invitation?.TokenHash is not { } stored
            || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(stored), Encoding.ASCII.GetBytes(Hash(token)))
            || invitation.ExpiresAtUtc is { } expires && expires <= time.GetUtcNow().UtcDateTime)
            return null;
        if (await session.LoadAsync<Song>(invitation.SongId, ct) is not { } song)
            return null;

        // The owner who opens their own invitation stays the owner.
        if (song.CreatedBy == userId)
            return new(song.Id!, SongKeys.KeyOf(song.Id!), ESongRole.Owner);

        var id = SongMember.IdOf(userId, song.Id!);
        var member = await session.LoadAsync<SongMember>(id, ct);
        if (member is null)
        {
            var user = await session.LoadAsync<SparkUser>(userId, ct);
            member = new SongMember
            {
                Id = id,
                SongId = song.Id!,
                OwnerId = invitation.OwnerId,
                UserId = userId,
                UserName = user?.UserName ?? access.UserName,
                Role = invitation.Role,
                AddedAtUtc = time.GetUtcNow().UtcDateTime,
            };
            await session.StoreAsync(member, id, ct);
        }
        else if (invitation.Role > member.Role)
        {
            member.Role = invitation.Role;
        }

        session.Delete(invitation);
        try
        {
            await session.SaveChangesAsync(ct);
        }
        catch (SparkStoreConcurrencyException)
        {
            session.Clear();
            return null;
        }
        return new(song.Id!, SongKeys.KeyOf(song.Id!), member.Role);
    }

    private async Task MailAsync(Song song, SongInvitation invitation, string token, string? inviter, CancellationToken ct)
    {
        if (services.GetService<ISparkMailer>() is not { } mailer)
        {
            logger.LogWarning("No MailManager registered: the invitation {InvitationId} was not mailed.", invitation.Id);
            return;
        }

        // Never the request's Host header outside Development: it would let the sender point the invitee anywhere.
        var baseUrl = SparkPublicBaseUrl.Resolve(null, configuration, environment, httpContextAccessor.HttpContext);
        if (baseUrl is null)
        {
            logger.LogWarning("The invitation {InvitationId} was not mailed: set 'Spark:Auth:PublicBaseUrl'.", invitation.Id);
            return;
        }

        var link = $"{baseUrl}{AcceptPath}/{token}?id={Uri.EscapeDataString(invitation.Id!)}";
        await mailer.SendAsync(new SparkMailRequest
        {
            Template = MailTemplate,
            To = invitation.Email,
            Culture = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName,
            Data = new Dictionary<string, object?>
            {
                ["link"] = link,
                ["song"] = song.Title,
                ["inviter"] = inviter,
                ["can_edit"] = invitation.Role == ESongRole.Editor,
                ["valid_for_days"] = (int)Lifetime.TotalDays,
            },
            // The link is a bearer token: kept out of the delivery log in the clear.
            Sensitive = true,
            ExpiresAtUtc = invitation.ExpiresAtUtc - TimeSpan.FromMinutes(10),
        }, ct);
    }

    internal static string Hash(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
