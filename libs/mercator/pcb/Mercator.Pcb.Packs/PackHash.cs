using System.Security.Cryptography;
using System.Text.Json;

namespace Mercator.Pcb.Packs;

/// <summary>
/// A part's version (#903, D28): the hash of the part as the pack build converted it, so a fix of a reader makes a newer
/// version, and a copy that records it can tell the user the pack has moved on. The bytes hashed are the pack file's own
/// JSON for that part (members in declaration order, enums as numbers, every number rounded as the pack rounds it, strings escaped
/// the same on every platform), which makes the hash the same on Windows and Linux. A component's hash covers its own data:
/// the symbols and footprints it names are referenced by name and hashed on their own.
/// </summary>
public static class PackHash
{
    /// <summary>The hash's length in hexadecimal digits: 128 bits of SHA-256, which the server checks (<c>PcbKinds.TryVersion</c>).</summary>
    public const int Digits = 32;

    public static string Of(PackSymbol symbol) => Of<PackSymbol>(symbol);

    public static string Of(PackFootprint footprint) => Of<PackFootprint>(footprint);

    public static string Of(PackComponent component) => Of<PackComponent>(component);

    private static string Of<T>(T part)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(part, PackOutput.PackJson);
        return Convert.ToHexStringLower(SHA256.HashData(bytes))[..Digits];
    }
}
