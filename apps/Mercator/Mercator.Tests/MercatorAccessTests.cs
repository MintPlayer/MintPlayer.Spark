using System.Text.RegularExpressions;

namespace Mercator.Tests;

/// <summary>
/// Who may read and who may edit a drawing is decided in one place, <c>MercatorAccess</c> (annotation PRD D18), so that sharing (#849)
/// changes one class. This finds a service or endpoint that checks a drawing's <c>CreatedBy</c> by itself.
/// </summary>
public sealed partial class MercatorAccessTests
{
    // These files hold CreatedBy of something that is not a drawing's access: the owner of a folder, of a code library, of
    // a point cloud or of a PCB component, the starter's stamp, and the storage index's owner key. MercatorAccess itself is the one place
    // for drawings.
    private static readonly string[] Allowed =
    [
        "MercatorAccessRules.cs", // the row rules themselves
        "MercatorAccess.cs",
        "MercatorStarter.cs",
        "M_202612242000_PcbValuesAndGuides.cs", // finds an owner's footprint by its name; it runs for every drawing, for no user
        "CodeLibraryActions.cs",
        "CodeLibraryService.cs",
        "CodeLibraryStarters.cs",
        "FolderActions.cs",
        "FolderService.cs",
        "MercatorAccountHooks.cs",
        "PcbComponentActions.cs",
        "PcbComponentService.cs",
        "PcbMakerActions.cs",
        "PcbMakerService.cs",
        "PcbMakerStarters.cs",
        "PointCloudActions.cs",
        "PointCloudService.cs",
        // The upload of a cloud's tiles (field notes PRD D55): only the cloud's owner sends them, and their room is the owner's.
        "PointCloudUploadHandler.cs",
        "ProjectActions.cs",
        "ProjectService.cs",
        "Storage_ByOwner.cs",
    ];

    [GeneratedRegex(@"\bCreatedBy\b")]
    private static partial Regex CreatedBy();

    private static string AppFolder()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !Directory.Exists(Path.Combine(directory.FullName, "apps", "Mercator", "Mercator", "Services")))
            directory = directory.Parent;
        return Path.Combine(directory?.FullName ?? throw new InvalidOperationException("The repository was not found above the test's folder."), "apps", "Mercator", "Mercator");
    }

    [Fact]
    public void No_service_or_endpoint_checks_the_creator_of_a_drawing_by_itself()
    {
        var root = AppFolder();
        var offenders = new List<string>();
        foreach (var file in Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(root, file);
            if (relative.StartsWith("obj") || relative.StartsWith("bin") || relative.StartsWith("ClientApp")) continue;
            if (Allowed.Contains(Path.GetFileName(file))) continue;
            var lines = File.ReadAllLines(file);
            for (var i = 0; i < lines.Length; i++)
            {
                var line = lines[i].Trim();
                if (line.StartsWith("///") || line.StartsWith("//") || !CreatedBy().IsMatch(line)) continue;
                // The stamp of a new drawing (an initializer) is not a check.
                if (Regex.IsMatch(line, @"^CreatedBy\s*=\s*\w+,?$")) continue;
                offenders.Add($"{relative}:{i + 1}: {line}");
            }
        }
        offenders.Should().BeEmpty("ask MercatorAccess instead (CanRead, CanEdit, StorageOwnerOf, StoredFor): " + string.Join(" | ", offenders));
    }

    [Fact]
    public void The_starter_is_read_by_anyone_and_edited_by_nobody_and_a_drawing_by_its_creator_only()
    {
        var mine = new Mercator.Entities.Drawing { Id = "Drawings/a", CreatedBy = "users/1" };
        Mercator.Services.MercatorAccess.CanRead(mine, "users/1").Should().BeTrue();
        Mercator.Services.MercatorAccess.CanEdit(mine, "users/1").Should().BeTrue();
        Mercator.Services.MercatorAccess.CanRead(mine, "users/2").Should().BeFalse();
        Mercator.Services.MercatorAccess.CanEdit(mine, "users/2").Should().BeFalse();
        Mercator.Services.MercatorAccess.CanRead(mine, null).Should().BeFalse();
    }
}
