using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Moderation;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Entities;

/// <summary>
/// An instrument somebody would like to have in Mintbeats (docs/mintbeats_PRD.md D62). Everybody who is signed in sees the
/// requests and votes for them; the moderators decide, and an instrument that is added is added once, for everybody.
/// </summary>
/// <remarks><see cref="AuthorId"/> and <see cref="PostedAt"/> are Moderation's.</remarks>
public partial class InstrumentRequest : IModeratable
{
    public string? Id { get; set; }

    /// <summary>The instrument or the set of sounds.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary>What it is for, or how it should sound.</summary>
    public string? Description { get; set; }

    /// <summary>Where such a sound can be found, for whoever decides. Never fetched by the server (D28).</summary>
    public string? Link { get; set; }

    /// <summary>The vote control's place on the page. The votes themselves are counted in <see cref="Tally"/>.</summary>
    public int Votes { get; set; }

    [LookupReference(typeof(InstrumentRequestStatus))]
    public EInstrumentRequestStatus Status { get; set; }

    /// <summary>What the moderators say about it, such as why it was refused.</summary>
    public string? Answer { get; set; }

    public string? AuthorId { get; set; }

    public DateTimeOffset? PostedAt { get; set; }

    [IgnoreProperty]
    public Id<ModerationTally>? Tally { get; set; }
}
