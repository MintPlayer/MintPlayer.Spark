using System.Runtime.CompilerServices;
using MintPlayer.AspNetCore.Endpoints;

[assembly: InternalsVisibleTo("Mintbeats.Tests")]

// The application's own generator endpoints (Endpoints/MintbeatsEndpoints.cs).
[assembly: EndpointsMethodName("MapMintbeatsEndpoints")]
