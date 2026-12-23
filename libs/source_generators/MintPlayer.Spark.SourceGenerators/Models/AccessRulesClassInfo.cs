using MintPlayer.ValueComparerGenerator.Attributes;

namespace MintPlayer.Spark.SourceGenerators.Models;

[GenerateEquality]
public partial class AccessRulesClassInfo
{
    public string RulesTypeName { get; set; } = string.Empty;
}
