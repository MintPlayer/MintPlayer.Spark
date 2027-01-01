using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using MintPlayer.AI.ReinforcementLearning.Core.Checkpoints;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.AI.ReinforcementLearning.Core.Training;
using MintPlayer.AI.ReinforcementLearning.Ilgpu;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>Settings of a <see cref="SplitCampaign"/>.</summary>
public sealed record SplitOptions
{
    /// <summary>The folder of <see cref="SplitSongs"/>.</summary>
    public required string Songs { get; init; }
    /// <summary>Where each save also puts the network to use, with the running average of its weights; null for nowhere.</summary>
    public string? OnnxFile { get; init; }
    public ulong Seed { get; init; } = 1;
    public int Batch { get; init; } = 4;
    /// <summary>Training ends here; the learning rate goes down towards it, so a run that continues must keep it.</summary>
    public int Steps { get; init; } = 50_000;
    public float LearningRate { get; init; } = 1e-3f;
    public SplitNetShape Shape { get; init; } = new();
    /// <summary>
    /// The sizes that the network has one after the other, instead of that of <see cref="Shape"/>. It gets the next one when its score no longer
    /// goes up. The learning rate stays the same until the last size, which then trains for <see cref="Steps"/>.
    /// </summary>
    public IReadOnlyList<SplitSize> Sizes { get; init; } = [];
    /// <summary>Steps between two looks at whether it must grow. Not a time: the outcome would depend on how fast the computer is.</summary>
    public int LookEvery { get; init; } = 1000;
    /// <summary>Looks without a better score before it grows, and the decibels that a score must be better to count.</summary>
    public (int Looks, double Decibels) Patience { get; init; } = (3, 0.05);
    /// <summary>Folder with NVIDIA's libraries, such as that of a PyTorch installation; null for our own kernels.</summary>
    public string? Libraries { get; init; }
    public bool HalfPrecision { get; init; }
    /// <summary>Semitones that practice sounds are played higher or lower at most.</summary>
    public double Shift { get; init; }
    /// <summary>How many of the practice examples, from 0 to 1, sound like a poor recording.</summary>
    public double Poor { get; init; }
    /// <summary>How much the mistakes in each of <see cref="SplitNetShape.Parts"/> count; empty for all alike.</summary>
    public IReadOnlyList<float> Weigh { get; init; } = [];
    /// <summary>Windows of each test song that it is measured on.</summary>
    public int TestWindows { get; init; } = 3;
    /// <summary>Threads that make examples; the owner of the computer may be working on it.</summary>
    public int Threads { get; init; } = Math.Max(1, System.Environment.ProcessorCount / 2);
}

/// <summary>
/// Teaches a <see cref="SplitNet"/> to divide music as its teachers did. Its score is that of songs that it never practised with: how
/// many decibels each part is above what is wrong in it.
/// </summary>
public sealed class SplitCampaign : ITrainingCampaign
{
    private const string StateId = "splitnet";
    private const int WarmUp = 500;

    private readonly SplitOptions _options;
    private readonly IlgpuBackend _backend;
    private readonly SplitSongs _songs;
    private readonly SplitExamples _examples;
    private readonly Action<string> _say;
    private DeviceGraphTrainer _trainer;
    private DeviceGraphForward _forward;
    private SplitGrowthState _growth;
    private readonly Stopwatch _training = new(), _waiting = new();
    private SplitBatchQueue? _batches;
    private float[]? _gains;
    private double _loss;
    private int _losses;
    private bool _disposed;

    /// <param name="backend">Disposed together with the campaign.</param>
    /// <param name="say">Is told when the network grows.</param>
    public SplitCampaign(SplitOptions options, IlgpuBackend backend, Action<string>? say = null)
    {
        (_options, _backend, _say) = (options, backend, say ?? (_ => { }));
        _songs = SplitSongs.Load(options.Songs);
        _examples = new(_songs.Practice, options.Shift, options.Poor);
        var shape = options.Sizes.Count > 0 ? options.Sizes[0].Of(options.Shape) : options.Shape;
        _growth = new(new(shape.Channels, shape.Blocks), GrowthPlateau.State.Empty, 0);
        Put(new SplitNet(shape, new Xoshiro256StarStar(options.Seed)));
    }

    /// <summary>Puts a network on the graphics card, in the place of the one that is there.</summary>
    [MemberNotNull(nameof(Network), nameof(_trainer), nameof(_forward))]
    private void Put(SplitNet network)
    {
        // First the old one: both do not fit.
        _forward?.Dispose();
        _trainer?.Dispose();
        Network = network;
        var (loss, inputs) = network.Record(_options.Weigh);
        _trainer = new DeviceGraphTrainer(_backend, loss, inputs, network.Parameters(), [], _options.Batch,
            new(ClipNorm: 1f, AverageDecay: 0.999f, Libraries: _options.Libraries is { } folder ? new(folder) : null, HalfPrecision: _options.HalfPrecision));
        RecordedGraph.Forget(loss);
        var (output, used) = network.RecordUse();
        _forward = _trainer.CreateForward(output, used, 1, average: true);
        RecordedGraph.Forget(output);
    }

