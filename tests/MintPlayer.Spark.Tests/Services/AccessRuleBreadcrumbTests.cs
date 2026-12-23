using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Tests._Infrastructure;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Services.Breadcrumb;
using MintPlayer.Spark.Testing;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// #283 regression (breadcrumbs must not disclose a row the caller may not read) with access rules in
/// play, and spike S8 of #460: breadcrumbs across three levels with three rules classes stay under the
/// session's 30-request cap and resolve each scope at most once per (type, action).
/// </summary>
/// <remarks>
/// The #283 fix itself is in <c>BreadcrumbResolver</c> (every referenced document passes the row
/// Read check before its label is rendered). What this adds is that the check it asks is the composed
/// one: a row hidden by any rule, an expression or a check, is redacted just the same.
/// </remarks>
public class AccessRuleBreadcrumbTests : SparkTestDriver
{
    /// <summary>The documents the tests store, so a relational store maps their tables (#777).</summary>
    protected override void ConfigureServices(IServiceCollection services) => services.AddSparkStoredType<BpPerson>().AddSparkStoredType<BpCar>().AddSparkStoredType<BpSpot>();

    public interface IBpSoftDeletable
    {
        bool IsDeleted { get; set; }
    }

    public class BpPerson : IBpSoftDeletable
    {
        public string? Id { get; set; }
        public string Name { get; set; } = string.Empty;
        public bool IsDeleted { get; set; }
    }

    public class BpCar : IBpSoftDeletable
    {
        public string? Id { get; set; }
        public string Plate { get; set; } = string.Empty;
        public string? Driver { get; set; }
        public bool IsDeleted { get; set; }
    }

    public class BpSpot
    {
        public string? Id { get; set; }
        public string Coordinates { get; set; } = string.Empty;
        public string? ParkedCar { get; set; }
    }

    /// <summary>Counts every resolved scope, per (type, action), across the rules classes.</summary>
    public sealed class CallCounter
    {
        public Dictionary<(string Rules, Type Type, string Action), int> Calls { get; } = [];

        public T Add<T>(string rules, AccessScopeContext context, T scope)
        {
            var key = (rules, context.EntityType, context.Action);
            Calls[key] = Calls.GetValueOrDefault(key) + 1;
            return scope;
        }
    }

    public sealed record Nothing;

