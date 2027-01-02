using System.Text.RegularExpressions;
using MintPlayer.AI.ReinforcementLearning.Core.Nn;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.AI.ReinforcementLearning.Core.Training;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>One size that a growing network has on its way.</summary>
public readonly record struct SplitSize(int Channels, int Blocks)
{
    /// <summary>Channels that are normalized together in the first level. Growing copies whole groups, so that no norm changes.</summary>
    public const int Group = 8;

    public SplitNetShape Of(SplitNetShape shape) => shape with { Channels = Channels, Blocks = Blocks, Groups = Channels / Group };

    /// <summary>"16x1 24x1 24x2": channels and blocks, neither ever smaller than before.</summary>
    public static SplitSize[] Ladder(string text)
    {
        SplitSize[] sizes = [.. text.Split([' ', ','], StringSplitOptions.RemoveEmptyEntries).Select(size =>
        {
            var parts = size.Split('x');
            return parts.Length == 2 && int.TryParse(parts[0], out int channels) && int.TryParse(parts[1], out int blocks) && channels > 0 && channels % Group == 0 && blocks > 0
                ? new SplitSize(channels, blocks)
                : throw new ArgumentException($"\"{size}\" is not a size such as 24x2, with channels in groups of {Group}.");
        })];
        if (sizes.Length == 0) throw new ArgumentException("A network needs a size to begin with.");
        for (int i = 1; i < sizes.Length; i++)
            if (sizes[i] == sizes[i - 1] || sizes[i].Channels < sizes[i - 1].Channels || sizes[i].Blocks < sizes[i - 1].Blocks) throw new ArgumentException($"{sizes[i]} is not larger than {sizes[i - 1]}.");
        return sizes;
    }

    public override string ToString() => $"{Channels}x{Blocks}";
}

/// <summary>How far a growing network is. It is saved behind its weights.</summary>
/// <param name="GrownAt">The step at which it got its size.</param>
public readonly record struct SplitGrowthState(SplitSize Size, GrowthPlateau.State Plateau, int GrownAt)
{
    public void Write(BinaryWriter writer)
    {
        writer.Write(Size.Channels);
        writer.Write(Size.Blocks);
        writer.Write(Plateau.Best);
        writer.Write(Plateau.EvalsSinceBest);
        writer.Write(GrownAt);
    }

    public static SplitGrowthState Read(BinaryReader reader)
        => new(new(reader.ReadInt32(), reader.ReadInt32()), new(reader.ReadDouble(), reader.ReadInt32()), reader.ReadInt32());
}

/// <summary>What one side of a layer is connected to: the channels of a level, or something that never grows.</summary>
/// <param name="Level">0 is the first level, which has the fewest channels; -1 never grows.</param>
/// <param name="Twice">Two pictures behind each other: the level itself, and what was kept of it on the way down.</param>
internal readonly record struct Side(int Level, bool Twice = false)
{
    public static readonly Side Fixed = new(-1);

    /// <param name="channels">How many there are when they never grow.</param>
    public ChannelMap Map(SplitNetShape small, SplitNetShape large, int channels)
    {
        if (Level < 0) return ChannelMap.Same(channels);
        int before = small.Channels << Level;
        var map = ChannelMap.Widen(before, large.Channels << Level, before / small.Groups);
        return Twice ? ChannelMap.Concat(map, map) : map;
    }
}

/// <summary>A layer that training changes, and what it connects.</summary>
internal sealed record SplitLayer(string Name, IModule Layer, Side In, Side Out);

/// <summary>
/// Makes a larger network of a smaller one, which goes on where that was (Net2Net, Chen et al. 2016). MintPlayer.AI fills each layer; only
/// this network knows which layers belong together.
/// </summary>
internal static partial class SplitGrowth
{
    /// <summary>
    /// Fills <paramref name="large"/> with what <paramref name="small"/> knows. Wider: groups of channels are there several times, and who listens
    /// to them takes a part from each. Deeper: the new blocks add almost nothing.
    /// </summary>
    /// <param name="noise">So much do the copies differ from the first; equal ones would stay equal for ever.</param>
    public static void Grow(SplitNet small, SplitNet large, ulong seed, float noise = 0.05f)
    {
        var random = new Xoshiro256StarStar(seed);
        var known = small.Layers.ToDictionary(l => l.Name, l => l.Layer);
        foreach (var (name, layer, from, to) in large.Layers)
        {
            // The first of several blocks has another name when it is the only one.
            if (!known.TryGetValue(name, out var old) && !known.TryGetValue(FirstBlock().Replace(name, "$1_"), out old))
            {
                if (layer is GroupNorm last && (name.EndsWith("_second_norm") || name.EndsWith("_wide_norm"))) Net2Net.Quiet(last);
                continue;
            }
            switch (old, layer)
            {
                case (ConvLayer a, ConvLayer b):
                    Net2Net.Widen(a, b, Map(from, b.Shape.InC), Map(to, b.Shape.OutC), noise, random);
                    break;
                case (ConvTranspose2DLayer a, ConvTranspose2DLayer b):
                    Net2Net.Widen(a, b, Map(from, b.Shape.InC), Map(to, b.Shape.OutC), noise, random);
                    break;
                case (GroupNorm a, GroupNorm b):
                    Net2Net.Widen(a, b, Map(to, b.Gamma.Length));
                    break;
                default:
                    Net2Net.Copy(old, layer);
                    break;
            }
        }

        ChannelMap Map(Side side, int channels) => side.Map(small.Shape, large.Shape, channels);
    }

    [GeneratedRegex(@"^(in\d+|out\d+|middle_[ab])_0_")]
    private static partial Regex FirstBlock();
}
