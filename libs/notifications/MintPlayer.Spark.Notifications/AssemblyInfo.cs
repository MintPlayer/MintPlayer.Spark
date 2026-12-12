using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

[assembly: EndpointsMethodName("MapSparkNotificationsEndpoints")]

// The [Register] services go in an internal generated method, which the package's builder method calls.
[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkNotificationsServices")]
