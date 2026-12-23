using MintPlayer.Spark.Abstractions.Authorization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Client;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;
using Raven.Client.Documents.Linq;
using PO = MintPlayer.Spark.Abstractions.PersistentObject;
using POA = MintPlayer.Spark.Abstractions.PersistentObjectAttribute;

[assembly: SparkLibraryAccessRules(typeof(MintPlayer.Spark.Tests.Endpoints.PersistentObject.NestedRefreshRules))]

namespace MintPlayer.Spark.Tests.Endpoints.PersistentObject;

/// <summary>
/// A refresh triggered from inside an AsDetail attribute — both shapes of it.
///
/// <para>
/// None of this was covered server-side before #413: <c>NestedTrigger.TryParse</c>,
/// <c>BuildNestedRow</c> and the row lift were reachable only from the Angular client, and the only
/// tests that exercised them at all were Angular specs asserting the path the client <em>sends</em>.
/// Nothing asserted the server <em>parses</em> it.
/// </para>
/// <para>
/// The two shapes are <c>Rows[1].Kind</c> for an array grid and <c>Gate.Mode</c> for a single
/// embedded object. The pair of tests that matter most are the mismatch ones: a path whose shape
/// disagrees with the model must resolve to nothing rather than to the wrong row.
/// </para>
/// </summary>
public class NestedRefreshEndpointTests(NestedRefreshEndpointTests.Host host)
    : SparkSharedTestDriver(host), IClassFixture<NestedRefreshEndpointTests.Host>, IDisposable
{
    private static readonly Guid PolicyTypeId = Guid.Parse("7e5f0000-0000-4000-8000-000000000101");
    private static readonly Guid GateTypeId = Guid.Parse("7e5f0000-0000-4000-8000-000000000102");
    private static readonly Guid RowTypeId = Guid.Parse("7e5f0000-0000-4000-8000-000000000103");

    /// <summary>
    /// One host for the class (M8 item 5). A refresh writes nothing; the cases that do store a
    /// policy get a server-assigned id and only ever load that id back.
    /// </summary>
    public sealed class Host : SparkSharedHost<NestedRefreshContext>
    {
        protected override SparkEndpointFactory<NestedRefreshContext> CreateFactory() => new(Database, [
            NestedRefreshModels.Policy(PolicyTypeId),
            NestedRefreshModels.Gate(GateTypeId),
            NestedRefreshModels.Row(RowTypeId),
        ]);
    }

    private readonly SparkClient _client = new(host.Factory.CreateClient(), ownsClient: true);

    public void Dispose() => _client.Dispose();

    /// <summary>
    /// The root object as the form posts it: AsDetail values travel as plain JSON under
    /// <c>value</c> — an object for the single gate, an array for the rows — because the client
    /// sends no <c>dataType</c> and the converter binds the base attribute.
    /// </summary>
    private static PO Policy(string gateMode, string? rowKind = "plain") => new()
    {
        Name = "NestedRefreshPolicy",
        ObjectTypeId = PolicyTypeId,
        Attributes =
        [
            new POA { Name = "Name", Value = "a policy" },
            new POA { Name = "Gate", Value = JsonDocument.Parse(
                $$"""{"Mode":"{{gateMode}}","Target":null,"Threshold":2}""").RootElement.Clone() },
            new POA { Name = "Rows", Value = JsonDocument.Parse(
                $$"""[{"Kind":"other","Note":"first"},{"Kind":"{{rowKind}}","Note":"second"}]""").RootElement.Clone() },
        ],
    };

    private async Task<(HttpStatusCode Status, JsonElement Body)> PostRefreshAsync(PO obj, string? triggeredBy)
    {
        var response = await _client.SendAsync(
            HttpMethod.Post,
            "/spark/po/refresh",
            JsonContent.Create(Wire.Typed(PolicyTypeId, new { persistentObject = obj, triggeredBy })),
            requiresAntiforgery: true);

        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, JsonDocument.Parse(text).RootElement.Clone());
    }

    private static JsonElement Result(JsonElement envelope) => envelope.GetProperty("result");

    private static JsonElement Attribute(JsonElement envelope, string name) =>
        Result(envelope).GetProperty("attributes")
            .EnumerateArray()
            .Single(a => a.GetProperty("name").GetString() == name);

    private static bool Has(JsonElement envelope, string name) =>
        Result(envelope).GetProperty("attributes")
            .EnumerateArray()
            .Any(a => a.GetProperty("name").GetString() == name);

    // ---- the single embedded object -------------------------------------------------------

    [Fact]
    public async Task A_single_embedded_object_is_addressed_without_an_index()
    {
        var (status, body) = await PostRefreshAsync(Policy("fixed"), "Gate.Mode");

        status.Should().Be(HttpStatusCode.OK);

        // The response describes the GATE, not the policy: the row's own attributes and nothing of
        // its parent's. This is what tells the client to apply it to the modal rather than the form.
        Has(body, "Target").Should().BeTrue();
        Has(body, "Name").Should().BeFalse();
    }

    [Fact]
    public async Task The_embedded_types_own_hook_reshapes_it()
    {
        var (_, fixedMode) = await PostRefreshAsync(Policy("fixed"), "Gate.Mode");
        var (_, autoMode) = await PostRefreshAsync(Policy("auto"), "Gate.Mode");

        // NestedRefreshGateActions, not NestedRefreshPolicyActions. The hook that owns a type's
        // shape is that type's own.
        Attribute(fixedMode, "Target").GetProperty("showedOn").GetString().Should().Be("Query, PersistentObject");
        Attribute(fixedMode, "Target").GetProperty("isRequired").GetBoolean().Should().BeTrue();
        Attribute(autoMode, "Target").GetProperty("showedOn").GetString().Should().Be("None");
    }

    [Fact]
    public async Task The_owning_object_reaches_the_hook_as_Parent()
    {
        // The gate hook copies its parent's Name onto an attribute of its own. Nothing else in the
        // request carries it, so the value proves obj.Parent was populated.
        var (_, body) = await PostRefreshAsync(Policy("fixed"), "Gate.Mode");

        Attribute(body, "ParentName").GetProperty("value").GetString().Should().Be("a policy");
    }

    // ---- the array grid, which must keep working -------------------------------------------

    [Fact]
    public async Task An_array_row_is_still_addressed_with_its_index()
    {
        var (status, body) = await PostRefreshAsync(Policy("auto", rowKind: "special"), "Rows[1].Kind");

        status.Should().Be(HttpStatusCode.OK);
        Has(body, "Note").Should().BeTrue();
        Has(body, "Name").Should().BeFalse();

        // Row 1 is the "special" one; row 0 is not. Addressing must pick the row it named.
        Attribute(body, "Note").GetProperty("value").GetString().Should().Be("second");
        Attribute(body, "Note").GetProperty("isReadOnly").GetBoolean().Should().BeTrue();
    }

    // ---- shape disagreements resolve to nothing --------------------------------------------

    [Fact]
    public async Task An_index_on_a_single_embedded_object_does_not_resolve()
    {
        // Gate is isArray: false. "Gate[0].Mode" is malformed rather than merely unusual, so it must
        // not reach the gate hook — it falls through to the root, whose hook does not know the
        // trigger and leaves the object alone.
        var (status, body) = await PostRefreshAsync(Policy("fixed"), "Gate[0].Mode");

        status.Should().Be(HttpStatusCode.OK);
        Has(body, "Name").Should().BeTrue();
        Has(body, "Target").Should().BeFalse();
    }

    [Fact]
    public async Task An_array_addressed_without_an_index_does_not_resolve()
    {
        // The inverse, and the sharper one: without the IsArray guard this would reach the
        // single-object reader and lift the whole array as if it were one row.
        var (status, body) = await PostRefreshAsync(Policy("auto"), "Rows.Kind");

        status.Should().Be(HttpStatusCode.OK);
        Has(body, "Name").Should().BeTrue();
        Has(body, "Note").Should().BeFalse();
    }

    [Fact]
    public async Task A_dotted_path_naming_something_that_is_not_an_AsDetail_reaches_the_root_hook()
    {
        // The grammar is permissive; the model decides. "Name.Whatever" parses as a nested trigger
        // and then fails to resolve, which is the fallthrough that makes widening the grammar safe.
        var (status, body) = await PostRefreshAsync(Policy("auto"), "Name.Whatever");

        status.Should().Be(HttpStatusCode.OK);
        Has(body, "Name").Should().BeTrue();
    }

    [Fact]
    public async Task A_bare_attribute_name_still_reaches_the_root_hook()
    {
        var (status, body) = await PostRefreshAsync(Policy("auto"), "Name");

        status.Should().Be(HttpStatusCode.OK);

        // The root hook stamps this, so its presence proves the root path ran rather than a nested
        // one silently swallowing the trigger.
        Attribute(body, "Summary").GetProperty("value").GetString().Should().Be("root hook ran");
    }

    // ---- redaction ---------------------------------------------------------------------------

    [Fact]
    public async Task A_refresh_inside_a_withheld_AsDetail_attribute_is_refused()
    {
        // NestedRefreshRules hides Gate for a policy named "secret". Redaction is
        // coarse — it can withhold the whole attribute and nothing finer — so the correct answer
        // for a refresh addressed inside it is "no", not a row scaffolded from the model.
        //
        // Without this the nested branch returns before ApplyRedactionOf and hands back a populated
        // gate, including anything the gate's own hook wrote onto it.
        var id = await SeedPolicyAsync("secret");
        var obj = Policy("fixed");
        obj.Id = id;

        var (status, _) = await PostRefreshAsync(obj, "Gate.Mode");

        status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_refresh_inside_a_visible_AsDetail_attribute_is_allowed_for_a_stored_object()
    {
        // The other half of the pair: the same request against a policy whose Gate is not withheld
        // must still work, or the guard above would be indistinguishable from "nested refresh is
        // broken for anything that exists in the database".
        var id = await SeedPolicyAsync("ordinary");
        var obj = Policy("fixed");
        obj.Id = id;

        var (status, body) = await PostRefreshAsync(obj, "Gate.Mode");

        status.Should().Be(HttpStatusCode.OK);
        Attribute(body, "Target").GetProperty("showedOn").GetString().Should().Be("Query, PersistentObject");
    }

    // ---- saving what the refresh reshaped -----------------------------------------------------

    [Fact]
    public async Task A_single_embedded_object_is_persisted_by_a_save()
    {
        // ⚠️ The regression this exists for wrote NOTHING and returned 200. The client resolved the
        // nested type out of the Query-gated catalogue, missed — an AsDetail row type has no rights
        // of its own — and posted the attribute as a raw dict under `value` instead of a nested
        // object. EntityMapper could not map that, and its conversion `catch` swallowed the
        // failure. Only reading the document afterwards showed it.
        //
        // So this test asserts against the DOCUMENT, never against the response. A save path that
        // silently drops a field passes every assertion made about what it returns.
        var created = await _client.CreatePersistentObjectAsync(PolicyWithGate("fixed", 75));

        using var session = host.Factory.OpenSession();
        var stored = await session.LoadAsync<NestedRefreshPolicy>(created.Id);

        stored.Gate.Should().NotBeNull();
        stored.Gate!.Mode.Should().Be("fixed");
        stored.Gate.Target.Should().Be(75);
    }

    [Fact]
    public async Task An_edit_to_a_single_embedded_object_is_persisted_by_an_update()
    {
        var created = await _client.CreatePersistentObjectAsync(PolicyWithGate("auto", null));

        var edited = PolicyWithGate("fixed", 90);
        edited.Id = created.Id;
        edited.Etag = created.Etag;
        await _client.UpdatePersistentObjectAsync(edited);

        using var session = host.Factory.OpenSession();
        var stored = await session.LoadAsync<NestedRefreshPolicy>(created.Id);

        stored.Gate!.Mode.Should().Be("fixed");
        stored.Gate.Target.Should().Be(90);
    }

    [Fact]
    public async Task A_rule_a_detail_rows_hook_imposes_is_NOT_enforced_on_save()
    {
        // Pinning a documented limitation rather than a desired behaviour, because the difference
        // matters to anyone writing a hook. At ROOT level, Spark re-runs the refresh hook while
        // validating a save, which is what makes an imposed rule real for a client that never calls
        // /refresh. That re-derivation does not descend into AsDetail rows.
        //
        // The gate hook makes Target required in fixed mode. This save omits it and succeeds. If
        // that ever changes, this test should fail and the guide's warning should be deleted with
        // it — until then, a rule inside a nested type has to be enforced by the owning type's save.
        var created = await _client.CreatePersistentObjectAsync(PolicyWithGate("fixed", target: null));

        created.Id.Should().NotBeNullOrEmpty();

        using var session = host.Factory.OpenSession();
        var stored = await session.LoadAsync<NestedRefreshPolicy>(created.Id);
        stored.Gate!.Target.Should().Be(null);
    }

    /// <summary>
    /// The save wire shape for a single embedded AsDetail: a nested PO under <c>Object</c>, which is
    /// what the edit form builds — deliberately NOT the flat dict the refresh path posts under
    /// <c>Value</c>.
    /// </summary>
    private static PO PolicyWithGate(string mode, double? target) => new()
    {
        Name = "NestedRefreshPolicy",
        ObjectTypeId = PolicyTypeId,
        Attributes =
        [
            new POA { Name = "Name", Value = "a policy" },
            new PersistentObjectAttributeAsDetail
            {
                Name = "Gate",
                DataType = "AsDetail",
                AsDetailType = typeof(NestedRefreshGate).FullName!,
                IsValueChanged = true,
                Object = new PO
                {
                    Name = "NestedRefreshGate",
                    ObjectTypeId = GateTypeId,
                    Attributes =
                    [
                        new POA { Name = "Mode", Value = mode, IsValueChanged = true },
                        new POA { Name = "Target", Value = target, IsValueChanged = true },
                        new POA { Name = "Threshold", Value = 2d, IsValueChanged = true },
                    ],
                },
            },
        ],
    };

    private async Task<string> SeedPolicyAsync(string name)
    {
        using var session = host.Factory.OpenSession();
        var policy = new NestedRefreshPolicy { Name = name };
        await session.StoreAsync(policy);
        await session.SaveChangesAsync();
        return policy.Id!;
    }
}

