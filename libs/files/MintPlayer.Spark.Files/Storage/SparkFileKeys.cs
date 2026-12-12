using MintPlayer.Spark.Files.Staging;

namespace MintPlayer.Spark.Files.Storage;

/// <summary>How image variants are named in a store (#700 M8), the same on every store.</summary>
public static class SparkFileKeys
{
    /// <summary>The file id of <paramref name="fileId"/>'s variant <paramref name="variant"/>: <c>{fileId}.{variant}</c>.</summary>
    public static string VariantFileId(string fileId, string variant)
        => IsVariantName(variant) ? fileId + "." + variant : throw new ArgumentException("Not a variant name.", nameof(variant));

    /// <summary>A variant name a key can carry: 1–64 ASCII letters, digits, <c>-</c> and <c>_</c> (the model's own rule, capped).</summary>
    public static bool IsVariantName(string? variant)
        => variant is { Length: > 0 and <= 64 } && variant.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    /// <summary>
    /// Whether <paramref name="fileId"/> is one Files minted for a file attribute: a claimed upload's id, 32 lower-case hex
    /// digits, or one of its variants (<c>{fileId}.{variant}</c>). Any other id names an object that server code wrote
    /// itself (<see cref="ISparkEntityFiles"/>: <c>report.pdf</c>, <c>records.gz</c>), which no attribute holds.
    /// </summary>
    public static bool IsAttributeFileId(string fileId)
    {
        ArgumentNullException.ThrowIfNull(fileId);
        var dot = fileId.IndexOf('.');
        var id = dot < 0 ? fileId : fileId[..dot];
        return id.Length == 32 && id.All(char.IsAsciiHexDigitLower) && (dot < 0 || IsVariantName(fileId[(dot + 1)..]));
    }

    /// <summary>Every key an upload has staged: the original and each variant. A refusal deletes them all.</summary>
    public static IEnumerable<string> StagedKeys(this IFileStore store, SparkFileUpload upload)
    {
        yield return upload.StagingKey;
        foreach (var variant in upload.Variants?.Keys ?? Enumerable.Empty<string>())
            yield return store.StagingVariantKey(upload.Token, variant);
    }
}
