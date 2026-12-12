using MintPlayer.SourceGenerators.Attributes;

// The [Register] services go in an internal generated method, which the package's builder method calls.
[assembly: ServiceRegistrationConfiguration(DefaultAccessibility = EGeneratedAccessibility.Internal, DefaultMethodName = "SparkMinificationServices")]

// WebMarkupMin logs a page it could not minify through its own logger interface, a null logger by default. A TryAdd,
// and before AddWebMarkupMin, whose own registration is a TryAdd too (SparkMinificationExtensions).
[assembly: Register(typeof(WebMarkupMin.Core.Loggers.ILogger), typeof(WebMarkupMin.AspNetCoreLatest.AspNetCoreLogger), Microsoft.Extensions.DependencyInjection.ServiceLifetime.Singleton, Mode = ERegistrationMode.TryAdd)]
