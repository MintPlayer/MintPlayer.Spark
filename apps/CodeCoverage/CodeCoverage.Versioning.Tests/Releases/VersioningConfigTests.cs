using CodeCoverage.Versioning.Releases;

namespace CodeCoverage.Versioning.Tests.Releases;

/// <summary>What coverage.yml's versioning section refuses, each with the key it names.</summary>
public class VersioningConfigTests
{
    private static VersioningGroupConfig Group(string? name, params string[]? packages) => new() { Name = name, Packages = packages?.ToList() };

    [Theory]
    [InlineData("")]
    [InlineData("src/a**b")]
    public void An_invalid_ignore_glob_is_refused(string glob)
        => new VersioningConfig { Ignore = [glob] }.Validate().Should().ContainSingle().Which.Should().StartWith("versioning.ignore: '");

    public static TheoryData<VersioningGroupConfig?, string> RefusedGroups => new()
    {
        { null, "versioning.groups[0].name is missing" },
        { Group("", "Acme.*"), "versioning.groups[0].name is missing" },
        { Group("a\u0001b", "Acme.*"), "versioning.groups[0].name is missing" },
        { Group("core", null), "versioning.groups[0].packages must list 1 to" },
        { Group("core"), "versioning.groups[0].packages must list 1 to" },
        { Group("core", "Acme Core"), "versioning.groups[0].packages: 'Acme Core' is not a package id pattern." },
    };

    [Theory]
    [MemberData(nameof(RefusedGroups))]
    public void A_group_needs_a_name_and_package_patterns(VersioningGroupConfig? group, string error)
        => new VersioningConfig { Groups = [group!] }.Validate().Should().Contain(e => e.StartsWith(error, StringComparison.Ordinal));

    // #568 D10b: in-repo dependencies pack as ">= x" (minimum, the default) or "[x, nextMajor)" (major-bounded).
    [Theory]
    [InlineData(null)]
    [InlineData("minimum")]
    [InlineData("major-bounded")]
    public void Dependency_ranges_are_minimum_or_major_bounded(string? ranges)
        => new VersioningConfig { DependencyRanges = ranges }.Validate().Should().BeEmpty();

    [Fact]
    public void Another_dependency_range_is_refused()
        => new VersioningConfig { DependencyRanges = "exact" }.Validate()
            .Should().Equal("versioning.dependencyRanges must be 'minimum' or 'major-bounded'.");

    [Fact]
    public void A_group_name_is_used_once()
        => new VersioningConfig { Groups = [Group("core", "Acme.*"), Group("core", "Other.*")] }.Validate()
            .Should().Equal("versioning.groups[1]: the name 'core' is used twice.");

    [Fact]
    public void A_package_key_must_be_a_package_id()
        => new VersioningConfig { Packages = new() { ["not an id"] = new VersioningPackageConfig() } }.Validate()
            .Should().Equal("versioning.packages: 'not an id' is not a package id.");

    // A package built from sources outside its folder, such as a Polyglot twin generated at build time, names them as
    // inputs. They are pathspecs taken literally, so a glob would match nothing; only a path as git names it is kept.
    [Theory]
    [InlineData("")]
    [InlineData("../outside")]
    [InlineData("/etc")]
    [InlineData("libs/../gs1")]
    [InlineData("libs/gs1/")]
    [InlineData("libs/gs1/pg/*.pg")]
    [InlineData("libs/gs1/pg/a?.pg")]
    public void A_package_input_must_be_a_repository_path(string input)
        => new VersioningConfig { Packages = new() { ["@acme/web"] = new() { Inputs = [input] } } }.Validate()
            .Should().Equal($"versioning.packages.@acme/web.inputs: '{input}' is not a repository path (a folder or a file, no globs).");

    [Fact]
    public void A_package_names_sixteen_inputs_at_most()
        => new VersioningConfig { Packages = new() { ["@acme/web"] = new() { Inputs = [.. Enumerable.Range(0, 17).Select(i => $"src/{i}")] } } }.Validate()
            .Should().Equal("versioning.packages.@acme/web.inputs lists more than 16 paths.");

    [Fact]
    public void Accepted_package_inputs_reach_the_settings()
    {
        var config = new VersioningConfig { Packages = new() { ["@acme/web"] = new() { Inputs = ["libs/gs1/pg", "libs/gs1/Gs1.csproj"] } } };
        config.Validate().Should().BeEmpty();

        config.ToSettings().PackageInputs["@acme/web"].Should().Equal("libs/gs1/pg", "libs/gs1/Gs1.csproj");
    }

    [Fact]
    public void Accepted_groups_reach_the_settings_as_lockstep_groups()
    {
        var config = new VersioningConfig { Groups = [Group("core", "Acme.*", "Other.Core")] };
        config.Validate().Should().BeEmpty();

        var group = config.ToSettings().Groups.Should().ContainSingle().Which;

        (group.Name, string.Join(",", group.Packages)).Should().Be(("core", "Acme.*,Other.Core"));
    }
}
