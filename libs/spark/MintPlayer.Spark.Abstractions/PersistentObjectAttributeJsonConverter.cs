using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// Polymorphic binding for <see cref="PersistentObjectAttribute"/> deserialization, built as
/// a <see cref="JsonConverterFactory"/> so it only intercepts the <i>declared</i> base type
/// (<c>List&lt;PersistentObjectAttribute&gt;</c> element type). When STJ recurses into the
/// concrete subclass (e.g. <see cref="PersistentObjectAttributeAsDetail"/>),
/// <see cref="CanConvert"/> returns <c>false</c> and STJ falls through to its default
/// reflection-based converter, which includes the derived members (<c>Object</c>,
/// <c>Objects</c>) automatically.
/// </summary>
/// <remarks>
/// Discriminator: the <c>dataType</c> JSON property. <c>"AsDetail"</c> maps to
/// <see cref="PersistentObjectAttributeAsDetail"/>; anything else (or absent) maps to the
/// plain base class. Buffering through <see cref="JsonDocument"/> is cheap for the small
/// attribute objects we handle here.
/// </remarks>
public sealed class PersistentObjectAttributeJsonConverter : JsonConverterFactory
{
    public override bool CanConvert(Type typeToConvert)
        => typeToConvert == typeof(PersistentObjectAttribute);

    public override JsonConverter? CreateConverter(Type typeToConvert, JsonSerializerOptions options)
        => new Inner();

    private sealed class Inner : JsonConverter<PersistentObjectAttribute>
    {
        public override PersistentObjectAttribute? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.Null)
                return null;

            if (reader.TokenType != JsonTokenType.StartObject)
                throw new JsonException("Expected StartObject for PersistentObjectAttribute");

            using var doc = JsonDocument.ParseValue(ref reader);
            var root = doc.RootElement;

            // Discriminator lookup is case-insensitive so it binds against STJ's default
            // PascalCase output and camelCase producers alike.
            string? dataType = null;
            foreach (var prop in root.EnumerateObject())
            {
                if (string.Equals(prop.Name, "DataType", StringComparison.OrdinalIgnoreCase)
                    && prop.Value.ValueKind == JsonValueKind.String)
                {
                    dataType = prop.Value.GetString();
                    break;
                }
            }

            var targetType = string.Equals(dataType, "AsDetail", StringComparison.Ordinal)
                ? typeof(PersistentObjectAttributeAsDetail)
                : typeof(PersistentObjectAttribute);

            // CanConvert returns false for `targetType` when it's the subclass, AND true for
            // the base — but inner recursion here will NOT re-enter Read() because STJ
            // resolves the converter via the factory's CanConvert, which only matches the
            // base for the base. For the subclass, STJ uses default reflection binding —
            // exactly what we want. For the base path (non-AsDetail), we return a freshly
            // constructed instance by re-serializing the buffered JSON and asking STJ to
            // bind into `PersistentObjectAttribute`; since the factory DOES match that type,
            // we'd loop — so we hand-bind the base instead.
            if (targetType == typeof(PersistentObjectAttributeAsDetail))
            {
                return root.Deserialize<PersistentObjectAttributeAsDetail>(options);
            }

