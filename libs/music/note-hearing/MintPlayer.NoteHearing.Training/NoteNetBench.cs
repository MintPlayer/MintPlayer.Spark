using System.Diagnostics;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.AI.ReinforcementLearning.Ilgpu;

namespace MintPlayer.NoteHearing.Training;

/// <summary>
/// <c>bench [batch]</c>: what a training step costs on the graphics card, in time and in memory.
/// Run it with nothing else on the card.
/// </summary>
internal static class NoteNetBench
{
    public static void Run(int batch)
    {
        using var backend = new IlgpuBackend();
        Console.WriteLine($"Note network, batch {batch}, {backend.AcceleratorName}{(backend.IsGpu ? "" : "  <- not a graphics card: the times say nothing")}");
        Console.WriteLine($"  {"blocks",-8}{"memory given out again",-24}{"intermediate results",-22}{"ms per step (middle of 15)",-28}steps/s");
        foreach (var (depth, reuse, run) in new[] { (1, true, true), (1, false, true), (8, false, false), (8, true, true) })
        {
            var net = new NoteNet(new(Depth: depth), new Xoshiro256StarStar(1));
            var (loss, recorded) = NoteNetTraining.Record(net);
            DeviceTrainingOptions options = new(ClipNorm: 1f, AverageDecay: 0.999f, ReuseBuffers: reuse);
            var memory = DeviceGraphTrainer.Measure(backend, loss, recorded, net.Parameters(), net.Buffers(), batch, options);
            string row = $"  {depth,-8}{(reuse ? "yes" : "no"),-24}{memory.Intermediate / 1e6,8:F0} MB{"",-11}";
            if (!run)
            {
                Console.WriteLine(row + "(not run: does not fit)");
                continue;
            }
            using var trainer = new DeviceGraphTrainer(backend, loss, recorded, net.Parameters(), net.Buffers(), batch, options);
            var random = new System.Random(1);
            var inputs = recorded.Select((r, i) => Enumerable.Range(0, batch * r.Length).Select(_ => i == 0 ? random.NextSingle() * 4f - 2f : i == 1 ? random.Next(20) / 19 : 1f).ToArray()).ToArray();
            float first = trainer.Step(inputs, 1e-3f), last = 0;
            var times = new double[15];
            for (int s = 0; s < times.Length; s++)
            {
                long from = Stopwatch.GetTimestamp();
                last = trainer.Step(inputs, 1e-3f);
                times[s] = Stopwatch.GetElapsedTime(from).TotalMilliseconds;
            }
            Array.Sort(times);
            Console.WriteLine($"{row}{times[7],-28:F1}{1000 / times[7]:F2}    loss {first:F4} -> {last:F4}, slowest {times[^1]:F0} ms");
        }
    }
}
