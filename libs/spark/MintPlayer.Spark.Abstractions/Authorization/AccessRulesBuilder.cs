using System.Linq.Expressions;
using System.Runtime.CompilerServices;

namespace MintPlayer.Spark.Abstractions.Authorization;

/// <summary>Collects what a <see cref="SparkAccessRules"/> class declares (#912).</summary>
public sealed class AccessRulesBuilder
{
    private readonly List<AccessScopeDeclaration> scopes = [];
    private readonly List<AccessRuleDeclaration> rules = [];
    private readonly List<AccessExemption> exemptions = [];

    internal AccessRulesBuilder(Type owner) => Owner = owner;

    internal Type Owner { get; }

    internal IReadOnlyList<AccessScopeDeclaration> Scopes => scopes;

    internal IReadOnlyList<AccessRuleDeclaration> Rules => rules;

    internal IReadOnlyList<AccessExemption> Exemptions => exemptions;

    /// <summary>
    /// How to find the values that rules compare a row with, for the current caller. Resolved at most once per request, and
    /// only when a rule needs it. Null denies every rule that uses it.
    /// </summary>
    /// <param name="resolve">Gets a fresh instance of the rules class, so an injected service never outlives its request.</param>
    public AccessRulesBuilder Scope<TRules, TScope>(Func<TRules, CancellationToken, ValueTask<TScope?>> resolve)
        where TRules : SparkAccessRules
        where TScope : class
    {
        ArgumentNullException.ThrowIfNull(resolve);
        scopes.Add(new(typeof(TRules), typeof(TScope), PerTarget: false,
            async (self, _, ct) => await resolve((TRules)self, ct)));
        return this;
    }

    /// <summary>As the other overload, for a scope that depends on the row type or the action. Resolved once for each.</summary>
    public AccessRulesBuilder Scope<TRules, TScope>(Func<TRules, AccessScopeContext, CancellationToken, ValueTask<TScope?>> resolve)
        where TRules : SparkAccessRules
        where TScope : class
    {
        ArgumentNullException.ThrowIfNull(resolve);
        scopes.Add(new(typeof(TRules), typeof(TScope), PerTarget: true,
            async (self, context, ct) => await resolve((TRules)self, context, ct)));
        return this;
    }

    /// <summary>
    /// Starts the rules of <typeparamref name="TRow"/>: an entity type, or an interface or base class, which covers every type
    /// that implements it. Several rules on one type are joined with AND.
    /// </summary>
    public AccessRowBuilder<TRow> For<TRow>() where TRow : class => new(rules, Owner);

    /// <summary>States that these types need no row rule: whoever holds the right may reach every row.</summary>
    /// <param name="reason">Why that is meant. It goes into the security baseline.</param>
    /// <param name="types">The entity types.</param>
    public AccessRulesBuilder NoRowRule(string reason, params Type[] types)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);
        exemptions.AddRange(types.Select(type => new AccessExemption(type, reason)));
        return this;
    }
}

/// <summary>Chooses the scope that the rules of <typeparamref name="TRow"/> read.</summary>
public sealed class AccessRowBuilder<TRow> where TRow : class
{
    private readonly List<AccessRuleDeclaration> rules;
    private readonly Type owner;

    internal AccessRowBuilder(List<AccessRuleDeclaration> rules, Type owner) => (this.rules, this.owner) = (rules, owner);

    /// <param name="name">What the rule is called in messages and in the security baseline, unique in its class.</param>
    public AccessRuleBuilder<TRow, TScope> Using<TScope>(string name) where TScope : class
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        var declaration = new AccessRuleDeclaration(owner, name, typeof(TRow), typeof(TScope));
        rules.Add(declaration);
        return new(declaration);
    }

    /// <summary>For a rule that compares the row with nothing of the caller: a <c>Check</c>, or a <c>VisibleWith</c>.</summary>
    /// <param name="name">What the rule is called in messages and in the security baseline, unique in its class.</param>
    public AccessRuleBuilder<TRow, NoAccessScope> Using(string name) => Using<NoAccessScope>(name);
}

/// <summary>The scope of a rule that needs none. Every caller has it.</summary>
public sealed class NoAccessScope
{
    internal static readonly NoAccessScope Instance = new();

    private NoAccessScope()
    {
    }
}

