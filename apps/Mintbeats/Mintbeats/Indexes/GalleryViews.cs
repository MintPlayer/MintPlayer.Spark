using System.ComponentModel;
using System.Linq.Expressions;
using Mintbeats.Entities;
using Mintbeats.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Views;
using MintPlayer.Spark.Moderation.Documents;

namespace Mintbeats.Indexes;

/// <summary>A published song as the gallery lists it, with its author's name and its likes.</summary>
public class VPublication
{
    public string? Id { get; set; }

    public string Title { get; set; } = string.Empty;

    public string? Composer { get; set; }

    public string? Arranger { get; set; }

    [LookupReference(typeof(SongGenre))]
    public ESongGenre Genre { get; set; }

    [LookupReference(typeof(PublishLicence))]
    public EPublishLicence Licence { get; set; }

    public bool AllowRemix { get; set; }

    public int Bars { get; set; }

    public int TrackCount { get; set; }

    public string? AuthorName { get; set; }

    public int Likes { get; set; }

    public DateTimeOffset? PublishedAt { get; set; }

    /// <summary>Null, except for the author and the moderators: the row rules hide a removed song from everybody else.</summary>
    public DateTimeOffset? RemovedAt { get; set; }

    [IgnoreProperty]
    public string? AuthorId { get; set; }

    [IgnoreProperty]
    public string? RemixOfId { get; set; }
}

[DefaultIndex]
[Description("Published songs with their author's name and likes")]
public sealed class Publications_Gallery : SparkView<VPublication>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VPublication>>> Map => s =>
        from publication in s.Set<Publication>()
        select new VPublication
        {
            Id = s.IdOf(publication),
            Title = publication.Title,
            Composer = publication.Composer,
            Arranger = publication.Arranger,
            Genre = publication.Genre,
            Licence = publication.Licence,
            AllowRemix = publication.AllowRemix,
            Bars = publication.Bars,
            TrackCount = publication.TrackCount,
            AuthorName = s.Load<GalleryProfile>(publication.Profile)!.Name,
            Likes = s.Load<ModerationTally>(publication.Tally)!.Up,
            PublishedAt = publication.PublishedAt,
            RemovedAt = publication.RemovedAt,
            AuthorId = publication.AuthorId,
            RemixOfId = publication.RemixOfId,
        };
}

/// <summary>What an account's fixed copies take: its songs' named versions and what it published.</summary>
public sealed class Kept_ByOwner : SparkView<KeptByOwner>
{
    public override Expression<Func<ISparkViewSource, IQueryable<KeptByOwner>>> Map => s =>
        (from version in s.Set<SongVersion>()
         select new KeptByOwner { OwnerId = version.OwnerId, Bytes = version.Bytes })
        .Concat(
         from publication in s.Set<Publication>()
         where publication.AuthorId != null
         select new KeptByOwner { OwnerId = publication.AuthorId!, Bytes = publication.Bytes });

    public override Expression<Func<IEnumerable<KeptByOwner>, IEnumerable<KeptByOwner>>> Reduce => rows =>
        from r in rows
        group r by r.OwnerId into owner
        select new KeptByOwner { OwnerId = owner.Key, Bytes = owner.Sum(x => x.Bytes) };
}

public class KeptByOwner
{
    public string OwnerId { get; set; } = string.Empty;
    public long Bytes { get; set; }
}
