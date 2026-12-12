using MintPlayer.Spark;
using Readings.Entities;
using Readings.Replicated;

namespace Readings;

/// <summary>
/// The readings this app owns, and its copy of the SQL demo's authors (#756 D11). Nothing here names PostgreSQL or
/// replication: the store is chosen in <c>Program.cs</c>, and the copy is a table like any other.
/// </summary>
public partial class ReadingsContext : SparkContext
{
    public IQueryable<Author> Authors => Session.Query<Author>();
    public IQueryable<Reading> Readings => Session.Query<Reading>();
}
