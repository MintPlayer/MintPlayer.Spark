using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.SourceGenerators.Attributes;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Messaging.Services;

/// <inheritdoc cref="IMessageRecipientRegistry"/>
/// <remarks>
/// The third consumer of the same scan, and now its owner: <see cref="MessageTypeAllowList"/> reads
/// the descriptors to decide what may be deserialized (a security boundary, which also needs the
/// handler types), and <see cref="MessageSubscriptionManager"/> read them to decide which queues to
/// start a worker for. That second question is this class's — a queue is worth a worker exactly
/// when its message type has a recipient — so the manager now asks here instead of scanning again.
/// <para>
/// Built once from the <see cref="IServiceCollection"/> captured at registration time, because DI
/// cannot enumerate its own registrations after the provider is built. That makes the answer a
/// startup fact: a recipient registered after <c>AddSparkMessaging</c> is still seen (the collection
/// is read lazily on first use, by which time the provider exists and registration is over), but
/// nothing registered after the first query is.
/// </para>
/// </remarks>
[Register(ServiceLifetime.Singleton)]
[Register(typeof(IMessageRecipientRegistry), ServiceLifetime.Singleton, Forward = true)]
internal sealed class MessageRecipientRegistry : IMessageRecipientRegistry
{
    private readonly IServiceCollectionAccessor? accessor;
    private readonly Lazy<ScanResult> scan;

    public MessageRecipientRegistry(IServiceCollectionAccessor? accessor)
    {
        this.accessor = accessor;
        scan = new Lazy<ScanResult>(Scan, LazyThreadSafetyMode.ExecutionAndPublication);
    }

    /// <summary>The message types that have at least one recipient — the queues worth draining.</summary>
    public IReadOnlyCollection<Type> ConsumedMessageTypes => scan.Value.MessageTypes;

    public bool HasRecipient(Type? messageType)
        => messageType is not null && scan.Value.MessageTypes.Contains(messageType);

    public bool HasRecipient<TMessage>() => HasRecipient(typeof(TMessage));

    /// <summary>
    /// #800 D6: the registrations of <c>IRecipient&lt;<paramref name="messageType"/>&gt;</c> that
    /// <c>GetServices</c> resolves, in registration order. <see cref="MessageProcessor"/> lists a message's pairs from
    /// them and builds each pair's recipient from its own registration, so one recipient that cannot be built fails its
    /// pair alone.
    /// </summary>
    internal IReadOnlyList<RecipientRegistration> RegistrationsFor(Type messageType)
        => scan.Value.Registrations.TryGetValue(messageType, out var registrations) ? registrations : [];

    /// <summary>
    /// The handler type a recipient registration is stored as: its implementation type, its instance's type, or the type
    /// its factory declares (the service type, for <c>AddScoped&lt;IRecipient&lt;T&gt;&gt;(sp =&gt; …)</c>).
    /// <see langword="null"/> for a keyed registration, which <c>GetServices</c> never resolves.
    /// <para>
    /// ⚠ Never read <see cref="ServiceDescriptor.KeyedImplementationType"/> of a descriptor that is not keyed, or
    /// <see cref="ServiceDescriptor.ImplementationType"/> of one that is: both throw. <see cref="MessageTypeAllowList"/>
    /// did the first for every factory registration, and its constructor's exception then failed every message (#800
    /// F17).
    /// </para>
    /// </summary>
    internal static Type? HandlerTypeOf(ServiceDescriptor descriptor)
    {
        if (descriptor.IsKeyedService)
            return null;

        return descriptor.ImplementationType
            ?? descriptor.ImplementationInstance?.GetType()
            ?? descriptor.ImplementationFactory?.Method.ReturnType;
    }

    private ScanResult Scan()
    {
        var result = new ScanResult();
        var descriptors = accessor?.Services;
        if (descriptors is null) return result;

        foreach (var descriptor in descriptors)
        {
            var serviceType = descriptor.ServiceType;
            if (!serviceType.IsGenericType || serviceType.GetGenericTypeDefinition() != typeof(IRecipient<>))
                continue;

            var messageType = serviceType.GetGenericArguments()[0];
            result.MessageTypes.Add(messageType);

            if (HandlerTypeOf(descriptor) is not { } handlerType)
                continue;
            if (!result.Registrations.TryGetValue(messageType, out var registrations))
                result.Registrations[messageType] = registrations = [];
            registrations.Add(new RecipientRegistration(descriptor, handlerType, registrations.Count));
        }

        return result;
    }

    private sealed class ScanResult
    {
        public HashSet<Type> MessageTypes { get; } = [];

        public Dictionary<Type, List<RecipientRegistration>> Registrations { get; } = [];
    }
}

/// <summary>One registration of <c>IRecipient&lt;T&gt;</c> (#800 D6).</summary>
/// <param name="Descriptor">The registration itself.</param>
/// <param name="HandlerType">What its pairs are stored as (<see cref="MessageRecipientRegistry.HandlerTypeOf"/>).</param>
/// <param name="Index">Its position among the registrations of its message type: where <c>GetServices</c> returns it.</param>
internal sealed record RecipientRegistration(ServiceDescriptor Descriptor, Type HandlerType, int Index);
