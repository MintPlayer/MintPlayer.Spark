using Microsoft.AspNetCore.Http;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Notifications.Actions;
using MintPlayer.Spark.Notifications.Endpoints;
using MintPlayer.Spark.Notifications.Models;

namespace MintPlayer.Spark.Notifications.Services;

/// <summary>
/// The caller's own notifications, devices and channel choices, and nobody else's (<c>docs/notification_bell_PRD.md</c> R4), on
/// every read path, the live socket included (X4). Anyone else's is the missing-row 404 (#453).
/// </summary>
internal sealed partial class NotificationAccessRules : SparkAccessRules
{
    [Inject] private readonly ISparkCurrentPrincipal? principal;
    [Inject] private readonly IHttpContextAccessor? httpContextAccessor;

    /// <param name="UserId">Who a notification can belong to: the caller's account.</param>
    /// <param name="VisitorId">Or their visitor id, or both: a visitor who signed in while a job was still running.</param>
    /// <param name="AccountId">The signed-in user, who alone has devices and choices.</param>
    internal sealed record Caller(string? UserId, string? VisitorId, string? AccountId);

    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.Scope<NotificationAccessRules, Caller>((self, _) => ValueTask.FromResult(self.WhoAsks()));

        rules.For<Notification>().Using<Caller>(NotificationRules.OwnNotifications)
            .Read((row, me) => row.UserId == me.UserId || row.VisitorId == me.VisitorId)
            .WriteAsRead();

        rules.For<PushSubscription>().Using<Caller>(NotificationRules.OwnDevices)
            .Read((row, me) => row.UserId == me.AccountId)
            .WriteAsRead();

        rules.For<NotificationPreference>().Using<Caller>(NotificationRules.OwnPreferences)
            .Read((row, me) => row.UserId == me.AccountId)
            .WriteAsRead();
    }

    private Caller? WhoAsks()
    {
        if (principal is null || httpContextAccessor is null)
            return null;
        var owner = NotificationOwner.Of(principal);
        return new(owner.UserId, owner.VisitorId, NotificationCaller.Id(httpContextAccessor));
    }
}

/// <summary>The names of the package's access rules, for <see cref="ReplacesAccessRuleAttribute"/>.</summary>
public static class NotificationRules
{
    public const string OwnNotifications = "Own notifications";

    public const string OwnDevices = "Own devices";

    public const string OwnPreferences = "Own notification preferences";
}
