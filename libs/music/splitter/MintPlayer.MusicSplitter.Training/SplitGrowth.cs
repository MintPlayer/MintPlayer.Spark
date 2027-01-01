using System.Text.RegularExpressions;
using MintPlayer.AI.ReinforcementLearning.Core.Numerics;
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

/// <summary>What one side of a weight is connected to: the channels of a level, or something that never grows.</summary>
/// <param name="Level">0 is the first level, which has the fewest channels; -1 never grows.</param>
/// <param name="Each">Numbers for each channel, such as those of a filter.</param>
/// <param name="Twice">Two pictures behind each other: the level itself, and what was kept of it on the way down.</param>
internal readonly record struct Side(int Level, int Each = 1, bool Twice = false)
{
    public static readonly Side Fixed = new(-1);

    /// <summary>For a place in the larger network: the place that it comes from, whether that is there already, and how often it is there now.</summary>
    public (int Place, bool Copy, int Times) From(int place, SplitNetShape small, SplitNetShape large)
    {
        if (Level < 0) return (place, false, 1);
        int before = small.Channels << Level, after = large.Channels << Level, group = before / small.Groups;
        int picture = Twice ? place / after : 0, rest = Twice ? 0 : place % Each, channel = Twice ? place % after : place / Each;
        int here = channel / group, source = here % small.Groups;
        int times = Enumerable.Range(0, large.Groups).Count(g => g % small.Groups == source);
        return ((picture * before + source * group + channel % group) * Each + rest, here >= small.Groups, times);
    }
}

/// <summary>Numbers that training changes, and what they connect.</summary>
/// <param name="In">Null for a bias or a norm, which has one number for each channel that comes out.</param>
/// <param name="OutsFirst">All numbers of one channel that comes out lie together, instead of all of one that goes in.</param>
internal sealed record SplitWeight(string Name, Tensor Tensor, Side? In, Side Out, bool OutsFirst)
{
    public int Outs => In is null ? Tensor.Length : Tensor.Shape[OutsFirst ? 0 : 1];
    public int Ins => Tensor.Length / Outs;
    public int At(int input, int output) => OutsFirst ? output * Ins + input : input * Outs + output;
}

/// <summary>
/// Makes a larger network of a smaller one, which goes on where that was (Net2Net, Chen et al. 2016). MintPlayer.AI does this for networks
/// of one trunk; this one has convolutions, norms, and levels that come back later.
/// </summary>
internal static partial class SplitGrowth
{
    /// <summary>What a new block adds in the beginning. Not zero: a ReLU that gets nothing learns nothing.</summary>
    private const float Little = 0.01f;

    /// <summary>
    /// Fills <paramref name="large"/> with what <paramref name="small"/> knows. Wider: groups of channels are there several times, and who listens
    /// to them takes a part from each. Deeper: the new blocks add almost nothing.
    /// </summary>
    /// <param name="noise">So much do the copies differ from the first; equal ones would stay equal for ever.</param>
    public static void Grow(SplitNet small, SplitNet large, ulong seed, float noise = 0.05f)
    {
        var random = new Xoshiro256StarStar(seed);
        var known = small.Weights.ToDictionary(w => w.Name);
        foreach (var weight in large.Weights)
        {
            // The first of several blocks has another name when it is the only one.
            if (!known.TryGetValue(weight.Name, out var old) && !known.TryGetValue(FirstBlock().Replace(weight.Name, "$1_"), out old))
            {
                if (weight.Name.EndsWith("_second_norm.weight") || weight.Name.EndsWith("_wide_norm.weight")) Array.Fill(weight.Tensor.Data, Little);
                continue;
            }
            var from = Enumerable.Range(0, weight.Ins).Select(i => weight.In?.From(i, small.Shape, large.Shape) ?? (Place: 0, Copy: false, Times: 1)).ToArray();
            for (int o = 0; o < weight.Outs; o++)
            {
                var to = weight.Out.From(o, small.Shape, large.Shape);
                for (int i = 0; i < from.Length; i++)
                {
                    float value = old.Tensor.Data[old.At(from[i].Place, to.Place)] / from[i].Times;
                    if (weight.In is not null && to.Copy) value *= 1 + noise * (float)(2 * random.NextDouble() - 1);
                    weight.Tensor.Data[weight.At(i, o)] = value;
                }
            }
        }
    }

    [GeneratedRegex(@"^(in\d+|out\d+|middle_[ab])_0_")]
    private static partial Regex FirstBlock();
}
