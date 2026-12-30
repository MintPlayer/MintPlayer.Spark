using System.Diagnostics;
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
    /// <summary>Folder with NVIDIA's libraries, such as that of a PyTorch installation; null for our own kernels.</summary>
    public string? Libraries { get; init; }
    public bool HalfPrecision { get; init; }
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
    private readonly DeviceGraphTrainer _trainer;
    private readonly DeviceGraphForward _forward;
    private readonly Stopwatch _training = new(), _waiting = new();
    private SplitBatchQueue? _batches;
    private float[]? _gains;
    private double _loss;
    private int _losses;
    private bool _disposed;

    /// <param name="backend">Disposed together with the campaign.</param>
    public SplitCampaign(SplitOptions options, IlgpuBackend backend)
    {
        (_options, _backend) = (options, backend);
        _songs = SplitSongs.Load(options.Songs);
        _examples = new(_songs.Practice);
        Network = new SplitNet(options.Shape, new Xoshiro256StarStar(options.Seed));
        var (loss, inputs) = Network.Record();
        _trainer = new DeviceGraphTrainer(backend, loss, inputs, Network.Parameters(), [], options.Batch,
            new(ClipNorm: 1f, AverageDecay: 0.999f, Libraries: options.Libraries is { } folder ? new(folder) : null, HalfPrecision: options.HalfPrecision));
        RecordedGraph.Forget(loss);
        var (output, used) = Network.RecordUse();
        _forward = _trainer.CreateForward(output, used, 1, average: true);
        RecordedGraph.Forget(output);
    }

    public string Environment => "splitter";
    public SplitNet Network { get; }
    public bool IsComplete => _trainer.StepCount >= _options.Steps;

    public bool Resume(IModelStore store)
    {
        using var stream = store.TryOpenRead(Environment, StateId);
        if (stream is null) return false;
        using var reader = new BinaryReader(stream);
        _trainer.Import(NetworkTrainingState.Read(reader));
        return true;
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
            float loss = _trainer.Step(batch.Inputs, RateAt(_options, before));
            _training.Stop();
            if (_trainer.StepCount == before) continue; // half precision: the gradients did not fit, and the next step is smaller
            if (!float.IsFinite(loss)) throw new InvalidOperationException($"The loss is {loss} at step {_trainer.StepCount}. The last checkpoint is still good.");
            _loss += loss;
            _losses++;
        }
        return _trainer.StepCount;
    }

    /// <summary>Up in the first steps, and then down along a cosine.</summary>
    internal static float RateAt(SplitOptions options, int step)
        => (float)(options.LearningRate * Math.Min(1.0, (step + 1.0) / WarmUp) * (0.5 + 0.5 * Math.Cos(Math.PI * Math.Min(1.0, (double)step / options.Steps))) + 1e-5);

    public CampaignEval Evaluate()
    {
        double loss = _losses == 0 ? double.NaN : _loss / _losses, ms = _losses == 0 ? double.NaN : _training.Elapsed.TotalMilliseconds / _losses;
        double waiting = _losses == 0 ? double.NaN : 100 * _waiting.Elapsed / _training.Elapsed;
        (_loss, _losses) = (0, 0);
        _training.Reset();
        _waiting.Reset();
        var metrics = new List<CampaignMetric> { new("step", _trainer.StepCount, "0"), new("loss", loss, "F4"), new("ms_per_step", ms, "F0"), new("waiting_percent", waiting, "F0") };
        var text = string.Create(CultureInfo.InvariantCulture, $"step {_trainer.StepCount}, loss {loss:F4}, {ms:F0} ms per step ({waiting:F0}% waiting for examples)");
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