            return BindBase(root, options);
        }

        public override void Write(Utf8JsonWriter writer, PersistentObjectAttribute value, JsonSerializerOptions options)
        {
            // CanConvert is false for derived types, so we only get here for the declared
            // base. If the runtime instance is a subclass (AsDetail), forward to the
            // subclass serializer — STJ will pick the default converter for the subclass
            // and include all its fields.
            var runtimeType = value.GetType();
            if (runtimeType != typeof(PersistentObjectAttribute))
            {
                JsonSerializer.Serialize(writer, value, runtimeType, options);
                return;
            }

            BindBaseWrite(writer, value, options);
        }

        /// <summary>
        /// Hand-binds a <see cref="PersistentObjectAttribute"/> from <see cref="JsonElement"/>.
        /// Mirrors the default reflection converter's behavior for our known property set —
        /// needed because round-tripping the root back through
        /// <c>JsonSerializer.Deserialize&lt;PersistentObjectAttribute&gt;</c> would loop via
        /// the factory.
        /// </summary>
        private static PersistentObjectAttribute BindBase(JsonElement root, JsonSerializerOptions options)
        {
            var attr = new PersistentObjectAttribute
            {
                Name = RequireString(root, "name"),
            };
            PopulateFromJson(attr, root, options);
            return attr;
        }

        private static void BindBaseWrite(Utf8JsonWriter writer, PersistentObjectAttribute value, JsonSerializerOptions options)
        {
            writer.WriteStartObject();
            WriteSharedFields(writer, value, options, FieldNames.For(options.PropertyNamingPolicy));
            writer.WriteEndObject();
        }

        private static void PopulateFromJson(PersistentObjectAttribute attr, JsonElement root, JsonSerializerOptions options)
        {
            // Match property names case-insensitively AND honor any configured naming
            // policy. This keeps us wire-compatible with STJ's default PascalCase output as
            // well as camelCase payloads from clients that configured JsonNamingPolicy.CamelCase.
            var names = FieldNames.For(options.PropertyNamingPolicy);
            foreach (var prop in root.EnumerateObject())
            {
                var clrName = ResolveClrName(prop.Name, options, names);
                switch (clrName)
                {
                    case "Id":              attr.Id             = ReadNullableString(prop.Value); break;
                    case "Name":            /* already set via required */                         break;
                    case "Label":           attr.Label          = Deserialize<TranslatedString>(prop.Value, options); break;
                    case "Description":     attr.Description    = Deserialize<TranslatedString>(prop.Value, options); break;
                    case "Value":           attr.Value          = DeserializeValue(prop.Value); break;
                    case "DataType":        attr.DataType       = prop.Value.GetString() ?? "string"; break;
                    case "IsArray":         attr.IsArray        = prop.Value.GetBoolean(); break;
                    case "IsRequired":      attr.IsRequired     = prop.Value.GetBoolean(); break;
                    case "IsReadOnly":      attr.IsReadOnly     = prop.Value.GetBoolean(); break;
                    case "IsValueChanged":  attr.IsValueChanged = prop.Value.GetBoolean(); break;
                    case "Order":           attr.Order          = prop.Value.GetInt32(); break;
                    case "Query":           attr.Query          = ReadNullableString(prop.Value); break;
                    case "Breadcrumb":      attr.Breadcrumb     = ReadNullableString(prop.Value); break;
                    case "Breadcrumbs":     attr.Breadcrumbs    = Deserialize<Dictionary<string, string?>>(prop.Value, options); break;
                    case "ShowedOn":        attr.ShowedOn       = Deserialize<EShowedOn>(prop.Value, options); break;
                    case "Rules":           attr.Rules          = Deserialize<ValidationRule[]>(prop.Value, options) ?? []; break;
                    case "Group":           attr.Group          = prop.Value.ValueKind == JsonValueKind.Null ? null : Deserialize<Guid?>(prop.Value, options); break;
                    case "Renderer":        attr.Renderer       = ReadNullableString(prop.Value); break;
                    case "RendererOptions": attr.RendererOptions = Deserialize<Dictionary<string, object>>(prop.Value, options); break;
                    case "Options":         attr.Options        = Deserialize<PersistentObjectAttributeOption[]>(prop.Value, options); break;
                    case "CanAddNewReference": attr.CanAddNewReference = prop.Value.ValueKind == JsonValueKind.True; break;
                }
            }
        }

        private static void WriteSharedFields(Utf8JsonWriter writer, PersistentObjectAttribute value, JsonSerializerOptions options, FieldNames names)
        {
            writer.WritePropertyName(names.Wire("Id"));              writer.WriteStringValue(value.Id);
            writer.WritePropertyName(names.Wire("Name"));            writer.WriteStringValue(value.Name);
            writer.WritePropertyName(names.Wire("Label"));           JsonSerializer.Serialize(writer, value.Label, options);
            if (value.Description is not null)
            {
                writer.WritePropertyName(names.Wire("Description")); JsonSerializer.Serialize(writer, value.Description, options);
            }
            writer.WritePropertyName(names.Wire("Value"));           JsonSerializer.Serialize(writer, value.Value, options);
            writer.WritePropertyName(names.Wire("DataType"));        writer.WriteStringValue(value.DataType);
            writer.WritePropertyName(names.Wire("IsArray"));         writer.WriteBooleanValue(value.IsArray);
            writer.WritePropertyName(names.Wire("IsRequired"));      writer.WriteBooleanValue(value.IsRequired);
            writer.WritePropertyName(names.Wire("IsReadOnly"));      writer.WriteBooleanValue(value.IsReadOnly);
            writer.WritePropertyName(names.Wire("IsValueChanged"));  writer.WriteBooleanValue(value.IsValueChanged);
            writer.WritePropertyName(names.Wire("Order"));           writer.WriteNumberValue(value.Order);
            writer.WritePropertyName(names.Wire("Query"));           writer.WriteStringValue(value.Query);
            writer.WritePropertyName(names.Wire("Breadcrumb"));      writer.WriteStringValue(value.Breadcrumb);
            writer.WritePropertyName(names.Wire("Breadcrumbs"));     JsonSerializer.Serialize(writer, value.Breadcrumbs, options);
            writer.WritePropertyName(names.Wire("ShowedOn"));        JsonSerializer.Serialize(writer, value.ShowedOn, options);
            writer.WritePropertyName(names.Wire("Rules"));           JsonSerializer.Serialize(writer, value.Rules, options);
            writer.WritePropertyName(names.Wire("Group"));
            if (value.Group is { } g) writer.WriteStringValue(g.ToString()); else writer.WriteNullValue();
            writer.WritePropertyName(names.Wire("Renderer"));        writer.WriteStringValue(value.Renderer);
            writer.WritePropertyName(names.Wire("RendererOptions")); JsonSerializer.Serialize(writer, value.RendererOptions, options);
            writer.WritePropertyName(names.Wire("Options"));         JsonSerializer.Serialize(writer, value.Options, options);
            // Only when on, like Description only when set: every other attribute's wire shape is unchanged.
            if (value.CanAddNewReference)
            {
                writer.WritePropertyName(names.Wire("CanAddNewReference")); writer.WriteBooleanValue(true);
            }
        }

        /// <summary>
        /// Maps an on-wire property name back to the declared CLR name. Checks the naming
        /// policy's round-trip (Name → wireName) against every known field, then falls back
        /// to a case-insensitive comparison so STJ's default PascalCase output binds cleanly
        /// regardless of how the producer was configured.
        /// </summary>
        private static string ResolveClrName(string wireName, JsonSerializerOptions options, FieldNames names)
        {
            if ((options.PropertyNameCaseInsensitive || options.PropertyNamingPolicy is not null)
                && names.TryResolve(wireName, options.PropertyNameCaseInsensitive, out var clrName))
                return clrName;

            // Case-insensitive fallback — STJ's default behavior for object binding.
            return FieldNames.Unconverted.TryResolve(wireName, ignoreCase: true, out var known) ? known : wireName;
        }

        private static readonly string[] KnownFieldNames =
        [
            "Id", "Name", "Label", "Description", "Value", "DataType", "IsArray", "IsRequired",
            "IsReadOnly", "IsValueChanged", "Order", "Query", "Breadcrumb", "Breadcrumbs", "ShowedOn",
            "Rules", "Group", "Renderer", "RendererOptions", "Options", "CanAddNewReference",
        ];

        /// <summary>
        /// The known field names as one naming policy writes them, converted once per policy. Converting all 21 names
        /// through the policy for every property of every attribute was half of a save request's allocations (#701,
        /// PRD F5). A policy is expected to name a field the same way every time, as System.Text.Json's own metadata
        /// cache expects too.
        /// </summary>
        private sealed class FieldNames
        {
            private static readonly ConditionalWeakTable<JsonNamingPolicy, FieldNames> ByPolicy = new();

            /// <summary>The names as declared, for options without a policy and for the case-insensitive fallback.</summary>
            public static readonly FieldNames Unconverted = new(null);

            public static FieldNames For(JsonNamingPolicy? policy)
                => policy is null ? Unconverted : ByPolicy.GetValue(policy, static policy => new FieldNames(policy));

            private readonly Dictionary<string, string> wireByClr = new(StringComparer.Ordinal);
            private readonly Dictionary<string, string> clrByWire = new(StringComparer.Ordinal);
            private readonly Dictionary<string, string> clrByWireIgnoringCase = new(StringComparer.OrdinalIgnoreCase);

            private FieldNames(JsonNamingPolicy? policy)
            {
                // In declaration order, and the first field a wire name matches wins: what the loop over
                // KnownFieldNames that this replaces returned.
                foreach (var clrName in KnownFieldNames)
                {
                    var wireName = policy is null ? clrName : policy.ConvertName(clrName);
                    wireByClr[clrName] = wireName;
                    if (wireName is null)
                        continue;
                    clrByWire.TryAdd(wireName, clrName);
                    clrByWireIgnoringCase.TryAdd(wireName, clrName);
                }
            }

            public string Wire(string clrName) => wireByClr[clrName];

            public bool TryResolve(string wireName, bool ignoreCase, [MaybeNullWhen(false)] out string clrName)
                => (ignoreCase ? clrByWireIgnoringCase : clrByWire).TryGetValue(wireName, out clrName);
        }

        private static string? ReadNullableString(JsonElement el)
            => el.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined ? null : el.GetString();

        private static string RequireString(JsonElement root, string clrName)
        {
            foreach (var prop in root.EnumerateObject())
            {
                if (string.Equals(prop.Name, clrName, StringComparison.OrdinalIgnoreCase))
                    return prop.Value.ValueKind == JsonValueKind.String
                        ? prop.Value.GetString()!
                        : throw new JsonException($"PersistentObjectAttribute '{clrName}' must be a string");
            }
            throw new JsonException($"PersistentObjectAttribute is missing required string property '{clrName}'");
        }

        private static T? Deserialize<T>(JsonElement el, JsonSerializerOptions options)
            => el.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined
                ? default
                : el.Deserialize<T>(options);

        private static object? DeserializeValue(JsonElement el)
            => el.ValueKind switch
            {
                JsonValueKind.Null or JsonValueKind.Undefined => null,
                // Keep the raw JsonElement so downstream mapper code can inspect it with
                // the same code paths it uses for STJ-deserialized payloads.
                _ => el.Clone(),
            };
    }
}
