using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Services;
using NSubstitute;

namespace MintPlayer.Spark.Tests.Services;

/// <summary>
/// <see cref="EntityMapper.PopulateAttributeValues(PersistentObject, object, Services.Breadcrumb.BreadcrumbResult?)"/>
/// runs for every object a page or a query maps, and for every AsDetail row in it. Filling an object whose values are
/// already strings needs no allocation; a foreach over its attributes boxed the list's enumerator (#701, PRD F7).
/// </summary>
public class EntityMapperAllocationTests
{
    /// <summary>What the smallest object takes on a 64-bit runtime.</summary>
    private const int SmallestObject = 24;

    [Fact]
    public void Filling_an_object_with_string_values_allocates_nothing()
    {
        var mapper = new EntityMapper(Substitute.For<IModelLoader>());
        var entity = new AllocationPerson
        {
            Id = "People/1",
            FirstName = "John",
            LastName = "Doe",
        };
        var po = new PersistentObject
        {
            Id = "People/1",
            Name = "Person",
            ObjectTypeId = Guid.Parse("11111111-2222-3333-4444-555555555555"),
            Attributes =
            [
                new PersistentObjectAttribute { Name = "FirstName", DataType = "string" },
                new PersistentObjectAttribute { Name = "LastName", DataType = "string" },
            ],
        };

        mapper.PopulateAttributeValues(po, entity);
        const int fills = 100;
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < fills; i++)
            mapper.PopulateAttributeValues(po, entity);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        // Less than one object per fill. The runtime may allocate something of its own on this thread meanwhile: 352 bytes once, in CI.
        allocated.Should().BeLessThan(fills * SmallestObject);
        po.Attributes[1].Value.Should().Be("Doe");
    }

    public sealed class AllocationPerson
    {
        public string? Id { get; set; }
        public string? FirstName { get; set; }
        public string? LastName { get; set; }
    }
}
