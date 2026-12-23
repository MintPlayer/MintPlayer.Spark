using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;

[assembly: EndpointsMethodName("MapSparkNotificationsEndpoints")]

// The [Register] services go in an internal generated method, which the package's builder method calls.
[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkNotificationsServices")]

// They hold with the reference alone, as the package's model does.
[assembly: MintPlayer.Spark.Abstractions.Authorization.SparkLibraryAccessRules(typeof(MintPlayer.Spark.Notifications.Services.NotificationAccessRules))]
