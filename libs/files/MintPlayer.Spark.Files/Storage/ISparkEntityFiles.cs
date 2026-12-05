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
/// <b>Any other store</b> writes the bytes before the commit to a new object of the entity, and moves them to their
/// name after it (<see cref="ISparkSession.AfterSaveChanges"/>, #756 M7). An existing object keeps its bytes until the
/// commit, so a save that fails, or loses to another (<see cref="SparkStoreConcurrencyException"/>), changes nothing a
/// reader sees. The pending object is named as an attribute's file is, so Files' reconcile removes it after its grace
/// when the move never runs. The reconcile removes every object of an entity that is gone, after that grace, and keeps
/// an existing entity's own objects: no attribute holds them. Name them as an attribute's file never is (not 32 hex
/// digits).
/// </para>
/// <para>
/// <b>Deleting:</b> <see cref="DeleteAsync"/> deletes after the commit, on every store. A delete before the commit could
/// leave a committed entity naming bytes that are gone; a delete that never runs leaves bytes, which the reconcile removes
/// once the entity is gone.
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

    /// <summary>
    /// Deletes the object <paramref name="fileId"/> of <paramref name="entityId"/> after the next commit of
    /// <paramref name="session"/>. An object that is gone already, or went with its deleted document, is no error.
    /// </summary>
    Task DeleteAsync(ISparkSession session, string entityId, string fileId, CancellationToken cancellationToken);
}
