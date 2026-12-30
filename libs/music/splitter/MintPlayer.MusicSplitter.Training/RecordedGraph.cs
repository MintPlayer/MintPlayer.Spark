using System.Reflection;
using System.Runtime;
using MintPlayer.AI.ReinforcementLearning.Core.Numerics;

namespace MintPlayer.MusicSplitter.Training;

/// <summary>
/// Recording a network computes every result in it once, and MintPlayer.AI 10.3 holds on to all of them, although it only needs their sizes once
/// the graph is on the device. For a network that divides pictures of music that is 11 GB, and the computer stopped a training because of it.
/// </summary>
internal static class RecordedGraph
{
    private const BindingFlags Hidden = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly FieldInfo Data = Field("<Data>k__BackingField"), Backward = Field("_backwardFn");

    private static FieldInfo Field(string name)
        => typeof(Tensor).GetField(name, Hidden) ?? throw new MissingFieldException(nameof(Tensor), name);

    /// <summary>Lets go of all results that <paramref name="root"/> was made from. The weights and the inputs stay.</summary>
    public static void Forget(Tensor root)
    {
        var seen = new HashSet<Tensor>(ReferenceEqualityComparer.Instance);
        var ahead = new Stack<Tensor>([root]);
        while (ahead.TryPop(out var tensor))
        {
            if (tensor.Parents.Count == 0 || !seen.Add(tensor)) continue;
            foreach (var parent in tensor.Parents) ahead.Push(parent);
            Data.SetValue(tensor, Array.Empty<float>());
            Backward.SetValue(tensor, null);
        }
        TidyUp();
    }

    /// <summary>Gives memory back now: with much of it free, .NET would wait until it is nearly full.</summary>
    public static void TidyUp()
    {
        GCSettings.LargeObjectHeapCompactionMode = GCLargeObjectHeapCompactionMode.CompactOnce;
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, blocking: true, compacting: true);
    }
}
