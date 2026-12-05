using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Files.Storage;

/// <summary>
/// An entity's own objects in Files' store, written by server code within the save that stores the entity (#756 A4, PRD
/// D13). Examples: a CI report on its build, a drawing's records, a PDF the server rendered. They are not
/// <c>SparkFile</c> attribute values, so nothing here is sniffed, scanned or served. Read one with
/// <see cref="IFileStore.OpenReadAsync"/> at <see cref="IFileStore.EntityKey"/>, and list an entity's objects at
/// <see cref="IFileStore.EntityPrefix"/>.
/// </summary>
/// <remarks>
/// <para>
/// <b>A store that joins the save</b> (<see cref="ISessionFileStore"/>: RavenDB attachments) writes the object in the
/// save's own batch. It appears exactly when the session commits, on a document the same session may be creating, and a
/// commit that fails leaves nothing. The content must then be seekable and stay open until the commit.
/// </para>
/// <para>
/// <b>Any other store</b> writes the object at once, before the commit. A commit that fails leaves it under the entity's
/// prefix, and the app's own sweep removes it: it lists the prefix and deletes what the entity no longer names.
/// </para>
/// <para>
/// <b>Deleting:</b> call <see cref="IFileStore.DeleteAsync"/> after your commit, on every store. A delete that never runs
/// leaves bytes for the sweep. A delete before the commit could leave a committed entity naming bytes that are gone.
/// </para>
/// </remarks>
public interface ISparkEntityFiles
{
    /// <summary>Writes <paramref name="content"/> as <paramref name="fileId"/> of <paramref name="entityId"/>, within the save of <paramref name="session"/>.</summary>
    /// <param name="fileId">A file id the store accepts: ASCII letters, digits, <c>_</c>, <c>.</c> and <c>-</c>, at most 128, starting with a letter or digit.</param>
    Task StoreAsync(ISparkSession session, string entityId, string fileId, Stream content, string? contentType, CancellationToken cancellationToken);

    /// <summary>
    /// Copies the object <paramref name="sourceFileId"/> of <paramref name="sourceEntityId"/> to <paramref name="fileId"/>
    /// of <paramref name="entityId"/>, within the save of <paramref name="session"/>. On RavenDB the copy shares the stored
    /// bytes.
    /// </summary>
    Task CopyAsync(ISparkSession session, string sourceEntityId, string sourceFileId, string entityId, string fileId, CancellationToken cancellationToken);
}
