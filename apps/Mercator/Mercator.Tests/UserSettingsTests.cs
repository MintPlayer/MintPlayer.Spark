using System.Text.Json;
using Mercator.Entities;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// The caller's settings (docs/mercator_shortcuts_PRD.md D13, D23, D24, §4.1a): the PUT's merge and reset, the validation
/// of the stored form, and the export.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class UserSettingsTests : MercatorTest
{
    private sealed class User(string? id) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>([]);
    }

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    private ServiceProvider Container(string userId = "users/1")
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddSingleton<ISparkCurrentPrincipal>(new User(userId));
        services.AddSingleton<IGroupMembershipProvider>(new User(userId));
        services.AddScoped<MercatorAccess>();
        services.AddScoped<MercatorUserSettingsService>();
        return services.BuildServiceProvider();
    }

    private static async Task<IResult> Put(ServiceProvider sp, UserSettingsRequest request)
    {
        using var scope = sp.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<MercatorUserSettingsService>().SetAsync(request, default);
    }

    private static async Task<IResult> Get(ServiceProvider sp)
    {
        using var scope = sp.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<MercatorUserSettingsService>().GetAsync(default);
    }

    private static int Status(IResult result) => result is IStatusCodeHttpResult { StatusCode: { } code } ? code : 200;

    private static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    private static ShortcutChangeRequest Change(string kind, string value, string command = "move", string op = "add")
        => new(command, kind, op, value);

    private static UserSettingsRequest Changes(params ShortcutChangeRequest[] changes) => new(null, null, [.. changes]);

    private async Task<MercatorUserSettings?> StoredAsync(string userId = "users/1")
    {
        using var session = Store.OpenSession();
        return await session.LoadAsync<MercatorUserSettings>(MercatorUserSettings.IdOf(userId));
    }

    [Fact]
    public async Task Without_a_document_GET_answers_the_defaults()
    {
        var body = Body(await Get(Container()));

        body.GetProperty("linkedByDefault").GetBoolean().Should().BeTrue();
        body.GetProperty("shortcutPreset").GetString().Should().Be("pythagoras");
        body.GetProperty("shortcutChanges").GetArrayLength().Should().Be(0);
        body.GetProperty("lineWeightDisplay").GetString().Should().Be("printed");
        body.GetProperty("lengthUnit").GetString().Should().Be("m");
        body.GetProperty("angleUnit").GetString().Should().Be("gon");
    }

    [Fact]
    public async Task The_length_and_angle_units_are_stored_alone_and_anything_else_is_refused()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(false, "autocad"));

        Status(await Put(sp, new UserSettingsRequest(null, LengthUnit: "ft", AngleUnit: "deg"))).Should().Be(200);
        var body = Body(await Get(sp));
        body.GetProperty("lengthUnit").GetString().Should().Be("ft");
        body.GetProperty("angleUnit").GetString().Should().Be("deg");
        var stored = await StoredAsync();
        stored!.LengthUnit.Should().Be("ft");
        stored.AngleUnit.Should().Be("deg");
        stored.ShortcutPreset.Should().Be("autocad");

        Status(await Put(sp, new UserSettingsRequest(null, LengthUnit: "furlong"))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, AngleUnit: "turn"))).Should().Be(400);
        (await StoredAsync())!.LengthUnit.Should().Be("ft");
    }

    [Fact]
    public async Task The_line_weight_display_is_stored_alone_and_anything_else_is_refused()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(false, "autocad"));

        Status(await Put(sp, new UserSettingsRequest(null, LineWeightDisplay: "fixed"))).Should().Be(200);
        Body(await Get(sp)).GetProperty("lineWeightDisplay").GetString().Should().Be("fixed");
        var stored = await StoredAsync();
        stored!.LineWeightDisplay.Should().Be("fixed");
        stored.LinkedByDefault.Should().BeFalse();
        stored.ShortcutPreset.Should().Be("autocad");

        Status(await Put(sp, new UserSettingsRequest(null, LineWeightDisplay: "thick"))).Should().Be(400);
        (await StoredAsync())!.LineWeightDisplay.Should().Be("fixed");
    }

    [Fact]
    public async Task PUT_stores_both_members_and_GET_returns_them()
    {
        var sp = Container();
        var put = await Put(sp, new UserSettingsRequest(null, "autocad", [Change("key", "Mod+Shift+M")]));
        Status(put).Should().Be(200);

        var body = Body(await Get(sp));
        body.GetProperty("shortcutPreset").GetString().Should().Be("autocad");
        var change = body.GetProperty("shortcutChanges").EnumerateArray().Should().ContainSingle().Which;
        change.GetProperty("command").GetString().Should().Be("move");
        change.GetProperty("kind").GetString().Should().Be("key");
        change.GetProperty("op").GetString().Should().Be("add");
        change.GetProperty("value").GetString().Should().Be("Mod+Shift+M");
    }

    [Fact]
    public async Task A_member_left_out_stays_as_it_is()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(false, "autocad", [Change("alias", "PL")]));

        await Put(sp, new UserSettingsRequest(null));
        var stored = await StoredAsync();
        stored!.LinkedByDefault.Should().BeFalse();
        stored.ShortcutPreset.Should().Be("autocad");
        stored.ShortcutChanges.Should().ContainSingle();

        await Put(sp, new UserSettingsRequest(true));
        (await StoredAsync())!.ShortcutChanges.Should().ContainSingle();
    }

    [Fact]
    public async Task An_empty_list_clears_the_changes_and_a_preset_with_it_is_a_reset()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(null, "autocad", [Change("alias", "PL")]));

        await Put(sp, new UserSettingsRequest(null, null, []));
        var cleared = await StoredAsync();
        cleared!.ShortcutChanges.Should().BeEmpty();
        cleared.ShortcutPreset.Should().Be("autocad");

        await Put(sp, new UserSettingsRequest(null, null, [Change("alias", "PL")]));
        await Put(sp, new UserSettingsRequest(null, "pythagoras", []));
        var reset = await StoredAsync();
        reset!.ShortcutPreset.Should().Be("pythagoras");
        reset.ShortcutChanges.Should().BeEmpty();
    }

    [Fact]
    public async Task An_unknown_command_id_is_kept()
    {
        var sp = Container();
        Status(await Put(sp, Changes(Change("key", "F3", command: "somethingNewer")))).Should().Be(200);
        (await StoredAsync())!.ShortcutChanges.Single().Command.Should().Be("somethingNewer");
    }

    public static TheoryData<string> ValidKeys => new()
    {
        "Mod+Shift+M", "Mod++", ">", "F3", "Mod+Digit5", "Alt+A", "Delete", "Mod+ArrowLeft", "F12", "-", "+", "Mod+Shift+Alt+Z",
    };

    [Theory]
    [MemberData(nameof(ValidKeys))]
    public async Task A_valid_key_is_stored(string key)
    {
        Status(await Put(Container(), Changes(Change("key", key)))).Should().Be(200);
    }

    [Theory]
    [InlineData("A")]
    [InlineData("Shift+A")]
    [InlineData("Digit3")]
    [InlineData("Shift+Digit3")]
    [InlineData("a")]
    [InlineData("Mod+a")]
    [InlineData("Shift+Mod+A")]
    [InlineData("Escape")]
    [InlineData("Enter")]
    [InlineData("Space")]
    [InlineData("Tab")]
    [InlineData("F13")]
    [InlineData("F0")]
    [InlineData("Shift+>")]
    [InlineData("Mod+")]
    [InlineData("")]
    [InlineData("Mod+Shift+Alt+Mod+M")]
    [InlineData("Mod+Shift+M\n")]
    public async Task An_invalid_key_is_refused_and_nothing_is_written(string key)
    {
        var sp = Container();
        Status(await Put(sp, Changes(Change("key", key)))).Should().Be(400);
        (await StoredAsync()).Should().BeNull();
    }

    [Theory]
    [InlineData("Mod+Shift+Alt+DoubleClick", true)]
    [InlineData("DoubleClick", true)]
    [InlineData("Shift+DoubleClick", true)]
    [InlineData("Shift+Mod+DoubleClick", false)]
    [InlineData("Click", false)]
    [InlineData("Mod+Click", false)]
    public async Task Gestures_follow_the_grammar(string gesture, bool valid)
    {
        Status(await Put(Container(), Changes(Change("gesture", gesture)))).Should().Be(valid ? 200 : 400);
    }

    [Theory]
    [InlineData("PL", true)]
    [InlineData("L", true)]
    [InlineData("C2P", true)]
    [InlineData("ABCDEFGHIJKLMNOP", true)]
    [InlineData("ABCDEFGHIJKLMNOPQ", false)]
    [InlineData("3D", false)]
    [InlineData("pl", false)]
    [InlineData("", false)]
    [InlineData("P L", false)]
    public async Task Aliases_follow_the_grammar(string alias, bool valid)
    {
        Status(await Put(Container(), Changes(Change("alias", alias)))).Should().Be(valid ? 200 : 400);
    }

    [Theory]
    [InlineData("Move")]
    [InlineData("2move")]
    [InlineData("mo ve")]
    [InlineData("")]
    public async Task A_bad_command_id_is_refused(string command)
    {
        Status(await Put(Container(), Changes(Change("alias", "PL", command: command)))).Should().Be(400);
    }

    [Fact]
    public async Task A_bad_kind_op_or_preset_is_refused()
    {
        var sp = Container();
        Status(await Put(sp, Changes(Change("chord", "PL")))).Should().Be(400);
        Status(await Put(sp, Changes(Change("alias", "PL", op: "toggle")))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, "emacs"))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, null, [new ShortcutChangeRequest("move", "alias", "add", null)]))).Should().Be(400);
        (await StoredAsync()).Should().BeNull();
    }

    [Fact]
    public async Task Five_hundred_changes_are_stored_and_501_are_refused()
    {
        var sp = Container();
        ShortcutChangeRequest[] Many(int n) => [.. Enumerable.Range(0, n).Select(_ => Change("alias", "PL"))];

        Status(await Put(sp, Changes(Many(500)))).Should().Be(200);
        Status(await Put(sp, Changes(Many(501)))).Should().Be(400);
        (await StoredAsync())!.ShortcutChanges.Should().HaveCount(500);
    }

    [Fact]
    public async Task A_refusal_keeps_what_was_stored()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(null, "autocad", [Change("alias", "PL")]));
        Status(await Put(sp, new UserSettingsRequest(false, "pythagoras", [Change("alias", "3D")]))).Should().Be(400);

        var stored = await StoredAsync();
        stored!.ShortcutPreset.Should().Be("autocad");
        stored.LinkedByDefault.Should().BeTrue();
        stored.ShortcutChanges.Single().Value.Should().Be("PL");
    }

    [Fact]
    public async Task The_personal_data_export_holds_the_settings()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(false, "autocad", [Change("key", "Mod+Shift+M")]));

        using var scope = sp.CreateScope();
        var contributor = ActivatorUtilities.CreateInstance<MercatorSettingsPersonalData>(scope.ServiceProvider);
        contributor.Name.Should().Be("settings");
        var export = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);

        export.GetProperty("linkedByDefault").GetBoolean().Should().BeFalse();
        export.GetProperty("shortcutPreset").GetString().Should().Be("autocad");
        export.GetProperty("shortcutChanges")[0].GetProperty("value").GetString().Should().Be("Mod+Shift+M");

        var none = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account("users/9"), default), JsonSerializerOptions.Web);
        none.GetProperty("shortcutPreset").GetString().Should().Be("pythagoras");
    }
}
