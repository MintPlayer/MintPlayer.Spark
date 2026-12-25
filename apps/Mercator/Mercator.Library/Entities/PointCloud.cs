using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// A point cloud (docs/mercator_point_clouds_PRD.md D1): what is known of it. The points themselves stay in the browser of whoever opened the
/// files (D2), so on another computer the files are asked for again.
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps, as for a drawing: only the owner sees and changes a cloud. It is
/// made by opening files in a project, never by Spark's New.
/// </remarks>
public partial class PointCloud : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>Your own notes.</summary>
    public string? Notes { get; set; }

    /// <summary>How many points it has.</summary>
    public long Points { get; set; }

    /// <summary>The coordinate system, as an EPSG code; null when nobody knows.</summary>
    public string? Crs { get; set; }

    /// <summary>How many metres one of its units is.</summary>
    public double Unit { get; set; } = 1;

    /// <summary>Round all points, in its own unit.</summary>
    public PointCloudBox? Box { get; set; }

    /// <summary>The files that it was made of.</summary>
    public List<PointCloudFile> Files { get; set; } = [];

    /// <summary>Tells whether files that are opened again are the same ones.</summary>
    public string Fingerprint { get; set; } = string.Empty;

    /// <summary>
    /// The bytes of the tiles that the server stores (docs/mercator_field_notes_PRD.md D55): the slabs of the upload, which count in the owner's storage
    /// (<c>Storage_ByOwner</c>). 0 until the upload is committed, so a cloud being uploaded counts for nothing yet.
    /// </summary>
    /// <remarks>Stored, but no part of Spark's model (<see cref="IgnorePropertyAttribute"/>): only the upload's handler writes these three.</remarks>
    [IgnoreProperty]
    public long TileBytes { get; set; }

    /// <summary>How many slabs of at most 4 MB the tiles are in; they are the objects <c>slab-000001</c>, ... of this document, and <c>index.json.gz</c> is its index.</summary>
    [IgnoreProperty]
    public int Slabs { get; set; }

    /// <summary>True once the upload of the tiles was committed: the cloud is complete on the server, and a browser without it can fetch its tiles.</summary>
    [IgnoreProperty]
    public bool Stored { get; set; }
}

/// <summary>The lowest and the highest coordinates of a point cloud, in its own unit.</summary>
[ValueObject]
public partial class PointCloudBox
{
    public double MinX { get; set; }
    public double MinY { get; set; }
    public double MinZ { get; set; }
    public double MaxX { get; set; }
    public double MaxY { get; set; }
    public double MaxZ { get; set; }
}

/// <summary>One of the files of a point cloud, or one of the scans in an E57 file.</summary>
[ValueObject]
public partial class PointCloudFile
{
    public string Name { get; set; } = string.Empty;

    public long Points { get; set; }
}
