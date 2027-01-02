using Microsoft.Extensions.DependencyInjection;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Authorization.Agents;

namespace MintPlayer.Spark.Authorization.Identity;

/// <summary>
/// What goes with a login or a passkey that is removed from an account (<c>docs/sign_in_sessions_PRD.md</c> D12, D13): the
/// sessions it started, and the user's agents and tokens. Somebody who came in with it may have made one of those.
/// </summary>
internal interface IRemovedSignInMethod
{
    /// <param name="startedWith">Whether a session was started with what was removed, from <see cref="SignInSession.StartedWith"/>.</param>
    Task EndAsync(string userId, Func<string?, bool> startedWith);
}

/// <inheritdoc cref="IRemovedSignInMethod"/>
[Register(typeof(IRemovedSignInMethod), ServiceLifetime.Singleton)]
internal sealed partial class RemovedSignInMethod : IRemovedSignInMethod
{
    [Inject] private readonly SignInSessionStore sessions;
    // Absent without the builder's AddAuthentication: no agents then.
    [Inject] private readonly AgentGrantStore? grants;

    public async Task EndAsync(string userId, Func<string?, bool> startedWith)
    {
        await sessions.EndStartedWithAsync(userId, startedWith);
        if (grants is not null)
            await grants.DisconnectAllAsync(userId);
    }
}
