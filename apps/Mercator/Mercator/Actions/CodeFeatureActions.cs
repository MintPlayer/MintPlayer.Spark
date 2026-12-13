using Mercator.Entities;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Actions;

namespace Mercator.Actions;

/// <summary>
/// Says why the rights on <see cref="CodeFeature"/> are safe. The type is a row of a code library
/// (<see cref="CodeLibrary.Features"/>), and its rights only give the library's list its form and its buttons.
/// </summary>
public partial class CodeFeatureActions : DefaultPersistentObjectActions<CodeFeature>, ISparkOwnsRowSecurity
{
    /// <inheritdoc />
    public string RowSecurityRationale =>
        "This type has no query and no collection: its rows are the codes inside one CodeLibrary document, and they reach a " +
        "caller only as part of that library's page. CodeLibraryActions' row filter decides whose library it is, and a row is " +
        "written by the library's save alone. A document of this type on its own is refused by IsAllowedAsync.";

    /// <summary>
    /// Refuses a code on its own. The right to add one would otherwise let anyone store codes outside a library, past its
    /// checks and the quota. The rows in a library are saved with it, and never come through here.
    /// </summary>
    public override Task<bool> IsAllowedAsync(string action, CodeFeature entity) => Task.FromResult(false);
}