// ---- fixtures ------------------------------------------------------------------------------

public sealed class NestedRefreshPolicy
{
    public string? Id { get; set; }
    public string? Name { get; set; }
    public string? Summary { get; set; }
    public NestedRefreshGate? Gate { get; set; }
    public List<NestedRefreshRow> Rows { get; set; } = [];
}

/// <summary>A single embedded object — the shape #413 exists for.</summary>
public sealed class NestedRefreshGate
{
    public string? Mode { get; set; }
    public double? Target { get; set; }
    public double Threshold { get; set; }
    public string? ParentName { get; set; }
}

/// <summary>A row of an array grid — the shape that already worked, and must keep working.</summary>
public sealed class NestedRefreshRow
{
    public string? Kind { get; set; }
    public string? Note { get; set; }
}

public class NestedRefreshContext : SparkContext
{
    public IQueryable<NestedRefreshPolicy> NestedRefreshPolicies => Session.Query<NestedRefreshPolicy>();
}

public class NestedRefreshPolicyActions : DefaultPersistentObjectActions<NestedRefreshPolicy>
{
    public NestedRefreshPolicyActions(MintPlayer.Spark.Services.IEntityMapper mapper) : base(mapper) { }

    public override Task OnRefreshAsync(SparkRefreshArgs args)
    {
        args.PersistentObject["Summary"].Value = "root hook ran";
        return Task.CompletedTask;
    }
}

