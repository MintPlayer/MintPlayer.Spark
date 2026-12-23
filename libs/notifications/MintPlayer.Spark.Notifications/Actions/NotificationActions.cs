using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Notifications.Endpoints;
using MintPlayer.Spark.Notifications.Models;

namespace MintPlayer.Spark.Notifications.Actions;

/// <summary>The bell and the notifications screen. Whose rows they show is <c>NotificationAccessRules</c>.</summary>
public partial class NotificationActions : DefaultPersistentObjectActions<Notification>
{
    [Inject] private readonly ISparkSession session;

    /// <summary>The list (<c>"live": true</c>): newest first by the query's sort.</summary>
    public IQueryable<Notification> MyNotifications() => session.Query<Notification>();

    /// <summary>The unread ones: the bell's count is this query's <c>totalItems</c>, followed live.</summary>
    public IQueryable<Notification> UnreadNotifications() => session.Query<Notification>().Where(n => n.IsRead != true);
}

/// <summary>A user's devices. Listing and deleting (unsubscribing a lost device) only; the browser subscribes through <c>/spark/notifications/push/subscribe</c>.</summary>
public partial class PushSubscriptionActions : DefaultPersistentObjectActions<PushSubscription>
{
    [Inject] private readonly ISparkSession session;

    public IQueryable<PushSubscription> MyPushSubscriptions() => session.Query<PushSubscription>();
}

/// <summary>A user's channel choices: one row per organization plus an optional default (no organization).</summary>
public partial class NotificationPreferenceActions : DefaultPersistentObjectActions<NotificationPreference>
{
    [Inject] private readonly ISparkSession session;

    public IQueryable<NotificationPreference> MyNotificationPreferences() => session.Query<NotificationPreference>();
}

/// <summary>
/// Who a notification can belong to: the caller's user id, their visitor id, or both (a visitor who signed in while
/// a job was still running for the visitor). Each side counts only when present: a null side never matches the
/// documents whose field is null.
/// </summary>
internal readonly record struct NotificationOwner(string? UserId, string? VisitorId)
{
    public static NotificationOwner Of(ISparkCurrentPrincipal principal)
        => new(principal.Id is { Length: > 0 } id ? id : null, principal.VisitorId is { Length: > 0 } visitor ? visitor : null);

    public bool IsKnown => UserId is not null || VisitorId is not null;

    public bool Owns(Notification notification)
        => (UserId is not null && notification.UserId == UserId) || (VisitorId is not null && notification.VisitorId == VisitorId);
}
