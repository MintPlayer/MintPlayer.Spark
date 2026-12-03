using System.Runtime.CompilerServices;
using MintPlayer.AspNetCore.Endpoints;

[assembly: InternalsVisibleTo("Mercator.Tests")]

// The application's own generator endpoints (Endpoints/MercatorEndpoints.cs).
[assembly: EndpointsMethodName("MapMercatorEndpoints")]
