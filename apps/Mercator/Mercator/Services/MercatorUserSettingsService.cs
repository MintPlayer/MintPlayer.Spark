using Mercator.Entities;
using MintPlayer.SourceGenerators.Attributes;
using Raven.Client.Documents.Session;

namespace Mercator.Services;

/// <summary>What the caller may change of their settings: a member left out is left as it is.</summary>
public sealed record UserSettingsRequest(bool? LinkedByDefault);

/// <summary>
/// The caller's own settings (docs/mercator_PRD.md D11, §5.42): the LINK mode a drawing without one of its own takes.
/// Each call is about the signed-in user and no other, so there is no id in the request to forge.
/// </summary>
public sealed partial class MercatorUserSettingsService
{
    [Inject] private readonly IAsyncDocumentSession session;
    [Inject] private readonly MercatorAccess access;

    public async Task<IResult> GetAsync(CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var settings = await session.LoadAsync<MercatorUserSettings>(MercatorUserSettings.IdOf(userId), ct);
        return TypedResults.Ok(new { linkedByDefault = settings?.LinkedByDefault ?? true });
    }

    public async Task<IResult> SetAsync(UserSettingsRequest request, CancellationToken ct)
    {
        if (access.UserId is not { } userId) return TypedResults.Unauthorized();
        var id = MercatorUserSettings.IdOf(userId);
        var settings = await session.LoadAsync<MercatorUserSettings>(id, ct);
        if (settings is null)
        {
            settings = new MercatorUserSettings { Id = id };
            await session.StoreAsync(settings, id, ct);
        }
        if (request.LinkedByDefault is { } linked) settings.LinkedByDefault = linked;
        await session.SaveChangesAsync(ct);
        return TypedResults.Ok(new { linkedByDefault = settings.LinkedByDefault });
    }
}
