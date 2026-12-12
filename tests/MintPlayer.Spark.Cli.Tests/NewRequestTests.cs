using MintPlayer.Spark.Cli;
using MintPlayer.Spark.Templates.Build;

namespace MintPlayer.Spark.Cli.Tests;

/// <summary>The checks <c>spark new</c> makes before it runs the template, against the embedded features.json.</summary>
public class NewRequestTests
{
    private static readonly FeatureManifest Manifest = Features.Manifest;

    private static NewRequest Request(string store = "RavenDB", string auth = "none", string? authority = null, string[]? features = null, bool noClient = false, string layout = "shell")
        => new("Shop", "Shop", store, auth, authority, features, noClient, layout);

    [Fact]
    public void The_embedded_manifest_holds_the_features()
    {
        Manifest.Features.Should().Contain(f => f.Id == "Moderation");
    }

    [Fact]
    public void Defaults_are_valid_and_select_the_default_features()
    {
        var request = Request();

        request.Validate(Manifest).Should().BeEmpty();
        request.SelectedFlags(Manifest).Should().Contain("migrations");
    }

    [Fact]
    public void An_unknown_feature_is_refused()
    {
        Request(features: ["migrations", "teleport"]).Validate(Manifest).Should().ContainSingle()
            .Which.Should().Contain("teleport");
    }

    [Fact]
    public void A_RavenDB_feature_is_refused_on_InMemory()
    {
        // The OpenSearch engine falls back to RavenDB's own search index; most features run on any store since #536, and
        // Replication since #766.
        Request(store: "InMemory", features: ["site-search", "opensearch"]).Validate(Manifest).Should().ContainSingle()
            .Which.Should().Contain("opensearch");
    }

    /// <summary>#756 D8: the template offers SQL Server and PostgreSQL, with every feature but the OpenSearch engine.</summary>
    [Theory]
    [InlineData("SqlServer")]
    [InlineData("PostgreSql")]
    public void A_relational_store_takes_sign_in_and_every_feature_but_OpenSearch(string store)
    {
        Request(store: store, auth: "authorization", features: ["site-search", "replication", "history"]).Validate(Manifest).Should().BeEmpty();
        Request(store: store, features: ["opensearch"]).Validate(Manifest).Should().ContainSingle()
            .Which.Should().Contain("opensearch");
        Request(store: store, features: []).TemplateArguments(Manifest).Should().ContainInOrder("--store", store);
    }

    [Fact]
    public void Sign_in_is_available_on_InMemory()
    {
        // Authorization runs on any store since #536 M6 (users are found through their reservations).
        Request(store: "InMemory", auth: "authorization", features: []).Validate(Manifest).Should().BeEmpty();
    }

    [Fact]
    public void Oidc_needs_an_authority()
    {
        Request(auth: "oidc").Validate(Manifest).Should().ContainSingle().Which.Should().Contain("--oidc-authority");
        Request(auth: "oidc", authority: "https://id.example.com").Validate(Manifest).Should().BeEmpty();
    }

    [Fact]
    public void Prerequisites_are_reported_as_added()
    {
        var request = Request(features: ["moderation"]);

        request.Validate(Manifest).Should().BeEmpty();
        var added = request.AddedPrerequisites(Manifest);
        added.Should().Contain("Authorization");
        added.Should().Contain("Cron");
        added.Should().Contain("Messaging");
    }

    [Fact]
    public void TemplateArguments_switch_every_feature_on_or_off_explicitly()
    {
        var arguments = Request(features: ["history"]).TemplateArguments(Manifest);

        arguments.Should().StartWith(["new", "spark-app", "--name", "Shop", "--output", "Shop", "--store", "RavenDB", "--auth", "none"]);
        Pair(arguments, "--history").Should().Be("true");
        Pair(arguments, "--migrations").Should().Be("false");
    }

    [Fact]
    public void TemplateArguments_leave_out_features_the_store_disables()
    {
        var arguments = Request(store: "InMemory", features: []).TemplateArguments(Manifest);

        arguments.Should().NotContain("--opensearch");
        arguments.Should().Contain("--replication");
        arguments.Should().Contain("--history");
        arguments.Should().Contain("--logging");
    }

    [Fact]
    public void TemplateArguments_pass_the_layout()
    {
        // #728 Dec7: the client's frame, <spark-shell> (the default) or <spark-navbar>.
        Pair(Request().TemplateArguments(Manifest), "--layout").Should().Be("shell");
        Pair(Request(layout: "navbar").TemplateArguments(Manifest), "--layout").Should().Be("navbar");
    }

    [Fact]
    public void An_unknown_layout_is_refused()
    {
        Request(layout: "sidebar").Validate(Manifest).Should().ContainSingle()
            .Which.Should().Contain("--layout");
    }

    [Fact]
    public void The_navbar_layout_needs_the_client()
    {
        Request(noClient: true, layout: "navbar").Validate(Manifest).Should().ContainSingle()
            .Which.Should().Contain("--no-client");
        // An API-only app has no frame, so the template is not told one.
        var arguments = Request(noClient: true, features: []).TemplateArguments(Manifest);
        arguments.Should().NotContain("--layout");
    }

    private static string? Pair(IReadOnlyList<string> arguments, string option)
    {
        var index = arguments.ToList().IndexOf(option);
        return index < 0 ? null : arguments[index + 1];
    }
}
