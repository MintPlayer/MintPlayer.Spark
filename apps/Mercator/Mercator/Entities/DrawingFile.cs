namespace Mercator.Entities;

/// <summary>
/// A file that belongs to a drawing: a picture or a PDF the user placed in it (annotation PRD D17, D25, D26). One document per
/// file, <c>DrawingFiles/{drawing key}/{file key}</c>, so a drawing's files are found by id prefix, deleted with the drawing
/// (<see cref="Services.DrawingService.DeleteContentAsync"/>) and counted in the owner's storage (<c>Storage_ByOwner</c>). The
/// bytes are the document's object <see cref="ContentFile"/> in Files' store (RavenDB: an attachment, as a cell's records are),
/// stored byte for byte as they were sent (D25).
/// </summary>
/// <remarks>
/// Outside Spark's model, like <see cref="DrawingContent"/>: only the editor's endpoints read and write it. Files hang on the
/// drawing, not on a content generation, so a snapshot (which freezes the generation) keeps no copy of them: restoring one
/// finds the drawing's files as they are now. The tiles of a large scan are not here: they are derived and temporary
/// (<see cref="Services.TileStore"/>).
/// </remarks>
public class DrawingFile
{
    /// <summary>The object that holds the bytes.</summary>
    public const string ContentFile = "content";

    public const string KindImage = "image";
    public const string KindPdf = "pdf";
    /// <summary>A footprint's 3D model: glTF, GLB, OBJ or STEP (PCB PRD §5.10 T5). The browser reads it; the server never parses it.</summary>
    public const string KindModel = "model";

    /// <summary>
    /// The Trimble <c>.job</c> the drawing's points were read from (field scans PRD D32), kept without the login of a correction service
    /// and the job's properties (<see cref="Services.SurveyJobFile"/>). Only whoever may edit the drawing lists or reads it.
    /// </summary>
    public const string KindJob = "job";

    /// <summary>
    /// A Trimble JobXML the drawing's field data may be read from (field notes PRD D53), kept without the serials, the correction
    /// service's endpoint, the job properties' operator and the folders of the files it names (<see cref="Services.SurveyJobXml"/>).
    /// Only whoever may edit the drawing lists or reads it.
    /// </summary>
    public const string KindJobXml = "jobxml";

    public string? Id { get; set; }

    /// <summary>The drawing's document id, <c>Drawings/{key}</c>.</summary>
    public string DrawingId { get; set; } = string.Empty;

    /// <summary>
    /// The account that pays for the file: the drawing's owner when it was added (<see cref="Services.MercatorAccess.StorageOwnerOf"/>).
    /// </summary>
    public string OwnerId { get; set; } = string.Empty;

    /// <summary>The name the user's browser gave it, cleaned of any path. A label: the type comes from the bytes.</summary>
    public string Name { get; set; } = string.Empty;

    /// <summary><see cref="KindImage"/>, <see cref="KindPdf"/> or <see cref="KindModel"/>, from the bytes.</summary>
    public string Kind { get; set; } = KindImage;

    /// <summary>
    /// The sniffed type: image/jpeg, image/png, image/tiff, image/webp, image/gif, image/bmp, application/pdf, or a model's
    /// model/gltf-binary, model/gltf+json, model/obj or model/step.
    /// </summary>
    public string ContentType { get; set; } = string.Empty;

    /// <summary>The size in bytes, which counts in the storage.</summary>
    public long Bytes { get; set; }

    /// <summary>The SHA-256 of the bytes as lower-case hex: the download's ETag.</summary>
    public string Sha256 { get; set; } = string.Empty;

    /// <summary>A picture's size in pixels, read from its header; 0 for a PDF.</summary>
    public int Width { get; set; }

    public int Height { get; set; }

    /// <summary>False while the upload's parts are arriving; such a file is neither listed nor counted.</summary>
    public bool Complete { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>
    /// The source this file is a version of (docs/mercator_field_notes_PRD.md D42): 32 lower-case hex digits the browser gives it when it
    /// reads the job, so the points it draws can name their source before the file is kept. A job measured further and kept again is a newer
    /// version of the same source, and the photographs of a job's folder name its source too (D50). Null for a file of no source.
    /// </summary>
    public string? Source { get; set; }

    public static string PrefixOf(string drawingKey) => $"DrawingFiles/{drawingKey}/";

    public static string IdOf(string drawingKey, string fileKey) => PrefixOf(drawingKey) + fileKey;

    /// <summary>The object that holds part <paramref name="index"/> (from 1) while an upload is open.</summary>
    public static string PartName(int index) => $"part-{index:D6}";
}
