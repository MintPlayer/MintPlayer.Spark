using MintPlayer.Spark.Services;
using NSubstitute;
using Raven.Client.Documents.Session;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>The real <see cref="QueryResultProjector"/> for a hand-built executor or resolver: the same session, and real links.</summary>
internal static class TestQueryResultProjector
{
    public static QueryResultProjector For(IAsyncDocumentSession session, IModelLoader? modelLoader = null)
        => For(session.AsSparkSession(), modelLoader);

    public static QueryResultProjector For(MintPlayer.Spark.Abstractions.Storage.ISparkSession session, IModelLoader? modelLoader = null)
    {
        modelLoader ??= Substitute.For<IModelLoader>();
        return new(session, new SparkEntityLinks(modelLoader), modelLoader);
    }
}
