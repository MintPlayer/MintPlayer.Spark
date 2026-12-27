using System.ComponentModel;
using System.Linq.Expressions;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Indexes;

/// <summary>A request for an instrument as the list shows it, with its number of votes, so that the list sorts by it.</summary>
public class VInstrumentRequest
{
    public string? Id { get; set; }

    public string Name { get; set; } = string.Empty;

    public int Votes { get; set; }

    [LookupReference(typeof(InstrumentRequestStatus))]
    public EInstrumentRequestStatus Status { get; set; }

    public DateTimeOffset? PostedAt { get; set; }

    /// <summary>Hidden by the row rules from everybody but the moderators.</summary>
    public string? AuthorId { get; set; }
}

[DefaultIndex]
[Description("Requests for an instrument with their votes")]
public sealed class InstrumentRequests_Overview : SparkView<VInstrumentRequest>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VInstrumentRequest>>> Map => s =>
        from request in s.Set<InstrumentRequest>()
        select new VInstrumentRequest
        {
            Id = s.IdOf(request),
            Name = request.Name,
            Votes = s.Load<ModerationTally>(request.Tally)!.Up,
            Status = request.Status,
            PostedAt = request.PostedAt,
            AuthorId = request.AuthorId,
        };
}
