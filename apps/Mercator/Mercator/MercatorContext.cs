using Mercator.Entities;
using MintPlayer.Spark;

namespace Mercator;

/// <summary>
/// The users' drawings. The content (<see cref="DrawingContent"/> and its chunks) stays outside the model: only the
/// editor's API touches it (docs/mercator_PRD.md D13, D14).
/// </summary>
public partial class MercatorContext : SparkContext
{
    public IQueryable<Drawing> Drawings => Session.Query<Drawing>();

    /// <summary>"Didn't open right" reports (§5.28): the administrator's query page only.</summary>
    public IQueryable<ImportReport> ImportReports => Session.Query<ImportReport>();
}
