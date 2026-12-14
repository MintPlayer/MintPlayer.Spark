using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication;
using MintPlayer.Spark.Replication.Abstractions;
using MintPlayer.Spark.Replication.Capture;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Registry;
using MintPlayer.Spark.Replication.Services;
using MintPlayer.Spark.Testing;
using MintPlayer.Spark.Tests._Infrastructure;

namespace MintPlayer.Spark.Tests.Replication.Acceptance.Owner
{
    /// <summary>The owner module's entity.</summary>
    public sealed class Contact
    {
        public string? Id { get; set; }
        public string FirstName { get; set; } = string.Empty;
        public string? Email { get; set; }
        public string? Phone { get; set; }
    }

    public sealed class OwnerContext : SparkContext
    {
        public IQueryable<Contact> Contacts => Session.Query<Contact>();
    }
}

namespace MintPlayer.Spark.Tests.Replication.Acceptance.Consumer
{
    /// <summary>The consumer module's copy: the whole projection, each member named as the owner's property.</summary>
    [Replicated(SourceModule = ReplicationPair.OwnerModule)]
    public sealed class Contact
    {
        public string? Id { get; set; }
        public string FirstName { get; set; } = string.Empty;
        public string? Email { get; set; }
        public string? Phone { get; set; }
    }

    public sealed class ConsumerContext : SparkContext
    {
        public IQueryable<Contact> Contacts => Session.Query<Contact>();
    }
}

namespace MintPlayer.Spark.Tests.Replication.Acceptance
{
    using OwnerContact = Owner.Contact;
    using ConsumerContact = Consumer.Contact;

    /// <summary>
    /// Two Spark modules in one test process (#766 D15): an owner of <c>Contacts</c> and a consumer keeping a copy, each
    /// on a store of its own, sharing an in-memory registry. Each module calls the other's <see cref="TestServer"/> with
    /// its own client certificate, so the endpoints run in Production certificate mode, thumbprints pinned.
    /// </summary>
    /// <remarks>
    /// The entity is not called Person: core's sync handler caches a collection's type process-wide, and other test hosts
    /// of this assembly own a <c>People</c> collection of another type.
    /// </remarks>
    internal sealed class ReplicationPair : IAsyncDisposable
    {
        public const string OwnerModule = "Owner";
        public const string ConsumerModule = "Consumer";

        public static readonly Guid OwnerContactTypeId = Guid.Parse("5b8f8a6e-1c55-4d1e-9d0e-6f0a0b766001");
        public static readonly Guid ConsumerContactTypeId = Guid.Parse("5b8f8a6e-1c55-4d1e-9d0e-6f0a0b766002");

        private readonly ModuleNetwork network;

        private ReplicationPair(ModuleNetwork network, SparkEndpointFactory<Owner.OwnerContext> owner, SparkEndpointFactory<Consumer.ConsumerContext> consumer)
        {
            this.network = network;
            Owner = owner;
            Consumer = consumer;
        }

        public SparkEndpointFactory<Owner.OwnerContext> Owner { get; }
        public SparkEndpointFactory<Consumer.ConsumerContext> Consumer { get; }

        /// <summary>Delays the consumer's calls to the owner (its write-backs) by this much, while set.</summary>
        public TimeSpan WriteBackDelay { get => network.Delay(ConsumerModule); set => network.SetDelay(ConsumerModule, value); }

        /// <summary>
        /// Runs <paramref name="action"/> once, when the owner next asks the consumer for its digests: a reconciliation has
        /// read the owner's rows by then, and has not compared them yet. The task ends with the action.
        /// </summary>
        public Task WhenOwnerComparesAsync(Func<Task> action) => network.OnNextDigest(OwnerModule, action);

        /// <summary>Puts a row on the copy that the owner does not have, through a raw session, which no capture sees.</summary>
        public async Task AddStrayCopyAsync(string id)
        {
            using var session = Consumer.GetService<ISparkStore>().OpenSession();
            await session.StoreAsync(new ConsumerContact { FirstName = "Stray" }, id);
            await session.SaveChangesAsync();
        }

