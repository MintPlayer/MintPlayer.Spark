using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Actions;
using Readings.Replicated;

namespace Readings.Actions;

/// <summary>
/// security.json lets anonymous visitors read the copied authors, and startup refuses an anonymous grant whose row rule is
/// undecided. They are the SQL demo's public catalogue.
/// </summary>
public partial class AuthorActions : DefaultPersistentObjectActions<Author>, ISparkOwnsRowSecurity
{
    /// <inheritdoc />
    public string RowSecurityRationale =>
        "A copy of the SQL demo's public catalogue of authors: every author is listed beside their readings to every visitor.";
}
