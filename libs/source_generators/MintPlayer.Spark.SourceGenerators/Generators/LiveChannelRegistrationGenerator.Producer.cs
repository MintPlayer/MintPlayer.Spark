using MintPlayer.Spark.SourceGenerators.Models;
using MintPlayer.SourceGenerators.Tools;
using System.CodeDom.Compiler;

namespace MintPlayer.Spark.SourceGenerators.Generators;

public class LiveChannelRegistrationProducer : Producer
{
    private readonly IEnumerable<LiveChannelClassInfo> channelClasses;
    private readonly bool knowsChannels;

    public LiveChannelRegistrationProducer(
        IEnumerable<LiveChannelClassInfo> channelClasses,
        bool knowsChannels,
        string rootNamespace)
        : base(rootNamespace, "SparkLiveChannelRegistrations.g.cs")
    {
        this.channelClasses = channelClasses;
        this.knowsChannels = knowsChannels;
    }

    protected override void ProduceSource(IndentedTextWriter writer, CancellationToken cancellationToken)
    {
        // A partial class is found once for each part that names a base.
        var channelNames = channelClasses
            .Select(c => c.ChannelTypeName)
            .Distinct()
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToList();

        if (!knowsChannels || channelNames.Count == 0)
            return;

        writer.WriteLine(Header);
        writer.WriteLine();

        using (writer.OpenBlock($"namespace {RootNamespace}"))
        {
            using (writer.OpenBlock("internal static class SparkLiveChannelsBuilderExtensions"))
            {
                writer.WriteLine("/// <summary>Serves every <c>ISparkLiveChannel</c> of this project over <c>/spark/live</c>.</summary>");
                using (writer.OpenBlock("internal static global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder AddLiveChannels(this global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder builder)"))
                {
                    foreach (var channelName in channelNames)
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        writer.WriteLine($"global::{LiveChannelFilter.RegistrationExtensions}.AddLiveChannel<{channelName}>(builder);");
                    }
                    writer.WriteLine("return builder;");
                }
            }
        }
    }
}
