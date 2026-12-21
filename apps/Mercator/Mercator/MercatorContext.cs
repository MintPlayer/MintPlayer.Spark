using Mercator.Entities;
using MintPlayer.Spark;
using MintPlayer.Spark.Abstractions;

namespace Mercator;

/// <summary>
/// The users' drawings. The content (<see cref="DrawingContent"/> and its chunks) stays outside the model: only the
/// editor's API touches it (docs/mercator_PRD.md D13, D14).
/// </summary>
public partial class MercatorContext : SparkContext
{
    public IQueryable<Drawing> Drawings => Session.Query<Drawing>();

    /// <summary>The folders of the users' drawing libraries (docs/mercator_drawing_folders_PRD.md D1).</summary>
    public IQueryable<Folder> Folders => Session.Query<Folder>();

    /// <summary>What the codes of a survey mean, per user (docs/mercator_surveying_PRD.md D13).</summary>
    public IQueryable<CodeLibrary> CodeLibraries => Session.Query<CodeLibrary>();

    /// <summary>A user's own PCB components (docs/mercator_pcb_PRD.md D6).</summary>
    public IQueryable<PcbComponent> PcbComponents => Session.Query<PcbComponent>();

    /// <summary>Who makes circuit boards, and what they can make: the shared ones and each user's own (docs/mercator_pcb_quality_PRD.md Q-D21g).</summary>
    public IQueryable<PcbMaker> PcbMakers => Session.Query<PcbMaker>();

    /// <summary>The makers that users miss, or whose numbers are out of date (Q-D21h).</summary>
    public IQueryable<PcbMakerReport> PcbMakerReports => Session.Query<PcbMakerReport>();

    /// <summary>A user's projects, the groupings of their documents (docs/mercator_pcb_PRD.md D21).</summary>
    public IQueryable<Project> Projects => Session.Query<Project>();

    /// <summary>What is known of a user's point clouds, whose points stay in the browser (docs/mercator_point_clouds_PRD.md D1).</summary>
    public IQueryable<PointCloud> PointClouds => Session.Query<PointCloud>();

    /// <summary>"Didn't open right" reports (§5.28): the administrator's query page only.</summary>
    public IQueryable<ImportReport> ImportReports => Session.Query<ImportReport>();

    // The documents outside the model (#756 M8j): [IgnoreProperty] keeps each out of it, and a store with a schema creates
    // its table.
    [IgnoreProperty] public IQueryable<DrawingContent> DrawingContents => Session.Query<DrawingContent>();
    [IgnoreProperty] public IQueryable<DrawingChunk> DrawingChunks => Session.Query<DrawingChunk>();
    [IgnoreProperty] public IQueryable<DrawingCell> DrawingCells => Session.Query<DrawingCell>();
    [IgnoreProperty] public IQueryable<DrawingRaster> DrawingRasters => Session.Query<DrawingRaster>();
    [IgnoreProperty] public IQueryable<DrawingImport> DrawingImports => Session.Query<DrawingImport>();
    /// <summary>A drawing's pictures and PDFs (annotation PRD D17).</summary>
    [IgnoreProperty] public IQueryable<DrawingFile> DrawingFiles => Session.Query<DrawingFile>();
    /// <summary>A drawing's image zones, cameras and named exports (image export PRD D4, 3D views PRD D9).</summary>
    [IgnoreProperty] public IQueryable<DrawingImageSetup> DrawingImageSetups => Session.Query<DrawingImageSetup>();
    [IgnoreProperty] public IQueryable<ProjectImageSetup> ProjectImageSetups => Session.Query<ProjectImageSetup>();
    /// <summary>An account's own fonts and pen tables (annotation PRD D2, D15).</summary>
    [IgnoreProperty] public IQueryable<MercatorUserAsset> UserAssets => Session.Query<MercatorUserAsset>();
    [IgnoreProperty] public IQueryable<MercatorUserSettings> UserSettings => Session.Query<MercatorUserSettings>();
    [IgnoreProperty] public IQueryable<MercatorLegalNotice> LegalNotices => Session.Query<MercatorLegalNotice>();
}
