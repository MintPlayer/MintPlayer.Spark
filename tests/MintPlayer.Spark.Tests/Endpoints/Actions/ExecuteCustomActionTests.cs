using MintPlayer.Spark.Tests._Infrastructure;
using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Endpoints.Actions;
using MintPlayer.Spark.Exceptions;
using MintPlayer.Spark.Models;
using MintPlayer.Spark.Services;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Endpoints.Actions;

public class ExecuteCustomActionTests
{
    private readonly IModelLoader _modelLoader = Substitute.For<IModelLoader>();
    private readonly ICustomActionResolver _actionResolver = Substitute.For<ICustomActionResolver>();
    private readonly IPermissionService _permissions = Substitute.For<IPermissionService>();
    private readonly IDatabaseAccess _databaseAccess = Substitute.For<IDatabaseAccess>();
    private readonly IActionsCatalogueLoader _catalogueLoader = Substitute.For<IActionsCatalogueLoader>();
    private readonly ClientAccessor _sharedClientAccessor = new();
    private readonly RetryAccessor _retryAccessor;

    public ExecuteCustomActionTests()
    {
        _retryAccessor = new RetryAccessor(_sharedClientAccessor);
        // Default: the action is declared in actions.json (the M3 config gate). Tests that
        // probe the gate itself override this.
        _catalogueLoader.GetCatalogue().Returns(TestActions.WithCustom("Archive"));

        // These two used to be left unstubbed, and that was doing more than it looked like. An
        // unresolved clrType did not merely make row security permissive — it made the endpoint skip
        // the per-row gate ENTIRELY, because the guard was `clrType is not null`. So every test in
        // this class ran through the fail-open branch, and none of them exercised AreAllowedAsync.
        // Now that a declared-but-unresolvable clrType is refused (F2), they resolve, and the gate
        // runs for real against the permissive rule below.
        _typeResolver.Resolve(CarType.ClrType!).Returns(typeof(CarEntity));
        _typeResolver.Resolve(CompanyType.ClrType!).Returns(typeof(CompanyEntity));

        // D11 (#467): a selection is acted on only by a caller who may read the type.
        _permissions.IsAllowedAsync("Read", Arg.Any<string>(), Arg.Any<CancellationToken>()).Returns(true);

        // D12 (#467): a selection always names its query. Tests about dispatch rather than the query
        // name LoadedCarsQuery (NewContext fills it in), which cannot be re-run (an app stream), so the
        // selection takes the row-gated batched load these tests stub.
        _queryLoader.ResolveQuery(LoadedCarsQuery.Id.ToString()).Returns(LoadedCarsQuery);
    }

    private static readonly SparkQuery LoadedCarsQuery = new()
    {
        Id = Guid.Parse("eeee1111-2222-3333-4444-555566667777"),
        Name = "StreamedCars",
        Source = "Database.Cars",
        EntityType = "Car",
        Live = true,
        IsAppStream = true,
    };

    /// <summary>Stand-ins for the Fleet types the model definitions name; only their identity matters.</summary>
    private sealed class CarEntity { public string? Id { get; set; } }

    private sealed class CompanyEntity { public string? Id { get; set; } }

    private static readonly EntityTypeDefinition CarType = new()
    {
        Id = Guid.NewGuid(),
        Name = "Car",
        ClrType = "Fleet.Entities.Car",
    };

    /// <summary>The container of a sub-query - a DIFFERENT type from the one the action runs on.</summary>
    private static readonly EntityTypeDefinition CompanyType = new()
    {
        Id = Guid.NewGuid(),
        Name = "Company",
        ClrType = "Fleet.Replicated.Company",
    };

