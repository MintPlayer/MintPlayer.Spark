using MintPlayer.Spark.Files;
using MintPlayer.Spark.Files.Storage;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Where the app keeps its run data: build reports, file lists and the commit graph's avatar images (#756 D13).
/// </summary>
/// <remarks>
/// <para>
/// On RavenDB, RavenDB's attachments, whatever store Files is configured with (<see cref="SparkFilesExtensions.GetDocumentFileStore"/>).
/// The run data was always attachments of its documents, and the owner's rule for adopting it into Files is that no byte
/// is copied (O5). Production configures Files on S3 (Garage) for the users' uploads (#700), so taking Files' configured
/// store would have copied every report there; this store keeps them where they are, and the migration only renames them.
/// </para>
/// <para>On another store, which has no attachments, Files' configured store.</para>
/// </remarks>
public interface IRunDataFiles
{
    /// <summary>The objects themselves.</summary>
    IFileStore Store { get; }

    /// <summary>An entity's objects, written and deleted with its session's save.</summary>
    ISparkEntityFiles Entities { get; }
}

/// <inheritdoc cref="IRunDataFiles"/>
public sealed class RunDataFiles : IRunDataFiles
{
    public RunDataFiles(IFileStore store)
    {
        Store = store;
        Entities = store.EntityFiles();
    }

    public IFileStore Store { get; }

    public ISparkEntityFiles Entities { get; }
}
