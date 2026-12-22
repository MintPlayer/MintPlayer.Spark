using System.Reflection;
using System.Text.Json;
using Mercator.Actions;
using Mercator.CustomActions;
using Mercator.Entities;
using Mercator.LookupReferences;
using Mercator.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authentication;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.ClientOperations;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Retry;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Services;
using MintPlayer.Spark.Testing;

namespace Mercator.Tests;

/// <summary>
/// A user's code libraries and the starters (docs/mercator_surveying_PRD.md D13, D14, D32, M4): whose they are, what a row
/// may hold, the quota, what the editor's API answers, and the copy of a starter. Store-neutral.
/// </summary>
[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]
public sealed class CodeLibraryTests : MercatorTest
{
    private sealed class User(string? id, params string[] groups) : ISparkCurrentPrincipal, IGroupMembershipProvider
    {
        public string? Id { get; } = id;
        public bool IsAuthenticated => Id is not null;
        public Task<IEnumerable<string>> GetCurrentUserGroupsAsync(CancellationToken cancellationToken = default)
            => Task.FromResult<IEnumerable<string>>(groups);
    }

    private static readonly User Alice = new("users/alice");
    private static readonly User Bob = new("users/bob");
    private static readonly User Visitor = new(null);
    private static readonly User Administrator = new("users/admin", MercatorAccess.AdministratorGroup);

    private ServiceProvider Container(User user, int? quota = null)
    {
        var services = new ServiceCollection();
        AddAppStore(services);
        services.AddLogging();
        services.AddSingleton<ISparkCurrentPrincipal>(user);
        services.AddSingleton<IGroupMembershipProvider>(user);
        services.AddSingleton<IPermissionService>(new HeldRights());
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.Configure<MercatorQuotas>(q => q.MaxCodeLibraries = quota ?? q.MaxCodeLibraries);
        services.AddSingleton<DrawingChannels>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<DrawingLeases>();
        services.AddScoped<MercatorAccess>();
        services.AddScoped<DrawingService>();
        AddTiles(services);
        services.AddScoped<FolderService>();
        services.AddScoped<CodeLibraryService>();
        services.AddScoped(_ => DispatchProxy.Create<IEntityMapper, DrawingServiceTests.Unused>());
        services.AddSingleton(Services.GetRequiredService<IModelLoader>());
        return services.BuildServiceProvider();
    }

    private async Task<T> AsAsync<T>(User user, Func<CodeLibraryService, Task<T>> call, int? quota = null)
    {
        using var scope = Container(user, quota).CreateScope();
        return await call(scope.ServiceProvider.GetRequiredService<CodeLibraryService>());
    }

    private static int Status(IResult result) => ((IStatusCodeHttpResult)result).StatusCode ?? 200;

    private static JsonElement Body(IResult result)
        => JsonSerializer.SerializeToElement(((IValueHttpResult)result).Value, JsonSerializerOptions.Web);

    private async Task SeedStartersAsync()
    {
        using var scope = Container(Visitor).CreateScope();
        await ActivatorUtilities.CreateInstance<CodeLibrarySeeder>(scope.ServiceProvider).SeedAsync(default);
    }

    private async Task<string> SeedAsync(User owner, string name)
    {
        using var session = Store.OpenSession();
        var library = new CodeLibrary { Name = name, CreatedBy = owner.Id, Features = [new CodeFeature { Code = "gb", Name = "Gebouw" }] };
        await session.StoreAsync(library);
        await session.SaveChangesAsync();
        return library.Id!;
    }

    private static CodeLibrary Library(params CodeFeature[] features) => new() { Name = "Office", Features = [.. features] };

    private static string? Refusal(CodeLibrary library)
    {
        try
        {
            CodeLibraryService.Check(library);
            return null;
        }
        catch (MercatorRefusalException refused)
        {
            return refused.Message;
        }
    }

    // ---- D32: the starters ----------------------------------------------------------------------------------------