    [Fact]
    public async Task Returns_404_when_entity_type_cannot_be_resolved()
    {
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns((EntityTypeDefinition?)null);
        var endpoint = NewEndpoint();
        // Authenticated on purpose: M-3 makes an unknown type answer exactly as a DENIED one, and
        // for an anonymous caller that is 401. The 404 this asserts is the authenticated shape,
        // which is what makes "no such type" indistinguishable from "not yours".
        var context = NewContext(objectTypeId: "unknown", actionName: "Archive", authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Authorization_check_failure_for_anonymous_user_returns_401()
    {
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _permissions.EnsureAuthorizedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException(new SparkAccessDeniedException("denied")));

        var endpoint = NewEndpoint();
        var context = NewContext(objectTypeId: CarType.Id.ToString(), actionName: "Archive");

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    // Changed by audit M-3: an authenticated caller who is denied must be indistinguishable
    // from one asking for something that does not exist, or the status tells them the
    // resource is real. Anonymous callers still get 401 -- see the tests below, and the
    // login redirect depends on it.
    public async Task Authorization_check_failure_for_authenticated_user_returns_404()
    {
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _permissions.EnsureAuthorizedAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Task.FromException(new SparkAccessDeniedException("denied")));

        var endpoint = NewEndpoint();
        var context = NewContext(
            objectTypeId: CarType.Id.ToString(),
            actionName: "Archive",
            authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_action_absent_from_actions_json_is_404_even_if_a_class_exists()
    {
        // Security sweep M3: an ICustomAction present in a loaded assembly but not declared in
        // actions.json must not be executable — execution agrees with the listing.
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);
        _catalogueLoader.GetCatalogue().Returns(TestActions.Catalogue()); // no app layer

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest());

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Fact]
    public async Task A_client_action_is_400_and_never_runs_here_even_with_a_class_of_its_name()
    {
        // #753 G8: an action declared runsOn client runs in the browser; the server never executes it.
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("CopyStyle").Returns(action);
        _catalogueLoader.GetCatalogue().Returns(TestActions.Catalogue("""{ "CopyStyle": { "runsOn": "client" } }"""));

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "CopyStyle", body: new CustomActionRequest());

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.BadRequest);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    /// <summary>
    /// R4: a custom action's composed selection rule is enforced on a query invocation, before any
    /// database work and before the action runs.
    /// </summary>
    [Fact]
    public async Task A_selection_the_composed_rule_refuses_is_a_400_and_the_action_never_runs()
    {
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);
        _catalogueLoader.GetCatalogue().Returns(TestActions.Catalogue("""{ "Archive": { "selectionRule": "=1" } }"""));

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = ["cars/1", "cars/2"] }, authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.BadRequest);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    /// <summary>New, Edit and Delete belong to the framework: a class of that name never runs here.</summary>
    [Theory]
    [InlineData("New")]
    [InlineData("Edit")]
    [InlineData("Delete")]
    public async Task A_reserved_name_is_404_even_with_a_class_of_that_name(string name)
    {
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve(name).Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), name, body: new CustomActionRequest(), authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Fact]
    public async Task Returns_404_when_the_action_name_does_not_resolve_to_an_implementation()
    {
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("NoSuchAction").Returns((ICustomAction?)null);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "NoSuchAction");

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Happy_path_invokes_ExecuteAsync_with_server_loaded_row_checked_entities()
    {
        var action = Substitute.For<ICustomAction>();
        var parent = new MintPlayer.Spark.Abstractions.PersistentObject { Id = "cars/1", Name = "Alice's car (as submitted)", ObjectTypeId = CarType.Id, Attributes = [] };
        string[] selectedIds = ["cars/2"];

        // What the row-gated read path returns is what the action must receive — not the wire POs.
        var serverParent = new MintPlayer.Spark.Abstractions.PersistentObject { Id = "cars/1", Name = "Alice's car (server state)", ObjectTypeId = CarType.Id, Attributes = [] };
        var serverSelected = new MintPlayer.Spark.Abstractions.PersistentObject { Id = "cars/2", Name = "Second car (server state)", ObjectTypeId = CarType.Id, Attributes = [] };
        _databaseAccess.GetPersistentObjectAsync(CarType.Id, "cars/1").Returns(serverParent);
        // The selection is resolved in one batched pass (#327 M2); the parent keeps its own load.
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { serverSelected });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(),
            "Archive",
            body: new CustomActionRequest { Parent = parent, SelectedItemIds = selectedIds });

        var result = await endpoint.HandleAsync(context);

        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a =>
                a.Parent != null && a.Parent.Name == "Alice's car (server state)" &&
                // A row has no Name -- it is a projection. Breadcrumb is the display string, and it
                // still pins the property that matters: the action receives SERVER state, never the
                // object the client submitted.
                a.SelectedItems.Length == 1 && a.SelectedItems[0].Breadcrumb == "Second car (server state)" &&
                a.SubmittedParent != null && a.SubmittedParent.Name == "Alice's car (as submitted)" &&
                a.SubmittedSelectedItemIds.Length == 1),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_parent_the_row_gate_refuses_is_a_404_not_an_invocation()
    {
        var action = Substitute.For<ICustomAction>();
        var parent = new MintPlayer.Spark.Abstractions.PersistentObject { Id = "cars/999", Name = "Someone else's", ObjectTypeId = CarType.Id, Attributes = [] };
        // Row-gated load returns null for both "missing" and "not yours" — indistinguishable (M-3).
        _databaseAccess.GetPersistentObjectAsync(CarType.Id, "cars/999")
            .Returns((MintPlayer.Spark.Abstractions.PersistentObject?)null);

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { Parent = parent }, authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound,
            "holding the type-level action right must not let a caller point the action at any id");
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Fact]
    public async Task The_parent_is_loaded_under_the_route_type_not_the_client_supplied_type()
    {
        // Security sweep C3: the wire's Parent.ObjectTypeId is untrusted. Loading the parent under
        // it would gate the action against a different (possibly rule-free) type and, combined with
        // the id-to-type binding gap, smuggle a foreign document past every row rule. The load MUST
        // use the route's entity type (CarType), exactly as SelectedItems does.
        var action = Substitute.For<ICustomAction>();
        var foreignType = Guid.NewGuid();
        var parent = new MintPlayer.Spark.Abstractions.PersistentObject
        {
            Id = "cars/1", Name = "x", ObjectTypeId = foreignType, Attributes = [],
        };
        var serverParent = new MintPlayer.Spark.Abstractions.PersistentObject
        {
            Id = "cars/1", Name = "server", ObjectTypeId = CarType.Id, Attributes = [],
        };
        // Only the route-type load is stubbed; a load under the client-chosen type returns null.
        _databaseAccess.GetPersistentObjectAsync(CarType.Id, "cars/1").Returns(serverParent);

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { Parent = parent });

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
        await _databaseAccess.Received(1).GetPersistentObjectAsync(CarType.Id, "cars/1");
        await _databaseAccess.DidNotReceive().GetPersistentObjectAsync(foreignType, Arg.Any<string>());
        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.Parent != null && a.Parent.Name == "server"),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task A_selected_item_the_row_gate_refuses_is_a_404_not_an_invocation()
    {
        var action = Substitute.For<ICustomAction>();
        string[] selectedIds = ["cars/2", "cars/999"];
        // The batch omits a refused id rather than returning null for it — "missing", "foreign
        // collection" and "not yours" are deliberately indistinguishable. Two ids in, one row out:
        // the endpoint must refuse the whole request rather than act on the survivor.
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject>
            {
                new() { Id = "cars/2", Name = "Mine", ObjectTypeId = CarType.Id, Attributes = [] },
            });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds }, authenticated: true);

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Fact]
    public async Task An_id_less_parent_is_not_resolved_but_stays_available_as_submitted_values()
    {
        var action = Substitute.For<ICustomAction>();
        var unsaved = new MintPlayer.Spark.Abstractions.PersistentObject { Id = null, Name = "Unsaved form state", ObjectTypeId = CarType.Id, Attributes = [] };

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { Parent = unsaved });

        var result = await endpoint.HandleAsync(context);

        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a =>
                a.Parent == null &&
                a.SubmittedParent != null && a.SubmittedParent.Name == "Unsaved form state"),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Empty_body_forwards_null_parent_and_empty_selected_items()
    {
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest());

        var result = await endpoint.HandleAsync(context);

        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.Parent == null && a.SelectedItems.Length == 0),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    /// <summary>
    /// A retry raised by an action <b>leaves this endpoint</b> rather than being converted here.
    /// </summary>
    /// <remarks>
    /// <para>
    /// ⚠️ This fact used to assert a 449 with the full retry payload, and it was right to until the
    /// emit half moved into <c>SparkMiddleware</c>. It is not a weaker assertion now — it is the same
    /// property stated where it is actually true. This class constructs the endpoint and calls
    /// <c>HandleAsync</c> directly, so there is no middleware in the picture; a test expecting a 449
    /// here would be asserting something the endpoint no longer does, and could only be made to pass
    /// by putting the <c>catch</c> back.
    /// </para>
    /// <para>
    /// ⚠️ <b>The endpoint must still not swallow it.</b> This one has a catch-all for R2-M1 (log the
    /// detail, return a generic 500), and that clause carries
    /// <c>when (ex is not SparkRetryActionException)</c> for exactly this reason — no other
    /// retry-capable endpoint needs a filter, because no other one has a catch-all. Remove the filter
    /// and this fact fails with a 500 instead of the exception.
    /// </para>
    /// <para>
    /// The 449 itself is asserted end-to-end, through the real pipeline, by
    /// <c>RetryFromEveryHookTests.Custom_action_emits_a_retry</c>.
    /// </para>
    /// </remarks>
    [Fact]
    public async Task SparkRetryActionException_thrown_by_action_escapes_to_the_middleware()
    {
        var action = Substitute.For<ICustomAction>();
        action.When(a => a.ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>()))
            .Do(_ => throw new SparkRetryActionException(
                step: 2, title: "Confirm?", options: ["Yes", "No"],
                defaultOption: "No", persistentObject: null, message: "Are you sure?"));

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest());

        var thrown = (await new Func<Task>(() => endpoint.HandleAsync(context)).Should().ThrowExactlyAsync<SparkRetryActionException>()).Which;

        // The payload has to survive intact, because the middleware builds the envelope from it.
        thrown.Step.Should().Be(2);
        thrown.Title.Should().Be("Confirm?");
        thrown.Options.Should().Equal("Yes", "No");
        thrown.DefaultOption.Should().Be("No");
        thrown.RetryMessage.Should().Be("Are you sure?");
    }

    [Fact]
    public async Task RetryResults_in_the_request_are_forwarded_to_the_RetryAccessor()
    {
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest
        {
            RetryResults = [new RetryResult { Option = "Yes", Step = 0 }, new RetryResult { Option = "Proceed", Step = 1 }],
        });

        await endpoint.HandleAsync(context);

        _retryAccessor.AnsweredResults.Should().NotBeNull();
        _retryAccessor.AnsweredResults!.Should().HaveCount(2);
        _retryAccessor.AnsweredResults[0].Option.Should().Be("Yes");
        _retryAccessor.AnsweredResults[1].Option.Should().Be("Proceed");
    }

    [Fact]
    public async Task Generic_exception_thrown_by_action_returns_500_with_generic_error_message()
    {
        // R2-M1: ex.Message used to flow to the response body. RavenDB-internal
        // strings, index names, etc. leaked. Server logs full detail; client
        // sees "Operation failed".
        var action = Substitute.For<ICustomAction>();
        action.When(a => a.ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>()))
            .Do(_ => throw new InvalidOperationException("Raven/Index/Cars/ByCreatedBy not found"));

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest());

        var result = await endpoint.HandleAsync(context);
        var body = await ExecuteBodyAsync(result, context);

        context.Response.StatusCode.Should().Be(StatusCodes.Status500InternalServerError);
        using var doc = JsonDocument.Parse(body);
        var error = doc.RootElement.GetProperty("result").GetProperty("error").GetString();
        error.Should().Be("Operation failed",
            "R2-M1: server-side ex.Message must not flow to the public response body");
        body.Should().NotContain("Raven",
            "Raven-internal strings must not leak to the client");
    }

    [Fact]
    public async Task SparkAccessDeniedException_thrown_inside_action_maps_to_401_for_anonymous_user()
    {
        var action = Substitute.For<ICustomAction>();
        action.When(a => a.ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>()))
            .Do(_ => throw new SparkAccessDeniedException("denied inside action"));

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(CarType.Id.ToString(), "Archive", body: new CustomActionRequest());

        var result = await endpoint.HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.Unauthorized);
    }

    // ---- Selection batching (#327 M2) ---------------------------------------------------------

    private static MintPlayer.Spark.Abstractions.PersistentObject Row(string id) =>
        new() { Id = id, Name = id, ObjectTypeId = CarType.Id, Attributes = [] };

    [Fact]
    public async Task The_whole_selection_is_resolved_in_one_batched_call()
    {
        // The invariant that replaced the N+1: one call carrying every id, in submitted order —
        // not one call per id behind a lifted request ceiling.
        var action = Substitute.For<ICustomAction>();
        string[] selectedIds = ["cars/1", "cars/2", "cars/3"];

        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject>
            {
                Row("cars/1"), Row("cars/2"), Row("cars/3"),
            });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds });

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
        await _databaseAccess.Received(1).GetPersistentObjectsByIdAsync(
            CarType.Id,
            Arg.Is<IReadOnlyList<string>>(ids =>
                ids.Count == 3 && ids[0] == "cars/1" && ids[1] == "cars/2" && ids[2] == "cars/3"));
        await _databaseAccess.DidNotReceive().GetPersistentObjectAsync(CarType.Id, Arg.Any<string>());
    }

    [Fact]
    public async Task A_selection_the_batch_shrinks_is_refused_rather_than_partially_applied()
    {
        // The improvement over the prior art, which drops unresolvable rows with no exception and
        // no count check — so a bulk action there can act on 498 of 500 rows and report success.
        var action = Substitute.For<ICustomAction>();
        string[] selectedIds = ["cars/1", "cars/2", "cars/3"];

        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { Row("cars/1"), Row("cars/3") });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds }, authenticated: true);

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Fact]
    public async Task A_repeated_id_in_the_selection_is_not_a_refusal()
    {
        // The batch collapses duplicates, so the short-result check compares against the DISTINCT
        // count — otherwise selecting the same row twice would 404 the request.
        var action = Substitute.For<ICustomAction>();
        string[] selectedIds = ["cars/1", "cars/1"];

        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { Row("cars/1") });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds });

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.SelectedItems.Length == 1),
            Arg.Any<CancellationToken>());
    }

    /// <summary>
    /// #264 G4: the batched-load fallback projects the selected rows through the caller's query surface, as
    /// the re-run query does. It used the model's definition, so a Query-denied attribute reached the action
    /// as a column value. Red before the change: <c>Secret</c> was in the row.
    /// </summary>
    [Fact]
    public async Task A_fallback_selection_leaves_out_a_Query_denied_attribute()
    {
        var action = Substitute.For<ICustomAction>();
        var carType = new EntityTypeDefinition
        {
            Id = CarType.Id,
            Name = CarType.Name,
            ClrType = CarType.ClrType,
            Attributes =
            [
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Plate", DataType = "string", Order = 1 },
                new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Secret", DataType = "string", Order = 2 },
            ],
        };
        var surface = carType.ShallowCopy();
        surface.Attributes = [carType.Attributes[0]];
        _attributeRights.ForQueryAsync(carType, Arg.Any<CancellationToken>()).Returns(surface);

        var row = Row("cars/1");
        row.AddAttribute(new MintPlayer.Spark.Abstractions.PersistentObjectAttribute { Name = "Plate", Value = "1-ABC" });
        row.AddAttribute(new MintPlayer.Spark.Abstractions.PersistentObjectAttribute { Name = "Secret", Value = "s3cret" });
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { row });

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(carType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = ["cars/1"] });

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.SelectedItems.Length == 1
                && a.SelectedItems[0].Values.Any(v => v.Key == "Plate")
                && a.SelectedItems[0].Values.All(v => v.Key != "Secret")),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task An_id_less_selected_item_refuses_the_whole_request()
    {
        // An id-less selected item names no row and cannot be verified. Unlike an id-less PARENT
        // (which stays available as submitted values), it fails the request — batching must not
        // quietly turn it into a dropped element.
        var action = Substitute.For<ICustomAction>();
        string[] selectedIds = ["cars/1", ""];

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds }, authenticated: true);

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
        await action.DidNotReceiveWithAnyArgs().ExecuteAsync(default!, default);
    }

    [Theory]
    [InlineData(200, HttpStatusCode.OK)]
    [InlineData(201, HttpStatusCode.BadRequest)]
    public async Task The_selection_ceiling_is_enforced_at_two_hundred(int count, HttpStatusCode expected)
    {
        // Untested until #327 M2, which is exactly when it became tempting to raise: batching made
        // the selection one round-trip, but the ceiling bounds materialized WORK, not round-trips.
        var action = Substitute.For<ICustomAction>();
        var selectedIds = Enumerable.Range(1, count).Select(i => $"cars/{i}").ToArray();

        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(call => (IReadOnlyList<MintPlayer.Spark.Abstractions.PersistentObject>)
                [.. call.ArgAt<IReadOnlyList<string>>(1).Select(Row)]);

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var context = NewContext(CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = selectedIds });

        var result = await NewEndpoint().HandleAsync(context);

        (await ExecuteStatusAsync(result, context)).Should().Be(expected);
    }

    [Fact]
    public async Task Configure_marks_the_endpoint_with_RequireAntiforgeryTokenAttribute()
    {
        // TestServer instead of Kestrel — the test only inspects EndpointDataSource
        // metadata, no real HTTP needed. Kestrel's default 127.0.0.1:5000 binding
        // collides with parallel test processes / leftover sockets on CI runners.
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddRouting();
        var app = builder.Build();

        var routeBuilder = app.MapPost("/test-action", () => Results.Ok());
        InvokeConfigure<ExecuteCustomAction>(routeBuilder, app.Services);

        await app.StartAsync();
        try
        {
            var endpoints = app.Services
                .GetRequiredService<IEnumerable<EndpointDataSource>>()
                .SelectMany(ds => ds.Endpoints);

            endpoints.Any(e => e.Metadata.GetMetadata<RequireAntiforgeryTokenAttribute>() is not null)
                .Should().BeTrue();
        }
        finally
        {
            await app.StopAsync();
        }
    }

    private static void InvokeConfigure<TEndpoint>(RouteHandlerBuilder builder, IServiceProvider services)
        where TEndpoint : IEndpointBase
        => TEndpoint.Configure(builder, services);

    private readonly Raven.Client.Documents.Session.IAsyncDocumentSession _session =
        Substitute.For<Raven.Client.Documents.Session.IAsyncDocumentSession>();

    // Permissive by default: these tests exercise dispatch, not row rules. The row-action gate
    // has its own tests; a Substitute would return false for the unstubbed Task<bool> and refuse
    // every request that names a row.
    private readonly IRowSecurity _rowSecurity = new PermissiveRowSecurity();
    private readonly ISparkTypeResolver _typeResolver = Substitute.For<ISparkTypeResolver>();

    // Unstubbed by default, so ResolveQuery returns null and every test here takes the FALLBACK
    // materialization path — the batched load, projected. The re-execution path has its own tests,
    // which stub these two.
    private readonly IQueryLoader _queryLoader = Substitute.For<IQueryLoader>();
    private readonly IQueryExecutor _queryExecutor = Substitute.For<IQueryExecutor>();

    // Nothing denied by default: the caller's query surface is the model's. The G4 test narrows it.
    private readonly IAttributeRightsEnforcement _attributeRights = PassThroughAttributeRights();

    private static IAttributeRightsEnforcement PassThroughAttributeRights()
    {
        var rights = Substitute.For<IAttributeRightsEnforcement>();
        rights.ForQueryAsync(Arg.Any<EntityTypeDefinition>(), Arg.Any<CancellationToken>())
            .Returns(call => call.Arg<EntityTypeDefinition>());
        return rights;
    }

    // The gates live in CustomActionExecution since the MCP work (PRD D9); the endpoint maps its outcome.
    private ExecuteCustomAction NewEndpoint() =>
        new(_modelLoader,
            new CustomActionExecution(_modelLoader, _rowSecurity, _typeResolver, _actionResolver, _permissions, _retryAccessor, NullLogger<CustomActionExecution>.Instance, _databaseAccess, _session.AsSparkSession(), _catalogueLoader, _queryLoader,
                new SparkSelectionResolver(_queryExecutor, _databaseAccess, _permissions, _rowSecurity, _typeResolver, _session.AsSparkSession(), NullLogger<SparkSelectionResolver>.Instance, _attributeRights, TestQueryResultProjector.For(_session, _modelLoader)),
                new NothingDisabled(),
                new HttpContextAccessor()),
            _sharedClientAccessor, NullLogger<ExecuteCustomAction>.Instance,
            new HttpContextAccessor());

    /// <summary>
    /// These tests exercise dispatch, not the D13 gate (#460), which has its own tests against the
    /// real route table (<c>DisableActionsTests</c>): nothing is ever disabled here.
    /// </summary>
    private sealed class NothingDisabled : IDisabledActionsEvaluator
    {
        public Task ApplyOnLoadAsync(MintPlayer.Spark.Abstractions.PersistentObject obj) => Task.CompletedTask;

        public Task<IReadOnlyList<string>?> EvaluateQueryOnLoadAsync(
            object? actions, MintPlayer.Spark.Abstractions.SparkQuery query,
            MintPlayer.Spark.Abstractions.PersistentObject? parent, string? parentType)
            => Task.FromResult<IReadOnlyList<string>?>(null);

        public Task<IReadOnlySet<string>> EvaluateAsync(object? actions, IReadOnlyList<MintPlayer.Spark.Actions.DisableActionsItem> items)
            => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>());

        public Task ApplyOnNewAsync(MintPlayer.Spark.Abstractions.PersistentObject obj, MintPlayer.Spark.Abstractions.PersistentObject? parent)
            => Task.CompletedTask;

        public Task EnsureEnabledAsync(
            Type entityType, string actionName, IReadOnlyList<string> refusedBy, string? id, object? entity,
            MintPlayer.Spark.Abstractions.PersistentObject? parent = null)
            => Task.CompletedTask;

        public Task EnsureEnabledByNameAsync(
            Type? entityType, string entityName, string actionName, IReadOnlyList<string> refusedBy,
            MintPlayer.Spark.Abstractions.PersistentObject? parent = null)
            => Task.CompletedTask;

        public Task<IReadOnlyDictionary<string, object>> LoadEntitiesAsync(Type entityType, IReadOnlyCollection<string> ids)
            => Task.FromResult<IReadOnlyDictionary<string, object>>(new Dictionary<string, object>());

        public object? ResolveActions(Type? clrType, string entityName) => null;
    }

    private static DefaultHttpContext NewContext(
        string objectTypeId,
        string actionName,
        CustomActionRequest? body = null,
        bool authenticated = false)
    {
        var services = new ServiceCollection().AddLogging().BuildServiceProvider();
        var context = new DefaultHttpContext { RequestServices = services };
        // The typed endpoint reaches its context through IHttpContextAccessor (AsyncLocal, so per test flow).
        new HttpContextAccessor().HttpContext = context;

        if (authenticated)
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim(ClaimTypes.Name, "alice")], authenticationType: "TestScheme"));
        }

        // ⚠️ The type and the action name used to be route values. They are body fields now, and the
        // body is therefore never optional — an endpoint given none cannot tell what was asked and
        // refuses. `body: null` here still means "no parent, no selection", which is what the cases
        // that pass it are about; it no longer means "no request".
        var request = body ?? new CustomActionRequest();
        if (request.SelectedItemIds is { Length: > 0 } && request.QueryId is null)
            request.QueryId = LoadedCarsQuery.Id.ToString();
        request.ObjectTypeId = objectTypeId;
        request.ActionName = actionName;

        var json = JsonSerializer.Serialize(request, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
        var bytes = Encoding.UTF8.GetBytes(json);
        context.Request.Body = new MemoryStream(bytes);
        context.Request.ContentType = "application/json";
        context.Request.ContentLength = bytes.Length;

        context.Response.Body = new MemoryStream();
        return context;
    }

    private static async Task<HttpStatusCode> ExecuteStatusAsync(IResult result, HttpContext context)
    {
        await result.ExecuteAsync(context);
        return (HttpStatusCode)context.Response.StatusCode;
    }

    private static async Task<string> ExecuteBodyAsync(IResult result, HttpContext context)
    {
        await result.ExecuteAsync(context);
        context.Response.Body.Position = 0;
        return await new StreamReader(context.Response.Body).ReadToEndAsync();
    }
    // ----------------------------------------------------------------------------------
    // #327 - the sub-query's container travels with the action
    // ----------------------------------------------------------------------------------

    /// <summary>
    /// Arranges the two-type world a sub-query lives in: the action runs on Car, and the grid was
    /// rendered on a Company's detail page.
    /// </summary>
    private void ArrangeSubQuery(MintPlayer.Spark.Abstractions.PersistentObject? company)
    {
        _modelLoader.ResolveEntityType(CarType.Id.ToString()).Returns(CarType);
        _modelLoader.ResolveEntityType("Company").Returns(CompanyType);
        _databaseAccess.GetPersistentObjectAsync(CompanyType.Id, "companies/1").Returns(company);
    }

    [Fact]
    public async Task A_sub_querys_container_reaches_the_action_as_QueryParent()
    {
        var action = Substitute.For<ICustomAction>();
        var company = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "companies/1", Name = "Contoso", ObjectTypeId = CompanyType.Id, Attributes = [] };
        var selected = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "cars/2", Name = "A car", ObjectTypeId = CarType.Id, Attributes = [] };

        ArrangeSubQuery(company);
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { selected });
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(),
            "Archive",
            body: new CustomActionRequest
            {
                SelectedItemIds = ["cars/2"],
                ParentId = "companies/1",
                ParentType = "Company",
            });

        var result = await endpoint.HandleAsync(context);

        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a =>
                a.QueryParent != null && a.QueryParent.Name == "Contoso" &&
                a.QueryParentType == "Company" &&
                // Parent stays null: it names an object of THIS action's type, and a sub-query has
                // none. Expecting the company there is the confusion the separation prevents.
                a.Parent == null &&
                a.SelectedItems.Length == 1 && a.SelectedItems[0].Id == "cars/2"),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task The_container_is_loaded_under_its_own_type_not_the_route_type()
    {
        // The whole reason this is not just Parent. Loading a Company id under the Car type is what
        // the collection guard refuses - correctly - so the container resolves against the type the
        // request names, and safety comes from that type's own Read gate instead.
        var action = Substitute.For<ICustomAction>();
        var company = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "companies/1", Name = "Contoso", ObjectTypeId = CompanyType.Id, Attributes = [] };

        ArrangeSubQuery(company);
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject>());
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        await endpoint.HandleAsync(NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { ParentId = "companies/1", ParentType = "Company" }));

        await _databaseAccess.Received(1).GetPersistentObjectAsync(CompanyType.Id, "companies/1");
        await _databaseAccess.DidNotReceive().GetPersistentObjectAsync(CarType.Id, "companies/1");
    }

    [Fact]
    public async Task A_container_the_caller_may_not_read_refuses_the_request()
    {
        // GetPersistentObjectAsync applies the container type's own Read gate and row rule, so a
        // null here means "denied or absent" - indistinguishable on purpose. The action must not
        // run: it would otherwise act on rows in the context of a page the caller cannot open.
        var action = Substitute.For<ICustomAction>();
        ArrangeSubQuery(company: null);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/2"], ParentId = "companies/1", ParentType = "Company" },
            authenticated: true);

        var result = await endpoint.HandleAsync(context);

        await action.DidNotReceive().ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_unknown_container_type_refuses_rather_than_being_ignored()
    {
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(CarType.Id.ToString()).Returns(CarType);
        _modelLoader.ResolveEntityType("Nonexistent").Returns((EntityTypeDefinition?)null);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/2"], ParentId = "companies/1", ParentType = "Nonexistent" },
            authenticated: true);

        var result = await endpoint.HandleAsync(context);

        await action.DidNotReceive().ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_top_level_query_carries_no_container_and_that_is_not_an_error()
    {
        var action = Substitute.For<ICustomAction>();
        var selected = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "cars/2", Name = "A car", ObjectTypeId = CarType.Id, Attributes = [] };

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { selected });
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = ["cars/2"] });

        var result = await endpoint.HandleAsync(context);

        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.QueryParent == null && a.QueryParentType == null),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    // ----------------------------------------------------------------------------------
    // #327 M11 — a selection is re-materialized by re-running its query
    // ----------------------------------------------------------------------------------

    private static readonly SparkQuery CarsQuery = new()
    {
        Id = Guid.Parse("dddd1111-2222-3333-4444-555566667777"),
        Name = "AllCars",
        Source = "Database.Cars",
        EntityType = "Car",
    };

    private static QueryResultItem Row(string id, string plate) => new()
    {
        Id = id,
        Breadcrumb = plate,
        Values = [new QueryResultItemValue { Key = "LicensePlate", Value = plate }],
    };

    /// <summary>The query resolves, is re-executable, and returns the named rows.</summary>
    private void ArrangeReExecution(params QueryResultItem[] rows)
    {
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _queryLoader.ResolveQuery(CarsQuery.Id.ToString()).Returns(CarsQuery);
        _queryExecutor.OwnsItsOwnPaging(CarsQuery).Returns(false);
        _queryExecutor.ExecuteQueryAsync(
                CarsQuery, Arg.Any<Abstractions.PersistentObject?>(), Arg.Any<int>(), Arg.Any<int>(),
                Arg.Any<string?>(), Arg.Any<IReadOnlyCollection<string>?>(), Arg.Any<IReadOnlyList<QueryColumnFilter>?>(), Arg.Any<CancellationToken>())
            .Returns(new QueryResult
            {
                Columns = [], Items = rows, TotalItems = rows.Length, Skip = 0, Take = rows.Length,
            });
    }

    [Fact]
    public async Task A_selection_naming_its_query_is_re_executed_rather_than_loaded()
    {
        var action = Substitute.For<ICustomAction>();
        ArrangeReExecution(Row("cars/1", "1-ABC"), Row("cars/2", "2-DEF"));
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/1", "cars/2"], QueryId = CarsQuery.Id.ToString() });

        var result = await endpoint.HandleAsync(context);

        // The document load must not happen: it would re-derive rows the query already produced,
        // losing anything the query computed.
        await _databaseAccess.DidNotReceive().GetPersistentObjectsByIdAsync(
            Arg.Any<Guid>(), Arg.Any<IReadOnlyList<string>>());
        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.SelectedItems.Length == 2
                && a.SelectedItems[0].Breadcrumb == "1-ABC"),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task The_run_is_narrowed_to_the_submitted_ids()
    {
        var action = Substitute.For<ICustomAction>();
        ArrangeReExecution(Row("cars/2", "2-DEF"));
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        await endpoint.HandleAsync(NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/2"], QueryId = CarsQuery.Id.ToString() }));

        await _queryExecutor.Received(1).ExecuteQueryAsync(
            CarsQuery, Arg.Any<Abstractions.PersistentObject?>(), Arg.Any<int>(), Arg.Any<int>(),
            Arg.Any<string?>(),
            Arg.Is<IReadOnlyCollection<string>?>(ids => ids != null && ids.Count == 1 && ids.Contains("cars/2")),
            Arg.Any<IReadOnlyList<QueryColumnFilter>?>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task The_re_execution_is_given_the_sub_querys_container_as_the_querys_parent()
    {
        // Found by clicking it, not by a test: the first version passed `request.Parent` here. That
        // means an object of the ACTION's own type and is null on exactly the invocations that have
        // a container, so a sub-query was re-run with no parent — returning every row in the
        // collection, or throwing outright for a query that calls EnsureParent.
        //
        // The stubs below deliberately assert the parent argument. The earlier tests matched it with
        // Arg.Any, which is why they all passed while the feature was broken in the browser.
        var action = Substitute.For<ICustomAction>();
        var company = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "companies/1", Name = "Contoso", ObjectTypeId = CompanyType.Id, Attributes = [] };

        ArrangeReExecution(Row("cars/1", "1-ABC"));
        _modelLoader.ResolveEntityType("Company").Returns(CompanyType);
        _databaseAccess.GetPersistentObjectAsync(CompanyType.Id, "companies/1").Returns(company);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        await endpoint.HandleAsync(NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            {
                SelectedItemIds = ["cars/1"],
                QueryId = CarsQuery.Id.ToString(),
                ParentId = "companies/1",
                ParentType = "Company",
            }));

        await _queryExecutor.Received(1).ExecuteQueryAsync(
            CarsQuery,
            Arg.Is<Abstractions.PersistentObject?>(p => p != null && p.Id == "companies/1"),
            Arg.Any<int>(), Arg.Any<int>(), Arg.Any<string?>(),
            Arg.Any<IReadOnlyCollection<string>?>(), Arg.Any<IReadOnlyList<QueryColumnFilter>?>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task A_top_level_selection_re_runs_its_query_with_no_parent()
    {
        // The other half: no container, so the query must be re-run exactly as the grid ran it.
        var action = Substitute.For<ICustomAction>();
        ArrangeReExecution(Row("cars/1", "1-ABC"));
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        await endpoint.HandleAsync(NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/1"], QueryId = CarsQuery.Id.ToString() }));

        await _queryExecutor.Received(1).ExecuteQueryAsync(
            CarsQuery, Arg.Is<Abstractions.PersistentObject?>(p => p == null),
            Arg.Any<int>(), Arg.Any<int>(), Arg.Any<string?>(),
            Arg.Any<IReadOnlyCollection<string>?>(), Arg.Any<IReadOnlyList<QueryColumnFilter>?>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task A_query_over_another_type_is_refused_before_it_runs()
    {
        // The query id is client-supplied. It narrows; it must never hand this action rows of a type
        // it was not authorized on.
        var action = Substitute.For<ICustomAction>();
        var foreign = new SparkQuery
        { Id = CarsQuery.Id, Name = "People", Source = "Database.People", EntityType = "Person" };

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _queryLoader.ResolveQuery(foreign.Id.ToString()).Returns(foreign);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/1"], QueryId = foreign.Id.ToString() },
            authenticated: true);

        var result = await endpoint.HandleAsync(context);

        await action.DidNotReceive().ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>());
        await _queryExecutor.DidNotReceive().ExecuteQueryAsync(
            Arg.Any<SparkQuery>(), Arg.Any<Abstractions.PersistentObject?>(), Arg.Any<int>(), Arg.Any<int>(),
            Arg.Any<string?>(), Arg.Any<IReadOnlyCollection<string>?>(), Arg.Any<IReadOnlyList<QueryColumnFilter>?>(), Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_re_execution_that_returns_fewer_rows_refuses_the_whole_request()
    {
        // All-or-nothing survives the new path, and the comparison is against what the SOURCE
        // yielded — not against the submitted list zipped with results.
        var action = Substitute.For<ICustomAction>();
        ArrangeReExecution(Row("cars/1", "1-ABC"));   // two asked for, one returned
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/1", "cars/2"], QueryId = CarsQuery.Id.ToString() },
            authenticated: true);

        var result = await endpoint.HandleAsync(context);

        await action.DidNotReceive().ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_query_owning_its_own_paging_falls_back_to_the_load()
    {
        // SparkQueryPage cannot be asked for "the page containing these ids", so the framework must
        // not try — it branches on the declared shape and loads instead.
        var action = Substitute.For<ICustomAction>();
        var selected = new MintPlayer.Spark.Abstractions.PersistentObject
        { Id = "cars/1", Name = "A car", ObjectTypeId = CarType.Id, Attributes = [] };

        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _queryLoader.ResolveQuery(CarsQuery.Id.ToString()).Returns(CarsQuery);
        _queryExecutor.OwnsItsOwnPaging(CarsQuery).Returns(true);
        _databaseAccess.GetPersistentObjectsByIdAsync(CarType.Id, Arg.Any<IReadOnlyList<string>>())
            .Returns(new List<MintPlayer.Spark.Abstractions.PersistentObject> { selected });
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest
            { SelectedItemIds = ["cars/1"], QueryId = CarsQuery.Id.ToString() });

        var result = await endpoint.HandleAsync(context);

        await _databaseAccess.Received(1).GetPersistentObjectsByIdAsync(
            CarType.Id, Arg.Any<IReadOnlyList<string>>());
        await _queryExecutor.DidNotReceive().ExecuteQueryAsync(
            Arg.Any<SparkQuery>(), Arg.Any<Abstractions.PersistentObject?>(), Arg.Any<int>(), Arg.Any<int>(),
            Arg.Any<string?>(), Arg.Any<IReadOnlyCollection<string>?>(), Arg.Any<IReadOnlyList<QueryColumnFilter>?>(), Arg.Any<CancellationToken>());
        await action.Received(1).ExecuteAsync(
            Arg.Is<CustomActionArgs>(a => a.SelectedItems.Length == 1 && a.SelectedItems[0].Id == "cars/1"),
            Arg.Any<CancellationToken>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_selection_naming_no_query_is_a_400_and_the_action_never_runs()
    {
        // D12 (#467): the query's OnDisableActionsAsync decision must apply, so a selection names the
        // query it was ticked in. A direct POST without one used to fall back to the document load.
        var action = Substitute.For<ICustomAction>();
        _modelLoader.ResolveEntityType(Arg.Any<string>()).Returns(CarType);
        _actionResolver.Resolve("Archive").Returns(action);

        var endpoint = NewEndpoint();
        var context = NewContext(
            CarType.Id.ToString(), "Archive",
            body: new CustomActionRequest { SelectedItemIds = ["cars/1"], QueryId = string.Empty });

        var result = await endpoint.HandleAsync(context);

        await action.DidNotReceive().ExecuteAsync(Arg.Any<CustomActionArgs>(), Arg.Any<CancellationToken>());
        await _databaseAccess.DidNotReceive().GetPersistentObjectsByIdAsync(
            Arg.Any<Guid>(), Arg.Any<IReadOnlyList<string>>());
        (await ExecuteStatusAsync(result, context)).Should().Be(HttpStatusCode.BadRequest);
    }

}
