using System.Reflection;
using BenchmarkDotNet.Attributes;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Benchmarks.Fixture;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Messaging.Services;
using Newtonsoft.Json;

namespace MintPlayer.Spark.Benchmarks;

/// <summary>
/// B7 (plan M0): one message through <see cref="MessageProcessor"/> on the in-memory store, and the reflective part of
/// it that a Spike E generator would replace. Spike E runs only if that part is a measurable share of a message.
/// </summary>
/// <remarks>
/// The processor is built as <c>MessageProcessorTests</c> builds it, without the bus and its subscriptions, so nothing
/// else picks the stored messages up. Each <see cref="ProcessOne"/> stores a new claimed message on its first delivery,
/// then processes it: the processor records the handler, runs it, and completes the message. <see cref="StoreOne"/>
/// is the store alone, so the difference is the processing.
/// </remarks>
[MemoryDiagnoser]
public class MessagingBenchmarks
{
    private const string Owner = "bench/0001";

    private BmHost host = null!;
    private IServiceScope hostScope = null!;
    private ISparkStore store = null!;
    private ServiceProvider services = null!;
    private MessageProcessor processor = null!;
    private readonly BmPingRecipient recipient = new();
    private string messageType = null!;
    private string handlerType = null!;
    private string payloadJson = null!;
    private MethodInfo handleMethod = null!;
    private Dictionary<string, Func<string, object, CancellationToken, Task>> dispatchers = null!;

    [GlobalSetup]
    public void Setup()
    {
        host = BmHost.Start();
        hostScope = host.Factory.CreateScope();
        store = hostScope.ServiceProvider.GetRequiredService<ISparkStore>();
        messageType = typeof(BmPing).AssemblyQualifiedName!;
        handlerType = typeof(BmPingRecipient).AssemblyQualifiedName!;
        payloadJson = JsonConvert.SerializeObject(new BmPing { Text = "hello" });

        var collection = new ServiceCollection();
        collection.AddSingleton<IMessageTypeAllowList>(new AllowList(messageType, handlerType));
        collection.AddScoped<MessageCheckpoint>();
        collection.AddScoped<IMessageCheckpoint>(sp => sp.GetRequiredService<MessageCheckpoint>());
        collection.AddScoped<MessageContext>();
        collection.AddScoped<IMessageContext>(sp => sp.GetRequiredService<MessageContext>());
        collection.AddScoped<MessageProgress>();
        collection.AddScoped<IMessageProgress>(sp => sp.GetRequiredService<MessageProgress>());
        collection.AddSingleton<IRecipient<BmPing>>(recipient);
        services = collection.BuildServiceProvider();
        processor = new MessageProcessor(services, store, Options.Create(new SparkMessagingOptions()), NullLogger<MessageProcessor>.Instance);

        // What the processor caches per message type (ReflectionCache), fetched once here.
        handleMethod = typeof(IRecipient<BmPing>).GetMethod(nameof(IRecipient<BmPing>.HandleAsync))!;
        // What a generator would emit instead: message name → typed deserialize-and-dispatch (plan, Spike E).
        dispatchers = new(StringComparer.Ordinal)
        {
            [messageType] = static (json, target, cancellationToken)
                => ((IRecipient<BmPing>)target).HandleAsync(JsonConvert.DeserializeObject<BmPing>(json)!, cancellationToken),
        };
    }

    [GlobalCleanup]
    public void Cleanup()
    {
        services.Dispose();
        hostScope.Dispose();
        host.DisposeAsync().AsTask().GetAwaiter().GetResult();
    }

    [Benchmark]
    public Task<string> StoreOne() => StoreAsync();

    [Benchmark]
    public async Task ProcessOne()
    {
        var id = await StoreAsync();
        await processor.ProcessAsync(id, Owner, CancellationToken.None);
    }

    /// <summary>The processor's reflective steps for one message with one handler (<c>MessageProcessor.cs:159-280</c>).</summary>
    [Benchmark(Baseline = true)]
    public Task Reflective()
    {
        var clrType = Type.GetType(messageType)!;
        var payload = JsonConvert.DeserializeObject(payloadJson, clrType)!;
        var handler = Type.GetType(handlerType)!;
        if (recipient.GetType() != handler)
            throw new InvalidOperationException("The handler type did not resolve to the recipient.");
        return (Task)handleMethod.Invoke(recipient, [payload, CancellationToken.None])!;
    }

    /// <summary>The same steps through a generated dispatcher: no type lookup by name, no reflective call.</summary>
    [Benchmark]
    public Task Typed() => dispatchers[messageType](payloadJson, recipient, CancellationToken.None);

    private async Task<string> StoreAsync()
    {
        var message = new SparkMessage
        {
            QueueName = "bench",
            MessageType = messageType,
            PayloadJson = payloadJson,
            CreatedAtUtc = DateTime.UtcNow,
            MaxAttempts = 3,
            AttemptCount = 1,
            Status = EMessageStatus.Processing,
            OwnerId = Owner,
            ClaimExpiresAtUtc = DateTime.UtcNow.AddMinutes(5),
            WakeUp = true,
        };
        using var session = store.OpenSession();
        await session.StoreAsync(message);
        await session.SaveChangesAsync();
        return message.Id!;
    }

    private sealed class AllowList(string messageType, string handlerType) : IMessageTypeAllowList
    {
        public bool IsAllowedMessageType(string? assemblyQualifiedName) => assemblyQualifiedName == messageType;
        public bool IsAllowedHandlerType(string? assemblyQualifiedName) => assemblyQualifiedName == handlerType;
    }
}

/// <summary>B7's message.</summary>
public sealed class BmPing
{
    public string? Text { get; set; }
}

/// <summary>B7's recipient: does nothing, so the benchmark measures the delivery around it.</summary>
public sealed class BmPingRecipient : IRecipient<BmPing>
{
    public Task HandleAsync(BmPing message, CancellationToken cancellationToken = default) => Task.CompletedTask;
}