        /// <summary>Starts both modules and waits until the owner feeds the consumer.</summary>
        /// <param name="allowEtl">Whether the owner feeds the consumer through RavenDB ETL (both on RavenDB, a licence with it).</param>
        /// <param name="configureOwner">Extra owner services: a refusing interceptor, for instance.</param>
        /// <param name="configureOwnerReplication">Owner replication options beyond the defaults, such as a shorter hysteresis.</param>
        /// <param name="configureConsumer">Extra consumer services, registered last: a hook into its apply, for instance.</param>
        public static async Task<ReplicationPair> StartAsync(
            ISparkTestDatabase ownerDatabase, ISparkTestDatabase consumerDatabase, bool allowEtl,
            Action<IServiceCollection>? configureOwner = null, Action<SparkReplicationOptions>? configureOwnerReplication = null,
            Action<IServiceCollection>? configureConsumer = null)
        {
            var network = new ModuleNetwork("replication-" + Guid.NewGuid().ToString("N"));
            SparkEndpointFactory<Owner.OwnerContext>? owner = null;
            try
            {
                owner = new SparkEndpointFactory<Owner.OwnerContext>(
                    ownerDatabase,
                    [Model(OwnerContactTypeId, typeof(OwnerContact))],
                    configureServices: services =>
                    {
                        services.AddSingleton<IReplicationHttpClientProvider>(new TestModuleClients(network, OwnerModule));
                        configureOwner?.Invoke(services);
                    },
                    configureSpark: spark => Configure(spark, network, OwnerModule, allowEtl, configureOwnerReplication));
                network.Add(OwnerModule, owner.Server);

                var consumer = new SparkEndpointFactory<Consumer.ConsumerContext>(
                    consumerDatabase,
                    [Model(ConsumerContactTypeId, typeof(ConsumerContact))],
                    configureServices: services =>
                    {
                        services.AddSingleton<IReplicationHttpClientProvider>(new TestModuleClients(network, ConsumerModule));
                        configureConsumer?.Invoke(services);
                    },
                    configureSpark: spark => Configure(spark, network, ConsumerModule, allowEtl));
                network.Add(ConsumerModule, consumer.Server);

                var pair = new ReplicationPair(network, owner, consumer);
                await pair.WaitForFeedAsync(allowEtl);
                return pair;
            }
            catch
            {
                if (owner is not null)
                    await owner.DisposeAsync();
                RegistryStore.ResetInMemory(network.RegistryName);
                network.Dispose();
                throw;
            }
        }

        private static void Configure(ISparkBuilder spark, ModuleNetwork network, string module, bool allowEtl, Action<SparkReplicationOptions>? extra = null)
        {
            spark.AddMessaging(o =>
            {
                o.FallbackPollInterval = TimeSpan.FromMilliseconds(200);
                o.BackoffDelays = [TimeSpan.FromMilliseconds(300)];
            });
            spark.AddReplication(o =>
            {
                o.ModuleName = module;
                o.ModuleUrl = $"http://{module.ToLowerInvariant()}.test";
                o.AssembliesToScan = [typeof(ReplicationPair).Assembly];
                o.AllowEtl = allowEtl;
                o.FeedCheckInterval = TimeSpan.FromMilliseconds(250);
                o.ClientCertificate = new SparkReplicationCertificateOptions
                {
                    Mode = SparkReplicationCertificateMode.Production,
                    Thumbprint = network.Certificate(module).GetCertHashString(HashAlgorithmName.SHA256),
                };
                o.UseInMemoryRegistry(network.RegistryName);
                extra?.Invoke(o);
            });
        }

        private static EntityTypeFile Model(Guid id, Type type) => new()
        {
            PersistentObject = new EntityTypeDefinition
            {
                Id = id,
                Name = "Contact",
                ClrType = type.FullName!,
                Breadcrumb = "{FirstName}",
                Attributes =
                [
                    new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "FirstName", DataType = "string" },
                    new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Email", DataType = "string" },
                    new EntityAttributeDefinition { Id = Guid.NewGuid(), Name = "Phone", DataType = "string" },
                ],
            },
        };