    [Fact]
    public void Every_starter_holds_to_the_rules_and_draws_with_the_starter_style_drawing()
    {
        var items = StarterCatalogue.Items.ToDictionary(i => $"{StarterCatalogue.GroupName}${i.Name}", i => i.Kind);
        // Trimble first, so that it wins a tie between libraries that fit a survey equally (leftovers D15).
        CodeLibraryStarters.All.Select(l => l.Name).Should().Equal("Trimble", "Pythagoras", "Civil 3D");
        CodeLibraryStarters.All.Select(l => l.Features.Count).Should().Equal(47, 43, 26);
        // Why they are no single list (F7): a fence round a meadow in one, the axis of a road in the other.
        CodeLibraryStarters.All.Take(2).Select(l => l.Features.Single(f => f.Code == "aw").Layer).Should().Equal("Wegen", "Afsluitingen");
        foreach (var starter in CodeLibraryStarters.All)
        {
            var before = JsonSerializer.Serialize(CodeLibraryService.Answer(starter));
            Refusal(starter).Should().BeNull();
            // Nothing to trim or to lower: the check leaves a starter as it was written.
            JsonSerializer.Serialize(CodeLibraryService.Answer(starter)).Should().Be(before);
            starter.Id.Should().MatchRegex("^codelibraries/[0-9a-f-]{36}$");
            starter.Words.Select(w => w.Action).Should().Contain(EMercatorLineAction.Start).And.Contain(EMercatorLineAction.End).And.Contain(EMercatorLineAction.Close);

            foreach (var feature in starter.Features)
            {
                if (feature.Symbol is { } symbol) items[symbol].Should().Be("symbol");
                if (feature.LineStyle is { } style && style.Contains('$')) items[style].Should().Be("lineStyle");
                if (feature.Kind == EMercatorFeatureKind.Point) feature.LineStyle.Should().BeNull();
                else feature.Symbol.Should().BeNull();
            }
        }
    }

    [Fact]
    public async Task The_seeder_makes_the_starters_once_and_refreshes_one_that_is_stale()
    {
        using var scope = Container(Visitor).CreateScope();
        var seeder = ActivatorUtilities.CreateInstance<CodeLibrarySeeder>(scope.ServiceProvider);
        (await seeder.SeedAsync(default)).Should().Be(3);
        (await seeder.SeedAsync(default)).Should().Be(0);

        using (var session = Store.OpenSession())
        {
            var stale = await session.LoadAsync<CodeLibrary>(CodeLibraryStarters.TrimbleId);
            stale!.CreatedBy.Should().Be(MercatorStarter.SystemOwner);
            stale.Features.RemoveAt(0);
            await session.SaveChangesAsync();
        }
        (await seeder.SeedAsync(default)).Should().Be(1);
        using (var session = Store.OpenSession())
            (await session.LoadAsync<CodeLibrary>(CodeLibraryStarters.TrimbleId))!.Features.Should().HaveCount(CodeLibraryStarters.Find(CodeLibraryStarters.TrimbleId)!.Features.Count);
    }

    // ---- D13: whose it is -----------------------------------------------------------------------------------------