    public sealed class SoftDeleteRules(CallCounter counter) : SparkAccessRules
    {
        private readonly CallCounter counter = counter;

        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<SoftDeleteRules, Nothing>((self, context, _) =>
                ValueTask.FromResult<Nothing?>(self.counter.Add(nameof(SoftDeleteRules), context, new Nothing())));
            rules.For<IBpSoftDeletable>().Using<Nothing>("Not deleted").Read((row, _) => row.IsDeleted != true).WriteAsRead();
        }
    }

    /// <summary>Restricts nothing: present so the budget is measured with three classes.</summary>
    public sealed class EveryRowRules(CallCounter counter) : SparkAccessRules
    {
        private readonly CallCounter counter = counter;

        protected override void Configure(AccessRulesBuilder rules)
        {
            rules.Scope<EveryRowRules, Nothing>((self, context, _) =>
                ValueTask.FromResult<Nothing?>(self.counter.Add(nameof(EveryRowRules), context, new Nothing())));
            rules.For<IBpSoftDeletable>().Using<Nothing>("Every row").Read((row, _) => true).WriteAsRead();
        }
    }

    public sealed class BlockedCarRules : SparkAccessRules
    {
        protected override void Configure(AccessRulesBuilder rules)
            => rules.For<BpCar>().Using("Not blocked").Check<BlockedCarRules>("The subject is a check after the read", (_, rows, _, _) =>
                ValueTask.FromResult<IReadOnlyCollection<BpCar>>([.. rows.Where(car => car.Plate != "BLOCKED")]));
    }

    private static EntityAttributeDefinition Scalar(string name) =>
        new() { Id = Guid.NewGuid(), Name = name, DataType = "string" };
    private static EntityAttributeDefinition Ref(string name, Type target) =>
        new() { Id = Guid.NewGuid(), Name = name, DataType = "Reference", ReferenceType = target.FullName };
    private static EntityTypeDefinition Def(Type clr, string breadcrumb, params EntityAttributeDefinition[] attrs) =>
        new() { Id = Guid.NewGuid(), Name = clr.Name, ClrType = clr.FullName!, Breadcrumb = breadcrumb, Attributes = attrs };

    private static (IBreadcrumbResolver Resolver, EntityTypeDefinition Spot, CallCounter Counter) Build()
    {
        var person = Def(typeof(BpPerson), "{Name}", Scalar("Name"));
        var car = Def(typeof(BpCar), "{Plate} ({Driver})", Scalar("Plate"), Ref("Driver", typeof(BpPerson)));
        var spot = Def(typeof(BpSpot), "{ParkedCar} ({Coordinates})", Scalar("Coordinates"), Ref("ParkedCar", typeof(BpCar)));
        EntityTypeDefinition[] defs = [person, car, spot];

        var loader = Substitute.For<IModelLoader>();
        loader.GetEntityTypes().Returns(defs);
        var byClr = defs.ToDictionary(d => d.ClrType!, d => d, StringComparer.Ordinal);
        loader.GetEntityTypeByClrType(Arg.Any<string>()).Returns(ci => byClr.GetValueOrDefault((string)ci[0]!));

        var counter = new CallCounter();
        var rowSecurity = DeclaredRules.RowSecurity(
            [typeof(SoftDeleteRules), typeof(EveryRowRules), typeof(BlockedCarRules)], services: counter);
        var resolver = new BreadcrumbResolver(loader, new BreadcrumbClosure(loader), rowSecurity, new SparkOptions());
        return (resolver, spot, counter);
    }

    private async Task SeedAsync(int n)
    {
        using var seed = OpenSession();
        for (var i = 0; i < n; i++)
        {
            await seed.StoreAsync(new BpPerson { Name = $"P{i}", IsDeleted = i == 1 }, $"people/{i}");
            await seed.StoreAsync(new BpCar { Plate = i == 2 ? "BLOCKED" : $"CAR-{i}", Driver = $"people/{i}", IsDeleted = i == 3 }, $"cars/{i}");
            await seed.StoreAsync(new BpSpot { Coordinates = $"{i},{i}", ParkedCar = $"cars/{i}" }, $"spots/{i}");
        }
        await seed.SaveChangesAsync();
    }

    [Fact]
    public async Task Issue283_a_reference_hidden_by_a_rule_renders_the_redacted_placeholder()
    {
        await SeedAsync(5);
        var (resolver, spot, _) = Build();
        using var session = OpenSession();
        var spots = (await session.LoadAsync<BpSpot>(Enumerable.Range(0, 5).Select(i => $"spots/{i}"))).Values.Cast<object>().ToList();

        var result = await resolver.ResolveAsync(session, spots, spot);

        result.Get("spots/0").Should().Be("CAR-0 (P0) (0,0)", "nothing hides this chain");
        result.Get("cars/1").Should().Be("CAR-1 (—)", "the soft-deleted driver is hidden by an expression");
        result.Get("spots/2").Should().Be("— (2,2)", "the blocked car is hidden by a check");
        result.Get("spots/3").Should().Be("— (3,3)", "the soft-deleted car is hidden by an expression");
        result.Get("people/2").Should().NotBe("P2", "a hidden car's driver is never reached through it");
    }

    [Fact]
    public async Task S8_breadcrumbs_with_three_rules_classes_stay_under_the_request_budget_and_resolve_each_scope_once_per_type_and_action()
    {
        const int n = 50;
        await SeedAsync(n);
        var (resolver, spot, counter) = Build();
        using var session = OpenSession();
        var spots = (await session.LoadAsync<BpSpot>(Enumerable.Range(0, n).Select(i => $"spots/{i}"))).Values.Cast<object>().ToList();

        var before = session.NumberOfRequests;
        await resolver.ResolveAsync(session, spots, spot);
        var added = session.NumberOfRequests - before;

        added.Should().Be(2, "one batched load per breadcrumb level (cars, then people) — rules add no request");
        session.NumberOfRequests.Should().BeLessThan(30);
        counter.Calls.Values.Should().OnlyContain(count => count == 1, "a scope is resolved once per (type, action)");
        counter.Calls.Keys.Select(k => k.Action).Distinct().Should().Equal("Read");
    }
}
