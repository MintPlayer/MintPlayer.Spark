using MintPlayer.ValueComparerGenerator.Attributes;

namespace MintPlayer.Spark.SourceGenerators.Models;

[GenerateEquality]
public partial class LiveChannelClassInfo
{
    public string ChannelTypeName { get; set; } = string.Empty;
}
