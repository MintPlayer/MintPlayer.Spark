using System.Diagnostics;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.AI.ReinforcementLearning.Ilgpu;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>What a network costs before it is trained: weights, memory, and the time of a step. Run it with nothing else on the card.</summary>
internal static class SplitBench
{
    /// <summary>Weights and memory; needs no graphics card.</summary>
    public static void Memory(SplitNetShape shape, int batch, bool half)
    {
        using var backend = new IlgpuBackend(preferCpu: true);
        var network = new SplitNet(shape, new Xoshiro256StarStar(1));
        var (loss, inputs) = network.Record();
        using var trainer = new DeviceGraphTrainer(backend, loss, inputs, network.Parameters(), [], batch, new(HalfPrecision: half));
        Console.WriteLine($"{shape}: {network.Parameters().Sum(p => p.Length):N0} weights, batch {batch}{(half ? ", half precision" : "")}: {trainer.IntermediateBytes / 1e6:F0} MB for intermediate results");
    }

    public static void Step(SplitNetShape shape, int batch, string? libraries, bool half)
    {
        using var backend = new IlgpuBackend();
        var network = new SplitNet(shape, new Xoshiro256StarStar(1));
        var (loss, inputs) = network.Record();
        using var trainer = new DeviceGraphTrainer(backend, loss, inputs, network.Parameters(), [], batch, new(ClipNorm: 1f, AverageDecay: 0.999f, Libraries: libraries is null ? null : new(libraries), HalfPrecision: half));
        var random = new Random(1);
        var numbers = inputs.Select((input, i) => Enumerable.Range(0, batch * input.Length).Select(_ => i == inputs.Length - 1 ? 1f : random.NextSingle()).ToArray()).ToArray();
        for (int i = 0; i < 3; i++) trainer.Step(numbers, 1e-4f);
        var times = new double[11];
        for (int i = 0; i < times.Length; i++)
        {
            long from = Stopwatch.GetTimestamp();
            trainer.Step(numbers, 1e-4f);
            times[i] = Stopwatch.GetElapsedTime(from).TotalMilliseconds;
        }
        Array.Sort(times);
        Console.WriteLine($"{backend.AcceleratorName}, batch {batch}: {times[times.Length / 2]:F0} ms per step, slowest {times[^1]:F0}, {trainer.IntermediateBytes / 1e6:F0} MB for intermediate results");
    }

    /// <summary>How fast examples are made.</summary>
    public static void Examples(string folder, int batch, int threads, double shift)
    {
        var examples = new SplitExamples(SplitSongs.Load(folder).Practice, shift);
        var buffers = new SplitBatch(batch);
        examples.Fill(buffers, 1, 0, threads);
        long from = Stopwatch.GetTimestamp();
        const int batches = 5;
        for (int i = 1; i <= batches; i++) examples.Fill(buffers, 1, i, threads);
        Console.WriteLine($"{Stopwatch.GetElapsedTime(from).TotalMilliseconds / batches:F0} ms for a batch of {batch} on {threads} threads; the mix is {Math.Sqrt(buffers.Mix.Average(v => (double)v * v)):F2} on average, at most {buffers.Mix.Max(Math.Abs):F0}");
    }
}