    public string Environment => "splitter";
    public SplitNet Network { get; private set; }
    public bool IsComplete => !CanGrow && _trainer.StepCount - _growth.GrownAt >= _options.Steps;
    private bool CanGrow => _options.Sizes.Count > 0 && _growth.Size != _options.Sizes[^1];

    public bool Resume(IModelStore store)
    {
        using var stream = store.TryOpenRead(Environment, StateId);
        if (stream is null) return false;
        using var reader = new BinaryReader(stream);
        var state = NetworkTrainingState.Read(reader);
        // One from before networks grew has only its weights.
        if (stream.Position < stream.Length)
        {
            var growth = SplitGrowthState.Read(reader);
            if (_options.Sizes.Count > 0 && !_options.Sizes.Contains(growth.Size)) throw new InvalidDataException($"The network is {growth.Size}, which is none of the sizes that it is to have.");
            if (growth.Size != _growth.Size) Put(new SplitNet(growth.Size.Of(_options.Shape), new Xoshiro256StarStar(_options.Seed)));
            _growth = growth;
        }
        _trainer.Import(state);
        return true;
    }

    /// <summary>Looks at the score of the test songs, and gives the network its next size when that has not gone up for a while.</summary>
    private void MaybeGrow()
    {
        double score = Score().Average();
        _growth = _growth with { Plateau = GrowthPlateau.Observe(_growth.Plateau, score, _options.Patience.Decibels) };
        _say(string.Create(CultureInfo.InvariantCulture, $"  step {_trainer.StepCount}, {_growth.Size}: {score:F2} dB, {_growth.Plateau.EvalsSinceBest} looks without a better one"));
        if (!GrowthPlateau.Saturated(_growth.Plateau, _options.Patience.Looks)) return;

        var next = _options.Sizes.SkipWhile(size => size != _growth.Size).ElementAt(1);
        var state = _trainer.Export();
        ulong seed = _options.Seed + (ulong)state.Step;
        SplitNet small = Network, large = new(next.Of(_options.Shape), new Xoshiro256StarStar(seed));
        // The average grows as the weights do, with the same copies.
        float[] average = Grown(state.Average), weights = Grown(state.Weights);
        Put(large);
        // What the optimizer knew is about other weights. The learning rate begins low again, until it knows these.
        var empty = _trainer.Export();
        _trainer.Import(empty with { Step = state.Step, Weights = weights, Average = average, AverageUpdates = state.AverageUpdates, LossScale = state.LossScale });
        _growth = new(next, GrowthPlateau.State.Empty, state.Step);
        _say(string.Create(CultureInfo.InvariantCulture, $"  grown to {next} at step {state.Step}: {Score().Average():F2} dB"));

        float[] Grown(float[] values)
        {
            int at = 0;
            foreach (var tensor in small.Parameters())
            {
                values.AsSpan(at, tensor.Length).CopyTo(tensor.Data);
                at += tensor.Length;
            }
            SplitGrowth.Grow(small, large, seed);
            return [.. large.Parameters().SelectMany(tensor => tensor.Data)];
        }
    }

    public long TrainChunk()
    {
        _batches ??= new SplitBatchQueue(_examples, _options.Batch, _options.Seed, _trainer.StepCount, _options.Threads);
        for (int i = 0; i < 20 && !IsComplete; i++)
        {
            _training.Start();
            _waiting.Start();
            var batch = _batches.Next();
            _waiting.Stop();
            int before = _trainer.StepCount;
            float loss = _trainer.Step(batch.Inputs, RateAt(_options, before - _growth.GrownAt, CanGrow));
            _training.Stop();
            if (_trainer.StepCount == before) continue; // half precision: the gradients did not fit, and the next step is smaller
            if (!float.IsFinite(loss)) throw new InvalidOperationException($"The loss is {loss} at step {_trainer.StepCount}. The last checkpoint is still good.");
            _loss += loss;
            _losses++;
            if (CanGrow && _trainer.StepCount % _options.LookEvery == 0) MaybeGrow();
        }
        return _trainer.StepCount;
    }

    /// <summary>Up in the first steps, and then down along a cosine, unless the network is still to grow.</summary>
    /// <param name="step">Since the network got its size.</param>
    internal static float RateAt(SplitOptions options, int step, bool canGrow = false)
        => (float)(options.LearningRate * Math.Min(1.0, (step + 1.0) / WarmUp) * (canGrow ? 1 : 0.5 + 0.5 * Math.Cos(Math.PI * Math.Min(1.0, (double)step / options.Steps))) + 1e-5);

