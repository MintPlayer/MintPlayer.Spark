using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Services;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// The attribute-rights answers are memoised per request and asked for every object a request presents, AsDetail rows
/// included. As <c>async Task&lt;T&gt;</c> methods, every memoised answer still allocated a new task (#701, PRD F7).
/// </summary>
public class AttributeRightsEnforcementAllocationTests
{
    [Fact]
    public void A_memoised_answer_allocates_nothing()
    {
        var definition = new EntityTypeDefinition
        {
            Id = Guid.Parse("11111111-2222-3333-4444-555555555555"),
            Name = "Order",
            Attributes = [],
        };
        var attributeRights = Substitute.For<IAttributeRights>();
        attributeRights.GetEffectiveAsync(definition, Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call => new EffectiveAttributeRights("Order", call.ArgAt<string>(1), typeAllowed: true, isUnrestricted: true));
        var enforcement = new AttributeRightsEnforcement(
            attributeRights,
            Substitute.For<IModelLoader>(),
            Substitute.For<IQueryLoader>(),
            Substitute.For<IPermissionService>(),
            new SparkOptions());

        Ask(enforcement, definition);
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 100; i++)
            Ask(enforcement, definition);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        allocated.Should().Be(0);
    }

    private static void Ask(AttributeRightsEnforcement enforcement, EntityTypeDefinition definition)
    {
        enforcement.GetDeniedAsync(definition, SparkCoreActions.Read).GetAwaiter().GetResult();
        enforcement.GetDeniedAsync(definition, SparkCoreActions.Edit).GetAwaiter().GetResult();
        enforcement.GetDeniedByAttributeRightsAsync(definition, SparkCoreActions.Read).GetAwaiter().GetResult();
        enforcement.GetHiddenReferencesAsync(definition).GetAwaiter().GetResult();
    }
}