        /// <summary>Waits until the owner's capture knows the consumer, in the mode asked for.</summary>
        public async Task WaitForFeedAsync(bool etl)
        {
            var feeds = Owner.GetService<OwnerFeeds>();
            await AsyncWait.UntilAsync(
                () => feeds.All.Any(f => f.Consumer == ConsumerModule && (f.Mode == ReplicationMode.Etl) == etl),
                $"the owner to feed the consumer over {(etl ? "ETL" : "HTTP")}",
                TimeSpan.FromSeconds(30));
        }

        // ---- Acting on each side ----

        /// <summary>Creates a row on the owner around the save pipeline (captured by the unchecked-write observer).</summary>
        public async Task<string> OwnerCreateAsync(string firstName, string email, string phone)
        {
            using var scope = Owner.CreateScope();
            var saved = await scope.ServiceProvider.GetRequiredService<IDatabaseAccess>()
                .SaveDocumentUncheckedAsync(new OwnerContact { FirstName = firstName, Email = email, Phone = phone });
            return saved.Id ?? throw new InvalidOperationException("The owner's store assigned no id.");
        }

        /// <summary>An edit of the owner's row through its save pipeline, as a user makes it.</summary>
        public Task OwnerEditAsync(string id, string attribute, string value) => EditAsync(Owner.CreateScope(), OwnerContactTypeId, id, attribute, value);

        /// <summary>An edit of the copy through the consumer's save pipeline, as a user makes it.</summary>
        public Task ConsumerEditAsync(string id, string attribute, string value) => EditAsync(Consumer.CreateScope(), ConsumerContactTypeId, id, attribute, value);

        /// <summary>A delete of the copy through the consumer's pipeline, as a user makes it.</summary>
        public async Task ConsumerDeleteAsync(string id)
        {
            using var scope = Consumer.CreateScope();
            await scope.ServiceProvider.GetRequiredService<IDatabaseAccess>().DeletePersistentObjectAsync(ConsumerContactTypeId, id);
        }

        private static async Task EditAsync(IServiceScope scope, Guid typeId, string id, string attribute, string value)
        {
            using (scope)
            {
                var data = scope.ServiceProvider.GetRequiredService<IDatabaseAccess>();
                var po = await data.GetPersistentObjectAsync(typeId, id)
                    ?? throw new InvalidOperationException($"No row {id} to edit.");
                var attr = po.Attributes.First(a => a.Name == attribute);
                attr.Value = value;
                attr.IsValueChanged = true;
                await data.SavePersistentObjectAsync(po);
            }
        }

        public Task<OwnerContact?> OwnerRowAsync(string id) => LoadAsync<OwnerContact>(Owner.GetService<ISparkStore>(), id);

        public Task<ConsumerContact?> CopyAsync(string id) => LoadAsync<ConsumerContact>(Consumer.GetService<ISparkStore>(), id);

        private static async Task<T?> LoadAsync<T>(ISparkStore store, string id) where T : class
        {
            using var session = store.OpenSession();
            return await session.LoadAsync<T>(id);
        }

        /// <summary>Reconciles every feed of the owner now (D8).</summary>
        public Task ReconcileNowAsync() => Owner.GetService<ISparkReplicationControl>().ReconcileNowAsync();

        /// <summary>The pair's state in the registry: its mode, last reconciliation and errors.</summary>
        public Task<PairState?> PairStateAsync() => Owner.GetService<IReplicationRegistry>().GetPairAsync(OwnerModule, ConsumerModule);

        /// <summary>The consumer's write-backs of row <paramref name="id"/> that have not been answered yet.</summary>
        public Task<IReadOnlyList<SparkOpenMessage<ReplicaWriteBack>>> OpenWriteBacksAsync(string id)
            => Consumer.GetService<IOpenMessages>().GetAsync<ReplicaWriteBack>(ReplicaWriteBack.Key(OwnerModule, "Contacts", id));

