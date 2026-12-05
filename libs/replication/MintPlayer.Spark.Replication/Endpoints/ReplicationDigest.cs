using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication.Endpoints;

/// <summary>
/// The consumer's digests for reconciliation (D8): the 256 bucket digests of a copy, or the row digests of the buckets
/// the owner found different. Only for the module the copy names as source.
/// </summary>
[MemberOf<SparkReplicationGroup>]
internal sealed partial class ReplicationDigest : IPostEndpoint<DigestRequest>
{
    public static string Path => "/digest";

    [Inject] private readonly ILogger<ReplicationDigest> logger;
    [Inject] private readonly IModuleCertificateValidator certificateValidator;
    [Inject] private readonly IHttpContextAccessor httpContextAccessor;
    [Inject] private readonly ReplicaCopies copies;
    [Inject] private readonly ISparkStore store;

    protected override ValueTask<IResult> OnBindFailedAsync(HttpContext context, EndpointBindingException? failure)
        => new(Results.BadRequest(new { error = "Invalid request body" }));

    public override async Task<IResult> HandleAsync(DigestRequest request, CancellationToken cancellationToken)
    {
        var httpContext = httpContextAccessor.HttpContext!;
        if (await ModuleCaller.AuthenticateAsync(httpContext, certificateValidator, request.SourceModule, logger) is { } refused)
            return refused;
        if (copies.For(request.SourceModule!, request.Collection) is not { } copy)
            return Results.NotFound(new { error = $"This module keeps no copy of '{request.Collection}' from '{request.SourceModule}'." });

        var digests = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var session = store.OpenSession())
        {
            var members = copy.Members.Select(m => (m.Source, m.Property)).ToList();
            foreach (var entity in await ReplicaRows.LoadAllAsync(session, copy.Type, cancellationToken))
            {
                if (session.GetId(entity) is { Length: > 0 } id)
                    digests[id] = ReplicaRows.Digest(entity, members);
            }
        }

        if (request.Buckets is null)
            return Results.Ok(new DigestResponse { Buckets = BucketDigests(digests) });

        var wanted = request.Buckets.ToHashSet();
        return Results.Ok(new DigestResponse
        {
            Rows = digests.Where(d => wanted.Contains(ReplicaDigest.Bucket(d.Key))).ToDictionary(d => d.Key, d => d.Value, StringComparer.Ordinal),
        });
    }

    /// <summary>The 256 bucket digests of <paramref name="rows"/> (id → row digest).</summary>
    internal static string[] BucketDigests(IReadOnlyDictionary<string, string> rows)
    {
        var buckets = rows.GroupBy(r => ReplicaDigest.Bucket(r.Key)).ToDictionary(g => g.Key, g => ReplicaDigest.Bucket(g));
        return Enumerable.Range(0, 256).Select(b => buckets.GetValueOrDefault(b, string.Empty)).ToArray();
    }
}