public class NestedRefreshGateActions : DefaultPersistentObjectActions<NestedRefreshGate>
{
    public NestedRefreshGateActions(MintPlayer.Spark.Services.IEntityMapper mapper) : base(mapper) { }

    public override Task OnRefreshAsync(SparkRefreshArgs args)
    {
        var obj = args.PersistentObject;
        var isFixed = obj["Mode"].Value?.ToString() == "fixed";

        obj["Target"].ShowedOn = isFixed ? EShowedOn.Query | EShowedOn.PersistentObject : EShowedOn.None;
        obj["Target"].IsRequired = isFixed;

        // Read-only context, proving the row is handed its owner.
        obj["ParentName"].Value = obj.Parent?["Name"].Value;

        return Task.CompletedTask;
    }
}

public class NestedRefreshRowActions : DefaultPersistentObjectActions<NestedRefreshRow>
{
    public NestedRefreshRowActions(MintPlayer.Spark.Services.IEntityMapper mapper) : base(mapper) { }

    public override Task OnRefreshAsync(SparkRefreshArgs args)
    {
        var obj = args.PersistentObject;
        obj["Note"].IsReadOnly = obj["Kind"].Value?.ToString() == "special";
        return Task.CompletedTask;
    }
}

public static class NestedRefreshModels
{
    public static EntityTypeFile Policy(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "NestedRefreshPolicy",
            ClrType = typeof(NestedRefreshPolicy).FullName!,
            Attributes =
            [
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Name", DataType = "string", Order = 1,
                    TriggersRefresh = ERefreshTrigger.Auto,
                },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Summary", DataType = "string", Order = 2 },
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Gate", DataType = "AsDetail", Order = 3,
                    AsDetailType = typeof(NestedRefreshGate).FullName!, IsArray = false,
                },
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Rows", DataType = "AsDetail", Order = 4,
                    AsDetailType = typeof(NestedRefreshRow).FullName!, IsArray = true,
                },
            ],
        }
    };

    public static EntityTypeFile Gate(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "NestedRefreshGate",
            ClrType = typeof(NestedRefreshGate).FullName!,
            Attributes =
            [
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Mode", DataType = "string", Order = 1,
                    TriggersRefresh = ERefreshTrigger.Auto,
                },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Target", DataType = "decimal", Order = 2 },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Threshold", DataType = "decimal", Order = 3 },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "ParentName", DataType = "string", Order = 4 },
            ],
        }
    };

    public static EntityTypeFile Row(Guid id) => new()
    {
        PersistentObject = new EntityTypeDefinition
        {
            Id = id,
            Name = "NestedRefreshRow",
            ClrType = typeof(NestedRefreshRow).FullName!,
            Attributes =
            [
                new EntityAttributeDefinition
                {
                    Id = Guid.NewGuid(), Name = "Kind", DataType = "string", Order = 1,
                    TriggersRefresh = ERefreshTrigger.Auto,
                },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Note", DataType = "string", Order = 2 },
            ],
        }
    };
}

/// <summary>The Gate of a secret policy is hidden.</summary>
public sealed class NestedRefreshRules : SparkAccessRules
{
    protected override void Configure(AccessRulesBuilder rules)
    {
        rules.For<NestedRefreshPolicy>().Using("Hidden Gate")
            .Hide(["Gate"], unless: (row, _) => row.Name != "secret");
    }
}
