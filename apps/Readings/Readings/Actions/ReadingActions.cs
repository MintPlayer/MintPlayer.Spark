using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Actions;
using Readings.Entities;

namespace Readings.Actions;

/// <summary>
/// security.json lets anonymous visitors read Reading, and startup refuses an anonymous grant whose row rule is undecided.
/// The programme is public on purpose.
/// </summary>
public partial class ReadingActions : DefaultPersistentObjectActions<Reading>, ISparkOwnsRowSecurity
{
    /// <inheritdoc />
    public string RowSecurityRationale =>
        "A public programme of readings: every reading is meant to be listed to every visitor, and a reading has no owner.";
}
