using MintPlayer.AI.ReinforcementLearning.Core.Nn;
using MintPlayer.AI.ReinforcementLearning.Core.Numerics;
using MintPlayer.AI.ReinforcementLearning.Core.Onnx;
using MintPlayer.AI.ReinforcementLearning.Core.Random;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>The sizes of a <see cref="SplitNet"/>.</summary>
/// <param name="Fine">Channels of the whole picture, where every tone is apart.</param>
/// <param name="Channels">Channels of the first level, which has a quarter of the tones. Each level below has twice as many, and half the moments and tones.</param>
/// <param name="Levels">Levels below the first.</param>
/// <param name="Blocks">Blocks of each level, on the way down and again on the way up.</param>
/// <param name="Groups">Groups of channels that are normalized apart in each level. The layers of the whole picture always have <see cref="FineGroups"/>.</param>
/// <param name="Neck">The layers that connect all tones go through this part of them.</param>
/// <param name="Apart">So many of the lowest tones stay apart in the first level, and the higher the others are, the more of them come together. Zero for
/// four together everywhere. A bass plays within twenty of the 2,048 tones.</param>
public sealed record SplitNetShape(int Fine = 8, int Channels = 32, int Levels = 3, int Blocks = 1, int Neck = 8, int Groups = 4, int Frames = SoundSpectrum.Frames, int Bins = SoundSpectrum.Bins, int Apart = 0)
{
    /// <summary>What it reads: the loudness, left and right.</summary>
    public const int Picture = 2;
    /// <summary>What it divides: real left, real right, imaginary left, imaginary right.</summary>
    public const int Mix = 4;
    /// <summary>The first level has one tone for this many of the picture.</summary>
    public const int Together = 4;
    public const int FineGroups = 4;
    /// <summary>In the order in which they come out.</summary>
    public static readonly string[] Parts = ["vocals", "bass", "drums", "other"];

    public int Spots => Frames * Bins;
}

/// <summary>
/// Divides music into <see cref="SplitNetShape.Parts"/>: a U-Net of convolutions, with layers that connect all tones of a moment. For
/// each spot of the picture it gives the share of each part, left and right, and multiplies the mix with it.
/// </summary>
public sealed class SplitNet
{
    private readonly List<SplitLayer> _layers = [];
    private readonly Func<Tensor, Tensor> _fine, _closer, _wider, _last;
    private readonly Func<Tensor, Tensor>[] _in, _down, _up, _join, _out;
    private readonly Func<Tensor, Tensor> _middle;
    private readonly IModule[] _shares;

