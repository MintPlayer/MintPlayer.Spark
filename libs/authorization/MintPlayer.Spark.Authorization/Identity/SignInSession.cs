using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using MintPlayer.Spark.Abstractions;

namespace MintPlayer.Spark.Authorization.Identity;

/// <summary>
/// One sign-in on one device (<c>docs/sign_in_sessions_PRD.md</c> D2). The cookie carries the session's id, and it is worth
/// something only while this document exists: signing out deletes it, and every copy of the cookie is then anonymous.
/// </summary>
/// <remarks>
/// <b>Missing means ended</b> (D4), and so does expired: the store's sweep may run a day or more late. The document holds
/// no claims and no token. Its id holds a hash of the session id, so neither a leaked row nor a leaked id signs anybody in.
/// </remarks>
[IdKind(SparkIdKind.Natural)]
public sealed partial class SignInSession : IExpiring
{
    /// <summary><c>signinsessions/{userId}/{sha256(session id)}</c>; see <see cref="SignInSessionIds"/>.</summary>
    public Id<SignInSession> Id { get; set; }

    public string UserId { get; set; } = string.Empty;

    /// <summary>What started the session, as <see cref="SignInMethods"/> writes it: removing that login or passkey ends it (D12).</summary>
    public string? StartedWith { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    /// <summary>
    /// When the document may go. It outlives the cookie, whose ticket has an end date of its own, so that a renewed
    /// cookie doesn't need a write for each renewal.
    /// </summary>
    public DateTime? ExpiresAtUtc { get; set; }
}

/// <summary>The ids of <see cref="SignInSession"/>s. The user comes first, so all of a user's are found without an index (D3).</summary>
internal static class SignInSessionIds
{
    private const string Collection = "signinsessions/";

    /// <summary><c>signinsessions/{userid}/</c>, lower case like every id (#536 D7).</summary>
    public static string Prefix(string userId) => (Collection + userId + "/").ToLowerInvariant();

    public static Id<SignInSession> For(string userId, string sessionId)
        => Id<SignInSession>.FromTrusted(Prefix(userId) + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sessionId))));

    /// <summary>A new session id: 32 random bytes. It exists only inside the encrypted cookie.</summary>
    public static string NewSessionId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
}

/// <summary>
/// How the user signed in, which is known at the sign-in only (D24). The framework's security stamp check builds the principal
/// anew from the account about every 30 minutes, and these claims are carried over to it.
/// </summary>
internal static class SignInFacts
{
    public static IEnumerable<Claim> Of(ClaimsPrincipal? principal)
        => principal is null ? [] : principal.FindAll(c => c.Type is "amr" or ClaimTypes.AuthenticationMethod);

    public static void Carry(ClaimsPrincipal? from, ClaimsPrincipal? to)
    {
        if (to?.Identities.FirstOrDefault() is { } identity)
            identity.AddClaims(Of(from).Where(c => !to.HasClaim(c.Type, c.Value)).ToArray());
    }
}

/// <summary>What started a session (D12), by a hash of its key: the key of a login or a passkey is not repeated in the session.</summary>
internal static class SignInMethods
{
    /// <summary>The <c>AuthenticationProperties</c> item that carries it, from the sign-in to the session and through a refresh.</summary>
    public const string Item = ".spark.started_with";

    public const string Password = "password";

    public static string Passkey(byte[] credentialId) => "passkey/" + Convert.ToHexStringLower(SHA256.HashData(credentialId));

    /// <summary>An external login; without a <paramref name="providerKey"/> when it isn't known which of the provider's logins it was.</summary>
    public static string External(string provider, string? providerKey)
        => ExternalPrefix(provider) + (providerKey is null ? string.Empty : Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(providerKey))));

    /// <summary>Whether a session that was started with <paramref name="startedWith"/> ends with this external login. Unknown which one: it does.</summary>
    public static bool IsExternal(string? startedWith, string provider, string providerKey)
        => startedWith is not null && (startedWith == External(provider, providerKey) || startedWith == ExternalPrefix(provider));

    private static string ExternalPrefix(string provider) => "external/" + Uri.EscapeDataString(provider) + "/";
}
