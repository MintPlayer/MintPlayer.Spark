using Mintbeats.LookupReferences;
using Mintbeats.Services;

namespace Mintbeats.Tests;

/// <summary>What may be published, and under which licence (D32, D44). No store.</summary>
public class GalleryRulesTests
{
    private static readonly PublishRequest Good = new()
    {
        Title = "Scale",
        AuthorName = "Ann",
        Genre = ESongGenre.Folk,
        Origin = EMusicOrigin.Own,
        Licence = EPublishLicence.CcBy,
        Declaration = true,
    };

    [Fact]
    public void What_is_complete_may_be_published() => GalleryRules.Check(Good, remixOf: null).Should().BeNull();

    public static TheoryData<PublishRequest, string> Refused => new()
    {
        { Good with { Title = " " }, "titleMissing" },
        { Good with { AuthorName = null }, "nameMissing" },
        { Good with { AuthorName = "ann@example.test" }, "nameIsAddress" },
        { Good with { Genre = null }, "genreMissing" },
        { Good with { Origin = null }, "originMissing" },
        { Good with { Origin = EMusicOrigin.PublicDomain }, "composerMissing" },
        { Good with { Origin = EMusicOrigin.Permission, Composer = "Somebody" }, "permissionMissing" },
        { Good with { OriginUrl = "javascript:alert(1)" }, "invalidLink" },
        { Good with { OriginUrl = "/songs/1" }, "invalidLink" },
        { Good with { Licence = null }, "licenceMissing" },
        { Good with { Licence = (EPublishLicence)99 }, "licenceMissing" },
        { Good with { Declaration = false }, "declarationMissing" },
        { Good with { Description = new string('x', GalleryRules.MaxText + 1) }, "textTooLong" },
    };

    [Theory]
    [MemberData(nameof(Refused))]
    public void What_is_missing_is_named(PublishRequest request, string code)
        => GalleryRules.Check(request, remixOf: null)!.Body.Code.Should().Be(code);

    [Theory]
    [InlineData(EPublishLicence.CcBySa, EPublishLicence.CcBySa, true)]
    [InlineData(EPublishLicence.CcBySa, EPublishLicence.CcBy, false)]
    [InlineData(EPublishLicence.CcByNc, EPublishLicence.CcBy, false)]
    [InlineData(EPublishLicence.CcByNc, EPublishLicence.CcByNc, true)]
    [InlineData(EPublishLicence.CcBy, EPublishLicence.CcBySa, true)]
    [InlineData(EPublishLicence.CcBy, EPublishLicence.AllRightsReserved, true)]
    [InlineData(EPublishLicence.CcBy, EPublishLicence.Cc0, false)]
    [InlineData(EPublishLicence.Cc0, EPublishLicence.AllRightsReserved, true)]
    [InlineData(EPublishLicence.AllRightsReserved, EPublishLicence.CcBy, false)]
    [InlineData(EPublishLicence.AllRightsReserved, EPublishLicence.AllRightsReserved, true)]
    public void A_remix_keeps_the_terms_of_its_original(EPublishLicence original, EPublishLicence remix, bool allowed)
        => (GalleryRules.Check(Good with { Licence = remix }, original) is null).Should().Be(allowed);

    [Fact]
    public void A_creative_commons_licence_always_allows_a_remix()
    {
        GalleryRules.AllowsRemix(EPublishLicence.CcByNc, asked: false).Should().BeTrue();
        GalleryRules.AllowsRemix(EPublishLicence.AllRightsReserved, asked: false).Should().BeFalse();
        GalleryRules.AllowsRemix(EPublishLicence.AllRightsReserved, asked: true).Should().BeTrue();
    }
}
