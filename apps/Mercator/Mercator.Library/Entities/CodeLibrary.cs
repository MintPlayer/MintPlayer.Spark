using Mercator.LookupReferences;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.History;

namespace Mercator.Entities;

/// <summary>
/// What the codes of a survey mean (docs/mercator_surveying_PRD.md D13): which feature a code stands for, and which words
/// start, end or close a line. A user has as many as they have ways of coding; the starters are the system's (D32).
/// </summary>
/// <remarks>
/// The owner is <see cref="IAuditCreated.CreatedBy"/>, which History stamps, as for a drawing: only the owner sees and
/// changes a library. A drawing keeps the rows it used (D16), so a change here never changes a finished drawing.
/// </remarks>
public partial class CodeLibrary : IAuditable
{
    public string? Id { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>Where the surveyor types a word: against the code (mls) or after a space (ml s).</summary>
    /// <remarks>D15.</remarks>
    [LookupReference(typeof(MercatorCodeWriting))]
    public EMercatorCodeWriting Writing { get; set; }

    /// <summary>Your own notes. An import writes here what it could not take over.</summary>
    public string? Notes { get; set; }

    /// <summary>What each code stands for, and how it is drawn.</summary>
    public List<CodeFeature> Features { get; set; } = [];

    /// <summary>The words that start, end or close a line, or bend it into an arc.</summary>
    public List<CodeWord> Words { get; set; } = [];

    /// <summary>The file it was read from: a survey names its code file.</summary>
    /// <remarks>docs/mercator_field_data_PRD.md D4. Without its folder. None for a library that was typed or copied.</remarks>
    public string? SourceName { get; set; }

    /// <summary>Tells whether a file that is given again is the same one.</summary>
    /// <remarks>
    /// docs/mercator_field_data_PRD.md D3: a SHA-256 of what the browser read of the file, in lower case. It says which file
    /// the library came from, and stays when its codes are changed afterwards.
    /// </remarks>
    public string? SourceFingerprint { get; set; }
}

/// <summary>One code: the feature it stands for and how that is drawn (D13).</summary>
[ValueObject]
public partial class CodeFeature
{
    /// <summary>As the surveyor types it, in capitals or not. A # stands for any digit.</summary>
    public string Code { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    [LookupReference(typeof(MercatorFeatureKind))]
    public EMercatorFeatureKind Kind { get; set; }

    /// <summary>The layer it is drawn on. Without one, the current layer.</summary>
    public string? Layer { get; set; }

    /// <summary>Without a colour, the layer's.</summary>
    /// <remarks><c>#rrggbb</c>, in lower case.</remarks>
    public string? Color { get; set; }

    /// <summary>On paper. Without a width, the layer's.</summary>
    public double? LineWeight { get; set; }

    /// <summary>For a line or an area: one of your style drawings’, or a linetype of the program.</summary>
    /// <remarks>An item of a style drawing is <c>group$name</c>, as everywhere; a linetype has no <c>$</c>.</remarks>
    public string? LineStyle { get; set; }

    /// <summary>For a point: a symbol of one of your style drawings.</summary>
    /// <remarks><c>group$name</c>.</remarks>
    public string? Symbol { get; set; }

    /// <summary>How many times its own size the symbol is drawn. Empty is once.</summary>
    public double? SymbolSize { get; set; }
}

/// <summary>A word that says what a point does in its line (D15).</summary>
[ValueObject]
public partial class CodeWord
{
    public string Word { get; set; } = string.Empty;

    [LookupReference(typeof(MercatorLineAction))]
    public EMercatorLineAction Action { get; set; }
}