    public CampaignEval Evaluate()
    {
        double loss = _losses == 0 ? double.NaN : _loss / _losses, ms = _losses == 0 ? double.NaN : _training.Elapsed.TotalMilliseconds / _losses;
        double waiting = _losses == 0 ? double.NaN : 100 * _waiting.Elapsed / _training.Elapsed;
        (_loss, _losses) = (0, 0);
        _training.Reset();
        _waiting.Reset();
        var metrics = new List<CampaignMetric> { new("step", _trainer.StepCount, "0"), new("channels", _growth.Size.Channels, "0"), new("blocks", _growth.Size.Blocks, "0"), new("loss", loss, "F4"), new("ms_per_step", ms, "F0"), new("waiting_percent", waiting, "F0") };
        var text = string.Create(CultureInfo.InvariantCulture, $"step {_trainer.StepCount}, {_growth.Size}, loss {loss:F4}, {ms:F0} ms per step ({waiting:F0}% waiting for examples)");
        if (_trainer.StepCount == 0 || _songs.Test.Count == 0) return new(metrics, text);

        var scores = Score();
        double all = 0;
        for (int p = 0; p < scores.Length; p++)
        {
            metrics.Add(new(SplitNetShape.Parts[p] + "_db", scores[p], "F2"));
            text += string.Create(CultureInfo.InvariantCulture, $", {SplitNetShape.Parts[p]} {scores[p]:F1}");
            all += scores[p] / scores.Length;
        }
        metrics.Add(new("mean_db", all, "F2"));
        return new(metrics, text + string.Create(CultureInfo.InvariantCulture, $" = {all:F2} dB"));
    }

    /// <summary>For each part the middle one of the test songs, in decibels. A song that does not have the part does not count for it.</summary>
    private double[] Score()
    {
        _gains ??= [.. _songs.Test.AsParallel().AsOrdered().WithDegreeOfParallelism(2).Select(SplitExamples.GainOf)];
        int parts = SplitNetShape.Parts.Length, picture = SoundSpectrum.Frames * SoundSpectrum.Bins;
        var each = Enumerable.Range(0, parts).Select(_ => new List<double>()).ToArray();
        var batch = new SplitBatch(1);
        for (int s = 0; s < _songs.Test.Count; s++)
        {
            var song = _songs.Test[s];
            double[] right = new double[parts], wrong = new double[parts];
            for (int w = 0; w < _options.TestWindows; w++)
            {
                // Spread over the song, away from its ends.
                int frames = SoundSpectrum.FramesIn(song.Samples);
                _examples.Fill(batch, 0, song, (int)((w + 0.5) / _options.TestWindows * Math.Max(0, frames - SoundSpectrum.Frames)), _gains[s]);
                var answer = _forward.Run([batch.Loudness, batch.Mix]);
                for (int p = 0; p < parts; p++)
                    for (int c = 0; c < SplitNetShape.Mix; c++)
                        for (int i = SplitWindows.Edge * SoundSpectrum.Bins; i < (SplitWindows.Edge + SplitWindows.Kept) * SoundSpectrum.Bins; i++)
                        {
                            double truth = batch.Parts[p][c * picture + i], off = truth - answer[p * SoundSpectrum.MixSize + c * picture + i];
                            right[p] += truth * truth;
                            wrong[p] += off * off;
                        }
            }
            double loudest = right.Max();
            for (int p = 0; p < parts; p++)
                if (right[p] > loudest * 1e-3) each[p].Add(10 * Math.Log10(right[p] / Math.Max(wrong[p], 1e-9)));
        }
        return [.. each.Select(Middle)];
    }

    private static double Middle(List<double> values)
    {
        if (values.Count == 0) return 0;
        values.Sort();
        return (values[(values.Count - 1) / 2] + values[values.Count / 2]) / 2;
    }

    /// <summary>The checkpoint is to go on training, the ONNX file to use the network elsewhere. Both know their step.</summary>
    public void Checkpoint(IModelStore store)
    {
        store.Save(Environment, StateId, stream =>
        {
            using var writer = new BinaryWriter(stream, System.Text.Encoding.UTF8, leaveOpen: true);
            _trainer.Export().Write(writer);
            _growth.Write(writer);
        });
        if (_options.OnnxFile is null || _trainer.StepCount == 0) return;
        _trainer.CopyToNetwork(average: true);
        WriteOnnx(Network, _options.OnnxFile, _trainer.StepCount);
        RecordedGraph.TidyUp();
    }

    internal static void WriteOnnx(SplitNet network, string file, int step)
    {
        string unfinished = file + ".tmp";
        using (var stream = File.Create(unfinished))
            network.Onnx().Write(stream, "splitter", new Dictionary<string, string> { ["step"] = step.ToString(CultureInfo.InvariantCulture), ["parts"] = string.Join(' ', SplitNetShape.Parts) });
        File.Move(unfinished, file, overwrite: true);
    }

    /// <summary>The runner does this, and then the container that made the campaign.</summary>
    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _batches?.Dispose();
        _forward.Dispose();
        _trainer.Dispose();
        _backend.Dispose();
    }
}