/// <summary>
/// One rule: which rows a caller may read, write and act on. A lambda may use the row, the scope and constants, and no
/// captured variable. A comparison with a null of the scope is unknown, as in SQL, and denies.
/// </summary>
public sealed class AccessRuleBuilder<TRow, TScope>
    where TRow : class
    where TScope : class
{
    private readonly AccessRuleDeclaration declaration;

    internal AccessRuleBuilder(AccessRuleDeclaration declaration) => this.declaration = declaration;

    /// <summary>Who may open a row, and see it in a list unless <see cref="Query"/> says otherwise.</summary>
    public AccessRuleBuilder<TRow, TScope> Read(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.ReadKey, rule, text);

    /// <summary>Who sees a row in a list, where that is less than who may open it.</summary>
    public AccessRuleBuilder<TRow, TScope> Query(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.QueryKey, rule, text);

    /// <summary>
    /// Who may create, edit and delete a row, and use a custom action on it. An edit must pass on the row as stored and as
    /// saved. It never follows from <see cref="Read"/>: see <see cref="WriteAsRead"/>.
    /// </summary>
    public AccessRuleBuilder<TRow, TScope> Write(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.WriteKey, rule, text);

    /// <summary>States that whoever may read a row may write it, as far as <c>security.json</c> grants the write.</summary>
    public AccessRuleBuilder<TRow, TScope> WriteAsRead()
    {
        declaration.WriteAsRead = true;
        return this;
    }

    /// <summary>Who may create a row, judged on the row as it is saved.</summary>
    public AccessRuleBuilder<TRow, TScope> New(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.NewKey, rule, text);

    /// <summary>Who may edit a row, judged on the row as stored and as saved.</summary>
    public AccessRuleBuilder<TRow, TScope> Edit(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.EditKey, rule, text);

    /// <summary>Who may delete a row.</summary>
    public AccessRuleBuilder<TRow, TScope> Delete(
        Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
        => Add(AccessRuleDeclaration.DeleteKey, rule, text);

    /// <summary>Who may use the custom action <paramref name="name"/> on a row. Left out, it is the write rule.</summary>
    public AccessRuleBuilder<TRow, TScope> Action(
        string name, Expression<Func<TRow, TScope, bool>> rule, [CallerArgumentExpression(nameof(rule))] string text = "")
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        return Add(name, rule, text);
    }

    /// <summary>Blanks attributes, and refuses to save them, unless the rule holds for the row.</summary>
    /// <param name="attributes">Attribute names. <c>Jobs.Salary</c> reaches into embedded rows.</param>
    /// <param name="unless">Who does see them.</param>
    /// <param name="on">The actions it holds for, such as <c>Edit</c>. Empty means all of them.</param>
    /// <param name="text">Filled in by the compiler.</param>
    public AccessRuleBuilder<TRow, TScope> Hide(
        string[] attributes, Expression<Func<TRow, TScope, bool>> unless, string[]? on = null,
        [CallerArgumentExpression(nameof(unless))] string text = "")
    {
        ArgumentNullException.ThrowIfNull(attributes);
        ArgumentNullException.ThrowIfNull(unless);
        declaration.Hidden.Add(new([.. attributes], new(unless, text), [.. on ?? []]));
        return this;
    }

    /// <summary>
    /// A row is reachable, for every action, only while the caller may read the row that this reference points to. Judged
    /// after the database answers, for all rows at once.
    /// </summary>
    public AccessRuleBuilder<TRow, TScope> VisibleWith(
        Expression<Func<TRow, object?>> reference, [CallerArgumentExpression(nameof(reference))] string text = "")
    {
        ArgumentNullException.ThrowIfNull(reference);
        declaration.VisibleWith.Add(new(reference, text));
        return this;
    }

    /// <summary>
    /// The escape hatch for a rule that no expression over the row can say. It is handed all rows at once, so it loads what it
    /// needs in one request, and it returns the rows that pass. It turns off paging in the database.
    /// </summary>
    /// <param name="reason">Why no expression will do. It goes into the security baseline.</param>
    /// <param name="check">Gets a fresh instance of the rules class, the rows, and what is asked.</param>
    public AccessRuleBuilder<TRow, TScope> Check<TRules>(
        string reason,
        Func<TRules, IReadOnlyList<TRow>, AccessScopeContext, CancellationToken, ValueTask<IReadOnlyCollection<TRow>>> check)
        where TRules : SparkAccessRules
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);
        ArgumentNullException.ThrowIfNull(check);
        declaration.Checks.Add(new(typeof(TRules), reason,
            async (self, rows, context, ct) => await check((TRules)self, [.. rows.Cast<TRow>()], context, ct)));
        return this;
    }

    /// <summary>Holds for background work too, which other rules let through. For a rule about the row, not about the caller.</summary>
    public AccessRuleBuilder<TRow, TScope> AlsoForTheSystem()
    {
        declaration.AlsoForTheSystem = true;
        return this;
    }

    /// <summary>
    /// States that the rule hides rows from everyone (deleted, expired) and does not decide who sees them. A type with only
    /// such rules still has to be declared.
    /// </summary>
    public AccessRuleBuilder<TRow, TScope> DoesNotDecideWho()
    {
        declaration.DecidesWho = false;
        return this;
    }

    private AccessRuleBuilder<TRow, TScope> Add(string key, Expression<Func<TRow, TScope, bool>> rule, string text)
    {
        ArgumentNullException.ThrowIfNull(rule);
        if (!declaration.Predicates.TryAdd(key, new(rule, text)))
            throw new InvalidOperationException($"The access rule '{declaration.Name}' of {declaration.Owner.Name} says '{key}' twice.");
        return this;
    }
}