    public SplitNet(SplitNetShape shape, Xoshiro256StarStar rng)
    {
        Shape = shape;
        int levels = shape.Levels, c = shape.Channels, h = shape.Frames, w = shape.Bins / SplitNetShape.Together;
        if (shape.Bins % (SplitNetShape.Together << levels) != 0 || h % (1 << levels) != 0) throw new ArgumentException($"{h} moments of {shape.Bins} tones cannot be halved {levels} times.");
        _fine = Norm("fine", new Conv2DLayer(new(SplitNetShape.Picture, h, shape.Bins, shape.Fine, 3, 3, PadH: 1, PadW: 1), rng), shape.Fine, Side.Fixed, Side.Fixed);
        if (shape.Apart == 0)
            _closer = Norm("closer", new Conv2DLayer(new(shape.Fine, h, shape.Bins, c, 1, SplitNetShape.Together, StrideW: SplitNetShape.Together), rng), c, Side.Fixed, new(0));
        else
        {
            var closer = Layer("closer", new WidthLinearLayer(shape.Fine, h, shape.Bins, w, rng), Side.Fixed, Side.Fixed);
            var richer = Norm("richer", new Conv2DLayer(new(shape.Fine, h, w, c, 3, 3, PadH: 1, PadW: 1), rng), c, Side.Fixed, new(0));
            ToneScale.Closer(closer, shape.Bins, w, shape.Apart);
            _closer = x => richer(closer.Forward(x));
        }
        (_in, _down, _up, _join, _out) = (Many(), Many(), Many(), Many(), Many());
        for (int i = 0; i < levels; i++)
        {
            _in[i] = Blocks($"in{i}", i, c, h, w);
            _down[i] = Norm($"down{i}", new Conv2DLayer(new(c, h, w, 2 * c, 2, 2, 2, 2), rng), 2 * c, new(i), new(i + 1));
            (c, h, w) = (2 * c, h / 2, w / 2);
        }
        var before = Blocks("middle_a", levels, c, h, w);
        var after = Blocks("middle_b", levels, c, h, w);
        _middle = x => after(before(x));
        for (int i = levels - 1; i >= 0; i--)
        {
            _up[i] = Norm($"up{i}", new ConvTranspose2DLayer(new(c, h, w, c / 2, 2, 2, 2, 2), rng), c / 2, new(i + 1), new(i));
            (c, h, w) = (c / 2, 2 * h, 2 * w);
            _join[i] = Norm($"join{i}", new Conv1x1Layer(2 * c, c, h, w, rng), c, new(i, Twice: true), new(i));
            _out[i] = Blocks($"out{i}", i, c, h, w);
        }
        if (shape.Apart == 0)
            _wider = Norm("wider", new ConvTranspose2DLayer(new(c, h, w, shape.Fine, 1, SplitNetShape.Together, StrideW: SplitNetShape.Together), rng), shape.Fine, new(0), Side.Fixed);
        else
        {
            var poorer = Norm("poorer", new Conv1x1Layer(c, shape.Fine, h, w, rng), shape.Fine, new(0), Side.Fixed);
            var wider = Layer("wider", new WidthLinearLayer(shape.Fine, h, w, shape.Bins, rng), Side.Fixed, Side.Fixed);
            ToneScale.Wider(wider, shape.Bins, w, shape.Apart);
            _wider = x => wider.Forward(poorer(x));
        }
        _last = Norm("last", new Conv2DLayer(new(2 * shape.Fine, h, shape.Bins, 2 * shape.Fine, 3, 3, PadH: 1, PadW: 1), rng), 2 * shape.Fine, Side.Fixed, Side.Fixed);
        _shares = [.. SplitNetShape.Parts.Select(part => Layer($"share_{part}", new Conv1x1Layer(2 * shape.Fine, 2, h, shape.Bins, rng), Side.Fixed, Side.Fixed))];

        Func<Tensor, Tensor>[] Many() => new Func<Tensor, Tensor>[levels];

        Func<Tensor, Tensor> Blocks(string name, int level, int channels, int height, int width)
        {
            var blocks = Enumerable.Range(0, shape.Blocks).Select(b => Block(shape.Blocks == 1 ? name : $"{name}_{b}", level, channels, height, width, rng)).ToArray();
            return x => blocks.Aggregate(x, (y, block) => block(y));
        }
    }

    public SplitNetShape Shape { get; }

    internal IReadOnlyList<SplitLayer> Layers => _layers;

    /// <summary>Each part, as large as <paramref name="mix"/>.</summary>
    public Tensor[] Forward(Tensor picture, Tensor mix)
    {
        var fine = _fine(picture);
        var y = _closer(fine);
        var kept = new Tensor[Shape.Levels];
        for (int i = 0; i < Shape.Levels; i++) y = _down[i](kept[i] = _in[i](y));
        y = _middle(y);
        for (int i = Shape.Levels - 1; i >= 0; i--)
        {
            int c = Shape.Channels << i;
            y = _out[i](_join[i](_up[i](y).ConcatChannels(kept[i], c, c, Shape.Frames >> i, Shape.Bins / SplitNetShape.Together >> i)));
        }
        y = _last(_wider(y).ConcatChannels(fine, Shape.Fine, Shape.Fine, Shape.Frames, Shape.Bins));
        return [.. _shares.Select(layer =>
        {
            // Left and right have a share each, for their real and for their imaginary number.
            var share = layer.Forward(y).Sigmoid();
            return share.ConcatChannels(share, 2, 2, Shape.Frames, Shape.Bins).Mul(mix);
        })];
    }

    public IEnumerable<(string Name, Tensor Tensor)> NamedParameters()
        => _layers.SelectMany(l => l.Layer.Parameters().Zip([".weight", ".bias"], (tensor, what) => (l.Name + what, tensor)));

    public IEnumerable<Tensor> Parameters() => NamedParameters().Select(p => p.Tensor);

