using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
[assembly: EndpointsMethodName("MapSparkSoftDeleteEndpoints")]

// The verbs SoftDelete asks for are reserved: no custom action may be named Restore, Purge or ViewDeleted.
// Declared here rather than in SoftDelete.Abstractions, which references no Spark package.
[assembly: MintPlayer.Spark.Abstractions.Authorization.SparkReservedActions(typeof(MintPlayer.Spark.SoftDelete.SoftDeleteRights))]

// The [Register] services go in an internal generated method, which the package's builder method calls.
[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkSoftDeleteServices")]
