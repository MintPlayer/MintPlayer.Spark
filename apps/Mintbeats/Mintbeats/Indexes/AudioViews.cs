using System.Linq.Expressions;
using Mintbeats.Entities;
using MintPlayer.Spark.Abstractions.Views;

namespace Mintbeats.Indexes;

/// <summary>The recordings of an account, each once: a file in two songs takes its place on the disk once (docs/mintbeats_PRD.md D57).</summary>
public sealed class Audio_ByOwner : SparkView<AudioByOwner>
{
    public override Expression<Func<ISparkViewSource, IQueryable<AudioByOwner>>> Map => s =>
        from audio in s.Set<SongAudio>()
        select new AudioByOwner { OwnerId = audio.OwnerId, Hash = audio.Hash, Bytes = audio.Bytes, Uses = 1 };

    public override Expression<Func<IEnumerable<AudioByOwner>, IEnumerable<AudioByOwner>>> Reduce => rows =>
        from r in rows
        group r by new { r.OwnerId, r.Hash, r.Bytes } into file
        select new AudioByOwner { OwnerId = file.Key.OwnerId, Hash = file.Key.Hash, Bytes = file.Key.Bytes, Uses = file.Sum(x => x.Uses) };
}

public class AudioByOwner
{
    public string OwnerId { get; set; } = string.Empty;
    public string Hash { get; set; } = string.Empty;
    public long Bytes { get; set; }
    public int Uses { get; set; }
}
