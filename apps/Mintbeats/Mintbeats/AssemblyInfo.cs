using System.Runtime.CompilerServices;
using MintPlayer.AspNetCore.Endpoints;

[assembly: InternalsVisibleTo("Cadenza.Tests")]

// The application's own generator endpoints (Endpoints/CadenzaEndpoints.cs).
[assembly: EndpointsMethodName("MapCadenzaEndpoints")]
