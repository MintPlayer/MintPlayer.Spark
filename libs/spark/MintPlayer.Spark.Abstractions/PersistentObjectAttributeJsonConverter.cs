using System.Diagnostics.CodeAnalysis;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;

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
        /// <summary>
        /// What writing needs from the options, resolved on the first write. System.Text.Json creates one converter per
        /// options instance; the reference check keeps a converter that is shared anyway correct.
        /// </summary>
        private WriteState? writeState;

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

            var state = writeState;
            if (state is null || !ReferenceEquals(state.SerializerOptions, options))
                writeState = state = new WriteState(options);

            writer.WriteStartObject();
            WriteSharedFields(writer, value, state);
            writer.WriteEndObject();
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

        private static void WriteSharedFields(Utf8JsonWriter writer, PersistentObjectAttribute value, WriteState s)
        {
            writer.WritePropertyName(s.Id);              writer.WriteStringValue(value.Id);
            writer.WritePropertyName(s.Name);            writer.WriteStringValue(value.Name);
            writer.WritePropertyName(s.Label);           s.TranslatedStringField.Write(writer, value.Label);
            if (value.Description is not null)
            {
                writer.WritePropertyName(s.Description); s.TranslatedStringField.Write(writer, value.Description);
            }
            writer.WritePropertyName(s.Value);           s.ValueField.Write(writer, value.Value);
            writer.WritePropertyName(s.DataType);        writer.WriteStringValue(value.DataType);
            writer.WritePropertyName(s.IsArray);         writer.WriteBooleanValue(value.IsArray);
            writer.WritePropertyName(s.IsRequired);      writer.WriteBooleanValue(value.IsRequired);
            writer.WritePropertyName(s.IsReadOnly);      writer.WriteBooleanValue(value.IsReadOnly);
            writer.WritePropertyName(s.IsValueChanged);  writer.WriteBooleanValue(value.IsValueChanged);
            writer.WritePropertyName(s.Order);           writer.WriteNumberValue(value.Order);
            writer.WritePropertyName(s.Query);           writer.WriteStringValue(value.Query);
            writer.WritePropertyName(s.Breadcrumb);      writer.WriteStringValue(value.Breadcrumb);
            writer.WritePropertyName(s.Breadcrumbs);     s.BreadcrumbsField.Write(writer, value.Breadcrumbs);
            writer.WritePropertyName(s.ShowedOn);        JsonSerializer.Serialize(writer, value.ShowedOn, s.ShowedOnInfo);
            writer.WritePropertyName(s.Rules);           s.RulesField.Write(writer, value.Rules);
            writer.WritePropertyName(s.Group);
            // The writer's Guid overload writes the "D" format that Guid.ToString() returns, without the string.
            if (value.Group is { } g) writer.WriteStringValue(g); else writer.WriteNullValue();
            writer.WritePropertyName(s.Renderer);        writer.WriteStringValue(value.Renderer);
            writer.WritePropertyName(s.RendererOptions); s.RendererOptionsField.Write(writer, value.RendererOptions);
            writer.WritePropertyName(s.Options);         s.OptionsField.Write(writer, value.Options);
            // Only when on, like Description only when set: every other attribute's wire shape is unchanged.
            if (value.CanAddNewReference)
            {
                writer.WritePropertyName(s.CanAddNewReference); writer.WriteBooleanValue(true);
            }
        }

        /// <summary>
        /// The field names as the options write them, already encoded, and the metadata of every nested field's type.
        /// Writing used to look up the name in a dictionary and escape it for each of the 21 properties, and to resolve
        /// each nested field's type through <see cref="JsonSerializer.Serialize{TValue}(Utf8JsonWriter, TValue, JsonSerializerOptions)"/>
        /// (seven per attribute), for every attribute of every object a response carries (#701, Spike C). Serializing
        /// through the resolved <see cref="JsonTypeInfo{T}"/> is that same call without the lookup: the same converters,
        /// callbacks and run-time type of <c>Value</c>.
        /// </summary>
        private sealed class WriteState
        {
            public WriteState(JsonSerializerOptions options)
            {
                SerializerOptions = options;
                var names = FieldNames.For(options.PropertyNamingPolicy);
                JsonEncodedText Encode(string clrName) => JsonEncodedText.Encode(names.Wire(clrName), options.Encoder);

                Id = Encode("Id");
                Name = Encode("Name");
                Label = Encode("Label");
                Description = Encode("Description");
                Value = Encode("Value");
                DataType = Encode("DataType");
                IsArray = Encode("IsArray");
                IsRequired = Encode("IsRequired");
                IsReadOnly = Encode("IsReadOnly");
                IsValueChanged = Encode("IsValueChanged");
                Order = Encode("Order");
                Query = Encode("Query");
                Breadcrumb = Encode("Breadcrumb");
                Breadcrumbs = Encode("Breadcrumbs");
                ShowedOn = Encode("ShowedOn");
                Rules = Encode("Rules");
                Group = Encode("Group");
                Renderer = Encode("Renderer");
                RendererOptions = Encode("RendererOptions");
                Options = Encode("Options");
                CanAddNewReference = Encode("CanAddNewReference");

                TranslatedStringField = new NestedField<TranslatedString?>(options);
                ValueField = new NestedField<object?>(options);
                BreadcrumbsField = new NestedField<Dictionary<string, string?>?>(options);
                ShowedOnInfo = (JsonTypeInfo<EShowedOn>)options.GetTypeInfo(typeof(EShowedOn));
                RulesField = new NestedField<ValidationRule[]?>(options);
                RendererOptionsField = new NestedField<Dictionary<string, object>?>(options);
                OptionsField = new NestedField<IReadOnlyList<PersistentObjectAttributeOption>?>(options);
            }

            public JsonSerializerOptions SerializerOptions { get; }

            public JsonEncodedText Id { get; }
            public JsonEncodedText Name { get; }
            public JsonEncodedText Label { get; }
            public JsonEncodedText Description { get; }
            public JsonEncodedText Value { get; }
            public JsonEncodedText DataType { get; }
            public JsonEncodedText IsArray { get; }
            public JsonEncodedText IsRequired { get; }
            public JsonEncodedText IsReadOnly { get; }
            public JsonEncodedText IsValueChanged { get; }
            public JsonEncodedText Order { get; }
            public JsonEncodedText Query { get; }
            public JsonEncodedText Breadcrumb { get; }
            public JsonEncodedText Breadcrumbs { get; }
            public JsonEncodedText ShowedOn { get; }
            public JsonEncodedText Rules { get; }
            public JsonEncodedText Group { get; }
            public JsonEncodedText Renderer { get; }
            public JsonEncodedText RendererOptions { get; }
            public JsonEncodedText Options { get; }
            public JsonEncodedText CanAddNewReference { get; }

            public NestedField<TranslatedString?> TranslatedStringField { get; }
            public NestedField<object?> ValueField { get; }
            public NestedField<Dictionary<string, string?>?> BreadcrumbsField { get; }
            public JsonTypeInfo<EShowedOn> ShowedOnInfo { get; }
            public NestedField<ValidationRule[]?> RulesField { get; }
            public NestedField<Dictionary<string, object>?> RendererOptionsField { get; }
            public NestedField<IReadOnlyList<PersistentObjectAttributeOption>?> OptionsField { get; }
        }

        /// <summary>
        /// A nested field of a reference type: its type's metadata, and whether its converter writes null itself. When it
        /// does not, the serializer writes <c>null</c> without calling it, and so does <see cref="Write"/>, without the
        /// serializer: most attributes leave most of these fields null.
        /// </summary>
        private sealed class NestedField<T>
        {
            private readonly JsonTypeInfo<T> info;
            private readonly bool converterWritesNull;

            public NestedField(JsonSerializerOptions options)
            {
                info = (JsonTypeInfo<T>)options.GetTypeInfo(typeof(T));
                converterWritesNull = info.Converter is JsonConverter<T> { HandleNull: true };
            }

            public void Write(Utf8JsonWriter writer, T value)
            {
                if (value is null && !converterWritesNull)
                    writer.WriteNullValue();
                else
                    JsonSerializer.Serialize(writer, value, info);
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