        /// <summary>Both modules' messages, for a failing wait to print (#808).</summary>
        public async Task<string> DescribeMessagesAsync()
            => await MessageReport.DescribeAsync("owner messages", Owner.GetService<ISparkStore>())
               + Environment.NewLine + await MessageReport.DescribeAsync("consumer messages", Consumer.GetService<ISparkStore>());

        /// <summary>An <see cref="HttpClient"/> to the owner, as the consumer module with its certificate.</summary>
        public HttpClient ConsumerToOwner() => network.Client(ConsumerModule, OwnerModule);

        public async ValueTask DisposeAsync()
        {
            await Consumer.DisposeAsync();
            await Owner.DisposeAsync();
            RegistryStore.ResetInMemory(network.RegistryName);
            network.Dispose();
        }
    }

    /// <summary>The modules' servers and certificates, and a delay per calling module.</summary>
    internal sealed class ModuleNetwork(string registryName) : IDisposable
    {
        private readonly ConcurrentDictionary<string, TestServer> servers = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, X509Certificate2> certificates = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, TimeSpan> delays = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<(string, string), HttpClient> clients = new();
        private readonly ConcurrentDictionary<string, Func<Task>> digestHooks = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>The in-memory registry the modules share, one per pair.</summary>
        public string RegistryName { get; } = registryName;

        public void Add(string module, TestServer server) => servers[module] = server;

        public X509Certificate2 Certificate(string module) => certificates.GetOrAdd(module, name =>
        {
            using var key = RSA.Create(2048);
            var request = new CertificateRequest($"CN={name}", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            return request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        });

        public TimeSpan Delay(string caller) => delays.GetValueOrDefault(caller);

        public void SetDelay(string caller, TimeSpan delay) => delays[caller] = delay;

        /// <summary>Runs <paramref name="action"/> before <paramref name="caller"/>'s next digest request is sent.</summary>
        public Task OnNextDigest(string caller, Func<Task> action)
        {
            var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            digestHooks[caller] = async () =>
            {
                try
                {
                    await action();
                    done.TrySetResult();
                }
                catch (Exception ex)
                {
                    done.TrySetException(ex);
                }
            };
            return done.Task;
        }

        /// <summary>An <see cref="HttpClient"/> from <paramref name="caller"/> to <paramref name="target"/>, presenting the caller's certificate.</summary>
        public HttpClient Client(string caller, string target) => clients.GetOrAdd((caller, target), _ =>
        {
            if (!servers.TryGetValue(target, out var server))
                throw new HttpRequestException($"Module '{target}' is not running.");
            var certificate = Certificate(caller);
            var handler = server.CreateHandler(context => context.Connection.ClientCertificate = certificate);
            return new HttpClient(new DelayingHandler(this, caller) { InnerHandler = handler })
            {
                BaseAddress = new Uri($"http://{target.ToLowerInvariant()}.test"),
            };
        });

        public void Dispose()
        {
            foreach (var client in clients.Values)
                client.Dispose();
            foreach (var certificate in certificates.Values)
                certificate.Dispose();
        }

        private sealed class DelayingHandler(ModuleNetwork network, string caller) : DelegatingHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            {
                if (request.RequestUri?.AbsolutePath == "/spark/replication/digest" && network.digestHooks.TryRemove(caller, out var hook))
                    await hook();
                if (network.Delay(caller) is { Ticks: > 0 } delay)
                    await Task.Delay(delay, cancellationToken);
                return await base.SendAsync(request, cancellationToken);
            }
        }
    }

    /// <summary>The replication HTTP clients of one module, routed to the other module's <see cref="TestServer"/>.</summary>
    internal sealed class TestModuleClients(ModuleNetwork network, string module) : IReplicationHttpClientProvider
    {
        public HttpClient GetClient(string targetModule) => network.Client(module, targetModule);
    }
}
