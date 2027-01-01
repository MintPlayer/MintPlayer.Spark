using System.Globalization;
using MintPlayer.AI.ReinforcementLearning.Core.Checkpoints;
using MintPlayer.AI.ReinforcementLearning.Core.Random;
using MintPlayer.AI.ReinforcementLearning.Core.Training;
using MintPlayer.AI.ReinforcementLearning.Ilgpu;
using MintPlayer.MusicSplitter.Training;

// train: teaches the network on the graphics card. Stop it when you like: the same command goes on from the last checkpoint. Each save also writes
// splitnet.onnx. memory, bench and examples: what it costs. onnx: an untrained network, to measure its speed elsewhere.
var a = new CliArgs(args);
var usual = new SplitNetShape();
var shape = usual with
{
    Fine = a.Int("--fine", usual.Fine),
    Channels = a.Int("--channels", usual.Channels),
    Levels = a.Int("--levels", usual.Levels),
    Blocks = a.Int("--blocks", usual.Blocks),
    Groups = Math.Max(1, a.Int("--channels", usual.Channels) / SplitSize.Group),
    Neck = a.Int("--neck", usual.Neck),
    Apart = a.Int("--apart", usual.Apart),
};
int batch = a.Int("--batch", 4);
string? libraries = a.Str("--nvidia", "") is { Length: > 0 } folder ? folder : null;
switch (args.FirstOrDefault())
{
    case "train":
        Train();
        return 0;
    case "memory":
        SplitBench.Memory(shape, batch, a.Has("--half"));
        return 0;
    case "bench":
        SplitBench.Step(shape, batch, libraries, a.Has("--half"));
        return 0;
    case "examples":
        SplitBench.Examples(a.Str("--songs", "songs"), batch, a.Int("--threads", Environment.ProcessorCount / 2), a.Dbl("--shift", 0));
        return 0;
    case "onnx":
        SplitCampaign.WriteOnnx(new SplitNet(shape, new Xoshiro256StarStar(1)), a.Str("--to", "untrained.onnx"), 0);
        return 0;
    default:
        Console.Error.WriteLine("train --songs folder [--data folder] [--hours 9] [--steps 50000] [--lr 0.001] [--seed 1] [--threads n] [--first-eval 5] [--eval-every 20] [--eval-only] [--shift 0 semitones] [--poor 0: part of the examples that sound like a poor recording] [--weigh 1,2,2,1: vocals, bass, drums, other] [--grow 16x1,24x1,24x2,32x2: channels x blocks, the next when the score stops going up; --steps then counts from the last]");
        Console.Error.WriteLine("with --grow: [--look-every 1000 steps] [--patience 3 looks] [--better 0.05 dB]");
        Console.Error.WriteLine("bench | memory | examples --songs folder | onnx --to file");
        Console.Error.WriteLine("all: [--batch 4] [--fine 8] [--channels 32] [--levels 3] [--blocks 1] [--neck 8] [--apart 0] [--nvidia folder of cuBLAS and cuDNN] [--half]");
        return 1;
}

void Train()
{
    string data = a.Str("--data", Path.Combine("data", "splitter"));
    bool evalOnly = a.Has("--eval-only");
    Directory.CreateDirectory(data);
    var options = new SplitOptions
    {
        Songs = a.Str("--songs", "songs"),
        OnnxFile = Path.Combine(data, "splitnet.onnx"),
        Seed = a.ULong("--seed", 1),
        Batch = batch,
        Steps = a.Int("--steps", 50_000),
        LearningRate = a.Flt("--lr", 1e-3f),
        Shape = shape,
        Sizes = a.Str("--grow", "") is { Length: > 0 } sizes ? SplitSize.Ladder(sizes) : [],
        Shift = a.Dbl("--shift", 0),
        Poor = a.Dbl("--poor", 0),
        Weigh = [.. a.Str("--weigh", "").Split(',', StringSplitOptions.RemoveEmptyEntries).Select(w => float.Parse(w, CultureInfo.InvariantCulture))],
        LookEvery = a.Int("--look-every", 1000),
        Patience = (a.Int("--patience", 3), a.Dbl("--better", 0.05)),
        Libraries = libraries,
        HalfPrecision = a.Has("--half"),
        Threads = a.Int("--threads", Math.Max(1, Environment.ProcessorCount / 2)),
    };
    // Two runs in one folder would write over each other.
    using var ours = evalOnly ? null : TrainingDirectoryLock.Acquire(data);
    var backend = new IlgpuBackend();
    Console.WriteLine($"training on {backend.AcceleratorName}{(backend.IsGpu ? "" : ", which is not a graphics card: this will take months")}");
    var campaign = new SplitCampaign(options, backend, text => Console.WriteLine($"{DateTime.UtcNow:HH:mm:ss}{text}"));
    Console.WriteLine($"{GC.GetTotalMemory(false) / 1e9:F1} GB of memory in use");
    new CampaignRunner().Run(campaign, new FileModelStore(data), new CampaignOptions
    {
        Duration = TimeSpan.FromHours(a.Dbl("--hours", 9)),
        FirstEvalAfter = TimeSpan.FromMinutes(a.Dbl("--first-eval", 5)),
        EvalEvery = TimeSpan.FromMinutes(a.Dbl("--eval-every", 20)),
        EvalOnly = evalOnly,
        OnEval = Log(Path.Combine(data, "logs", "splitter.csv")),
    });
}

static Action<CampaignProgress> Log(string file)
{
    Directory.CreateDirectory(Path.GetDirectoryName(file)!);
    return progress =>
    {
        var metrics = progress.Eval.Metrics;
        if (new FileInfo(file) is not { Exists: true, Length: > 0 }) File.AppendAllText(file, "utc," + string.Join(',', metrics.Select(m => m.Name)) + "\n");
        File.AppendAllText(file, $"{DateTime.UtcNow:u}," + string.Join(',', metrics.Select(m => m.Value.ToString(m.Format ?? "G", CultureInfo.InvariantCulture))) + "\n");
        Console.WriteLine($"{DateTime.UtcNow:HH:mm:ss} {progress.Eval.Summary}");
    };
}