    [Fact]
    public async Task A_library_is_its_owners_and_a_starter_is_read_by_everyone_signed_in_and_changed_by_nobody()
    {
        var mine = new CodeLibrary { CreatedBy = Alice.Id };
        var theirs = new CodeLibrary { CreatedBy = Bob.Id };
        var starter = CodeLibraryStarters.All[0];

        async Task<(bool Mine, bool Theirs, bool Starter)> AllowedAsync(User user, string action)
        {
            using var scope = Container(user).CreateScope();
            var filter = (await ActivatorUtilities.CreateInstance<CodeLibraryActions>(scope.ServiceProvider).GetRowFilterAsync(action))?.Compile() ?? (_ => true);
            return (filter(mine), filter(theirs), filter(starter));
        }

        foreach (var action in new[] { "Read", "Query" })
        {
            (await AllowedAsync(Alice, action)).Should().Be((true, false, true));
            (await AllowedAsync(Administrator, action)).Should().Be((true, true, true));
            (await AllowedAsync(Visitor, action)).Should().Be((false, false, false));
        }
        // A starter is there to be copied. Nobody copies another user's, an administrator included.
        foreach (var user in new[] { Alice, Administrator })
            (await AllowedAsync(user, CopyCodeLibraryAction.Name)).Should().Be((user == Alice, false, true));
        (await AllowedAsync(Visitor, CopyCodeLibraryAction.Name)).Should().Be((false, false, false));
        foreach (var action in new[] { "Edit", "Delete" })
        {
            (await AllowedAsync(Alice, action)).Should().Be((true, false, false));
            (await AllowedAsync(Administrator, action)).Should().Be((true, true, false));
            (await AllowedAsync(Visitor, action)).Should().Be((false, false, false));
        }
    }

    [Fact]
    public async Task The_list_has_the_callers_own_libraries_and_the_starters_for_an_administrator_too()
    {
        await SeedStartersAsync();
        await SeedAsync(Alice, "Office");
        await SeedAsync(Bob, "Theirs");

        using var scope = Container(Administrator).CreateScope();
        var query = await ActivatorUtilities.CreateInstance<CodeLibraryActions>(scope.ServiceProvider).My_CodeLibraries(null!);
        (await scope.ServiceProvider.GetRequiredService<ISparkSession>().ToListAsync(query)).Select(l => l.Name)
            .Should().BeEquivalentTo(["Pythagoras", "Trimble", "Civil 3D"]);

        using var hers = Container(Alice).CreateScope();
        query = await ActivatorUtilities.CreateInstance<CodeLibraryActions>(hers.ServiceProvider).My_CodeLibraries(null!);
        (await hers.ServiceProvider.GetRequiredService<ISparkSession>().ToListAsync(query)).Select(l => l.Name)
            .Should().BeEquivalentTo(["Office", "Pythagoras", "Trimble", "Civil 3D"]);
    }

    private async Task<DrawingServiceTests.Target> AskAsync(User user, DisableActionsPhase phase, DisableActionsTargetKind kind, string? action = null, string? id = null, int? quota = null)
    {
        using var scope = Container(user, quota).CreateScope();
        var target = new DrawingServiceTests.Target();
        await ActivatorUtilities.CreateInstance<CodeLibraryActions>(scope.ServiceProvider).OnDisableActionsAsync(target, new DisableActionsContext
        {
            Phase = phase,
            TargetKind = kind,
            ActionName = action,
            Id = id,
        });
        return target;
    }

    [Fact]
    public async Task Past_the_quota_the_list_withholds_New_and_Import_and_says_why()
    {
        var mine = await SeedAsync(Alice, "Office");
        (await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.Query, quota: 2)).Disabled.Should().BeEmpty();

