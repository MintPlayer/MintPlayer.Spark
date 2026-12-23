using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkAuthorizationServices")]
[assembly: EndpointsMethodName("MapSparkAuthEndpoints")]

// They hold with the reference alone, as the package's model does.
[assembly: MintPlayer.Spark.Abstractions.Authorization.SparkLibraryAccessRules(typeof(MintPlayer.Spark.Authorization.Services.AccountAccessRules))]
