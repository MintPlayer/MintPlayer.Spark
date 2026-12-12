using MintPlayer.Spark.Abstractions.ClientOperations;

namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// A message for the page a <see cref="PersistentObject"/> or a query result is shown on, added by a hook through
/// <see cref="IDisablable.AddNotification(TranslatedString, NotificationKind)"/> (#735). The default front-end draws
/// it as a <c>&lt;bs-alert&gt;</c> at the top of the create, detail and edit pages and above a query's grid.
/// </summary>
/// <remarks>
/// It is the page's state, said each time the page is answered: why New is gone from a list, what a form expects.
/// An event (something happened) is <see cref="IClientAccessor.Notify(TranslatedString, NotificationKind, System.TimeSpan?)"/>,
/// which the notification bell shows.
/// </remarks>
/// <param name="Message">The text, in every language there is; a single text shows in every language.</param>
/// <param name="Kind">How it reads: Info, Success, Warning or Error.</param>
public sealed record PageNotification(TranslatedString Message, NotificationKind Kind);
