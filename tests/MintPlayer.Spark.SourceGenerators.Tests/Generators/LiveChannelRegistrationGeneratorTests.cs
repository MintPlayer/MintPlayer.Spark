using Microsoft.CodeAnalysis;
using MintPlayer.Spark.Abstractions.Live;
using MintPlayer.Spark.Extensions;
using MintPlayer.Spark.SourceGenerators.Tests._Infrastructure;

namespace MintPlayer.Spark.SourceGenerators.Tests.Generators;

/// <summary><c>AddLiveChannels()</c> registers every live channel of the project (#916).</summary>
public class LiveChannelRegistrationGeneratorTests
{
    private const string GeneratorName = "LiveChannelRegistrationGenerator";

    private const string Channels = """
        using System;
        using System.Threading;
        using System.Threading.Tasks;
        using MintPlayer.Spark.Abstractions.Live;

        namespace TestApp.Live;

        public abstract class ChannelBase
        {
            public Task<bool> MayFollowAsync(string key, CancellationToken cancellationToken) => Task.FromResult(true);
            public IDisposable Follow(string key, ISparkLiveChannelWriter writer) => throw new NotSupportedException();
        }

        internal sealed class ProjectChannel : ChannelBase, ISparkLiveChannel
        {
            public static string Kind => "project";
        }

        // Found once for each part that names a base.
        public partial class DrawingChannel : ChannelBase { }
        public partial class DrawingChannel : ISparkLiveChannel
        {
            public static string Kind => "drawing";
        }

        public class Open<T> : ChannelBase, ISparkLiveChannel
        {
            public static string Kind => "open";
        }

        public class Holder
        {
            private class Hidden
            {
                public class HiddenChannel : ChannelBase, ISparkLiveChannel
                {
                    public static string Kind => "hidden";
                }
            }
        }
        """;

    [Fact]
    public void Registers_every_concrete_channel_once()
    {
        var result = GeneratorHarness.Run(
            GeneratorName,
            [Channels],
            referenceTypes: [typeof(ISparkLiveChannel), typeof(SparkBuilderLiveExtensions)],
            rootNamespace: "TestApp");

        result.GeneratedSources.Should().ContainSingle();
        var generated = result.GeneratedSources[0].Source;
        generated.Should().Contain("internal static global::MintPlayer.Spark.Abstractions.Builder.ISparkBuilder AddLiveChannels(");
        generated.Split('\n').Where(line => line.Contains("AddLiveChannel<")).Select(line => line.Trim()).Should().Equal(
            "global::MintPlayer.Spark.Extensions.SparkBuilderLiveExtensions.AddLiveChannel<global::TestApp.Live.DrawingChannel>(builder);",
            "global::MintPlayer.Spark.Extensions.SparkBuilderLiveExtensions.AddLiveChannel<global::TestApp.Live.ProjectChannel>(builder);");
    }

    [Fact]
    public void No_source_without_a_channel_or_without_Spark_itself()
    {
        GeneratorHarness.Run(GeneratorName, ["namespace TestApp; public class Foo { }"], referenceTypes: [typeof(ISparkLiveChannel), typeof(SparkBuilderLiveExtensions)], rootNamespace: "TestApp")
            .GeneratedSources.Should().BeEmpty();
        GeneratorHarness.Run(GeneratorName, [Channels], referenceTypes: [typeof(ISparkLiveChannel)], rootNamespace: "TestApp")
            .GeneratedSources.Should().BeEmpty("a library with only the abstractions has no AddLiveChannel to call");
    }
}
