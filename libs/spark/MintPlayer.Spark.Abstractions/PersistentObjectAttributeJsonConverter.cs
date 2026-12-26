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
/// plain base class. Both directions work on the reader and the writer directly, with the names and
/// nested metadata resolved once per options instance (#701 Spike C for writing,
/// docs/stj_source_generation_PRD.md S2 for reading).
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

            // Read straight from the reader (docs/stj_source_generation_PRD.md S2). This used to buffer every attribute
            // into a JsonDocument, scan it for the discriminator, bind each field from the document and clone the value
            // out of it; an AsDetail attribute was then deserialized from the document a second time.
            //
            // CanConvert returns false for the subclass, so deserializing an AsDetail attribute here does not re-enter
            // this converter: System.Text.Json binds the subclass with its default converter, derived members included.
            // The base cannot go that way (the factory matches it, so it would loop), so it is bound by hand below.
            if (IsAsDetail(reader))
                return JsonSerializer.Deserialize<PersistentObjectAttributeAsDetail>(ref reader, options);

            var state = readState;
            if (state is null || !ReferenceEquals(state.SerializerOptions, options))
                readState = state = new ReadState(options);

            return ReadBase(ref reader, state);
        }

        /// <summary>
        /// The discriminator: the first <c>dataType</c> property (any casing) with a string value, on this object only.
        /// <paramref name="probe"/> is a copy of the reader, so the scan does not move the caller's position. A custom
        /// converter always receives its whole value, so the copy can read ahead to the object's end.
        /// </summary>
        private static bool IsAsDetail(Utf8JsonReader probe)
        {
            while (probe.Read() && probe.TokenType == JsonTokenType.PropertyName)
            {
                var isDataType = NameEqualsIgnoringCase(ref probe, "DataType"u8);
                probe.Read();
                if (isDataType && probe.TokenType == JsonTokenType.String)
                    return probe.ValueTextEquals("AsDetail"u8);
                SkipValue(ref probe);
            }
            return false;
        }

        /// <summary>
        /// Skips the current value. <see cref="Utf8JsonReader.Skip"/> refuses a reader that is not on its final block, which
        /// is every reader a stream feeds (a request body, a client's response), even though a converter always holds its
        /// whole value; <see cref="Utf8JsonReader.TrySkip"/> works on it, and fails only if data were missing.
        /// </summary>
        private static void SkipValue(ref Utf8JsonReader reader)
        {
            if (!reader.TrySkip())
                throw new JsonException("Unexpected end of JSON inside a PersistentObjectAttribute");
        }

        /// <summary>
        /// Whether the current property name equals <paramref name="asciiName"/>, ignoring ASCII case: what
        /// <see cref="StringComparison.OrdinalIgnoreCase"/> answers for an ASCII name, without making the string.
        /// </summary>
        private static bool NameEqualsIgnoringCase(ref Utf8JsonReader reader, ReadOnlySpan<byte> asciiName)
        {
            if (!reader.ValueIsEscaped && !reader.HasValueSequence)
                return System.Text.Ascii.EqualsIgnoreCase(reader.ValueSpan, asciiName);
            return string.Equals(reader.GetString(), System.Text.Encoding.UTF8.GetString(asciiName), StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Hand-binds a <see cref="PersistentObjectAttribute"/>, field by field, as the default object converter would:
        /// names in any casing and through the options' policy, unknown members skipped, the last occurrence of a field
        /// winning. Round-tripping through <c>JsonSerializer.Deserialize&lt;PersistentObjectAttribute&gt;</c> would loop via
        /// the factory.
        /// </summary>
        private static PersistentObjectAttribute ReadBase(ref Utf8JsonReader reader, ReadState s)
        {
            var attr = new PersistentObjectAttribute { Name = string.Empty };
            string? name = null;

            while (reader.Read())
            {
                if (reader.TokenType == JsonTokenType.EndObject)
                    break;

                // The required name: the first property called "name" in any casing, whatever the policy.
                if (name is null && NameEqualsIgnoringCase(ref reader, "name"u8))
                {
                    reader.Read();
                    if (reader.TokenType != JsonTokenType.String)
                        throw new JsonException("PersistentObjectAttribute 'name' must be a string");
                    name = reader.GetString()!;
                    continue;
                }

                var clrName = s.ResolveClrName(ref reader);
                reader.Read();
                switch (clrName)
                {
                    case "Id":              attr.Id             = reader.GetString(); break;
                    case "Label":           attr.Label          = s.Read(ref reader, s.TranslatedStringInfo); break;
                    case "Description":     attr.Description    = s.Read(ref reader, s.TranslatedStringInfo); break;
                    case "Value":           attr.Value          = ReadValue(ref reader); break;
                    case "DataType":        attr.DataType       = reader.GetString() ?? "string"; break;
                    case "IsArray":         attr.IsArray        = reader.GetBoolean(); break;
                    case "IsRequired":      attr.IsRequired     = reader.GetBoolean(); break;
                    case "IsReadOnly":      attr.IsReadOnly     = reader.GetBoolean(); break;
                    case "IsValueChanged":  attr.IsValueChanged = reader.GetBoolean(); break;
                    case "Order":           attr.Order          = reader.GetInt32(); break;
                    case "Query":           attr.Query          = reader.GetString(); break;
                    case "Breadcrumb":      attr.Breadcrumb     = reader.GetString(); break;
                    case "Breadcrumbs":     attr.Breadcrumbs    = s.Read(ref reader, s.BreadcrumbsInfo); break;
                    case "ShowedOn":        attr.ShowedOn       = s.Read(ref reader, s.ShowedOnInfo); break;
                    case "Rules":           attr.Rules          = s.Read(ref reader, s.RulesInfo) ?? []; break;
                    case "Group":           attr.Group          = s.Read(ref reader, s.GroupInfo); break;
                    case "Renderer":        attr.Renderer       = reader.GetString(); break;
                    case "RendererOptions": attr.RendererOptions = s.Read(ref reader, s.RendererOptionsInfo); break;
                    case "Options":         attr.Options        = s.Read(ref reader, s.OptionsInfo); break;
                    case "CanAddNewReference": attr.CanAddNewReference = reader.TokenType == JsonTokenType.True; break;
                    case "LookupReferenceType": attr.LookupReferenceType = reader.GetString(); break;
                    // "Name" (bound above) and anything unknown.
                    default:                SkipValue(ref reader); break;
                }
            }

            attr.Name = name ?? throw new JsonException("PersistentObjectAttribute is missing required string property 'name'");
            return attr;
        }

        /// <summary>
        /// The raw value as a <see cref="JsonElement"/> of its own, so downstream mapper code inspects it with the same code
        /// paths it uses for System.Text.Json-deserialized payloads. One copy of the value's bytes, where buffering the
        /// attribute and cloning the value out of it made two.
        /// </summary>
        private static object? ReadValue(ref Utf8JsonReader reader)
            => reader.TokenType == JsonTokenType.Null ? null : JsonElement.ParseValue(ref reader);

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
        /// What reading needs from the options, resolved on the first read: the name lookups for the options' policy and
        /// casing, and the metadata of every nested field's type. The read-side twin of <see cref="WriteState"/>.
        /// </summary>
        private ReadState? readState;

        private sealed class ReadState
        {
            private readonly bool ignoreCase;
            private readonly bool usePolicyNames;
            private readonly Dictionary<string, string>.AlternateLookup<ReadOnlySpan<char>> policyNames;
            private readonly Dictionary<string, string>.AlternateLookup<ReadOnlySpan<char>> fallbackNames;

            public ReadState(JsonSerializerOptions options)
            {
                SerializerOptions = options;
                ignoreCase = options.PropertyNameCaseInsensitive;
                usePolicyNames = options.PropertyNameCaseInsensitive || options.PropertyNamingPolicy is not null;
                policyNames = FieldNames.For(options.PropertyNamingPolicy).Lookup(ignoreCase);
                fallbackNames = FieldNames.Unconverted.Lookup(ignoreCase: true);

                TranslatedStringInfo = Info<TranslatedString?>(options);
                BreadcrumbsInfo = Info<Dictionary<string, string?>?>(options);
                ShowedOnInfo = Info<EShowedOn>(options);
                RulesInfo = Info<ValidationRule[]?>(options);
                GroupInfo = Info<Guid?>(options);
                RendererOptionsInfo = Info<Dictionary<string, object>?>(options);
                OptionsInfo = Info<PersistentObjectAttributeOption[]?>(options);
            }

            public JsonSerializerOptions SerializerOptions { get; }

            public JsonTypeInfo<TranslatedString?> TranslatedStringInfo { get; }
            public JsonTypeInfo<Dictionary<string, string?>?> BreadcrumbsInfo { get; }
            public JsonTypeInfo<EShowedOn> ShowedOnInfo { get; }
            public JsonTypeInfo<ValidationRule[]?> RulesInfo { get; }
            public JsonTypeInfo<Guid?> GroupInfo { get; }
            public JsonTypeInfo<Dictionary<string, object>?> RendererOptionsInfo { get; }
            public JsonTypeInfo<PersistentObjectAttributeOption[]?> OptionsInfo { get; }

            private static JsonTypeInfo<T> Info<T>(JsonSerializerOptions options) => (JsonTypeInfo<T>)options.GetTypeInfo(typeof(T));

            /// <summary>A nested field: <c>null</c> reads as the type's default, as reading it from an element did.</summary>
            public T? Read<T>(ref Utf8JsonReader reader, JsonTypeInfo<T> info)
                => reader.TokenType == JsonTokenType.Null ? default : JsonSerializer.Deserialize(ref reader, info);

            /// <summary>
            /// Maps the current property name to its declared CLR name: through the options' policy (in their casing) when
            /// they have one or ignore case, then case-insensitively, as System.Text.Json binds an object by default. The
            /// name is matched as characters on the stack; only a name too long for the buffer becomes a string.
            /// </summary>
            public string? ResolveClrName(ref Utf8JsonReader reader)
            {
                const int MaxStackName = 128;
                var byteLength = reader.HasValueSequence ? reader.ValueSequence.Length : reader.ValueSpan.Length;
                if (byteLength > MaxStackName)
                    return Resolve(reader.GetString().AsSpan());

                Span<char> buffer = stackalloc char[MaxStackName];
                return Resolve(buffer[..reader.CopyString(buffer)]);
            }

            private string? Resolve(ReadOnlySpan<char> wireName)
            {
                if (usePolicyNames && policyNames.TryGetValue(wireName, out var clrName))
                    return clrName;
                return fallbackNames.TryGetValue(wireName, out var known) ? known : null;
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
            if (value.LookupReferenceType is not null)
            {
                writer.WritePropertyName(s.LookupReferenceType); writer.WriteStringValue(value.LookupReferenceType);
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
                LookupReferenceType = Encode("LookupReferenceType");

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
            public JsonEncodedText LookupReferenceType { get; }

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

        private static readonly string[] KnownFieldNames =
        [
            "Id", "Name", "Label", "Description", "Value", "DataType", "IsArray", "IsRequired",
            "IsReadOnly", "IsValueChanged", "Order", "Query", "Breadcrumb", "Breadcrumbs", "ShowedOn",
            "Rules", "Group", "Renderer", "RendererOptions", "Options", "CanAddNewReference",
            "LookupReferenceType",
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

            /// <summary>Wire name → CLR name, looked up by characters, so a name read into a span needs no string.</summary>
            public Dictionary<string, string>.AlternateLookup<ReadOnlySpan<char>> Lookup(bool ignoreCase)
                => (ignoreCase ? clrByWireIgnoringCase : clrByWire).GetAlternateLookup<ReadOnlySpan<char>>();
        }
    }
}
