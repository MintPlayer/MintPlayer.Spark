using System.Globalization;
using MintPlayer.AI.ReinforcementLearning.Core.Checkpoints;
using MintPlayer.AI.ReinforcementLearning.Core.Training;
using MintPlayer.AI.ReinforcementLearning.Ilgpu;
using MintPlayer.NoteHearing.Training;

// train: teaches the network on the graphics card. Stop it when you like: the same command goes on from the last checkpoint. Each save also writes
// notenet.onnx, for Python and the browser; --from starts from such a file. bench: what a step costs.
switch (args)
{
    case ["train", ..]:
        Train(new CliArgs(args));
        return 0;
    case ["bench", ..]:
        NoteNetBench.Run(args.Length > 1 ? int.Parse(args[1], CultureInfo.InvariantCulture) : 16);
        return 0;
    default:
        Console.Error.WriteLine("train [--data folder] [--clips file] [--filters file] [--from file.onnx] [--hours 9] [--steps 25000] [--batch 16] [--lr 0.002] [--seed 1] [--eval-only]");
        Console.Error.WriteLine("      [--channels 80] [--first 24] [--depth 8] [--wide1 25] [--wide2 49] [--first-eval 2] [--eval-every 10]");
        Console.Error.WriteLine("bench [batch]");
        return 1;
}

static void Train(CliArgs a)
{
    string data = a.Str("--data", Path.Combine("data", "notes"));
    bool evalOnly = a.Has("--eval-only");
    var usual = new NoteNetShape();
    var options = new NotesOptions
    {
        Clips = a.Str("--clips", Path.Combine(data, "clips.json")),
        Filters = a.Str("--filters", Path.Combine(data, "basic-pitch.bin")),
        OnnxFile = Path.Combine(data, "notenet.onnx"),
        StartFrom = a.Str("--from", "") is { Length: > 0 } file ? file : null,
        Seed = a.ULong("--seed", 1),
        Batch = a.Int("--batch", 16),
        Steps = a.Int("--steps", 25_000),
        LearningRate = a.Flt("--lr", 2e-3f),
        Shape = new(a.Int("--channels", usual.Channels), a.Int("--first", usual.First), a.Int("--depth", usual.Depth), Wide1: a.Int("--wide1", usual.Wide1), Wide2: a.Int("--wide2", usual.Wide2)),
    };
    // Two runs in one folder would write over each other.
    using var ours = evalOnly ? null : TrainingDirectoryLock.Acquire(data);
    var backend = new IlgpuBackend();
    Console.WriteLine($"training on {backend.AcceleratorName}{(backend.IsGpu ? "" : ", which is not a graphics card: this will take months")}");
    new CampaignRunner().Run(new NotesCampaign(options, backend), new FileModelStore(data), new CampaignOptions
    {
        Duration = TimeSpan.FromHours(a.Dbl("--hours", 9)),
        FirstEvalAfter = TimeSpan.FromMinutes(a.Dbl("--first-eval", 2)),
        EvalEvery = TimeSpan.FromMinutes(a.Dbl("--eval-every", 10)),
        EvalOnly = evalOnly,
        OnEval = Log(Path.Combine(data, "logs", "notes.csv")),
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
