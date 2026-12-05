using System.Collections;
using System.Drawing;
using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using MintPlayer.Spark.Abstractions.Reflection;

namespace MintPlayer.Spark.Replication.Projection;

/// <summary>
/// The digest reconciliation compares (D8, R4): a canonical form of a row's projected values, the same on every store
/// for the same values. It is computed from the CLR values each side reads from its own store, never from a store's
/// serialization:
/// <list type="bullet">
/// <item>a <see cref="DateTime"/> as UTC (a local one converted, an unspecified one taken as UTC), to the tick;</item>
/// <item>a <see cref="DateTimeOffset"/> as its UTC instant;</item>
/// <item>a decimal without trailing zeros (<c>1.50</c> and <c>1.5</c> agree), an enum as its number;</item>
/// <item>an object's properties and a dictionary's keys in ordinal order; <see langword="null"/> and an absent value alike.</item>
/// </list>
/// A value a copy's store cannot hold exactly (a <see cref="DateTime"/>'s ticks on PostgreSQL's microseconds) keeps
/// differing, which reconciliation reports as a fidelity error (D16).
/// </summary>
internal static class ReplicaDigest
{
    /// <summary>The bucket of a row: the first byte of the SHA-256 of its id.</summary>
    public static int Bucket(string id) => SHA256.HashData(Encoding.UTF8.GetBytes(id))[0];

    /// <summary>The digest of a row: <paramref name="values"/> keyed by source property name.</summary>
    public static string Row(IEnumerable<KeyValuePair<string, object?>> values)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            foreach (var (name, value) in values.OrderBy(v => v.Key, StringComparer.Ordinal))
            {
                writer.WritePropertyName(name);
                Write(writer, value, depth: 0);
            }
            writer.WriteEndObject();
        }
        return Convert.ToHexStringLower(SHA256.HashData(buffer.ToArray()), 0, 16);
    }

    /// <summary>The digest of a bucket: its rows' ids and digests in ordinal order.</summary>
    public static string Bucket(IEnumerable<KeyValuePair<string, string>> rows)
    {
        var text = string.Join('\n', rows.OrderBy(r => r.Key, StringComparer.Ordinal).Select(r => $"{r.Key}={r.Value}"));
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)), 0, 16);
    }

    /// <summary>The canonical JSON of one value, for tests and diagnostics.</summary>
    public static string Canonical(object? value)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer))
            Write(writer, value, depth: 0);
        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    private static void Write(Utf8JsonWriter writer, object? value, int depth)
    {
        if (depth > 32)
            throw new InvalidOperationException("A replicated value is nested more than 32 levels deep.");

        switch (value)
        {
            case null:
                writer.WriteNullValue();
                return;
            case string text:
                writer.WriteStringValue(text);
                return;
            case bool flag:
                writer.WriteBooleanValue(flag);
                return;
            case Enum:
                writer.WriteNumberValue(Convert.ToInt64(value, CultureInfo.InvariantCulture));
                return;
            case byte or sbyte or short or ushort or int or uint or long:
                writer.WriteNumberValue(Convert.ToInt64(value, CultureInfo.InvariantCulture));
                return;
            case ulong unsigned:
                writer.WriteRawValue(unsigned.ToString(CultureInfo.InvariantCulture));
                return;
            case decimal number:
                writer.WriteRawValue(Normalize(number).ToString(CultureInfo.InvariantCulture));
                return;
            case double real:
                writer.WriteStringValue(real.ToString("R", CultureInfo.InvariantCulture));
                return;
            case float single:
                writer.WriteStringValue(((double)single).ToString("R", CultureInfo.InvariantCulture));
                return;
            case DateTime moment:
                writer.WriteStringValue(Utc(moment).ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture));
                return;
            case DateTimeOffset instant:
                writer.WriteStringValue(instant.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture));
                return;
            case DateOnly day:
                writer.WriteStringValue(day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                return;
            case TimeOnly time:
                writer.WriteStringValue(time.ToString("HH:mm:ss.fffffff", CultureInfo.InvariantCulture));
                return;
            case TimeSpan span:
                writer.WriteStringValue(span.ToString("c", CultureInfo.InvariantCulture));
                return;
            case Guid guid:
                writer.WriteStringValue(guid.ToString("D"));
                return;
            case Color color:
                writer.WriteStringValue(color.ToArgb().ToString("X8", CultureInfo.InvariantCulture));
                return;
        }

        var type = value.GetType();
        if (SparkIdValues.IsId(type))
        {
            if (SparkIdValues.ToText(value) is { } id)
                writer.WriteStringValue(id);
            else
                writer.WriteNullValue();
            return;
        }

        if (value is IDictionary dictionary)
        {
            writer.WriteStartObject();
            foreach (var key in dictionary.Keys.Cast<object>().OrderBy(k => Convert.ToString(k, CultureInfo.InvariantCulture), StringComparer.Ordinal))
            {
                writer.WritePropertyName(Convert.ToString(key, CultureInfo.InvariantCulture) ?? string.Empty);
                Write(writer, dictionary[key], depth + 1);
            }
            writer.WriteEndObject();
            return;
        }

        if (value is IEnumerable items)
        {
            writer.WriteStartArray();
            foreach (var item in items)
                Write(writer, item, depth + 1);
            writer.WriteEndArray();
            return;
        }

        writer.WriteStartObject();
        foreach (var property in ObjectProperties(type))
        {
            writer.WritePropertyName(property.Name);
            Write(writer, AccessorCache.GetGetter(property)(value), depth + 1);
        }
        writer.WriteEndObject();
    }

    private static DateTime Utc(DateTime moment) => moment.Kind switch
    {
        DateTimeKind.Local => moment.ToUniversalTime(),
        DateTimeKind.Unspecified => DateTime.SpecifyKind(moment, DateTimeKind.Utc),
        _ => moment,
    };

    /// <summary>The same number without trailing zeros: <c>1.50m</c> → <c>1.5m</c>.</summary>
    private static decimal Normalize(decimal number) => number / 1.000000000000000000000000000000000m;

    private static PropertyInfo[] ObjectProperties(Type type)
        => ReflectionCache.GetOrAdd<(string Op, Type Type), PropertyInfo[]>(
            ("ReplicaDigest.Properties", type),
            static key => key.Type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
                .Where(p => p.CanRead && p.GetIndexParameters().Length == 0 && p.GetCustomAttribute<JsonIgnoreAttribute>() is null
                    && p.GetCustomAttribute<Newtonsoft.Json.JsonIgnoreAttribute>() is null)
                .OrderBy(p => p.Name, StringComparer.Ordinal)
                .ToArray());
}
