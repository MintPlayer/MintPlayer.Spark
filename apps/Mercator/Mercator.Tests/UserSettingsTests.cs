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
/// The caller's settings (docs/mercator_shortcuts_PRD.md D13, D23, D24, §4.1a; docs/mercator_tool_customization_PRD.md D13):
/// the PUT's merge and reset, the validation of the stored forms, and the export.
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
        body.GetProperty("toolPreset").GetString().Should().Be("all");
        body.GetProperty("toolChanges").GetArrayLength().Should().Be(0);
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

    private static PcbMakerSizesRequest Sizes(string? maker, double width = 0.6, double via = 3, double drill = 0.9) => new(maker, 0.4, width, via, drill);

    private const string OneMaker = "pcbmakers/00000000-0000-4000-8000-00000000d216";
    private const string Another = "pcbmakers/00000000-0000-4000-8000-00000000d211";

    [Fact]
    public async Task The_maker_of_a_users_boards_is_absent_until_asked_and_empty_when_unknown()
    {
        var sp = Container();
        Body(await Get(sp)).GetProperty("pcbMaker").ValueKind.Should().Be(JsonValueKind.Null);

        Status(await Put(sp, new UserSettingsRequest(null, PcbMaker: ""))).Should().Be(200);
        Body(await Get(sp)).GetProperty("pcbMaker").GetString().Should().Be("");

        Status(await Put(sp, new UserSettingsRequest(null, PcbMaker: OneMaker))).Should().Be(200);
        Status(await Put(sp, new UserSettingsRequest(false))).Should().Be(200);
        Body(await Get(sp)).GetProperty("pcbMaker").GetString().Should().Be(OneMaker);

        Status(await Put(sp, new UserSettingsRequest(null, PcbMaker: "drawings/1"))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbMaker: "pcbmakers/" + new string('a', 200)))).Should().Be(400);
        (await StoredAsync())!.PcbMaker.Should().Be(OneMaker);
    }

    [Fact]
    public async Task The_sizes_used_last_are_kept_per_maker_and_bad_ones_are_refused()
    {
        var sp = Container();
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker)]))).Should().Be(200);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(Another, 0.25, 0.6, 0.3)]))).Should().Be(200);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker, 0.8)]))).Should().Be(200);

        var sizes = Body(await Get(sp)).GetProperty("pcbSizes");
        sizes.GetArrayLength().Should().Be(2);
        sizes[0].GetProperty("maker").GetString().Should().Be(OneMaker);
        sizes[0].GetProperty("trackWidth").GetDouble().Should().Be(0.8);
        sizes[1].GetProperty("viaDiameter").GetDouble().Should().Be(0.6);

        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(null)]))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker), Sizes(OneMaker)]))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker, 0)]))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker, 21)]))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker, double.NaN)]))).Should().Be(400);
        Status(await Put(sp, new UserSettingsRequest(null, PcbSizes: [Sizes(OneMaker, via: 0.9, drill: 0.9)]))).Should().Be(400);
        (await StoredAsync())!.PcbSizes.Select(s => s.Maker).Should().Equal(OneMaker, Another);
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

    private static UserSettingsRequest Tools(params ToolChangeRequest[] changes) => new(null, ToolChanges: [.. changes]);

    /// <summary>A window of the user's own with a group, a button and a flyout, a moved and a removed button, and a renamed group.</summary>
    private static ToolChangeRequest[] Customized() =>
    [
        new("remove", "cmd:break"),
        new("set", "modify/edges", Data: new(Name: "Edges and corners")),
        new("place", "cmd:trim", "modify/edges", Before: "cmd:offset"),
        new("place", "u-19c2a7", After: "draw", Before: "annotate", Data: new(Name: "My tools")),
        new("place", "u-5d10be", "u-19c2a7", Data: new(Name: "Daily")),
        new("place", "u-7f3a90", "u-5d10be", Data: new(Command: "line")),
        new("place", "u-3e88c1", "u-5d10be", After: "u-7f3a90", Data: new(Flyout: true)),
        new("place", "cmd:circle3p", "u-3e88c1", Before: "fly:circle"),
    ];

    [Fact]
    public async Task The_tool_set_and_its_changes_are_stored_and_returned_as_they_were_sent()
    {
        var sp = Container();
        Status(await Put(sp, new UserSettingsRequest(null, ToolPreset: "autocad", ToolChanges: [.. Customized()]))).Should().Be(200);

        var body = Body(await Get(sp));
        body.GetProperty("toolPreset").GetString().Should().Be("autocad");
        var changes = body.GetProperty("toolChanges").EnumerateArray().ToList();
        changes.Select(c => c.GetProperty("op").GetString()).Should().Equal("remove", "set", "place", "place", "place", "place", "place", "place");
        changes[0].GetProperty("id").GetString().Should().Be("cmd:break");
        changes[0].GetProperty("data").ValueKind.Should().Be(JsonValueKind.Null);
        changes[1].GetProperty("data").GetProperty("name").GetString().Should().Be("Edges and corners");
        changes[2].GetProperty("parent").GetString().Should().Be("modify/edges");
        changes[2].GetProperty("after").ValueKind.Should().Be(JsonValueKind.Null);
        changes[2].GetProperty("before").GetString().Should().Be("cmd:offset");
        changes[3].GetProperty("parent").ValueKind.Should().Be(JsonValueKind.Null);
        changes[3].GetProperty("after").GetString().Should().Be("draw");
        changes[5].GetProperty("data").GetProperty("command").GetString().Should().Be("line");
        changes[5].GetProperty("data").GetProperty("flyout").ValueKind.Should().Be(JsonValueKind.Null);
        changes[6].GetProperty("data").GetProperty("flyout").GetBoolean().Should().BeTrue();
        changes[7].GetProperty("parent").GetString().Should().Be("u-3e88c1");
        changes[7].GetProperty("before").GetString().Should().Be("fly:circle");
    }

    [Fact]
    public async Task The_keyboard_and_the_tool_set_never_change_each_other()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(null, ToolPreset: "autocad", ToolChanges: [.. Customized()]));

        // Another keyboard preset, as the shortcuts page resets to one (D24).
        await Put(sp, new UserSettingsRequest(null, "pythagoras", []));
        var stored = await StoredAsync();
        stored!.ToolPreset.Should().Be("autocad");
        stored.ToolChanges.Should().HaveCount(8);

        await Put(sp, new UserSettingsRequest(null, null, [Change("alias", "PL")]));
        await Put(sp, new UserSettingsRequest(null, ToolPreset: "all", ToolChanges: []));
        stored = await StoredAsync();
        stored!.ToolPreset.Should().Be("all");
        stored.ToolChanges.Should().BeEmpty();
        stored.ShortcutPreset.Should().Be("pythagoras");
        stored.ShortcutChanges.Should().ContainSingle();
    }

    [Fact]
    public async Task A_tool_change_of_something_unknown_is_kept()
    {
        var sp = Container();
        Status(await Put(sp, Tools(new("remove", "cmd:somethingNewer"), new("place", "cmd:trim", "newWindow/newGroup")))).Should().Be(200);
        (await StoredAsync())!.ToolChanges.Select(c => c.Id).Should().Equal("cmd:somethingNewer", "cmd:trim");
    }

    public static TheoryData<string, ToolChangeRequest> InvalidToolChanges => new()
    {
        { "settings.toolOp", new(null, "cmd:line") },
        { "settings.toolOp", new("move", "cmd:line") },
        { "settings.toolId", new("remove", null) },
        { "settings.toolId", new("remove", "") },
        { "settings.toolId", new("remove", "cmd:") },
        { "settings.toolId", new("remove", "cmd:Line") },
        { "settings.toolId", new("remove", "draw/lines/more") },
        { "settings.toolId", new("remove", "u-") },
        { "settings.toolId", new("remove", "u-A1") },
        { "settings.toolId", new("remove", "cmd:line\n") },
        { "settings.toolId", new("remove", "<b>") },
        { "settings.toolId", new("place", "cmd:line", "a b") },
        { "settings.toolId", new("place", "cmd:line", "draw/lines", After: "a b") },
        { "settings.toolId", new("place", "cmd:line", "draw/lines", Before: "a b") },
        { "settings.toolPlace", new("remove", "cmd:line", "draw/lines") },
        { "settings.toolPlace", new("set", "draw/lines", After: "draw", Data: new(Name: "Lines")) },
        { "settings.toolData", new("remove", "cmd:line", Data: new(Name: "Line")) },
        { "settings.toolData", new("place", "cmd:line", "draw/lines", Data: new(Command: "line")) },
        { "settings.toolData", new("place", "u-1") },
        { "settings.toolData", new("place", "u-1", Data: new()) },
        { "settings.toolData", new("place", "u-1", Data: new("Line", "line")) },
        { "settings.toolData", new("place", "u-1", "draw/lines", Data: new(Flyout: false)) },
        { "settings.toolData", new("place", "u-1", "draw/lines", Data: new(Command: "line", Flyout: true)) },
        { "settings.toolData", new("set", "fly:circle", Data: new(Flyout: true)) },
        { "settings.toolId", new("remove", "fly:") },
        { "settings.toolData", new("set", "draw/lines") },
        { "settings.toolData", new("set", "cmd:line", Data: new(Command: "arc")) },
        { "settings.toolName", new("place", "u-1", Data: new(Name: "  ")) },
        { "settings.toolName", new("place", "u-1", Data: new(Name: "a\nb")) },
        { "settings.toolName", new("set", "draw", Data: new(Name: new string('x', 41))) },
        { "settings.toolCommand", new("place", "u-1", "draw/lines", Data: new(Command: "Line")) },
    };

    [Theory]
    [MemberData(nameof(InvalidToolChanges))]
    public async Task An_invalid_tool_change_is_refused_and_nothing_is_written(string code, ToolChangeRequest change)
    {
        var sp = Container();
        var result = await Put(sp, Tools(new("remove", "cmd:arc"), change));
        Status(result).Should().Be(400);
        Body(result).GetRawText().Should().Contain(code);
        (await StoredAsync()).Should().BeNull();
    }

    [Fact]
    public async Task An_unknown_tool_set_is_refused()
    {
        var sp = Container();
        Status(await Put(sp, new UserSettingsRequest(null, ToolPreset: "revit"))).Should().Be(400);
        (await StoredAsync()).Should().BeNull();
    }

    [Fact]
    public async Task Tool_changes_windows_and_names_have_a_limit()
    {
        var sp = Container();
        ToolChangeRequest[] Buttons(int n) => [.. Enumerable.Range(0, n).Select(i => new ToolChangeRequest("place", $"u-{i}", "draw/lines", Data: new(Command: "line")))];
        ToolChangeRequest[] Windows(int n) => [.. Enumerable.Range(0, n).Select(i => new ToolChangeRequest("place", $"u-{i}", Data: new(Name: new string('x', 40))))];

        Status(await Put(sp, Tools(Buttons(501)))).Should().Be(400);
        Status(await Put(sp, Tools(Windows(21)))).Should().Be(400);
        (await StoredAsync()).Should().BeNull();
        Status(await Put(sp, Tools(Buttons(500)))).Should().Be(200);
        Status(await Put(sp, Tools(Windows(20)))).Should().Be(200);
        (await StoredAsync())!.ToolChanges.Should().HaveCount(20);
    }

    [Fact]
    public async Task The_personal_data_export_holds_the_tool_windows()
    {
        var sp = Container();
        await Put(sp, new UserSettingsRequest(null, ToolPreset: "pythagoras", ToolChanges: [.. Customized()]));

        using var scope = sp.CreateScope();
        var contributor = ActivatorUtilities.CreateInstance<MercatorSettingsPersonalData>(scope.ServiceProvider);
        var export = JsonSerializer.SerializeToElement(await contributor.GetPersonalDataAsync(new Account("users/1"), default), JsonSerializerOptions.Web);

        export.GetProperty("toolPreset").GetString().Should().Be("pythagoras");
        export.GetProperty("toolChanges").EnumerateArray().Select(c => c.GetProperty("id").GetString())
            .Should().Contain("u-19c2a7");
    }
}
