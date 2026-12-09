using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
[assembly: EndpointsMethodName("MapSparkHistoryEndpoints")]

// The verbs History asks for are reserved: no custom action may be named History or Revert.
[assembly: MintPlayer.Spark.Abstractions.Authorization.SparkReservedActions(typeof(MintPlayer.Spark.History.HistoryRights))]

// The [Register] services go in an internal generated method, which the package's builder method calls.
[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkHistoryServices")]