        var list = await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.Query, quota: 1);
        list.Disabled.Should().BeEquivalentTo(["New", "ImportCodeLibrary"]);
        list.Notifications.Should().ContainSingle().Which.Kind.Should().Be(NotificationKind.Warning);
        (await AskAsync(Alice, DisableActionsPhase.Submit, DisableActionsTargetKind.PersistentObject, "New", quota: 1)).Disabled.Should().Contain("New");

        // A library's own page asks nothing of the quota, and the starters count for nobody.
        (await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.PersistentObject, id: mine, quota: 1)).Notifications.Should().BeEmpty();
        await SeedStartersAsync();
        (await AskAsync(Bob, DisableActionsPhase.Load, DisableActionsTargetKind.Query, quota: 1)).Disabled.Should().BeEmpty();
        new MercatorQuotas().MaxCodeLibraries.Should().Be(50);
    }

    [Fact]
    public async Task A_starters_page_says_why_it_cannot_be_changed()
    {
        var page = await AskAsync(Alice, DisableActionsPhase.Load, DisableActionsTargetKind.PersistentObject, id: CodeLibraryStarters.CivilId);
        page.Notifications.Should().ContainSingle().Which.Kind.Should().Be(NotificationKind.Info);
    }

    // ---- D13: the rows --------------------------------------------------------------------------------------------

    [Fact]
    public async Task A_save_trims_the_rows_and_fills_a_missing_name_with_the_code()
    {
        var library = new CodeLibrary
        {
            Name = "  Office ",
            Notes = "   ",
            Features = [new CodeFeature { Code = " gb ", Name = " ", Layer = " ", Color = "#FF00aa", LineStyle = " DASHED " }],
            Words = [new CodeWord { Word = " s " }],
        };
        using var scope = Container(Alice).CreateScope();
        IBeforeSave<CodeLibrary> actions = ActivatorUtilities.CreateInstance<CodeLibraryActions>(scope.ServiceProvider);
        await actions.OnBeforeSaveAsync(library, new SaveContext
        {
            EntityType = typeof(CodeLibrary),
            Operation = PersistentObjectOperation.New,
            PersistentObject = new PersistentObject { Name = nameof(CodeLibrary), ObjectTypeId = Guid.NewGuid() },
            Entity = library,
        });

        library.Name.Should().Be("Office");
        library.Notes.Should().BeNull();
        var feature = library.Features.Single();
        (feature.Code, feature.Name, feature.Layer, feature.Color, feature.LineStyle).Should().Be(("gb", "gb", null, "#ff00aa", "DASHED"));
        library.Words.Single().Word.Should().Be("s");
    }

    [Fact]
    public void A_row_that_cannot_be_read_back_from_a_survey_is_refused_by_its_code()
    {
        Refusal(Library(new CodeFeature { Code = "gb" }, new CodeFeature { Code = "pg" })).Should().BeNull();
        // Codes are read in any case, so GB is gb.
        Refusal(Library(new CodeFeature { Code = "gb" }, new CodeFeature { Code = "GB" })).Should().Contain("\"GB\"");
        Refusal(Library(new CodeFeature { Code = "" })).Should().NotBeNull();
        Refusal(Library(new CodeFeature { Code = "g b" })).Should().NotBeNull();
        Refusal(Library(new CodeFeature { Code = new string('a', 51) })).Should().NotBeNull();

        Refusal(Library(new CodeFeature { Code = "gb", Color = "red" })).Should().Contain("\"gb\"");
        Refusal(Library(new CodeFeature { Code = "gb", LineWeight = 2.12 })).Should().Contain("2.11");
        Refusal(Library(new CodeFeature { Code = "gb", LineWeight = -0.1 })).Should().NotBeNull();
        Refusal(Library(new CodeFeature { Code = "gb", LineWeight = 0 })).Should().BeNull();
        Refusal(Library(new CodeFeature { Code = "gb", SymbolSize = 0 })).Should().NotBeNull();
        Refusal(Library(new CodeFeature { Code = "gb", SymbolSize = double.NaN })).Should().NotBeNull();
        Refusal(Library(new CodeFeature { Code = "gb", Name = new string('a', 201) })).Should().NotBeNull();

        Refusal(new CodeLibrary { Name = " " }).Should().NotBeNull();
        Refusal(new CodeLibrary { Name = new string('a', 201) }).Should().NotBeNull();
        Refusal(new CodeLibrary { Name = "Office", Words = [new CodeWord { Word = "s" }, new CodeWord { Word = "S" }] }).Should().Contain("\"S\"");
        Refusal(new CodeLibrary { Name = "Office", Words = [new CodeWord { Word = "s t" }] }).Should().NotBeNull();
        Refusal(new CodeLibrary { Name = "Office", Features = [.. Enumerable.Range(0, 2001).Select(i => new CodeFeature { Code = $"c{i}" })] }).Should().Contain("2000");
    }

    // ---- the editor's API -----------------------------------------------------------------------------------------

    [Fact]
    public async Task The_api_answers_the_callers_libraries_by_name_then_the_starters_and_a_visitor_the_starters()
    {
        await SeedAsync(Alice, "office");
        await SeedAsync(Alice, "Archive");
        await SeedAsync(Bob, "Theirs");

        static IEnumerable<string?> Names(IResult result) => Body(result).GetProperty("libraries").EnumerateArray().Select(l => l.GetProperty("name").GetString());
        Names(await AsAsync(Visitor, s => s.ListAsync(default))).Should().Equal("Trimble", "Pythagoras", "Civil 3D");
        var hers = await AsAsync(Alice, s => s.ListAsync(default));
        Names(hers).Should().Equal("Archive", "office", "Trimble", "Pythagoras", "Civil 3D");

        var libraries = Body(hers).GetProperty("libraries").EnumerateArray().ToList();
        libraries[0].GetProperty("starter").GetBoolean().Should().BeFalse();
        var pythagoras = libraries[3];
        pythagoras.GetProperty("starter").GetBoolean().Should().BeTrue();
        pythagoras.GetProperty("id").GetString().Should().Be(CodeLibraryStarters.PythagorasId);
        pythagoras.GetProperty("writing").GetString().Should().Be("Glued");
        var building = pythagoras.GetProperty("features").EnumerateArray().First();
        building.GetProperty("code").GetString().Should().Be("gb");
        building.GetProperty("kind").GetString().Should().Be("Line");
        building.GetProperty("color").GetString().Should().Be("#ff0000");
        pythagoras.GetProperty("words").EnumerateArray().First().GetProperty("action").GetString().Should().Be("Start");
    }

    private static CodeLibraryRequest Request(string name, params CodeFeatureRow[] features)
        => new(name, EMercatorCodeWriting.Spaced, "From a file", [.. features], [new CodeWordRow("s", EMercatorLineAction.Start)]);

    [Fact]
    public async Task An_imported_library_becomes_the_callers_under_a_name_that_is_free()
    {
        var row = new CodeFeatureRow("gb", "Gebouw", EMercatorFeatureKind.Line, "Gebouwen", "#ff0000", 0.2, "Office$Wall");
        var first = Body(await AsAsync(Alice, s => s.CreateAsync(Request("Office", row), default)));
        first.GetProperty("name").GetString().Should().Be("Office");
        var second = Body(await AsAsync(Alice, s => s.CreateAsync(Request("office", row), default)));
        second.GetProperty("name").GetString().Should().Be("office (2)");

        using var session = Store.OpenSession();
        var stored = await session.LoadAsync<CodeLibrary>(first.GetProperty("id").GetString()!);
        stored!.CreatedBy.Should().Be(Alice.Id);
        stored.ModifiedBy.Should().Be(Alice.Id);
        stored.Notes.Should().Be("From a file");
        var feature = stored.Features.Single();
        CodeLibraryService.Answer(stored).Features.Single().Should().Be(row);
        feature.Id.Should().NotBeNullOrEmpty();
        stored.Words.Single().Word.Should().Be("s");
    }

    /// <summary>docs/mercator_field_data_PRD.md D3 and D4: the page finds the library of a file, and the one a survey names, by these.</summary>
    [Fact]
    public async Task An_import_keeps_which_file_it_was_and_a_copy_of_it_does_not()
    {
        var fingerprint = new string('0', 60) + "abcd";
        var made = Body(await AsAsync(Alice, s => s.CreateAsync(Request("Office") with { SourceName = " Office 2026.fxl ", SourceFingerprint = fingerprint }, default)));
        made.GetProperty("sourceName").GetString().Should().Be("Office 2026.fxl");
        made.GetProperty("sourceFingerprint").GetString().Should().Be(fingerprint);

        var listed = Body(await AsAsync(Alice, s => s.ListAsync(default))).GetProperty("libraries").EnumerateArray().Single(l => l.GetProperty("name").GetString() == "Office");
        listed.GetProperty("sourceFingerprint").GetString().Should().Be(fingerprint);

        var copy = await AsAsync(Alice, s => s.CopyAsync(made.GetProperty("id").GetString()!, Alice.Id!, default));
        copy!.SourceName.Should().BeNull();
        copy.SourceFingerprint.Should().BeNull();
    }

    [Theory]
    [InlineData("Office.fxl", "abcd")]
    [InlineData("Office.fxl", "ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ")]
    [InlineData(null, "")]
    public async Task An_import_whose_file_is_not_told_as_the_page_tells_it_is_refused(string? name, string fingerprint)
    {
        // The last one has no fingerprint, and a name that is too long.
        var request = Request("Office") with { SourceName = name ?? new string('a', 201), SourceFingerprint = fingerprint };
        Status(await AsAsync(Alice, s => s.CreateAsync(request, default))).Should().Be(400);
    }

    [Fact]
    public async Task An_import_is_refused_for_a_visitor_past_the_quota_and_for_rows_that_break_the_rules()
    {
        Status(await AsAsync(Visitor, s => s.CreateAsync(Request("Office"), default))).Should().Be(401);
        Status(await AsAsync(Alice, s => s.CreateAsync(Request(" "), default))).Should().Be(400);
        Status(await AsAsync(Alice, s => s.CreateAsync(Request("Office", new CodeFeatureRow("a b", null, EMercatorFeatureKind.Point)), default))).Should().Be(400);
        Status(await AsAsync(Alice, s => s.CreateAsync(new CodeLibraryRequest(null, default, null, null, null), default))).Should().Be(400);

        Status(await AsAsync(Alice, s => s.CreateAsync(Request("Office"), default), quota: 1)).Should().Be(200);
        Status(await AsAsync(Alice, s => s.CreateAsync(Request("Second"), default), quota: 1)).Should().Be(409);
    }

    [Fact]
    public async Task Codes_a_survey_has_are_added_to_a_library_of_ones_own()
    {
        var id = await SeedAsync(Alice, "Office");
        var row = new CodeFeatureRow("hg", "Haag", EMercatorFeatureKind.Line, "Groen", "#00ff00");
        var answer = Body(await AsAsync(Alice, s => s.AddFeaturesAsync(new CodeFeaturesRequest(id, [row]), default)));
        answer.GetProperty("features").EnumerateArray().Select(f => f.GetProperty("code").GetString()).Should().Equal("gb", "hg");

        using var session = Store.OpenSession();
        var stored = (await session.LoadAsync<CodeLibrary>(id))!;
        CodeLibraryService.Answer(stored).Features[1].Should().Be(row);
        stored.Features[1].Id.Should().NotBeNullOrEmpty();
        stored.ModifiedBy.Should().Be(Alice.Id);
    }

    [Fact]
    public async Task Codes_are_added_to_no_library_of_anothers_to_no_starter_and_not_twice()
    {
        await SeedStartersAsync();
        var hers = await SeedAsync(Alice, "Office");
        CodeFeaturesRequest To(string? library, string code) => new(library, [new CodeFeatureRow(code, null, EMercatorFeatureKind.Point)]);

        Status(await AsAsync(Visitor, s => s.AddFeaturesAsync(To(hers, "bo"), default))).Should().Be(401);
        Status(await AsAsync(Bob, s => s.AddFeaturesAsync(To(hers, "bo"), default))).Should().Be(404);
        Status(await AsAsync(Alice, s => s.AddFeaturesAsync(To(CodeLibraryStarters.PythagorasId, "bo"), default))).Should().Be(404);
        Status(await AsAsync(Alice, s => s.AddFeaturesAsync(To(null, "bo"), default))).Should().Be(404);
        Status(await AsAsync(Alice, s => s.AddFeaturesAsync(To(hers, "GB"), default))).Should().Be(400);

        using var session = Store.OpenSession();
        (await session.LoadAsync<CodeLibrary>(hers))!.Features.Should().ContainSingle();
    }

    // ---- the copy and the import's opening ------------------------------------------------------------------------

    [Fact]
    public async Task A_copy_of_a_starter_or_of_a_library_of_ones_own_is_a_new_library_of_the_callers()
    {
        var copy = await AsAsync(Alice, s => s.CopyAsync(CodeLibraryStarters.PythagorasId, Alice.Id!, default));
        copy!.Name.Should().Be("Pythagoras (2)");
        copy.CreatedBy.Should().Be(Alice.Id);
        copy.Id.Should().NotBe(CodeLibraryStarters.PythagorasId);
        var pythagoras = CodeLibraryStarters.Find(CodeLibraryStarters.PythagorasId)!;
        CodeLibraryService.Answer(copy).Features.Should().Equal(CodeLibraryService.Answer(pythagoras).Features);
        copy.Features.Select(f => f.Id).Intersect(pythagoras.Features.Select(f => f.Id)).Should().BeEmpty();

        (await AsAsync(Alice, s => s.CopyAsync(copy.Id!, Alice.Id!, default)))!.Name.Should().Be("Pythagoras (3)");
        // Another user's library is as one that is not there.
        (await AsAsync(Bob, s => s.CopyAsync(copy.Id!, Bob.Id!, default))).Should().BeNull();
        (await AsAsync(Bob, s => s.CopyAsync("codelibraries/none", Bob.Id!, default))).Should().BeNull();
    }

    /// <summary>Answers the client method as the browser would; the arguments are not asked for on an answered pass.</summary>
    private sealed class Answered(RetryResult result) : IRetryAccessor
    {
        public string? Method { get; private set; }
        public RetryResult? Result => result;
        public bool IsWaiting => false;

        public void Action(string title, string[] options, string? defaultOption = null, PersistentObject? persistentObject = null, string? message = null, bool cancellable = false)
            => throw new NotSupportedException();

        public Task Invoke(string clientMethod, Func<Task<object?>> arguments)
        {
            Method = clientMethod;
            return Task.CompletedTask;
        }
    }

    private async Task<DrawingServiceTests.RecordingClient> RunAsync<TAction>(User user, CustomActionArgs args, IRetryAccessor? retry = null, int? quota = null)
        where TAction : class, ICustomAction
    {
        using var scope = Container(user, quota).CreateScope();
        var client = new DrawingServiceTests.RecordingClient();
        var manager = DispatchProxy.Create<IManager, DrawingServiceTests.ManagerProxy>();
        ((DrawingServiceTests.ManagerProxy)(object)manager).Use(retry, client);
        await ActivatorUtilities.CreateInstance<TAction>(scope.ServiceProvider, manager).ExecuteAsync(args, default);
        return client;
    }

    [Fact]
    public async Task Import_opens_the_library_the_browser_made_and_only_one_of_the_callers()
    {
        var mine = await SeedAsync(Alice, "Office");
        var theirs = await SeedAsync(Bob, "Theirs");
        var typeId = Services.GetRequiredService<IModelLoader>().GetEntityTypeByName(nameof(CodeLibrary))!.Id;

        Task<DrawingServiceTests.RecordingClient> ImportAsync(string option, object? value)
            => RunAsync<ImportCodeLibraryAction>(Alice, new CustomActionArgs(), new Answered(new RetryResult { Option = option, Value = JsonSerializer.SerializeToElement(value) }));

        var opened = (await ImportAsync("OK", new { id = mine })).Operations.Should().ContainSingle().Which.Should().BeOfType<NavigateOperation>().Which;
        (opened.ObjectTypeId, opened.Id).Should().Be((typeId, mine));

        (await ImportAsync("OK", new { id = theirs })).Operations.Should().BeEmpty();
        (await ImportAsync("OK", new { id = 5 })).Operations.Should().BeEmpty();
        (await ImportAsync("OK", null)).Operations.Should().BeEmpty();
        (await ImportAsync(RetryResult.CancelOption, new { id = mine })).Operations.Should().BeEmpty();
    }

    [Fact]
    public async Task Make_my_own_copy_opens_the_copy_and_says_why_not_past_the_quota()
    {
        var args = new CustomActionArgs { Parent = new PersistentObject { Id = CodeLibraryStarters.CivilId, Name = "Civil 3D", ObjectTypeId = Guid.NewGuid() } };
        var opened = (await RunAsync<CopyCodeLibraryAction>(Alice, args, quota: 1)).Operations.Should().ContainSingle().Which.Should().BeOfType<NavigateOperation>().Which;
        using (var session = Store.OpenSession())
            (await session.LoadAsync<CodeLibrary>(opened.Id!))!.CreatedBy.Should().Be(Alice.Id);

        (await RunAsync<CopyCodeLibraryAction>(Alice, args, quota: 1)).Operations.Should().ContainSingle().Which.Should().BeOfType<NotifyOperation>();
        (await RunAsync<CopyCodeLibraryAction>(Visitor, args)).Operations.Should().BeEmpty();
    }

    // A code or a word is a row of its library: the right that shows the list's buttons must not store one by itself.
    [Fact]
    public async Task A_code_or_a_word_on_its_own_is_refused_to_everyone()
    {
        foreach (var user in new[] { Alice, Administrator })
        {
            using var scope = Container(user).CreateScope();
            var codes = ActivatorUtilities.CreateInstance<CodeFeatureActions>(scope.ServiceProvider);
            var words = ActivatorUtilities.CreateInstance<CodeWordActions>(scope.ServiceProvider);
            foreach (var action in new[] { "Read", "New", "Edit", "Delete" })
            {
                (await codes.IsAllowedAsync(action, new CodeFeature { Code = "gb" })).Should().BeFalse();
                (await words.IsAllowedAsync(action, new CodeWord { Word = "s" })).Should().BeFalse();
            }
        }
    }

    // ---- the account (main PRD D26, §5.27) ------------------------------------------------------------------------

    private sealed record Account(string Id) : ISparkAccount
    {
        public string? UserName => null;
        public string? Email => null;
        public bool EmailConfirmed => false;
        public string? PreferredCulture => null;
    }

    [Fact]
    public async Task An_accounts_libraries_are_in_its_data_and_go_with_it()
    {
        await SeedStartersAsync();
        var mine = await SeedAsync(Alice, "Office");
        var theirs = await SeedAsync(Bob, "Theirs");

        using (var scope = Container(Alice).CreateScope())
        {
            var export = JsonSerializer.SerializeToElement(
                await ActivatorUtilities.CreateInstance<MercatorCodeLibrariesPersonalData>(scope.ServiceProvider).GetPersonalDataAsync(new Account(Alice.Id!), default),
                JsonSerializerOptions.Web);
            var library = export.EnumerateArray().Should().ContainSingle().Which;
            library.GetProperty("name").GetString().Should().Be("Office");
            library.GetProperty("features").EnumerateArray().Single().GetProperty("code").GetString().Should().Be("gb");

            await ActivatorUtilities.CreateInstance<MercatorAccountDeletionHandler>(scope.ServiceProvider).OnDeletingAccountAsync(new Account(Alice.Id!), default);
        }

        using var session = Store.OpenSession();
        (await session.LoadAsync<CodeLibrary>(mine)).Should().BeNull();
        (await session.LoadAsync<CodeLibrary>(theirs)).Should().NotBeNull();
        (await session.LoadAsync<CodeLibrary>(CodeLibraryStarters.PythagorasId)).Should().NotBeNull();
    }
}
