using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Net.Http.Json;
using System.Text.Json;
using System.Reflection;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.DTOs.Menu;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class OrderHttpAuthenticationTests
{
    private const string Issuer = "https://fixture.invalid/auth/v1";
    private const string Secret = "fixture-only-signing-key-never-use-in-production-123456789";
    private const string Route = "/api/tenants/current/orders";

    private sealed class Factory(string membershipRole = "owner", ILiveDiningRepository? live = null, IOrderRepository? orders = null) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureTestServices(services =>
            {
                if (orders is not null)
                {
                    services.RemoveAll<IOrderRepository>();
                    services.AddSingleton(orders);
                }
                if (live is not null)
                {
                    services.RemoveAll<ILiveDiningRepository>();
                    services.AddSingleton(live);
                }
                services.RemoveAll<ITenantMembershipService>();
                services.AddSingleton(Stub<ITenantMembershipService>((method, args) =>
                {
                    if (method.Name != "GetMembershipAsync") throw new InvalidOperationException(method.Name);
                    var allowed = (Guid)args![0]! == Actor && (Guid)args[1]! == Tenant && membershipRole != "inactive";
                    return Task.FromResult<UserTenantDto?>(allowed ? new(Tenant, "Fixture", "fixture", membershipRole) : null);
                }));
                services.RemoveAll<IMenuService>();
                services.AddSingleton(Stub<IMenuService>((method, args) =>
                {
                    if (method.Name != "GetOutletsAsync" || (Guid)args![0]! != Tenant)
                        throw new InvalidOperationException(method.Name);
                    var now = DateTimeOffset.UtcNow;
                    return Task.FromResult<IReadOnlyList<OutletDto>>(new OutletDto[]
                    {
                        new(Outlet, Tenant, "Active", null, true, now, now),
                        new(InactiveOutlet, Tenant, "Inactive", null, false, now, now),
                        new(ForeignOutlet, ForeignTenant, "Foreign", null, true, now, now)
                    });
                }));
            });
            builder.UseEnvironment("Testing");
            // Host settings are available during minimal-host bootstrap, before AddInfrastructure.
            builder.UseSetting("Supabase:Url", "https://fixture.invalid");
            builder.UseSetting("Supabase:Audience", "authenticated");
            builder.UseSetting("Supabase:JwtSecret", Secret);
            builder.UseSetting("Database:AutoMigrate", "false");
            builder.UseSetting("ConnectionStrings:DefaultConnection", "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1");
            builder.UseSetting("Orders:Enabled", orders is null ? "false" : "true");
            builder.UseSetting("Realtime:OrdersEnabled", "false");
            builder.UseSetting("Realtime:LiveTablesEnabled", "false");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["Supabase:Url"] = "https://fixture.invalid",
                    ["Supabase:Audience"] = "authenticated",
                    ["Supabase:JwtSecret"] = Secret,
                    ["Database:AutoMigrate"] = "false",
                    ["ConnectionStrings:DefaultConnection"] = "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1",
                    ["Orders:Enabled"] = orders is null ? "false" : "true",
                    ["Realtime:OrdersEnabled"] = "false",
                    ["Realtime:LiveTablesEnabled"] = "false"
                }));
        }
    }

    [Theory]
    [InlineData("anonymous", 401)]
    [InlineData("malformed", 401)]
    [InlineData("wrong-signature", 401)]
    [InlineData("wrong-issuer", 401)]
    [InlineData("wrong-audience", 401)]
    [InlineData("expired", 401)]
    [InlineData("valid-invalid-tenant", 400)]
    public async Task OrdersAndLiveDiningRejectInvalidRequests(string scenario, int expected)
    {
        using var factory = new Factory();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false
        });
        foreach (var route in new[] { Route, "/api/tenants/current/live-tables" })
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, route);
            if (scenario != "anonymous")
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer",
                    scenario == "malformed" ? "not-a-jwt" : Token(scenario));
            request.Headers.Add("X-Tenant-Id", "not-a-uuid");
            using var response = await client.SendAsync(request);
            Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        }
    }

    private static readonly Guid Actor = Guid.Parse("20000000-0000-0000-0000-000000000001");
    private static readonly Guid Tenant = Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid ForeignTenant = Guid.Parse("10000000-0000-0000-0000-000000000002");
    private static readonly Guid Outlet = Guid.Parse("30000000-0000-0000-0000-000000000001");
    private static readonly Guid InactiveOutlet = Guid.Parse("30000000-0000-0000-0000-000000000002");
    private static readonly Guid ForeignOutlet = Guid.Parse("30000000-0000-0000-0000-000000000003");

    [Theory]
    [InlineData("owner", "missing", "active", 403)]
    [InlineData("owner", "foreign", "active", 403)]
    [InlineData("inactive", "valid", "active", 403)]
    [InlineData("staff", "valid", "active", 403)]
    [InlineData("viewer", "valid", "active", 403)]
    [InlineData("admin", "valid", "active", 403)]
    [InlineData("owner", "valid", "missing", 400)]
    [InlineData("owner", "valid", "malformed", 400)]
    [InlineData("owner", "valid", "duplicate", 400)]
    [InlineData("owner", "valid", "inactive", 403)]
    [InlineData("owner", "valid", "foreign", 403)]
    [InlineData("owner", "valid", "active", 503)]
    public async Task OrdersEnforcesScopeBeforeDisabledFeature(string role, string tenant, string outlet, int expected)
    {
        using var factory = new Factory(role);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false
        });
        using var request = new HttpRequestMessage(HttpMethod.Get, Route);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token("valid"));
        if (tenant != "missing") request.Headers.Add("X-Tenant-Id", (tenant == "foreign" ? ForeignTenant : Tenant).ToString());
        if (outlet == "duplicate") request.Headers.Add("X-Outlet-Id", new[] { Outlet.ToString(), ForeignOutlet.ToString() });
        else if (outlet != "missing") request.Headers.Add("X-Outlet-Id", outlet switch
        {
            "malformed" => "invalid",
            "inactive" => InactiveOutlet.ToString(),
            "foreign" => ForeignOutlet.ToString(),
            _ => Outlet.ToString()
        });
        using var response = await client.SendAsync(request);
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (expected == 503) Assert.Contains("Orders are not enabled.", await response.Content.ReadAsStringAsync());
    }

    private const string LiveRoute = "/api/tenants/current/live-tables";
    private static readonly Guid Table = Guid.Parse("40000000-0000-0000-0000-000000000001");
    private static readonly Guid Destination = Guid.Parse("40000000-0000-0000-0000-000000000002");

    [Theory]
    [InlineData("open", 204)]
    [InlineData("close", 204)]
    [InlineData("ready", 204)]
    [InlineData("transfer", 204)]
    [InlineData("merge", 204)]
    [InlineData("release", 204)]
    [InlineData("open", 409)]
    [InlineData("transfer", 409)]
    [InlineData("close", 403)]
    [InlineData("ready", 503)]
    [InlineData("release", 400)]
    [InlineData("merge", 400)]
    public async Task LiveDiningMutationForwardsScopeAndMapsResult(string action, int expected)
    {
        var calls = 0;
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            calls++;
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            Assert.Equal(Table, (Guid)args[3]!);
            if (action is "transfer" or "merge")
            {
                Assert.Equal(action == "transfer" ? "TransferAsync" : "MergeAsync", method.Name);
                Assert.Equal(Destination, (Guid)args[4]!);
                Assert.Equal(7L, (long)args[5]!);
                Assert.Equal(9L, (long)args[6]!);
            }
            else if (action == "release")
            {
                Assert.Equal("ReleaseAsync", method.Name);
                Assert.Equal(7L, (long)args[4]!);
            }
            else
            {
                Assert.Equal("ChangeAsync", method.Name);
                Assert.Equal(Enum.Parse<LiveTableAction>(action, true), (LiveTableAction)args[4]!);
                Assert.Equal(7L, (long)args[5]!);
                Assert.Equal(2, (int)args[6]!);
            }
            if (expected == 403) throw new LiveDiningAccessException();
            if (expected == 503) throw new LiveDiningUnavailableException();
            return Task.FromResult(new LiveTableResult(expected, expected == 409 ? "Fixture conflict" : null));
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        object body = expected == 400 ? new { } : action is "transfer" or "merge"
            ? new { destinationTableId = Destination, sourceVersion = 7L, destinationVersion = 9L }
            : new { version = 7L, guestCount = 2 };
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/{action}", body);
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        Assert.Equal(expected == 400 ? 0 : 1, calls);
        if (expected == 409) Assert.Contains("Fixture conflict", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task LiveDiningReadReturnsScopedRowsAndMissingTable()
    {
        var calls = 0;
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            calls++;
            Assert.Equal("ReadAsync", method.Name);
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            return Task.FromResult<IReadOnlyList<LiveTableDto>>(new LiveTableDto[]
            {
                new(Table, Guid.NewGuid(), "Main", "T1", 4, "available", 7, null, null)
            });
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        using var list = await client.GetAsync(LiveRoute);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        using var json = JsonDocument.Parse(await list.Content.ReadAsStringAsync());
        Assert.Equal(Table, json.RootElement[0].GetProperty("tableId").GetGuid());
        using var detail = await client.GetAsync($"{LiveRoute}/{Table}");
        Assert.Equal(HttpStatusCode.OK, detail.StatusCode);
        using var missing = await client.GetAsync($"{LiveRoute}/{Destination}");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(3, calls);
    }

    private static HttpClient ScopedClient(Factory factory)
    {
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false
        });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Token("valid"));
        client.DefaultRequestHeaders.Add("X-Tenant-Id", Tenant.ToString());
        client.DefaultRequestHeaders.Add("X-Outlet-Id", Outlet.ToString());
        return client;
    }

    private static readonly Guid Order = Guid.Parse("50000000-0000-0000-0000-000000000001");
    private static readonly Guid Session = Guid.Parse("50000000-0000-0000-0000-000000000002");
    private static readonly Guid Item = Guid.Parse("50000000-0000-0000-0000-000000000003");
    private static readonly Guid MenuItem = Guid.Parse("50000000-0000-0000-0000-000000000004");

    [Theory]
    [InlineData("create", 201)]
    [InlineData("create", 200)]
    [InlineData("create", 409)]
    [InlineData("detail", 200)]
    [InlineData("detail", 404)]
    [InlineData("list", 200)]
    [InlineData("session", 200)]
    [InlineData("add", 200)]
    [InlineData("add", 400)]
    [InlineData("update", 200)]
    [InlineData("update", 409)]
    [InlineData("remove", 200)]
    [InlineData("remove", 409)]
    public async Task OrdersHttpForwardsScopeAndMapsResults(string operation, int expected)
    {
        var calls = 0;
        var header = new OrderHeader(Order, Session, "draft", "INR", 8);
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            var error = expected >= 400 ? "Fixture rejection" : null;
            if (operation == "create")
            {
                Assert.Equal("CreateAsync", method.Name);
                Assert.Equal(Session, (Guid)args[3]!);
                Assert.Equal(Order, (Guid)args[4]!);
                return Task.FromResult(new OrderResult(expected, error is null ? header : null, error));
            }
            if (operation is "list" or "session")
            {
                Assert.Equal("ListAsync", method.Name);
                Assert.Equal(operation == "session" ? (Guid?)Session : null, (Guid?)args[3]);
                Assert.Equal(2, (int)args[4]!);
                Assert.Equal(5, (int)args[5]!);
                return Task.FromResult(new OrderDataResult(expected, new OrderPage(new[] { header }, 2, 5, false)));
            }
            Assert.Equal(Order, (Guid)args[3]!);
            if (operation == "detail") Assert.Equal("DetailsAsync", method.Name);
            else
            {
                Assert.Equal("ChangeItemAsync", method.Name);
                Assert.Equal(Item, (Guid)args[4]!);
                Assert.Equal(operation == "add" ? (Guid?)MenuItem : null, (Guid?)args[5]);
                Assert.Equal(7L, (long)args[6]!);
                Assert.Equal(operation == "remove" ? 0 : expected == 400 ? 0 : 2, (int)args[7]!);
                Assert.Equal(operation == "remove" ? null : "No onion", (string?)args[8]);
                Assert.Equal(Enum.Parse<OrderItemAction>(operation, true), (OrderItemAction)args[9]!);
            }
            return Task.FromResult(new OrderDataResult(expected, error is null ? new OrderDetails(header, Array.Empty<OrderLine>()) : null, error));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = operation switch
        {
            "create" => await client.PostAsJsonAsync(Route, new { orderId = Order, sessionId = Session }),
            "detail" => await client.GetAsync($"{Route}/{Order}"),
            "list" => await client.GetAsync($"{Route}?offset=2&limit=5"),
            "session" => await client.GetAsync($"{Route}/session/{Session}?offset=2&limit=5"),
            "add" => await client.PostAsJsonAsync($"{Route}/{Order}/items", new { itemId = Item, menuItemId = MenuItem, version = 7, quantity = expected == 400 ? 0 : 2, notes = "No onion" }),
            "update" => await client.PutAsJsonAsync($"{Route}/{Order}/items/{Item}", new { version = 7, quantity = 2, notes = "No onion" }),
            "remove" => await client.DeleteAsync($"{Route}/{Order}/items/{Item}?version=7"),
            _ => throw new InvalidOperationException(operation)
        };
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        Assert.Equal(1, calls);
        if (expected >= 400) Assert.Contains("Fixture rejection", await response.Content.ReadAsStringAsync());
        else
        {
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var result = operation == "create" ? json.RootElement : operation is "list" or "session"
                ? json.RootElement.GetProperty("orders")[0] : json.RootElement.GetProperty("order");
            Assert.Equal(Order, result.GetProperty("id").GetGuid());
            Assert.Equal(8L, result.GetProperty("version").GetInt64());
            if (expected == 201) Assert.EndsWith($"{Route}/{Order}", response.Headers.Location!.ToString());
        }
    }

    private static readonly Guid Variant = Guid.Parse("50000000-0000-0000-0000-000000000005");
    private static readonly Guid Option = Guid.Parse("50000000-0000-0000-0000-000000000006");

    [Theory]
    [InlineData("add", 200)]
    [InlineData("customize", 200)]
    [InlineData("customize", 409)]
    [InlineData("customize", 400)]
    [InlineData("validate", 200)]
    [InlineData("validate", 409)]
    [InlineData("validate", 400)]
    [InlineData("validate-empty", 409)]
    [InlineData("prices", 200)]
    [InlineData("prices", 503)]
    public async Task OrderCustomizationHttpContracts(string operation, int expected)
    {
        var calls = 0;
        var options = operation == "validate-empty" ? Array.Empty<Guid>()
            : expected == 400 ? new[] { Option, Option } : new[] { Option };
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            object? data;
            if (operation == "prices")
            {
                Assert.Equal("EffectivePricesAsync", method.Name);
                data = new
                {
                    variants = new[] { new EffectiveSelectionPrice(Variant, 125.50m, true) },
                    options = new[] { new EffectiveSelectionPrice(Option, 15m, false) }
                };
            }
            else if (operation.StartsWith("validate", StringComparison.Ordinal))
            {
                Assert.Equal("ValidateModifiersAsync", method.Name);
                Assert.Equal(MenuItem, (Guid)args[3]!);
                Assert.Equal(options, ((IReadOnlyList<Guid>)args[4]!).ToArray());
                data = new { valid = true };
            }
            else
            {
                Assert.Equal("ChangeItemAsync", method.Name);
                Assert.Equal(Order, (Guid)args[3]!);
                Assert.Equal(Item, (Guid)args[4]!);
                Assert.Equal(operation == "add" ? (Guid?)MenuItem : null, (Guid?)args[5]);
                Assert.Equal(7L, (long)args[6]!);
                Assert.Equal(2, (int)args[7]!);
                Assert.Equal("Extra hot", (string?)args[8]);
                Assert.Equal(operation == "add" ? OrderItemAction.Add : OrderItemAction.Customize, (OrderItemAction)args[9]!);
                Assert.Equal((Guid?)Variant, (Guid?)args[11]);
                Assert.Equal(options, ((IReadOnlyList<Guid>)args[12]!).ToArray());
                data = new OrderDetails(new OrderHeader(Order, Session, "draft", "INR", 8),
                    new[] { new OrderLine(Item, MenuItem, Variant, "Tea", "Large", "food", 125.50m, 2, "Extra hot",
                        new[] { new OrderModifier(Guid.NewGuid(), "Extras", "Milk", 15m, Option) }) });
            }
            return Task.FromResult(new OrderDataResult(expected, expected == 200 ? data : null,
                expected == 200 ? null : "Fixture selection rejected"));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = operation switch
        {
            "prices" => await client.GetAsync($"{Route}/effective-prices"),
            "validate" => await client.PostAsJsonAsync($"{Route}/modifier-validation", new { menuItemId = MenuItem, modifierOptionIds = options }),
            "validate-empty" => await client.PostAsJsonAsync($"{Route}/modifier-validation", new { menuItemId = MenuItem }),
            "add" => await client.PostAsJsonAsync($"{Route}/{Order}/items", new { itemId = Item, menuItemId = MenuItem, version = 7, quantity = 2, notes = "Extra hot", variantId = Variant, modifierOptionIds = options }),
            _ => await client.PutAsJsonAsync($"{Route}/{Order}/items/{Item}/customization", new { version = 7, quantity = 2, notes = "Extra hot", variantId = Variant, modifierOptionIds = options })
        };
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        Assert.Equal(1, calls);
        if (expected != 200)
        {
            Assert.Contains("Fixture selection rejected", await response.Content.ReadAsStringAsync());
            return;
        }
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = json.RootElement;
        if (operation == "prices")
        {
            Assert.Equal(Variant, root.GetProperty("variants")[0].GetProperty("id").GetGuid());
            Assert.Equal(125.50m, root.GetProperty("variants")[0].GetProperty("price").GetDecimal());
            Assert.True(root.GetProperty("variants")[0].GetProperty("isAvailable").GetBoolean());
            Assert.Equal(Option, root.GetProperty("options")[0].GetProperty("id").GetGuid());
            Assert.Equal(15m, root.GetProperty("options")[0].GetProperty("price").GetDecimal());
            Assert.False(root.GetProperty("options")[0].GetProperty("isAvailable").GetBoolean());
        }
        else if (operation == "validate") Assert.True(root.GetProperty("valid").GetBoolean());
        else
        {
            var line = root.GetProperty("items")[0];
            Assert.Equal(Variant, line.GetProperty("variantId").GetGuid());
            Assert.Equal(Option, line.GetProperty("modifiers")[0].GetProperty("modifierOptionId").GetGuid());
            Assert.Equal(281m, line.GetProperty("lineTotal").GetDecimal());
            Assert.Equal(281m, root.GetProperty("subtotal").GetDecimal());
        }
    }

    private static T Stub<T>(Func<MethodInfo, object?[]?, object?> handler) where T : class
    {
        var instance = DispatchProxy.Create<T, ScopeProxy>();
        ((ScopeProxy)(object)instance).Handler = handler;
        return instance;
    }

    public class ScopeProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?> Handler { get; set; } = null!;
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => Handler(targetMethod!, args);
    }

    private static string Token(string scenario)
    {
        var now = DateTime.UtcNow;
        var key = scenario == "wrong-signature" ? Secret + "-different" : Secret;
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: scenario == "wrong-issuer" ? "https://other.invalid/auth/v1" : Issuer,
            audience: scenario == "wrong-audience" ? "other" : "authenticated",
            claims: new[] { new Claim("sub", "20000000-0000-0000-0000-000000000001"), new Claim("role", "authenticated") },
            notBefore: now.AddHours(-2),
            expires: scenario == "expired" ? now.AddMinutes(-10) : now.AddMinutes(10),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256)));
    }
}