    /// <summary>
    /// The network and its loss, with a batch of one: how far each part is from the true one, as it is and squared. The first alone lets a part
    /// that is silent in most places, such as the bass, go to nothing; the second asks for what is loud, as decibels do. The inputs are the loudness, the mix, the
    /// true parts, and the weight of each number. Nothing is calculated: the results have sizes and no numbers.
    /// </summary>
    /// <param name="weigh">How much each part counts; empty for all alike.</param>
    public (Tensor Loss, Tensor[] Inputs) Record(IReadOnlyList<float>? weigh = null)
    {
        if (weigh is { Count: > 0 } && weigh.Count != SplitNetShape.Parts.Length) throw new ArgumentException($"There are {SplitNetShape.Parts.Length} parts, and not {weigh.Count}.", nameof(weigh));
        Tensor[] inputs = [Tensor.Zeros(1, SplitNetShape.Picture * Shape.Spots), .. Enumerable.Range(0, SplitNetShape.Parts.Length + 2).Select(_ => Tensor.Zeros(1, SplitNetShape.Mix * Shape.Spots))];
        using var _ = GradMode.ShapesOnly();
        var parts = Forward(inputs[0], inputs[1]);
        return (Tensor.SumLosses([.. parts.SelectMany((part, p) => new[] { (part.L1Loss(inputs[2 + p], inputs[^1]), Counts(p)), (part.SquaredLoss(inputs[2 + p], inputs[^1]), Counts(p)) })]), inputs);

        float Counts(int part) => weigh is { Count: > 0 } ? weigh[part] : 1f;
    }

    /// <summary>The network as it is used: loudness and mix in, and all parts behind each other out. Nothing is calculated.</summary>
    public (Tensor Output, Tensor[] Inputs) RecordUse()
    {
        Tensor[] inputs = [Tensor.Zeros(1, SplitNetShape.Picture * Shape.Spots), Tensor.Zeros(1, SplitNetShape.Mix * Shape.Spots)];
        using var _ = GradMode.ShapesOnly();
        var parts = Forward(inputs[0], inputs[1]);
        var all = parts[0];
        for (int p = 1; p < parts.Length; p++) all = all.ConcatChannels(parts[p], p * SplitNetShape.Mix, SplitNetShape.Mix, Shape.Frames, Shape.Bins);
        return (all, inputs);
    }

    /// <summary>To write the network to an ONNX file and to read it.</summary>
    public OnnxNetwork Onnx()
    {
        var (output, inputs) = RecordUse();
        return new(output, [("loudness", inputs[0], [SplitNetShape.Picture, Shape.Frames, Shape.Bins]), ("mix", inputs[1], [SplitNetShape.Mix, Shape.Frames, Shape.Bins])], NamedParameters());
    }

    /// <summary>Looks around in time and tones, then along all tones of a moment, and adds what it found to what came in.</summary>
    private Func<Tensor, Tensor> Block(string name, int level, int channels, int height, int width, Xoshiro256StarStar rng)
    {
        Side here = new(level);
        var first = Norm($"{name}_first", new Conv2DLayer(new(channels, height, width, channels, 3, 3, PadH: 1, PadW: 1), rng), channels, here, here);
        var second = Norm($"{name}_second", new Conv2DLayer(new(channels, height, width, channels, 3, 3, PadH: 1, PadW: 1), rng), channels, here, here);
        int neck = Math.Max(1, width / Shape.Neck);
        var narrow = Norm($"{name}_narrow", new WidthLinearLayer(channels, height, width, neck, rng), channels, Side.Fixed, Side.Fixed, here);
        var wide = Norm($"{name}_wide", new WidthLinearLayer(channels, height, neck, width, rng), channels, Side.Fixed, Side.Fixed, here);
        return x =>
        {
            var y = x.Add(second(first(x)));
            return y.Add(wide(narrow(y)));
        };
    }

    private T Layer<T>(string name, T layer, Side from, Side to) where T : IModule
    {
        _layers.Add(new(name, layer, from, to));
        return layer;
    }

    /// <param name="channelsOf">What the channels belong to when the layer itself connects something else.</param>
    private Func<Tensor, Tensor> Norm(string name, IModule layer, int channels, Side from, Side to, Side? channelsOf = null)
    {
        Layer(name, layer, from, to);
        var normed = channelsOf ?? to;
        var norm = Layer(name + "_norm", new GroupNorm(Math.Min(normed.Level < 0 ? SplitNetShape.FineGroups : Shape.Groups, channels), channels), normed, normed);
        return x => norm.Forward(layer.Forward(x)).Relu();
    }
}
