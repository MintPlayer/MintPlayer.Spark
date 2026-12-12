namespace CodeCoverage.Tests._Infrastructure;

/// <summary>
/// One booted application, shared by every test in a class.
/// <para>
/// Booting per test was wrong, and failed loudly rather than slowly:
/// <c>InvalidOperationException: Collection was modified; enumeration operation may not execute</c>.
/// Spark holds process-wide state — the module registry, the index catalog and the model loader are
/// not per-host — so two hosts starting concurrently in one test process mutate a collection while
/// the other is enumerating it. xUnit runs test classes in parallel by default, so three tests each
/// constructing a factory is three concurrent boots.
/// </para>
/// <para>
/// A shared host is also simply the right shape: starting the whole composition root is expensive,
/// and none of these tests mutates it. Anything that genuinely needs an isolated host needs its own
/// class, and this comment is the warning that it cannot just new one up alongside these.
/// </para>
/// </summary>
public sealed class CoverageWebHostFixture : CoverageHostFixture
{
    protected override CoverageWebAppFactory CreateFactory() => new(Database);
}
