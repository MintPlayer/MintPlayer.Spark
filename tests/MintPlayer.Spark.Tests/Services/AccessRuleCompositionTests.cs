using System.Linq.Expressions;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;
using NSubstitute;
using Raven.Client.Documents;
using Raven.Client.Documents.Linq;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// #460 item 1, #912: the rules of several classes composed inside <see cref="RowSecurity"/>: AND by parameter
/// rebinding, constant folding, the rules that hold for the system too, the (type, action) memo,
/// and the <see cref="RowRuleKinds"/> split of spike S5.
/// </summary>
public class AccessRuleCompositionTests : RavenSparkTestDriver
{
    public interface IRpSoftDeletable
    {
        bool IsDeleted { get; set; }
    }

    public class RpCar : IRpSoftDeletable
    {
        public string? Id { get; set; }
        public string LicensePlate { get; set; } = string.Empty;
        public bool IsDeleted { get; set; }
    }

    public class RpTag : IRpSoftDeletable
    {
        public string? Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public bool IsDeleted { get; set; }
    }

    public class RpPlain
    {
        public string? Id { get; set; }
    }

    /// <summary>What an application would declare.</summary>
    public sealed class CarRules : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
            => rules.For<RpCar>().Using("Not hidden").Read((row, _) => row.LicensePlate != "HIDDEN").WriteAsRead();
    }

    /// <summary>What the soft-delete rules were asked.</summary>
    public sealed class Asked
    {
        public readonly Dictionary<(Type, string), int> Calls = [];
        public AccessScopeContext? LastContext;
    }

    public sealed record Rows(bool Deleted);

    public sealed class SoftDeleteRules(Asked asked) : SparkAccessRules
    {
        private readonly Asked asked = asked;

        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<SoftDeleteRules, Rows>((self, context, _) =>
            {
                var key = (context.EntityType, context.Action);
                self.asked.Calls[key] = self.asked.Calls.GetValueOrDefault(key) + 1;
                self.asked.LastContext = context;
                return ValueTask.FromResult<Rows?>(new(context.Deleted == SparkDeletedFilter.Include));
            });
            rules.For<IRpSoftDeletable>().Using<Rows>("Not deleted")
                .Read((row, rows) => rows.Deleted || row.IsDeleted != true)
                .WriteAsRead()
                .AlsoForTheSystem()
                .DoesNotDecideWho();
        }
    }

    public sealed class TenantSwitch
    {
        public bool DenyAll { get; set; }
    }

    public sealed record Tenant(bool Known);

    /// <summary>Decides who, and holds for people only.</summary>
    public sealed class TenantRules(TenantSwitch tenant) : SparkAccessRules
    {
        private readonly TenantSwitch tenant = tenant;

        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<TenantRules, Tenant>((self, _) => ValueTask.FromResult<Tenant?>(new(!self.tenant.DenyAll)));
            rules.For<RpTag>().Using<Tenant>("Own tenant").Read((row, me) => me.Known).WriteAsRead();
        }
    }

    public sealed class LockRules : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
            => rules.For<RpCar>().Using("Not locked").Check<LockRules>("Only an edit is refused", (_, rows, context, _) =>
                ValueTask.FromResult<IReadOnlyCollection<RpCar>>([.. rows.Where(row => context.Action != "Edit" || row.LicensePlate != "LOCKED")]));
    }

    private readonly Asked asked = new();
    private readonly TenantSwitch tenant = new();

    private RowSecurity Build(Type[] rules, IHttpContextAccessor? accessor = null, IRowRequestState? state = null)
        => DeclaredRules.RowSecurity([typeof(CarRules), .. rules], accessor, state ?? new RowRequestState(), asked, tenant);

    private static IHttpContextAccessor SystemContext() => new HttpContextAccessor
    {
        HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(SparkSystemContext.ClaimType, "test")], "test")),
        },
    };

    private async Task SeedCarsAsync() => await SeedAsync(async session =>
    {
        await session.StoreAsync(new RpCar { Id = "RpCars/1", LicensePlate = "A" });
        await session.StoreAsync(new RpCar { Id = "RpCars/2", LicensePlate = "B", IsDeleted = true });
        await session.StoreAsync(new RpCar { Id = "RpCars/3", LicensePlate = "HIDDEN" });
        await session.StoreAsync(new RpCar { Id = "RpCars/4", LicensePlate = "LOCKED" });
    });

    [Fact]
    public async Task The_filters_of_two_classes_AND_into_one_pushed_down_predicate()
    {
        await SeedCarsAsync();
        var rowSecurity = Build([typeof(SoftDeleteRules)]);
        using var session = Store.OpenAsyncSession();

        var composition = await rowSecurity.ComposeRowFilterAsync(session.Query<RpCar>(), typeof(RpCar), typeof(RpCar), "Query");
        var query = (IRavenQueryable<RpCar>)composition.Queryable;

        composition.Mode.Should().Be(RowFilterMode.PushedDown);
        query.ToString().Should().Contain("where (LicensePlate != $p0 and IsDeleted != $p1)");
        (await query.Select(c => c.Id).ToListAsync()).OrderBy(i => i).Should().Equal("RpCars/1", "RpCars/4");
    }

    public class RpCars_Overview : Raven.Client.Documents.Indexes.AbstractIndexCreationTask<RpCar>
    {
        public RpCars_Overview()
        {
            Map = cars => from c in cars select new { c.LicensePlate, c.IsDeleted };
            StoreAllFields(Raven.Client.Documents.Indexes.FieldStorage.Yes);
        }
    }

    public class VRpCar
    {
        public string? Id { get; set; }
        public string LicensePlate { get; set; } = string.Empty;
        public bool IsDeleted { get; set; }
    }

    public class VRpCarWithoutPlate
    {
        public string? Id { get; set; }
        public bool IsDeleted { get; set; }
    }

    [Fact]
    public async Task Issue285_the_composed_filter_pushes_down_onto_an_index_projection_that_carries_its_members()
    {
        await SeedCarsAsync();
        await new RpCars_Overview().ExecuteAsync(Store);
        WaitForIndexing(Store);
        var rowSecurity = Build([typeof(SoftDeleteRules)]);
        using var session = Store.OpenAsyncSession();

        var projected = session.Query<VRpCar, RpCars_Overview>().ProjectInto<VRpCar>();
        var composition = await rowSecurity.ComposeRowFilterAsync(projected, typeof(RpCar), typeof(VRpCar), "Query");

        composition.Mode.Should().Be(RowFilterMode.PushedDownOntoProjection);
        var rows = await ((IRavenQueryable<VRpCar>)composition.Queryable).ToListAsync();
        rows.Select(r => r.Id).OrderBy(i => i).Should().Equal("RpCars/1", "RpCars/4");

        var partial = session.Query<VRpCarWithoutPlate, RpCars_Overview>().ProjectInto<VRpCarWithoutPlate>();
        (await rowSecurity.ComposeRowFilterAsync(partial, typeof(RpCar), typeof(VRpCarWithoutPlate), "Query"))
            .Mode.Should().Be(RowFilterMode.ProjectionFallback, "LicensePlate is not on the projection: the post-filter stays the gate");
    }

    [Fact]
    public async Task Single_row_checks_compile_the_same_composed_filter_plus_the_checks()
    {
        var rowSecurity = Build([typeof(SoftDeleteRules), typeof(LockRules)]);

        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A" })).Should().BeTrue();
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A", IsDeleted = true })).Should().BeFalse();
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "HIDDEN" })).Should().BeFalse();
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "LOCKED" })).Should().BeTrue();
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Edit", new RpCar { LicensePlate = "LOCKED" })).Should().BeFalse(
            "a check refines per action");
    }

    [Fact]
    public async Task A_check_marks_the_composition_as_refined_so_paging_stays_in_memory()
    {
        var rowSecurity = Build([typeof(SoftDeleteRules), typeof(LockRules)]);
        using var session = Store.OpenAsyncSession();

        var composition = await rowSecurity.ComposeRowFilterAsync(session.Query<RpCar>(), typeof(RpCar), typeof(RpCar), "Query");

        composition.HasPerRowRefinement.Should().BeTrue();
        composition.CanPageInDatabase.Should().BeFalse();
    }

    [Fact]
    public async Task Constant_false_from_any_rule_short_circuits_and_constant_true_is_dropped()
    {
        using var session = Store.OpenAsyncSession();

        var permissive = Build([typeof(TenantRules)]);
        (await permissive.ComposeRowFilterAsync(session.Query<RpTag>(), typeof(RpTag), typeof(RpTag), "Query"))
            .Mode.Should().Be(RowFilterMode.NoRule, "a rule that is true for every row restricts nothing and is dropped");

        tenant.DenyAll = true;
        var denying = Build([typeof(SoftDeleteRules), typeof(TenantRules)]);
        var filter = await denying.GetFilterExpressionAsync(typeof(RpTag), "Query");
        filter!.Body.Should().BeOfType<ConstantExpression>();
        ((ConstantExpression)filter.Body).Value.Should().Be(false);
        (await denying.ComposeRowFilterAsync(session.Query<RpTag>(), typeof(RpTag), typeof(RpTag), "Query"))
            .Mode.Should().Be(RowFilterMode.ConstantPredicate);
    }

    [Fact]
    public async Task The_system_context_keeps_only_the_rules_that_hold_for_the_system_too()
    {
        var rowSecurity = Build([typeof(SoftDeleteRules), typeof(LockRules)], SystemContext());

        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "HIDDEN" })).Should().BeTrue(
            "the application's rule scopes viewers, not the system");
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Edit", new RpCar { LicensePlate = "LOCKED" })).Should().BeTrue(
            "the lock rule says nothing about the system");
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A", IsDeleted = true })).Should().BeFalse(
            "soft deletion holds for the system too, so background work does not see deleted rows");
        asked.LastContext!.IsSystemContext.Should().BeTrue();

        var plain = Build([], SystemContext());
        using var session = Store.OpenAsyncSession();
        (await plain.ComposeRowFilterAsync(session.Query<RpCar>(), typeof(RpCar), typeof(RpCar), "Query"))
            .Mode.Should().Be(RowFilterMode.SystemContext, "no rule holds for the system");
    }

    [Fact]
    public async Task A_scope_is_resolved_once_per_type_and_action_per_request_and_sees_the_request_flags()
    {
        var rowSecurity = Build([typeof(SoftDeleteRules)], state: new RowRequestState { Deleted = SparkDeletedFilter.Include });

        for (var i = 0; i < 25; i++)
            await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A", IsDeleted = true });
        await rowSecurity.IsAllowedAsync(typeof(RpTag), "Read", new RpTag());

        asked.Calls[(typeof(RpCar), "Read")].Should().Be(1);
        asked.Calls[(typeof(RpTag), "Read")].Should().Be(1);
        asked.LastContext!.Deleted.Should().Be(SparkDeletedFilter.Include);
        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A", IsDeleted = true }))
            .Should().BeTrue("the rule honoured the request's deleted=include");
    }

    [Fact]
    public async Task The_deleted_mode_applies_only_to_the_type_it_was_asked_for()
    {
        // A deleted answer opened from the recycle bin (deleted: only) resolves its live question in
        // the same request; the mode must not hide that question.
        var rowSecurity = Build([typeof(SoftDeleteRules)],
            state: new RowRequestState { Deleted = SparkDeletedFilter.Include, DeletedScopeClrType = typeof(RpCar).FullName });

        (await rowSecurity.IsAllowedAsync(typeof(RpCar), "Read", new RpCar { LicensePlate = "A", IsDeleted = true }))
            .Should().BeTrue("the scoped type sees the request's deleted=include");
        asked.LastContext!.Deleted.Should().Be(SparkDeletedFilter.Include);

        (await rowSecurity.IsAllowedAsync(typeof(RpTag), "Read", new RpTag { IsDeleted = true }))
            .Should().BeFalse("another type in the same request sees live rows only");
        asked.LastContext!.Deleted.Should().Be(SparkDeletedFilter.Exclude);
    }

    [Fact]
    public void An_add_on_endpoint_scopes_the_deleted_mode_to_its_own_type()
    {
        // The History endpoints load a deleted row's revision; its live references must still resolve.
        IRowRequestState state = new RowRequestState();
        MintPlayer.Spark.Endpoints.ISparkAddOnEndpoints addOn = new MintPlayer.Spark.Endpoints.SparkAddOnEndpoints(
            Substitute.For<MintPlayer.Spark.Abstractions.ClientOperations.IClientAccessor>(), Substitute.For<IModelLoader>(), state);

        addOn.UseDeletedFilter(SparkDeletedFilter.Only,
            new EntityTypeDefinition { Id = Guid.NewGuid(), Name = "RpCar", ClrType = typeof(RpCar).FullName });

        state.DeletedFor(typeof(RpCar)).Should().Be(SparkDeletedFilter.Only);
        state.DeletedFor(typeof(RpTag)).Should().Be(SparkDeletedFilter.Exclude);
    }

    [Fact]
    public void S5_row_rule_kinds_tell_rules_that_decide_who_from_other_filters()
    {
        var rowSecurity = Build([typeof(SoftDeleteRules), typeof(TenantRules), typeof(LockRules)]);

        rowSecurity.GetRowRuleKinds(typeof(RpPlain)).Should().Be(RowRuleKinds.None);
        rowSecurity.HasRowRule(typeof(RpPlain)).Should().BeFalse();

        var softOnly = Build([typeof(SoftDeleteRules)]).GetRowRuleKinds(typeof(RpTag));
        softOnly.Should().Be(RowRuleKinds.Filter);
        softOnly.RefusesAuthorPagedTotals().Should().BeFalse("a filter that does not decide who does not refuse SparkQueryPage");

        var tag = rowSecurity.GetRowRuleKinds(typeof(RpTag));
        tag.Should().Be(RowRuleKinds.Filter | RowRuleKinds.DecidesWho);
        tag.RefusesAuthorPagedTotals().Should().BeTrue();

        var car = rowSecurity.GetRowRuleKinds(typeof(RpCar));
        car.Should().Be(RowRuleKinds.Filter | RowRuleKinds.Refinement | RowRuleKinds.DecidesWho);
        car.RefusesAuthorPagedTotals().Should().BeTrue();
    }
}
