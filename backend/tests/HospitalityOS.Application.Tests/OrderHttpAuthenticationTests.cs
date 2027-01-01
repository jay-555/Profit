using HospitalityOS.Application.Billing;
using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Net.Http.Json;
using System.Text.Json;
using System.Reflection;
using Npgsql;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.DTOs.Menu;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.Builder;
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

    // The .NET 8 test host's response writer lacks UnflushedBytes when run on .NET 10.
    private sealed class TestResponseStream : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (ctx,run) =>
            {
                if (!ctx.WebSockets.IsWebSocketRequest)
                {
                    var original=ctx.Response.Body;
                    await using var buffered=new BufferedStream(original,4096);
                    ctx.Response.Body=buffered;
                    try { await run(ctx); await buffered.FlushAsync(); }
                    finally { ctx.Response.Body=original; }
                }
                else await run(ctx);
            });
            next(app);
        };
    }

    private sealed class Factory(string membershipRole = "owner", ILiveDiningRepository? live = null, IOrderRepository? orders = null, string? database = null, Func<bool>? accessAllowed = null, bool realtime = false, IKotRepository? kot = null, bool kotEnabled = false, bool? ordersEnabled = null, IBillingRepository? billing = null, bool billingEnabled = false, bool issuanceEnabled = false, IBillPaymentRepository? payments = null, bool paymentsEnabled = false, Func<Guid[]>? assignedOutlets = null, Func<IReadOnlyCollection<string>>? effectiveGrants = null, string? fingerprintKey = null, IDiningTicketRepository? tickets = null, IApprovalPinVerifier? approvals = null, bool atomicFirstItem = false, bool unifiedDispatch = false, IOutletCouponRepository? coupons = null, IGuestOrderDeskRepository? guestDesk = null) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureTestServices(services =>
            {
                if(Environment.Version.Major>=10) services.AddSingleton<IStartupFilter,TestResponseStream>();
                if (payments is not null) { services.RemoveAll<IBillPaymentRepository>(); services.AddSingleton(payments); }
                if (billing is not null) { services.RemoveAll<IBillingRepository>(); services.AddSingleton(billing); }
                if (kot is not null) { services.RemoveAll<IKotRepository>(); services.AddSingleton(kot); }
                if (tickets is not null) { services.RemoveAll<IDiningTicketRepository>(); services.AddSingleton(tickets); }
                if (guestDesk is not null) { services.RemoveAll<IGuestOrderDeskRepository>(); services.AddSingleton(guestDesk); }
                if (approvals is not null) { services.RemoveAll<IApprovalPinVerifier>(); services.AddSingleton(approvals); }
                if (orders is not null)
                {
                    services.RemoveAll<IOrderRepository>();
                    services.AddSingleton(orders);
                }
                if (coupons is not null)
                {
                    services.RemoveAll<IOutletCouponRepository>();
                    services.AddSingleton(coupons);
                }
                if (live is not null)
                {
                    services.RemoveAll<ILiveDiningRepository>();
                    services.AddSingleton(live);
                }
                if (database is not null) return; // Use actual membership, outlet and repository services.
                services.RemoveAll<ITenantMembershipService>();
                services.AddSingleton(Stub<ITenantMembershipService>((method, args) =>
                {
                    if (method.Name != "GetMembershipAsync") throw new InvalidOperationException(method.Name);
                    var allowed = (Guid)args![0]! == Actor && (Guid)args[1]! == Tenant && membershipRole != "inactive" && (accessAllowed?.Invoke() ?? true);
                    return Task.FromResult<UserTenantDto?>(allowed ? new(Tenant, "Fixture", "fixture", membershipRole, effectiveGrants?.Invoke() ?? HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(membershipRole)) : null);
                }));
                services.RemoveAll<IStaffOutletRoleService>();
                services.AddSingleton(Stub<IStaffOutletRoleService>((method,args) =>
                {
                    Assert.Equal("GetOutletScopedAccessAsync",method.Name);
                    var assigned=(Guid)args![0]! == Tenant && (Guid)args[1]! == Actor &&
                        (assignedOutlets?.Invoke() ?? Array.Empty<Guid>()).Contains((Guid)args[2]!);
                    return Task.FromResult<OutletScopedAccess?>(assigned ? new(membershipRole,
                        effectiveGrants?.Invoke() ?? HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(membershipRole)) : null);
                }));
                services.RemoveAll<IStaffOutletAssignments>();
                services.AddSingleton(Stub<IStaffOutletAssignments>((method, args) =>
                {
                    Assert.Equal("AccessibleIdsAsync", method.Name);
                    Assert.Equal(Tenant, (Guid)args![0]!);
                    Assert.Equal(Actor, (Guid)args[1]!);
                    return Task.FromResult(assignedOutlets?.Invoke() ?? Array.Empty<Guid>());
                }));
                services.RemoveAll<IMenuService>();
                services.AddSingleton(Stub<IMenuService>((method, args) =>
                {
                    if ((Guid)args![0]! != Tenant)
                        throw new InvalidOperationException(method.Name);
                    var now = DateTimeOffset.UtcNow;
                    var outlets = new OutletDto[]
                    {
                        new(Outlet, Tenant, "Active", null, true, now, now),
                        new(InactiveOutlet, Tenant, "Inactive", null, false, now, now),
                        new(SecondOutlet, Tenant, "Second", null, true, now, now),
                        new(ForeignOutlet, ForeignTenant, "Foreign", null, true, now, now)
                    };
                    if (method.Name == nameof(IMenuService.GetActiveOutletAsync))
                        return Task.FromResult(outlets.SingleOrDefault(o => o.Id == (Guid)args[1]! && o.IsActive && o.TenantId == Tenant));
                    Assert.Equal(nameof(IMenuService.GetOutletsAsync), method.Name);
                    return Task.FromResult<IReadOnlyList<OutletDto>>(outlets);
                }));
            });
            builder.UseEnvironment("Testing");
            // Host settings are available during minimal-host bootstrap, before AddInfrastructure.
            builder.UseSetting("Supabase:Url", "https://fixture.invalid");
            builder.UseSetting("Supabase:Audience", "authenticated");
            builder.UseSetting("Supabase:JwtSecret", Secret);
            builder.UseSetting("Database:AutoMigrate", "false");
            if(fingerprintKey is not null)builder.UseSetting("WaiterOpening:FingerprintKey",fingerprintKey);
            builder.UseSetting("ConnectionStrings:DefaultConnection", database ?? "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1");
            builder.UseSetting("Orders:Enabled", (ordersEnabled ?? (orders is not null || database is not null || realtime)) ? "true" : "false");
            builder.UseSetting("Orders:AtomicFirstItemEnabled", atomicFirstItem ? "true" : "false");
            builder.UseSetting("Orders:UnifiedDispatchEnabled", unifiedDispatch ? "true" : "false");
            builder.UseSetting("Kot:Enabled", kotEnabled ? "true" : "false");
            builder.UseSetting("Billing:Enabled", billingEnabled ? "true" : "false");
            builder.UseSetting("Billing:IssuanceEnabled", issuanceEnabled ? "true" : "false");
            builder.UseSetting("Billing:PaymentsEnabled", paymentsEnabled ? "true" : "false");
            builder.UseSetting("Realtime:KotEnabled", realtime && kotEnabled ? "true" : "false");
            builder.UseSetting("Realtime:OrdersEnabled", realtime ? "true" : "false");
            builder.UseSetting("Realtime:LiveTablesEnabled", realtime ? "true" : "false");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["Supabase:Url"] = "https://fixture.invalid",
                    ["Supabase:Audience"] = "authenticated",
                    ["Supabase:JwtSecret"] = Secret,
                    ["Database:AutoMigrate"] = "false",
                    ["WaiterOpening:FingerprintKey"] = fingerprintKey,
                    ["ConnectionStrings:DefaultConnection"] = database ?? "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1",
                    ["Orders:Enabled"] = (ordersEnabled ?? (orders is not null || database is not null || realtime)) ? "true" : "false",
                    ["Orders:AtomicFirstItemEnabled"] = atomicFirstItem ? "true" : "false",
                    ["Orders:UnifiedDispatchEnabled"] = unifiedDispatch ? "true" : "false",
                    ["Kot:Enabled"] = kotEnabled ? "true" : "false",
                    ["Billing:Enabled"] = billingEnabled ? "true" : "false",
                    ["Billing:IssuanceEnabled"] = issuanceEnabled ? "true" : "false",
                    ["Billing:PaymentsEnabled"] = paymentsEnabled ? "true" : "false",
                    ["Realtime:KotEnabled"] = realtime && kotEnabled ? "true" : "false",
                    ["Realtime:OrdersEnabled"] = realtime ? "true" : "false",
                    ["Realtime:LiveTablesEnabled"] = realtime ? "true" : "false"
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
        foreach (var route in new[] { Route, "/api/tenants/current/live-tables", "/api/tenants/current/kot/tickets" })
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
    private static readonly Guid SecondOutlet = Guid.Parse("30000000-0000-0000-0000-000000000004");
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

    [Theory]
    [InlineData("owner",false,true,true,403)]
    [InlineData("viewer",true,true,true,403)]
    [InlineData("staff",true,true,true,403)]
    [InlineData("owner",true,false,true,503)]
    [InlineData("owner",true,true,false,503)]
    public async Task KitchenRejectsAllOperationsBeforeRepository(string role,bool membership,bool ordersEnabled,bool kotEnabled,int expected)
    {
        var repository=Stub<IKotRepository>((method,args)=>throw new InvalidOperationException("Unexpected repository call: "+method.Name));
        using var factory=new Factory(role,accessAllowed:()=>membership,kot:repository,kotEnabled:kotEnabled,ordersEnabled:ordersEnabled);
        using var client=ScopedClient(factory);
        const string root="/api/tenants/current/kot";
        foreach(var path in new[]{"tickets",$"tickets/{Table}",$"tickets/{Table}/events"})
        {
            using var response=await client.GetAsync(root+"/"+path);
            Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        }
        foreach(var path in new[]{"dispatch",$"tickets/{Table}/start",$"tickets/{Table}/ready",$"tickets/{Table}/serve"})
        {
            using var response=await client.PostAsJsonAsync(root+"/"+path,new {orderId=Table,dispatchId=Destination,version=0});
            Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        }
    }

    [Theory]
    [InlineData("missing",400)]
    [InlineData("malformed",400)]
    [InlineData("duplicate",400)]
    [InlineData("inactive",403)]
    [InlineData("foreign",403)]
    public async Task KitchenRejectsInvalidOutletOnEveryEndpoint(string outlet,int expected)
    {
        var repository=Stub<IKotRepository>((method,args)=>throw new InvalidOperationException("Unexpected repository call: "+method.Name));
        using var factory=new Factory(kot:repository,kotEnabled:true,ordersEnabled:true);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions
        { BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false });
        client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token("valid"));
        client.DefaultRequestHeaders.Add("X-Tenant-Id",Tenant.ToString());
        if(outlet=="duplicate") client.DefaultRequestHeaders.Add("X-Outlet-Id",new[]{Outlet.ToString(),ForeignOutlet.ToString()});
        else if(outlet!="missing") client.DefaultRequestHeaders.Add("X-Outlet-Id",outlet switch
        { "malformed"=>"invalid","inactive"=>InactiveOutlet.ToString(),_=>ForeignOutlet.ToString() });
        const string root="/api/tenants/current/kot/";
        foreach(var path in new[]{"tickets",$"tickets/{Table}",$"tickets/{Table}/events"})
        {
            using var response=await client.GetAsync(root+path);
            Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        }
        foreach(var path in new[]{"dispatch",$"tickets/{Table}/start",$"tickets/{Table}/ready",$"tickets/{Table}/serve"})
        {
            using var response=await client.PostAsJsonAsync(root+path,new {orderId=Table,dispatchId=Destination,version=0});
            Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        }
    }

    // Disabled feature responses distinguish an authorized request reaching the
    // controller from a forbidden request. No business repository may be called.
    [Theory]
    [InlineData("cashier", 503, 403, 403, 503, 503)]
    [InlineData("waiter", 503, 503, 403, 403, 403)]
    [InlineData("kitchen_staff", 403, 503, 503, 403, 403)]
    [InlineData("accountant", 403, 403, 403, 503, 403)]
    [InlineData("manager", 503, 503, 503, 503, 503)]
    public async Task AssignedRestaurantRoleHttpPermissions(string role, int orders, int kitchen, int kitchenUpdate, int billing, int collect)
    {
        using var factory = new Factory(role, assignedOutlets: () => new[] { Outlet });
        using var client = ScopedClient(factory);
        using var order = await client.GetAsync(Route);
        Assert.Equal((HttpStatusCode)orders, order.StatusCode);
        using var tickets = await client.GetAsync("/api/tenants/current/kot/tickets");
        Assert.Equal((HttpStatusCode)kitchen, tickets.StatusCode);
        using var start = await client.PostAsJsonAsync($"/api/tenants/current/kot/tickets/{Table}/start", new { version = 0 });
        Assert.Equal((HttpStatusCode)kitchenUpdate, start.StatusCode);
        using var ledger = await client.GetAsync($"/api/tenants/current/billing/bills/{Table}/payments");
        Assert.Equal((HttpStatusCode)billing, ledger.StatusCode);
        using var payment = await client.PostAsJsonAsync($"/api/tenants/current/billing/bills/{Table}/payments",
            new { operationId = Destination, expectedVersion = 0L, method = "cash", amountMinor = 100L, cashTenderedMinor = 150L });
        Assert.Equal((HttpStatusCode)collect, payment.StatusCode);
        using var preview = await BillingRequest(client, "preview");
        Assert.Equal((HttpStatusCode)collect, preview.StatusCode);
        using var team = await client.GetAsync("/api/tenants/current/members/assignable-roles");
        Assert.Equal(HttpStatusCode.Forbidden, team.StatusCode);
    }

    [Fact]
    public async Task LiveAccessRechecksGrantsAssignmentAndMembershipWithinTheSameScope()
    {
        Guid[] outlets = [Outlet];
        IReadOnlyCollection<string> grants = ["tables:read"];
        var active = true;
        using var factory = new Factory("waiter", assignedOutlets: () => outlets,
            effectiveGrants: () => grants, accessAllowed: () => active);
        using var scope = factory.Services.CreateScope();
        var access = scope.ServiceProvider.GetRequiredService<HospitalityOS.Api.Realtime.LiveTableSubscriptionAccess>();
        Task<bool> Allowed(string permission) =>
            access.CanSubscribeAsync(Actor, Tenant, Outlet, CancellationToken.None, permission);

        Assert.True(await Allowed("tables:read"));
        grants = ["orders:read"];
        Assert.False(await Allowed("tables:read"));
        Assert.True(await Allowed("orders:read"));
        outlets = [];
        Assert.False(await Allowed("orders:read"));
        outlets = [Outlet];
        Assert.True(await Allowed("orders:read"));
        active = false;
        Assert.False(await Allowed("orders:read"));
    }

    [Fact]
    public async Task CashierAccessRevocationAndOutletIsolation()
    {
        Guid[] outlets = [Outlet];
        IReadOnlyCollection<string> grants = HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole("cashier");
        using var factory = new Factory("cashier", assignedOutlets: () => outlets, effectiveGrants: () => grants);
        using var client = ScopedClient(factory);
        async Task Check(string action, HttpStatusCode expected)
        {
            using var response = await BillingRequest(client, action);
            Assert.Equal(expected, response.StatusCode);
        }
        await Check("preview", HttpStatusCode.ServiceUnavailable);
        grants = new[] { "billing:read" };
        await Check("preview", HttpStatusCode.Forbidden);
        await Check("detail", HttpStatusCode.ServiceUnavailable);
        grants = HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole("cashier");
        client.DefaultRequestHeaders.Remove("X-Outlet-Id");
        client.DefaultRequestHeaders.Add("X-Outlet-Id", SecondOutlet.ToString());
        await Check("detail", HttpStatusCode.Forbidden);
        client.DefaultRequestHeaders.Remove("X-Outlet-Id");
        client.DefaultRequestHeaders.Add("X-Outlet-Id", ForeignOutlet.ToString());
        await Check("detail", HttpStatusCode.Forbidden);
        client.DefaultRequestHeaders.Remove("X-Outlet-Id");
        client.DefaultRequestHeaders.Add("X-Outlet-Id", Outlet.ToString());
        outlets = [];
        await Check("detail", HttpStatusCode.Forbidden);
        outlets = [Outlet];
        client.DefaultRequestHeaders.Remove("X-Tenant-Id");
        client.DefaultRequestHeaders.Add("X-Tenant-Id", ForeignTenant.ToString());
        await Check("detail", HttpStatusCode.Forbidden);
    }

    [Theory]
    [InlineData("anonymous",true,true,true,true,401)]
    [InlineData("viewer",true,true,true,true,403)]
    [InlineData("staff",true,true,true,true,403)]
    [InlineData("owner",false,true,true,true,503)]
    [InlineData("owner",true,false,true,true,503)]
    [InlineData("owner",true,true,false,true,503)]
    [InlineData("owner",true,true,true,false,503)]
    public async Task PaymentsRejectBeforeRepository(string role,bool ordersEnabled,bool kotEnabled,bool billingEnabled,bool paymentsEnabled,int expected)
    {
        var repo=Stub<IBillPaymentRepository>((m,a)=>throw new InvalidOperationException("Unexpected payment repository call"));
        using var factory=new Factory(role=="anonymous"?"owner":role,ordersEnabled:ordersEnabled,kotEnabled:kotEnabled,billingEnabled:billingEnabled,payments:repo,paymentsEnabled:paymentsEnabled);
        using var client=ScopedClient(factory);
        if(role=="anonymous")client.DefaultRequestHeaders.Authorization=null;
        var path=$"/api/tenants/current/billing/bills/{Table}/payments";
        using var get=await client.GetAsync(path);
        Assert.Equal((HttpStatusCode)expected,get.StatusCode);
        using var post=await client.PostAsJsonAsync(path,new {operationId=Destination,expectedVersion=0L,method="cash",amountMinor=100L,cashTenderedMinor=150L});
        Assert.Equal((HttpStatusCode)expected,post.StatusCode);
    }

    [Fact]
    public async Task OtherPaymentsPassTheTipAndNoteAndRejectBadOnes()
    {
        var seen=new List<RecordPaymentRequest>();
        var repo=Stub<IBillPaymentRepository>((m,a)=>{
            seen.Add(Assert.IsType<RecordPaymentRequest>(a![1]));
            return Task.FromResult(new BillingResult<RecordedPayment>(BillingOutcome.Created,
                new(Guid.NewGuid(),Table,Destination,PaymentMethod.Other,100,null,0,0,1,Actor,DateTimeOffset.UtcNow){TipMinor=20,Note="Paytm wallet"}));
        });
        using var factory=new Factory(ordersEnabled:true,kotEnabled:true,billingEnabled:true,issuanceEnabled:false,payments:repo,paymentsEnabled:true);
        using var client=ScopedClient(factory);
        var path=$"/api/tenants/current/billing/bills/{Table}/payments";
        object Pay(string method,long tip,string? note)=>new {operationId=Destination,expectedVersion=0L,method,amountMinor=100L,cashTenderedMinor=(long?)null,tipMinor=tip,note};
        using var ok=await client.PostAsJsonAsync(path,Pay("other",20," Paytm wallet "));
        Assert.Equal(HttpStatusCode.Created,ok.StatusCode);
        Assert.Contains("\"note\":\"Paytm wallet\"",await ok.Content.ReadAsStringAsync());
        Assert.Equal(new RecordPaymentRequest(Table,Destination,0,PaymentMethod.Other,100,null,20,"Paytm wallet"),Assert.Single(seen));
        foreach(var bad in new[]{Pay("other",0,null),Pay("other",0,"  "),Pay("other",-1,"Wallet"),Pay("upi",0,"Wallet")}){
            using var refused=await client.PostAsJsonAsync(path,bad);
            Assert.Equal(HttpStatusCode.BadRequest,refused.StatusCode);
        }
        Assert.Single(seen);
    }

    [Fact]
    public async Task PaymentsPassScopedRequestAndRejectInvalidTender()
    {
        var calls=0;
        var result=new RecordedPayment(Guid.NewGuid(),Table,Destination,PaymentMethod.Cash,100,150,50,0,1,Actor,DateTimeOffset.UtcNow);
        var repo=Stub<IBillPaymentRepository>((m,a)=>{
            Assert.Equal(new BillingScope(Tenant,Outlet,Actor),Assert.IsType<BillingScope>(a![0]));
            calls++;
            if(m.Name=="RecordAsync"){
                Assert.Equal(new RecordPaymentRequest(Table,Destination,0,PaymentMethod.Cash,100,150),Assert.IsType<RecordPaymentRequest>(a[1]));
                return Task.FromResult(new BillingResult<RecordedPayment>(BillingOutcome.Created,result));
            }
            Assert.Equal("LedgerAsync",m.Name);
            Assert.Equal(Table,Assert.IsType<Guid>(a[1]));
            return Task.FromResult(new BillingResult<BillPaymentLedger>(BillingOutcome.Success,new(Table,"INR","paid",1,100,100,0,new[]{result})));
        });
        using var factory=new Factory(ordersEnabled:true,kotEnabled:true,billingEnabled:true,issuanceEnabled:false,payments:repo,paymentsEnabled:true);
        using var client=ScopedClient(factory);
        var path=$"/api/tenants/current/billing/bills/{Table}/payments";
        using var invalid=await client.PostAsJsonAsync(path,new {operationId=Destination,expectedVersion=0L,method="cash",amountMinor=100L,cashTenderedMinor=99L});
        Assert.Equal(HttpStatusCode.BadRequest,invalid.StatusCode);
        Assert.Equal(0,calls);
        using var created=await client.PostAsJsonAsync(path,new {operationId=Destination,expectedVersion=0L,method="cash",amountMinor=100L,cashTenderedMinor=150L});
        Assert.Equal(HttpStatusCode.Created,created.StatusCode);
        using var get=await client.GetAsync(path);
        Assert.Equal(HttpStatusCode.OK,get.StatusCode);
        Assert.Equal(2,calls);
    }

    private const string BillingRoute="/api/tenants/current/billing";
    private static object BillingPreviewBody()=>new {orderId=Order,expectedOrderVersion=3L,itemDiscounts=Array.Empty<object>()};
    [Theory]
    [InlineData("", HttpStatusCode.NotFound)]
    [InlineData("?optional=true", HttpStatusCode.NoContent)]
    public async Task UnissuedOrderBillIsEmptyOnlyForOptionalLookup(string query, HttpStatusCode expected)
    {
        var repo = Stub<IBillingRepository>((method, args) => {
            Assert.Equal("ByOrderAsync", method.Name);
            return Task.FromResult(new BillingResult<IssuedBill>(BillingOutcome.NotFound, ErrorCode: "bill_not_found"));
        });
        using var factory = new Factory(ordersEnabled:true, kotEnabled:true, billingEnabled:true, billing:repo);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync($"{BillingRoute}/orders/{Table}/bill{query}");
        Assert.Equal(expected, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
    }

    private static Task<HttpResponseMessage> BillingRequest(HttpClient client,string action)=>action switch
    {
        "preview"=>client.PostAsJsonAsync(BillingRoute+"/preview",BillingPreviewBody()),
        "issue"=>client.PostAsJsonAsync(BillingRoute+"/bills",new {preview=BillingPreviewBody(),operationId=Destination,previewFingerprint=new string('a',64)}),
        "history"=>client.GetAsync(BillingRoute+"/bills?number=TEST%2F1&status=paid&offset=2&limit=5"),
        "detail"=>client.GetAsync(BillingRoute+"/bills/"+Table),
        _=>client.GetAsync(BillingRoute+"/bills/"+Table+"/events?offset=2&limit=5")
    };

    [Theory]
    [InlineData("anonymous",401)]
    [InlineData("malformed",401)]
    [InlineData("wrong-signature",401)]
    [InlineData("wrong-issuer",401)]
    [InlineData("wrong-audience",401)]
    [InlineData("expired",401)]
    [InlineData("staff",403)]
    [InlineData("viewer",403)]
    [InlineData("admin",403)]
    [InlineData("inactive",403)]
    [InlineData("foreign-tenant",403)]
    [InlineData("missing-outlet",400)]
    [InlineData("malformed-outlet",400)]
    [InlineData("duplicate-outlet",400)]
    [InlineData("inactive-outlet",403)]
    [InlineData("foreign-outlet",403)]
    [InlineData("orders-disabled",503)]
    [InlineData("kot-disabled",503)]
    [InlineData("billing-disabled",503)]
    public async Task BillingRejectsEveryEndpointBeforeRepository(string scenario,int expected)
    {
        var calls=0;
        var repository=Stub<IBillingRepository>((method,args)=>{calls++;throw new InvalidOperationException(method.Name);});
        var role=new[]{"staff","viewer","admin","inactive"}.Contains(scenario)?scenario:"owner";
        using var factory=new Factory(role,billing:repository,ordersEnabled:scenario!="orders-disabled",kotEnabled:scenario!="kot-disabled",billingEnabled:scenario!="billing-disabled",issuanceEnabled:true);
        using var client=ScopedClient(factory);
        if(scenario=="anonymous")client.DefaultRequestHeaders.Authorization=null;
        else if(scenario=="malformed")client.DefaultRequestHeaders.Authorization=new("Bearer","not-a-jwt");
        else client.DefaultRequestHeaders.Authorization=new("Bearer",Token(scenario));
        if(scenario=="foreign-tenant"){client.DefaultRequestHeaders.Remove("X-Tenant-Id");client.DefaultRequestHeaders.Add("X-Tenant-Id",ForeignTenant.ToString());}
        if(scenario.EndsWith("-outlet",StringComparison.Ordinal)){
            client.DefaultRequestHeaders.Remove("X-Outlet-Id");
            if(scenario=="duplicate-outlet")client.DefaultRequestHeaders.Add("X-Outlet-Id",new[]{Outlet.ToString(),SecondOutlet.ToString()});
            else if(scenario!="missing-outlet")client.DefaultRequestHeaders.Add("X-Outlet-Id",scenario switch {"malformed-outlet"=>"invalid","inactive-outlet"=>InactiveOutlet.ToString(),_=>ForeignOutlet.ToString()});
        }
        foreach(var action in new[]{"preview","issue","detail","events","history"}){
            using var response=await BillingRequest(client,action);
            Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        }
        Assert.Equal(0,calls);
    }

    [Theory]
    [InlineData("preview",BillingOutcome.Success,200)]
    [InlineData("preview",BillingOutcome.Conflict,409)]
    [InlineData("preview",BillingOutcome.Invalid,400)]
    [InlineData("issue",BillingOutcome.Created,201)]
    [InlineData("issue",BillingOutcome.Success,200)]
    [InlineData("issue",BillingOutcome.Conflict,409)]
    [InlineData("issue",BillingOutcome.Forbidden,403)]
    [InlineData("detail",BillingOutcome.Success,200)]
    [InlineData("detail",BillingOutcome.NotFound,404)]
    [InlineData("events",BillingOutcome.Success,200)]
    [InlineData("events",BillingOutcome.Invalid,400)]
    [InlineData("events",BillingOutcome.Unavailable,503)]
    [InlineData("history",BillingOutcome.Success,200)]
    [InlineData("history",BillingOutcome.Invalid,400)]
    [InlineData("history",BillingOutcome.Forbidden,403)]
    public async Task BillingForwardsTrustedScopeAndMapsOutcomes(string action,BillingOutcome outcome,int expected)
    {
        var calls=0;
        var totals=new BillTotals(10000,0,0,10000,500,0,10500);
        var lines=Array.Empty<BillLineSnapshot>();
        var bill=new IssuedBill(Table,Order,3,"TEST/000000001","INR","issued",0,"fixture",totals,lines,Actor,DateTimeOffset.UtcNow);
        var repository=Stub<IBillingRepository>((method,args)=>{
            calls++;
            Assert.Equal(new BillingScope(Tenant,Outlet,Actor),Assert.IsType<BillingScope>(args![0]));
            switch(action){
                case "preview":
                    Assert.Equal("PreviewAsync",method.Name);
                    var p=Assert.IsType<BillPreviewRequest>(args[1]);Assert.Equal(Order,p.OrderId);Assert.Equal(3L,p.ExpectedOrderVersion);Assert.Empty(p.ItemDiscounts);
                    return Task.FromResult(new BillingResult<BillPreview>(outcome,new(Order,3,"INR","fixture",new string('a',64),totals,lines),"fixture"));
                case "issue":
                    Assert.Equal("IssueAsync",method.Name);
                    var i=Assert.IsType<BillIssueRequest>(args[1]);Assert.Equal(Order,i.Preview.OrderId);Assert.Equal(3L,i.Preview.ExpectedOrderVersion);Assert.Equal(Destination,i.OperationId);Assert.Equal(new string('a',64),i.PreviewFingerprint);
                    return Task.FromResult(new BillingResult<IssuedBill>(outcome,bill,"fixture"));
                case "history":
                    Assert.Equal("HistoryAsync",method.Name);Assert.Equal("TEST/1",args[1]);Assert.Null(args[2]);Assert.Null(args[3]);Assert.Equal("paid",args[4]);Assert.Equal(2,Assert.IsType<int>(args[5]));Assert.Equal(5,Assert.IsType<int>(args[6]));
                    return Task.FromResult(new BillingResult<HistoricalBillPage>(outcome,new(Array.Empty<HistoricalBill>(),2,5,false),"fixture"));
                case "detail":
                    Assert.Equal("DetailAsync",method.Name);Assert.Equal(Table,Assert.IsType<Guid>(args[1]));
                    return Task.FromResult(new BillingResult<IssuedBill>(outcome,bill,"fixture"));
                default:
                    Assert.Equal("EventsAsync",method.Name);Assert.Equal(Table,Assert.IsType<Guid>(args[1]));Assert.Equal(2,Assert.IsType<int>(args[2]));Assert.Equal(5,Assert.IsType<int>(args[3]));
                    return Task.FromResult(new BillingResult<BillAuditPage>(outcome,new(Array.Empty<BillAuditEvent>(),2,5,false),"fixture"));
            }
        });
        using var factory=new Factory(billing:repository,ordersEnabled:true,kotEnabled:true,billingEnabled:true,issuanceEnabled:true);
        using var client=ScopedClient(factory);
        using var response=await BillingRequest(client,action);
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);Assert.Equal(1,calls);
    }

    [Fact]
    public async Task Preview_Rejects_Unsent_Items()
    {
        var repository = Stub<IBillingRepository>((method, args) =>
        {
            Assert.Equal("PreviewAsync", method.Name);
            return Task.FromResult(new BillingResult<BillPreview>(BillingOutcome.Conflict, ErrorCode: "unsent_items"));
        });
        using var factory = new Factory(billing: repository, ordersEnabled: true, kotEnabled: true, billingEnabled: true, issuanceEnabled: true);
        using var client = ScopedClient(factory);
        using var response = await BillingRequest(client, "preview");
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("unsent", await response.Content.ReadAsStringAsync(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Create_Rejects_After_Invoice_Issue()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("CreateAsync", method.Name);
            return Task.FromResult(new OrderResult(409, Error: "This visit already has an invoice.", ConflictCode: "session_billed"));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route, new { orderId = Order, sessionId = Session });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("session_billed", json.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task BillingIssuanceFlagBlocksWritesButNotReads()
    {
        var calls=0;
        var repository=Stub<IBillingRepository>((method,args)=>{
            calls++;
            return method.Name switch {
                "PreviewAsync"=>Task.FromResult(new BillingResult<BillPreview>(BillingOutcome.NotFound)),
                "DetailAsync"=>Task.FromResult(new BillingResult<IssuedBill>(BillingOutcome.NotFound)),
                "EventsAsync"=>Task.FromResult(new BillingResult<BillAuditPage>(BillingOutcome.NotFound)),
                _=>throw new InvalidOperationException(method.Name)
            };
        });
        using var factory=new Factory(billing:repository,ordersEnabled:true,kotEnabled:true,billingEnabled:true,issuanceEnabled:false);
        using var client=ScopedClient(factory);
        using var issue=await BillingRequest(client,"issue");Assert.Equal(HttpStatusCode.ServiceUnavailable,issue.StatusCode);Assert.Equal(0,calls);
        foreach(var action in new[]{"preview","detail","events"}){using var response=await BillingRequest(client,action);Assert.Equal(HttpStatusCode.NotFound,response.StatusCode);}
        Assert.Equal(3,calls);
    }

    private const string LiveRoute = "/api/tenants/current/live-tables";

    [Theory]
    [InlineData("owner")]
    [InlineData("manager")]
    [InlineData("waiter")]
    [InlineData("cashier")]
    public async Task ScopedOpeningRemainsForbiddenEvenWithDormantGrants(string role)
    {
        var repository = Stub<ILiveDiningRepository>((method, args) =>
            throw new InvalidOperationException("Reserved endpoint reached repository: " + method.Name));
        using var factory = new Factory(role, live: repository, assignedOutlets: () => new[] { Outlet },
            effectiveGrants: () => new[] { "tables:read", "tables:manage", "guests:manage", "dining:open_session", "dining:customer_attach" });
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-scoped",
            new { version = 0, guestCount = 2, customer = new { phone = "9876543210" } });
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        client.DefaultRequestHeaders.Authorization = null;
        using var anonymous = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-scoped",
            new { version = 0, guestCount = 2, customer = new { phone = "9876543210" } });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("manager")]
    [InlineData("waiter")]
    [InlineData("cashier")]
    public async Task ScopedCustomerLookupRemainsForbiddenEvenWithDormantGrants(string role)
    {
        var repository=Stub<ILiveDiningRepository>((method,args)=>throw new InvalidOperationException("Reserved lookup reached repository"));
        using var factory=new Factory(role,live:repository,assignedOutlets:()=>new[]{Outlet},
            effectiveGrants:()=>new[]{"tables:read","guests:read","dining:customer_read"});
        using var client=ScopedClient(factory);
        using var denied=await client.PostAsJsonAsync($"{LiveRoute}/customers/lookup-scoped",new{phone="9876543210"});
        Assert.Equal(HttpStatusCode.Forbidden,denied.StatusCode);
        client.DefaultRequestHeaders.Authorization=null;
        using var anonymous=await client.PostAsJsonAsync($"{LiveRoute}/customers/lookup-scoped",new{phone="9876543210"});
        Assert.Equal(HttpStatusCode.Unauthorized,anonymous.StatusCode);
    }

    [global::WaiterOpeningRehearsalFact]
    public async Task ScopedCustomerLookupHttpRehearsal()
    {
        Assert.Contains(HospitalityOS.Domain.Constants.Permissions.DiningCustomerRead,HospitalityOS.Domain.Constants.Permissions.All);
        IReadOnlyCollection<string> grants=new[]{"tables:read","dining:customer_read"};
        var calls=0;
        var repository=Stub<ILiveDiningRepository>((method,args)=>{
            Assert.Equal("FindScopedCustomerAsync",method.Name);
            Assert.Equal(Tenant,(Guid)args![0]!);Assert.Equal(Outlet,(Guid)args[1]!);Assert.Equal(Actor,(Guid)args[2]!);
            calls++;
            return Task.FromResult<DiningCustomerMatch?>((string)args[3]! switch {
                "+919876543210"=>new("Saved"),
                "+919876543211"=>new(null),
                _=>null
            });
        });
        using var factory=new Factory("waiter",live:repository,assignedOutlets:()=>new[]{Outlet},effectiveGrants:()=>grants);
        using var client=ScopedClient(factory);
        var route=$"{LiveRoute}/customers/lookup-scoped";
        async Task<JsonElement> Lookup(string phone){
            using var response=await client.PostAsJsonAsync(route,new{phone});
            Assert.Equal(HttpStatusCode.OK,response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            return json.RootElement.GetProperty("customer").Clone();
        }
        var named=await Lookup("98765 43210");
        Assert.Equal("Saved",named.GetProperty("name").GetString());
        Assert.Equal(new[]{"allergyNote","lastVisitAt","name","tags","visits"},named.EnumerateObject().Select(x=>x.Name).OrderBy(x=>x,StringComparer.Ordinal).ToArray());
        Assert.Equal(JsonValueKind.Null,(await Lookup("9876543211")).GetProperty("name").ValueKind);
        Assert.Equal(JsonValueKind.Null,(await Lookup("9876543212")).ValueKind);
        using(var invalid=await client.PostAsJsonAsync(route,new{phone="bad"}))Assert.Equal(HttpStatusCode.BadRequest,invalid.StatusCode);
        grants=new[]{"tables:read"};
        using(var denied=await client.PostAsJsonAsync(route,new{phone="9876543210"}))Assert.Equal(HttpStatusCode.Forbidden,denied.StatusCode);
        grants=new[]{"tables:read","dining:customer_read"};
        using(var legacy=await client.PostAsJsonAsync($"{LiveRoute}/customers/lookup",new{phone="9876543210"}))Assert.Equal(HttpStatusCode.Forbidden,legacy.StatusCode);
        for(var i=0;i<16;i++)await Lookup("9876543210");
        using(var limited=await client.PostAsJsonAsync(route,new{phone="9876543210"}))Assert.Equal(HttpStatusCode.TooManyRequests,limited.StatusCode);
        Assert.Equal(19,calls);
    }

    [global::WaiterOpeningRehearsalFact]
    public async Task ScopedSessionCustomerHttpRehearsal()
    {
        Assert.Contains(HospitalityOS.Domain.Constants.Permissions.DiningCustomerRead,HospitalityOS.Domain.Constants.Permissions.All);
        IReadOnlyCollection<string> grants=new[]{"tables:read","dining:customer_read"};
        var assigned=new[]{Outlet};
        var missing=Guid.NewGuid();var unlinked=Guid.NewGuid();var calls=0;
        var repository=Stub<ILiveDiningRepository>((method,args)=>{
            Assert.Equal("ReadScopedSessionCustomerAsync",method.Name);
            Assert.Equal(Tenant,(Guid)args![0]!);Assert.Equal(Outlet,(Guid)args[1]!);Assert.Equal(Actor,(Guid)args[2]!);
            calls++;var id=(Guid)args[3]!;
            return Task.FromResult(id==missing?new SessionCustomerResult(false,null):
                new SessionCustomerResult(true,id==unlinked?null:new DiningCustomerInput("+919876543210",null)));
        });
        using var factory=new Factory("waiter",live:repository,assignedOutlets:()=>assigned,effectiveGrants:()=>grants);
        using var client=ScopedClient(factory);
        async Task<HttpResponseMessage> Read(Guid id)=>await client.GetAsync($"{LiveRoute}/sessions/{id}/customer-scoped");
        using(var linked=await Read(Table)){
            Assert.Equal(HttpStatusCode.OK,linked.StatusCode);Assert.True(linked.Headers.CacheControl?.NoStore);
            using var json=JsonDocument.Parse(await linked.Content.ReadAsStringAsync());
            Assert.Equal(Table,json.RootElement.GetProperty("sessionId").GetGuid());
            var customer=json.RootElement.GetProperty("customer");
            Assert.Equal("+919876543210",customer.GetProperty("phone").GetString());
            Assert.Equal(JsonValueKind.Null,customer.GetProperty("name").ValueKind);
            Assert.Equal(2,customer.EnumerateObject().Count());
        }
        using(var absent=await Read(unlinked)){
            Assert.Equal(HttpStatusCode.OK,absent.StatusCode);
            using var json=JsonDocument.Parse(await absent.Content.ReadAsStringAsync());
            Assert.Equal(JsonValueKind.Null,json.RootElement.GetProperty("customer").ValueKind);
        }
        using(var notFound=await Read(missing))Assert.Equal(HttpStatusCode.NotFound,notFound.StatusCode);
        grants=new[]{"tables:read"};
        using(var denied=await Read(Table))Assert.Equal(HttpStatusCode.Forbidden,denied.StatusCode);
        grants=new[]{"tables:read","dining:customer_read"};
        assigned=Array.Empty<Guid>();
        using(var deniedOutlet=await Read(Table))Assert.Equal(HttpStatusCode.Forbidden,deniedOutlet.StatusCode);
        Assert.Equal(3,calls);
    }

    [global::WaiterOpeningRehearsalFact]
    public async Task AssignedWaiterPosDatabaseHttpRehearsal()
    {
        Assert.Equal("true",Environment.GetEnvironmentVariable("GITHUB_ACTIONS"));
        const string connection="Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable";
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(90));var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args){
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant=Guid.NewGuid();var waiter=Guid.NewGuid();var owner=Guid.NewGuid();var outlet=Guid.NewGuid();var other=Guid.NewGuid();
        await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'WTR HTTP',@s)",("t",tenant),("s",tenant.ToString("N")));
        foreach(var u in new[]{waiter,owner})await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",u),("e",u+"@example.invalid"));
        await Sql("UPDATE public.tenant_roles SET permission_keys=permission_keys || ARRAY['dining:open_session','dining:customer_attach','dining:customer_read'] WHERE tenant_id=@t AND role_key='waiter'",("t",tenant));
        var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'waiter') RETURNING id",("t",tenant),("u",waiter)))!;
        await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'owner')",("t",tenant),("u",owner));
        foreach(var o in new[]{outlet,other})await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,@n)",("o",o),("t",tenant),("n",o.ToString()));
        await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
        var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'HTTP area') RETURNING id",("o",outlet)))!;
        var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'HTTP table',4) RETURNING id",("o",outlet),("a",area)))!;
        using var factory=new Factory(database:AppLogin.For(connection),fingerprintKey:Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32)));
        HttpClient Client(Guid user,Guid o){
            var c=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
            c.DefaultRequestHeaders.Authorization=new("Bearer",Token("valid",user));
            c.DefaultRequestHeaders.Add("X-Tenant-Id",tenant.ToString());c.DefaultRequestHeaders.Add("X-Outlet-Id",o.ToString());return c;
        }
        using var w=Client(waiter,outlet);using var pos=Client(owner,outlet);using var foreign=Client(waiter,other);
        async Task<JsonElement> Read(HttpResponseMessage response,int expected){
            using(response){
                var body=await response.Content.ReadAsStringAsync(ct);
                Assert.True((int)response.StatusCode==expected,$"Expected {expected}, got {(int)response.StatusCode}: {body}");
                if(expected==204)return default;
                using var json=JsonDocument.Parse(body);return json.RootElement.Clone();
            }
        }
        var operation=Guid.NewGuid();
        var payload=new{operationId=operation,version=0,guestCount=2,customer=new{phone="9876543210",name="HTTP fixture"}};
        await Read(await w.PostAsJsonAsync($"{LiveRoute}/{table}/open",new{version=0,guestCount=2},ct),403);
        var receipt=await Read(await w.PostAsJsonAsync($"{LiveRoute}/{table}/open-scoped",payload,ct),200);
        var session=receipt.GetProperty("sessionId").GetGuid();
        Assert.Equal(receipt.GetProperty("sessionId").GetGuid(),(await Read(await w.PostAsJsonAsync($"{LiveRoute}/{table}/open-scoped",payload,ct),200)).GetProperty("sessionId").GetGuid());
        Assert.Equal(session,(await Read(await pos.GetAsync($"{LiveRoute}/{table}",ct),200)).GetProperty("sessionId").GetGuid());
        var scoped=await Read(await w.GetAsync($"{LiveRoute}/sessions/{session}/customer-scoped",ct),200);
        var legacy=await Read(await pos.GetAsync($"{LiveRoute}/sessions/{session}/customer",ct),200);
        Assert.Equal(scoped.GetProperty("customer").GetProperty("phone").GetString(),legacy.GetProperty("customer").GetProperty("phone").GetString());
        Assert.Equal(legacy.GetProperty("customer").GetProperty("phone").GetString(),(await Read(await w.GetAsync($"{LiveRoute}/sessions/{session}/customer",ct),200)).GetProperty("customer").GetProperty("phone").GetString());
        await Read(await foreign.GetAsync($"{LiveRoute}/sessions/{session}/customer-scoped",ct),403);
        var id=Guid.NewGuid();
        await Read(await w.PostAsJsonAsync(Route,new{orderId=id,sessionId=session},ct),201);
        var page=await Read(await pos.GetAsync($"{Route}/session/{session}?offset=0&limit=50",ct),200);
        Assert.Equal(id,page.GetProperty("orders")[0].GetProperty("id").GetGuid());
        await Read(await pos.PostAsJsonAsync($"{Route}/{id}/cancel",new{version=0,reason="HTTP rehearsal resolved"},ct),200);
        await Read(await w.PostAsJsonAsync($"{LiveRoute}/{table}/close",new{version=1},ct),403);
        await Sql("DELETE FROM public.staff_outlet_assignments WHERE member_id=@m AND outlet_id=@o",("m",member),("o",outlet));
        await Read(await w.GetAsync($"{LiveRoute}/sessions/{session}/customer-scoped",ct),403);
        await Read(await pos.PostAsJsonAsync($"{LiveRoute}/{table}/close",new{version=1},ct),204);
        Assert.Equal(1L,await Sql("SELECT count(*) FROM public.waiter_opening_operations WHERE session_id=@s",("s",session)));
        Assert.Equal(1L,await Sql("SELECT count(*) FROM public.dining_session_customers WHERE session_id=@s",("s",session)));
        // Unique fixture tenant is retained only in the disposable CI database.
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("waiter")]
    [InlineData("cashier")]
    public async Task SessionPayableRejectsDormantGrants(string role)
    {
        using var factory = new Factory(role, assignedOutlets: () => new[] { Outlet },
            effectiveGrants: () => new[] { "tables:read", "orders:read", "dining:payable_read" });
        using var client = ScopedClient(factory);
        var route = $"/api/tenants/current/dining/sessions/{Table}/payable";
        using var denied = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        client.DefaultRequestHeaders.Authorization = null;
        using var anonymous = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
    }

    [Fact]
    public async Task SessionPayableUsesAuthenticatedScopeAndRequiresExplicitOptIn()
    {
        var actor = Guid.NewGuid();
        var session = Guid.NewGuid();
        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        config["Orders:Enabled"] = config["Kot:Enabled"] = config["Billing:Enabled"] = "true";
        var calls = 0;
        var repo = Stub<ISessionPayableRepository>((method, args) =>
        {
            calls++;
            Assert.Equal(nameof(ISessionPayableRepository.EstimateAsync), method.Name);
            Assert.Equal(new BillingScope(Tenant, Outlet, actor), args![0]);
            Assert.Equal(session, args[1]);
            return Task.FromResult(new BillingResult<SessionEstimate>(BillingOutcome.Success,
                new(session, DateTimeOffset.UtcNow, "rev", "v1", 5000, 21000)));
        });
        var controller = new HospitalityOS.Api.Controllers.SessionPayableController(repo,
            Stub<ITenantContext>((_, _) => Tenant), Stub<IOutletContext>((_, _) => Outlet),
            Stub<HospitalityOS.Application.Abstractions.Authentication.ICurrentUserService>((_, _) => actor), config)
        {
            ControllerContext = new() { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() }
        };
        var disabled = await controller.Get(session, default);
        Assert.Equal(503, Assert.IsAssignableFrom<Microsoft.AspNetCore.Mvc.ObjectResult>(disabled).StatusCode);
        Assert.Equal(0, calls);
        config["Billing:SessionEstimatesEnabled"] = "true";
        Assert.IsType<Microsoft.AspNetCore.Mvc.BadRequestResult>(await controller.Get(Guid.Empty, default));
        var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.Get(session, default));
        var data = JsonSerializer.SerializeToElement(ok.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(21000, data.GetProperty("confirmedPayableMinor").GetInt64());
        Assert.Equal(5000, data.GetProperty("draftSubtotalMinor").GetInt64());
        Assert.Equal("INR", data.GetProperty("currency").GetString());
        Assert.False(data.GetProperty("issued").GetBoolean());
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task ScopedSessionCustomerRemainsForbiddenWithDormantGrant()
    {
        var repository=Stub<ILiveDiningRepository>((method,args)=>throw new InvalidOperationException("Reserved session customer read reached repository"));
        using var factory=new Factory("waiter",live:repository,assignedOutlets:()=>new[]{Outlet},effectiveGrants:()=>new[]{"tables:read","dining:customer_read"});
        using var client=ScopedClient(factory);
        using var denied=await client.GetAsync($"{LiveRoute}/sessions/{Table}/customer-scoped");
        Assert.Equal(HttpStatusCode.Forbidden,denied.StatusCode);
        client.DefaultRequestHeaders.Authorization=null;
        using var anonymous=await client.GetAsync($"{LiveRoute}/sessions/{Table}/customer-scoped");
        Assert.Equal(HttpStatusCode.Unauthorized,anonymous.StatusCode);
    }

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

    private static HttpClient ScopedClient(WebApplicationFactory<Program> factory)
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

    [Theory]
    [InlineData("confirm", 200)]
    [InlineData("confirm-empty", 409)]
    [InlineData("confirm-stale", 409)]
    [InlineData("confirm-missing-version", 400)]
    [InlineData("confirm", 404)]
    [InlineData("cancel", 200)]
    [InlineData("cancel", 409)]
    [InlineData("cancel-missing-reason", 400)]
    [InlineData("events", 200)]
    [InlineData("events", 404)]
    [InlineData("events-invalid-page", 400)]
    [InlineData("summaries", 200)]
    [InlineData("summaries", 404)]
    [InlineData("summaries-empty", 400)]
    public async Task OrderLifecycleHttpContracts(string operation, int expected)
    {
        var calls = 0;
        var occurredAt = new DateTimeOffset(2026, 12, 1, 10, 0, 0, TimeSpan.Zero);
        var reason = "Customer changed mind";
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            var error = expected == 200 ? null : operation == "confirm-empty"
                ? "Cannot confirm an empty order." : "Fixture lifecycle rejection";
            if (operation.StartsWith("summaries", StringComparison.Ordinal))
            {
                Assert.Equal("SessionSummariesAsync", method.Name);
                Assert.Equal(operation == "summaries-empty" ? Array.Empty<Guid>() : new[] { Session },
                    ((IReadOnlyList<Guid>)args[3]!).ToArray());
                return Task.FromResult(new OrderDataResult(expected, expected == 200
                    ? new[] { new SessionOrderSummary(Session, "INR", 1, 2, 3, 0, 100m, 281m) } : null, error));
            }
            Assert.Equal(Order, (Guid)args[3]!);
            if (operation.StartsWith("events", StringComparison.Ordinal))
            {
                Assert.Equal("EventsAsync", method.Name);
                Assert.Equal(operation == "events-invalid-page" ? -1 : 2, (int)args[4]!);
                Assert.Equal(5, (int)args[5]!);
                return Task.FromResult(new OrderDataResult(expected, expected == 200
                    ? new OrderAuditPage(new[] { new OrderAuditEvent(8, "cancelled", Actor, reason, occurredAt) }, 2, 5, true) : null, error));
            }
            if (operation.StartsWith("cancel", StringComparison.Ordinal))
            {
                Assert.Equal("CancelAsync", method.Name);
                Assert.Equal(7L, (long)args[4]!);
                Assert.Equal(operation == "cancel-missing-reason" ? "" : reason, (string)args[5]!);
                return Task.FromResult(new OrderResult(expected, expected == 200
                    ? new OrderHeader(Order, Session, "cancelled", "INR", 8) : null, error));
            }
            Assert.Equal("ConfirmAsync", method.Name);
            Assert.Equal(operation == "confirm-missing-version" ? -1L : operation == "confirm-stale" ? 6L : 7L, (long)args[4]!);
            return Task.FromResult(new OrderDataResult(expected, expected == 200
                ? new OrderDetails(new OrderHeader(Order, Session, "confirmed", "INR", 8),
                    new[] { new OrderLine(Item, MenuItem, null, "Tea", null, "food", 100m, 2, null, Array.Empty<OrderModifier>()) })
                : null, error));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = operation switch
        {
            "confirm-missing-version" => await client.PostAsJsonAsync($"{Route}/{Order}/confirm", new { }),
            "confirm-stale" => await client.PostAsJsonAsync($"{Route}/{Order}/confirm", new { version = 6 }),
            "confirm" or "confirm-empty" => await client.PostAsJsonAsync($"{Route}/{Order}/confirm", new { version = 7 }),
            "cancel-missing-reason" => await client.PostAsJsonAsync($"{Route}/{Order}/cancel", new { version = 7 }),
            "cancel" => await client.PostAsJsonAsync($"{Route}/{Order}/cancel", new { version = 7, reason }),
            "events" or "events-invalid-page" => await client.GetAsync($"{Route}/{Order}/events?offset={(operation == "events-invalid-page" ? -1 : 2)}&limit=5"),
            "summaries-empty" => await client.PostAsJsonAsync($"{Route}/session-summaries", new { }),
            "summaries" => await client.PostAsJsonAsync($"{Route}/session-summaries", new { sessionIds = new[] { Session } }),
            _ => throw new InvalidOperationException(operation)
        };
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        Assert.Equal(1, calls);
        if (expected != 200)
        {
            Assert.Contains(operation == "confirm-empty" ? "Cannot confirm an empty order." : "Fixture lifecycle rejection",
                await response.Content.ReadAsStringAsync());
            return;
        }
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = json.RootElement;
        if (operation == "events")
        {
            Assert.Equal(2, root.GetProperty("offset").GetInt32());
            Assert.Equal(5, root.GetProperty("limit").GetInt32());
            Assert.True(root.GetProperty("hasMore").GetBoolean());
            var evt = root.GetProperty("events")[0];
            Assert.Equal(8L, evt.GetProperty("version").GetInt64());
            Assert.Equal("cancelled", evt.GetProperty("eventType").GetString());
            Assert.Equal(Actor, evt.GetProperty("actorId").GetGuid());
            Assert.Equal(reason, evt.GetProperty("reason").GetString());
            Assert.Equal(occurredAt, evt.GetProperty("occurredAt").GetDateTimeOffset());
        }
        else if (operation == "summaries")
        {
            var summary = root[0];
            Assert.Equal(Session, summary.GetProperty("sessionId").GetGuid());
            Assert.Equal("INR", summary.GetProperty("currency").GetString());
            Assert.Equal(1L, summary.GetProperty("draftCount").GetInt64());
            Assert.Equal(2L, summary.GetProperty("confirmedCount").GetInt64());
            Assert.Equal(3L, summary.GetProperty("cancelledCount").GetInt64());
            Assert.Equal(0L, summary.GetProperty("completedCount").GetInt64());
            Assert.Equal(100m, summary.GetProperty("draftSubtotal").GetDecimal());
            Assert.Equal(281m, summary.GetProperty("confirmedSubtotal").GetDecimal());
        }
        else
        {
            var header = operation == "confirm" ? root.GetProperty("order") : root;
            Assert.Equal(Order, header.GetProperty("id").GetGuid());
            Assert.Equal(Session, header.GetProperty("sessionId").GetGuid());
            Assert.Equal(operation == "confirm" ? "confirmed" : "cancelled", header.GetProperty("status").GetString());
            Assert.Equal(8L, header.GetProperty("version").GetInt64());
            if (operation == "confirm") Assert.Equal(200m, root.GetProperty("subtotal").GetDecimal());
        }
    }

    [Theory]
    [InlineData("update", "update")]
    [InlineData("confirm", "confirm")]
    [InlineData("confirm", "cancel")]
    [InlineData("create", "create")]
    public async Task ConcurrentOrderRequestsPreserveScopeAndExposeConflict(string first, string second)
    {
        var gate = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var sync = new object();
        var arrivals = 0;
        var commits = 0;
        var version = 7L;
        var status = "draft";
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            if (method.Name == "CreateAsync")
            {
                Assert.Equal(Session, (Guid)args[3]!);
                Assert.Equal(Order, (Guid)args[4]!);
                return Create();
            }
            Assert.Equal(Order, (Guid)args[3]!);
            if (method.Name == "ChangeItemAsync")
            {
                Assert.Equal(Item, (Guid)args[4]!);
                Assert.Equal(OrderItemAction.Update, (OrderItemAction)args[9]!);
                Assert.Equal(7L, (long)args[6]!);
                return Mutate("update");
            }
            Assert.Equal(7L, (long)args[4]!);
            if (method.Name == "ConfirmAsync") return Mutate("confirm");
            Assert.Equal("CancelAsync", method.Name);
            Assert.Equal("Race cancellation", (string)args[5]!);
            return Cancel();
        });
        async Task Rendezvous()
        {
            if (Interlocked.Increment(ref arrivals) == 2) gate.TrySetResult(true);
            await gate.Task.WaitAsync(TimeSpan.FromSeconds(10));
        }
        async Task<OrderResult> Create()
        {
            await Rendezvous();
            lock (sync)
            {
                var created = commits == 0;
                if (created) commits++;
                return new(created ? 201 : 200, new OrderHeader(Order, Session, "draft", "INR", 0));
            }
        }
        async Task<OrderDataResult> Mutate(string action)
        {
            await Rendezvous();
            lock (sync)
            {
                if (version != 7 || status != "draft") return new(409, Error: "Fixture version conflict");
                version++;
                commits++;
                if (action == "confirm") status = "confirmed";
                return new(200, new OrderDetails(new OrderHeader(Order, Session, status, "INR", version), Array.Empty<OrderLine>()));
            }
        }
        async Task<OrderResult> Cancel()
        {
            await Rendezvous();
            lock (sync)
            {
                if (version != 7 || status != "draft") return new(409, Error: "Fixture version conflict");
                version++;
                commits++;
                status = "cancelled";
                return new(200, new OrderHeader(Order, Session, status, "INR", version));
            }
        }
        using var factory = new Factory(orders: repository);
        using var terminalA = ScopedClient(factory);
        using var terminalB = ScopedClient(factory);
        Task<HttpResponseMessage> Send(HttpClient client, string operation) => operation switch
        {
            "create" => client.PostAsJsonAsync(Route, new { orderId = Order, sessionId = Session }),
            "update" => client.PutAsJsonAsync($"{Route}/{Order}/items/{Item}", new { version = 7, quantity = 2 }),
            "confirm" => client.PostAsJsonAsync($"{Route}/{Order}/confirm", new { version = 7 }),
            "cancel" => client.PostAsJsonAsync($"{Route}/{Order}/cancel", new { version = 7, reason = "Race cancellation" }),
            _ => throw new InvalidOperationException(operation)
        };
        var responses = await Task.WhenAll(Send(terminalA, first), Send(terminalB, second));
        using var a = responses[0];
        using var b = responses[1];
        Assert.Equal(2, arrivals);
        Assert.Equal(1, commits);
        Assert.Equal(first == "create" ? new[] { 200, 201 } : new[] { 200, 409 },
            responses.Select(r => (int)r.StatusCode).OrderBy(x => x).ToArray());
        foreach (var response in responses)
        {
            var body = await response.Content.ReadAsStringAsync();
            if (response.StatusCode == HttpStatusCode.Conflict)
            {
                Assert.Contains("Fixture version conflict", body);
                continue;
            }
            using var json = JsonDocument.Parse(body);
            var root = json.RootElement;
            var header = root.TryGetProperty("order", out var nested) ? nested : root;
            Assert.Equal(Order, header.GetProperty("id").GetGuid());
            Assert.Equal(first == "create" ? 0L : 8L, header.GetProperty("version").GetInt64());
            Assert.Equal(status, header.GetProperty("status").GetString());
        }
    }

    [OrderDisposableFact]
    public async Task DatabaseBackedAuthenticatedHttpLifecycle()
    {
        // Fixed CI-only endpoint, never accept an arbitrary connection string.
        Assert.Equal("true", Environment.GetEnvironmentVariable("GITHUB_ACTIONS"));
        const string connection = "Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable";
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql, params (string, object)[] parameters)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in parameters) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES", (string?)await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var outlet = Guid.NewGuid();
        var category = Guid.NewGuid();
        var menu = Guid.NewGuid();
        var order = Guid.NewGuid();
        var item = Guid.NewGuid();
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@id,@t,@n)", ("id", outlet), ("t", Tenant), ("n", "HTTP test " + outlet));
            var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'HTTP test') RETURNING id", ("o", outlet)))!;
            var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'T1',4) RETURNING id", ("o", outlet), ("a", area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@id,@t,'HTTP test',@slug)", ("id", category), ("t", Tenant), ("slug", category.ToString()));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,name,base_price,dietary_type) VALUES(@id,@t,@c,'Tea',100,'veg')", ("id", menu), ("t", Tenant), ("c", category));
            using var factory = new Factory(database: AppLogin.For(connection));
            using var client = ScopedClient(factory);
            client.DefaultRequestHeaders.Remove("X-Outlet-Id");
            client.DefaultRequestHeaders.Add("X-Outlet-Id", outlet.ToString());
            async Task<JsonElement> Read(HttpResponseMessage response, int expected)
            {
                using (response)
                {
                    var body = await response.Content.ReadAsStringAsync(ct);
                    Assert.True((int)response.StatusCode == expected, $"Expected {expected}, got {(int)response.StatusCode}: {body}");
                    if (expected == 204) return default;
                    using var json = JsonDocument.Parse(body);
                    return json.RootElement.Clone();
                }
            }
            await Read(await client.PostAsJsonAsync($"{LiveRoute}/{table}/open", new { version = 0, guestCount = 2 }, ct), 204);
            var row = await Read(await client.GetAsync($"{LiveRoute}/{table}", ct), 200);
            var session = row.GetProperty("sessionId").GetGuid();
            await Read(await client.PostAsJsonAsync(Route, new { orderId = order, sessionId = session }, ct), 201);
            var added = await Read(await client.PostAsJsonAsync($"{Route}/{order}/items", new { itemId = item, menuItemId = menu, version = 0, quantity = 2 }, ct), 200);
            Assert.Equal(200m, added.GetProperty("subtotal").GetDecimal());
            await Read(await client.PostAsJsonAsync($"{LiveRoute}/{table}/close", new { version = 1 }, ct), 409);
            await Read(await client.PostAsJsonAsync($"{Route}/{order}/cancel", new { version = 1, reason = "HTTP test cancellation" }, ct), 200);
            var events = await Read(await client.GetAsync($"{Route}/{order}/events", ct), 200);
            Assert.Equal("cancelled", events.GetProperty("events")[2].GetProperty("eventType").GetString());
            Assert.Equal(Actor, events.GetProperty("events")[2].GetProperty("actorId").GetGuid());
            await Read(await client.PostAsJsonAsync($"{LiveRoute}/{table}/close", new { version = 1 }, ct), 204);
            Assert.Equal("cancelled", (string?)await Sql("SELECT status FROM public.restaurant_orders WHERE id=@id", ("id", order)));
            Assert.Equal(3L, (long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id", ("id", order)))!);
            Assert.Equal("available", (string?)await Sql("SELECT status FROM public.live_dining_tables WHERE table_id=@id", ("id", table)));
        }
        finally
        {
            await using var cleanup = db.CreateCommand();
            cleanup.CommandText = """
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE id=@m;
                DELETE FROM public.menu_categories WHERE id=@c;
                -- Last: this also locks kitchen_stations, and KOT dispatch in a parallel test locks menu_items first.
                DELETE FROM public.outlets WHERE id=@o;
                """;
            cleanup.Parameters.AddWithValue("o", outlet);
            cleanup.Parameters.AddWithValue("m", menu);
            cleanup.Parameters.AddWithValue("c", category);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }

    [OrderDisposableFact]
    public async Task DatabaseBackedConcurrentOrdersAndDiningNotifications()
    {
        // Fixed CI-only endpoint, never accept an arbitrary connection string.
        Assert.Equal("true", Environment.GetEnvironmentVariable("GITHUB_ACTIONS"));
        const string connection = "Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable";
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql, params (string, object)[] parameters)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in parameters) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES", (string?)await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var outlet = Guid.NewGuid();
        var category = Guid.NewGuid();
        var menu = Guid.NewGuid();
        var order = Guid.NewGuid();
        var item = Guid.NewGuid();
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@id,@t,@n)", ("id", outlet), ("t", Tenant), ("n", "HTTP test " + outlet));
            var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'HTTP test') RETURNING id", ("o", outlet)))!;
            var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'T1',4) RETURNING id", ("o", outlet), ("a", area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@id,@t,'HTTP test',@slug)", ("id", category), ("t", Tenant), ("slug", category.ToString()));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,name,base_price,dietary_type) VALUES(@id,@t,@c,'Tea',100,'veg')", ("id", menu), ("t", Tenant), ("c", category));
            using var factory = new Factory(database: AppLogin.For(connection), realtime: true);
            using var client = ScopedClient(factory);
            client.DefaultRequestHeaders.Remove("X-Outlet-Id");
            client.DefaultRequestHeaders.Add("X-Outlet-Id", outlet.ToString());
            using var terminalB = ScopedClient(factory);
            terminalB.DefaultRequestHeaders.Remove("X-Outlet-Id");
            terminalB.DefaultRequestHeaders.Add("X-Outlet-Id", outlet.ToString());
            var ws = factory.Server.CreateWebSocketClient();
            ws.ConfigureRequest = request => request.Headers.Authorization = "Bearer " + Token("valid");
            using var socket = await ws.ConnectAsync(new Uri("wss://localhost/hubs/live-tables"), ct);
            var frames = new Queue<string>();
            var pending = new StringBuilder();
            async Task Send(object message)
            {
                await socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message) + "\u001e")),
                    System.Net.WebSockets.WebSocketMessageType.Text, true, ct);
            }
            async Task<JsonElement> Receive()
            {
                while (frames.Count == 0)
                {
                    var buffer = new byte[8192];
                    var result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                    Assert.Equal(System.Net.WebSockets.WebSocketMessageType.Text, result.MessageType);
                    pending.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    var parts = pending.ToString().Split('\u001e');
                    pending.Clear().Append(parts[^1]);
                    foreach (var part in parts.Take(parts.Length - 1)) frames.Enqueue(part);
                }
                using var json = JsonDocument.Parse(frames.Dequeue());
                return json.RootElement.Clone();
            }
            async Task<JsonElement> Next()
            {
                while (true)
                {
                    var message = await Receive();
                    if (message.GetProperty("type").GetInt32() != 6) return message;
                }
            }
            async Task Event(string name)
            {
                var message = await Next();
                Assert.Equal(1, message.GetProperty("type").GetInt32());
                Assert.Equal(name, message.GetProperty("target").GetString());
                Assert.Equal(0, message.GetProperty("arguments").GetArrayLength());
            }
            async Task Barrier(string id, string target, object[] arguments)
            {
                await Send(new { type = 1, invocationId = id, target, arguments });
                var message = await Next();
                Assert.Equal(3, message.GetProperty("type").GetInt32());
                Assert.Equal(id, message.GetProperty("invocationId").GetString());
                Assert.False(message.TryGetProperty("error", out _));
            }
            await Send(new { protocol = "json", version = 1 });
            Assert.Empty((await Receive()).EnumerateObject().ToArray());
            await Barrier("1", "Subscribe", new object[] { Tenant, outlet });
            async Task Race(Func<Task<HttpResponseMessage>> first, Func<Task<HttpResponseMessage>> second, int[] expected)
            {
                var start = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                async Task<HttpResponseMessage> Run(Func<Task<HttpResponseMessage>> send)
                {
                    await start.Task.WaitAsync(ct);
                    return await send();
                }
                var a = Run(first);
                var b = Run(second);
                start.SetResult(true);
                var results = await Task.WhenAll(a, b);
                using var ra = results[0];
                using var rb = results[1];
                Assert.Equal(expected, results.Select(r => (int)r.StatusCode).OrderBy(x => x).ToArray());
            }
            async Task<JsonElement> Read(HttpResponseMessage response, int expected)
            {
                using (response)
                {
                    var body = await response.Content.ReadAsStringAsync(ct);
                    Assert.True((int)response.StatusCode == expected, $"Expected {expected}, got {(int)response.StatusCode}: {body}");
                    if (expected == 204) return default;
                    using var json = JsonDocument.Parse(body);
                    return json.RootElement.Clone();
                }
            }
            await Race(() => client.PostAsJsonAsync($"{LiveRoute}/{table}/open", new { version = 0, guestCount = 2 }, ct),
                () => terminalB.PostAsJsonAsync($"{LiveRoute}/{table}/open", new { version = 0, guestCount = 2 }, ct), new[] { 204, 409 });
            await Event("FloorChanged");
            await Barrier("2", "Subscribe", new object[] { Tenant, outlet });
            var row = await Read(await terminalB.GetAsync($"{LiveRoute}/{table}", ct), 200);
            var session = row.GetProperty("sessionId").GetGuid();
            Assert.Equal(1L, row.GetProperty("version").GetInt64());
            await Race(() => client.PostAsJsonAsync(Route, new { orderId = order, sessionId = session }, ct),
                () => terminalB.PostAsJsonAsync(Route, new { orderId = order, sessionId = session }, ct), new[] { 200, 201 });
            await Event("OrdersChanged");
            await Read(await client.PostAsJsonAsync($"{Route}/{order}/items", new { itemId = item, menuItemId = menu, version = 0, quantity = 2 }, ct), 200);
            await Event("OrdersChanged");
            await Race(() => client.PutAsJsonAsync($"{Route}/{order}/items/{item}", new { version = 1, quantity = 3 }, ct),
                () => terminalB.PutAsJsonAsync($"{Route}/{order}/items/{item}", new { version = 1, quantity = 4 }, ct), new[] { 200, 409 });
            await Event("OrdersChanged");
            var details = await Read(await terminalB.GetAsync($"{Route}/{order}", ct), 200);
            Assert.Equal(2L, details.GetProperty("order").GetProperty("version").GetInt64());
            Assert.Contains(details.GetProperty("subtotal").GetDecimal(), new[] { 300m, 400m });
            await Race(() => client.PostAsJsonAsync($"{Route}/{order}/confirm", new { version = 2 }, ct),
                () => terminalB.PostAsJsonAsync($"{Route}/{order}/cancel", new { version = 2, reason = "Concurrent cancellation" }, ct), new[] { 200, 409 });
            await Event("OrdersChanged");
            await Barrier("3", "Subscribe", new object[] { Tenant, outlet });
            Assert.Equal(1L, (long)(await Sql("SELECT count(*) FROM public.restaurant_orders WHERE id=@id", ("id", order)))!);
            Assert.Equal(4L, (long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id", ("id", order)))!);
            Assert.Equal(3L, (long)(await Sql("SELECT version FROM public.restaurant_orders WHERE id=@id", ("id", order)))!);
            Assert.Contains((string?)await Sql("SELECT status FROM public.restaurant_orders WHERE id=@id", ("id", order)), new[] { "confirmed", "cancelled" });
            Assert.Equal(1L, (long)(await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE table_id=@id AND released_at IS NULL", ("id", table)))!);
            await socket.CloseAsync(System.Net.WebSockets.WebSocketCloseStatus.NormalClosure, "test complete", ct);
        }
        finally
        {
            await using var cleanup = db.CreateCommand();
            cleanup.CommandText = """
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE id=@m;
                DELETE FROM public.menu_categories WHERE id=@c;
                -- Last: this also locks kitchen_stations, and KOT dispatch in a parallel test locks menu_items first.
                DELETE FROM public.outlets WHERE id=@o;
                """;
            cleanup.Parameters.AddWithValue("o", outlet);
            cleanup.Parameters.AddWithValue("m", menu);
            cleanup.Parameters.AddWithValue("c", category);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }

    [Theory]
    [InlineData("anonymous")]
    [InlineData("wrong-signature")]
    [InlineData("wrong-issuer")]
    [InlineData("wrong-audience")]
    [InlineData("expired")]
    public async Task SignalRNegotiationRejectsInvalidAuthentication(string scenario)
    {
        using var factory = new Factory();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false
        });
        if (scenario != "anonymous")
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Token(scenario));
        using var response = await client.PostAsync("/hubs/live-tables/negotiate?negotiateVersion=1", null);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("owner", "active", true)]
    [InlineData("owner", "inactive", false)]
    [InlineData("owner", "foreign-outlet", false)]
    [InlineData("owner", "foreign-tenant", false)]
    [InlineData("owner", "empty", false)]
    [InlineData("staff", "active", false)]
    [InlineData("viewer", "active", false)]
    [InlineData("admin", "active", false)]
    [InlineData("inactive", "active", false)]
    public async Task SignalRWebSocketSubscriptionEnforcesScope(string role, string scope, bool allowed)
    {
        using var factory = new Factory(role);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var ct = timeout.Token;
        var client = factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = request => request.Headers.Authorization = "Bearer " + Token("valid");
        using var socket = await client.ConnectAsync(new Uri("wss://localhost/hubs/live-tables"), ct);
        var registry = factory.Services.GetRequiredService<HospitalityOS.Api.Realtime.LiveTableSubscriptions>();
        var tenant = scope == "foreign-tenant" ? ForeignTenant : Tenant;
        var outlet = scope switch
        {
            "inactive" => InactiveOutlet, "foreign-outlet" => ForeignOutlet,
            "empty" => Guid.Empty, _ => Outlet
        };
        var pending = new StringBuilder();
        var frames = new Queue<string>();
        async Task Send(object message)
        {
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message) + "\u001e");
            await socket.SendAsync(new ArraySegment<byte>(bytes), System.Net.WebSockets.WebSocketMessageType.Text, true, ct);
        }
        async Task<JsonElement> Receive()
        {
            while (frames.Count == 0)
            {
                var buffer = new byte[8192];
                var result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                Assert.Equal(System.Net.WebSockets.WebSocketMessageType.Text, result.MessageType);
                pending.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                var parts = pending.ToString().Split('\u001e');
                pending.Clear().Append(parts[^1]);
                foreach (var part in parts.Take(parts.Length - 1)) frames.Enqueue(part);
            }
            using var json = JsonDocument.Parse(frames.Dequeue());
            return json.RootElement.Clone();
        }
        async Task<JsonElement> Invoke(string id, string target, object[] arguments)
        {
            await Send(new { type = 1, invocationId = id, target, arguments });
            while (true)
            {
                var message = await Receive();
                if (message.TryGetProperty("type", out var type) && type.GetInt32() == 6) continue;
                Assert.Equal(3, message.GetProperty("type").GetInt32());
                Assert.Equal(id, message.GetProperty("invocationId").GetString());
                return message;
            }
        }
        await Send(new { protocol = "json", version = 1 });
        Assert.Empty((await Receive()).EnumerateObject().ToArray());
        var completion = await Invoke("1", "Subscribe", new object[] { tenant, outlet });
        Assert.Equal(!allowed, completion.TryGetProperty("error", out _));
        if (allowed)
        {
            var entry = Assert.Single(registry.ForOutlet(Tenant, Outlet));
            Assert.Equal(Actor, entry.User);
            Assert.True(registry.IsCurrent(entry));
            var denied = await Invoke("2", "Subscribe", new object[] { Tenant, InactiveOutlet });
            Assert.Contains("Outlet access denied.", denied.GetProperty("error").GetString());
            Assert.Empty(registry.ForOutlet(Tenant, Outlet));
            Assert.False(registry.IsCurrent(entry));
            Assert.False((await Invoke("3", "Subscribe", new object[] { Tenant, Outlet })).TryGetProperty("error", out _));
            Assert.Single(registry.ForOutlet(Tenant, Outlet));
            Assert.False((await Invoke("4", "Unsubscribe", Array.Empty<object>())).TryGetProperty("error", out _));
        }
        Assert.Empty(registry.ForOutlet(Tenant, Outlet));
        Assert.Empty(registry.ForOutlet(tenant, outlet));
        await socket.CloseAsync(System.Net.WebSockets.WebSocketCloseStatus.NormalClosure, "test complete", ct);
    }

    [Theory]
    [InlineData("FloorChanged")]
    [InlineData("OrdersChanged")]
    [InlineData("KitchenChanged")]
    [InlineData("BillingChanged")]
    [InlineData("KitchenChanged","kitchen_staff")]
    [InlineData("OrdersChanged","waiter")]
    [InlineData("BillingChanged","cashier")]
    [InlineData("FloorChanged","manager")]
    public async Task SignalRNotificationsRespectCurrentOutletAndAuthorization(string eventName,string role="owner")
    {
        var access = true;
        using var factory = new Factory(role,accessAllowed: () => Volatile.Read(ref access),
            realtime: true,kotEnabled: true,assignedOutlets:()=>new[]{Outlet,SecondOutlet});
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var ct = timeout.Token;
        async Task<System.Net.WebSockets.WebSocket> Connect()
        {
            var client = factory.Server.CreateWebSocketClient();
            client.ConfigureRequest = request => request.Headers.Authorization = "Bearer " + Token("valid");
            var socket = await client.ConnectAsync(new Uri("wss://localhost/hubs/live-tables"), ct);
            await Send(socket, new { protocol = "json", version = 1 });
            Assert.Empty((await Receive(socket)).EnumerateObject().ToArray());
            return socket;
        }
        var buffers = new Dictionary<System.Net.WebSockets.WebSocket, Queue<string>>();
        var partial = new Dictionary<System.Net.WebSockets.WebSocket, StringBuilder>();
        async Task Send(System.Net.WebSockets.WebSocket socket, object message)
        {
            await socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message) + "\u001e")),
                System.Net.WebSockets.WebSocketMessageType.Text, true, ct);
        }
        async Task<JsonElement> Receive(System.Net.WebSockets.WebSocket socket)
        {
            if (!buffers.TryGetValue(socket, out var frames)) buffers[socket] = frames = new();
            if (!partial.TryGetValue(socket, out var pending)) partial[socket] = pending = new();
            while (frames.Count == 0)
            {
                var bytes = new byte[8192];
                var result = await socket.ReceiveAsync(new ArraySegment<byte>(bytes), ct);
                Assert.Equal(System.Net.WebSockets.WebSocketMessageType.Text, result.MessageType);
                pending.Append(Encoding.UTF8.GetString(bytes, 0, result.Count));
                var parts = pending.ToString().Split('\u001e');
                pending.Clear().Append(parts[^1]);
                foreach (var part in parts.Take(parts.Length - 1)) frames.Enqueue(part);
            }
            using var json = JsonDocument.Parse(frames.Dequeue());
            return json.RootElement.Clone();
        }
        async Task Invoke(System.Net.WebSockets.WebSocket socket, string id, string target, object[] arguments)
        {
            await Send(socket, new { type = 1, invocationId = id, target, arguments });
            while (true)
            {
                var message = await Receive(socket);
                if (message.GetProperty("type").GetInt32() == 6) continue;
                // An unexpected notification before this completion fails the isolation assertion.
                Assert.Equal(3, message.GetProperty("type").GetInt32());
                Assert.Equal(id, message.GetProperty("invocationId").GetString());
                Assert.False(message.TryGetProperty("error", out _));
                return;
            }
        }
        async Task ExpectEvent(System.Net.WebSockets.WebSocket socket)
        {
            while (true)
            {
                var message = await Receive(socket);
                if (message.GetProperty("type").GetInt32() == 6) continue;
                Assert.Equal(1, message.GetProperty("type").GetInt32());
                Assert.Equal(eventName, message.GetProperty("target").GetString());
                Assert.Equal(0, message.GetProperty("arguments").GetArrayLength());
                return;
            }
        }
        using var a = await Connect();
        using var b = await Connect();
        using var other = await Connect();
        using var idle = await Connect();
        await Invoke(a, "1", "Subscribe", new object[] { Tenant, Outlet });
        await Invoke(b, "1", "Subscribe", new object[] { Tenant, Outlet });
        await Invoke(other, "1", "Subscribe", new object[] { Tenant, SecondOutlet });
        using var scope = factory.Services.CreateScope();
        var notifier = scope.ServiceProvider.GetRequiredService<HospitalityOS.Api.Realtime.LiveTableNotifier>();
        Task Notify() => eventName switch { "BillingChanged" => notifier.BillingAfterCommitAsync(Tenant, Outlet), "KitchenChanged" => notifier.KitchenAfterCommitAsync(Tenant, Outlet), "OrdersChanged" => notifier.OrdersAfterCommitAsync(Tenant, Outlet), _ => notifier.AfterCommitAsync(Tenant, Outlet) };
        // A forbidden event would arrive before the permitted one and fail ExpectEvent.
        if(role=="kitchen_staff") {
            await notifier.AfterCommitAsync(Tenant,Outlet);
            await notifier.OrdersAfterCommitAsync(Tenant,Outlet);
            await notifier.BillingAfterCommitAsync(Tenant,Outlet);
        }
        if(role=="waiter") await notifier.BillingAfterCommitAsync(Tenant,Outlet);
        if(role=="cashier") await notifier.KitchenAfterCommitAsync(Tenant,Outlet);
        await Notify();
        await ExpectEvent(a);
        await ExpectEvent(b);
        await Invoke(other, "2", "Subscribe", new object[] { Tenant, SecondOutlet });
        await Invoke(idle, "2", "Unsubscribe", Array.Empty<object>());
        await Invoke(b, "2", "Unsubscribe", Array.Empty<object>());
        await Notify();
        await ExpectEvent(a);
        await Invoke(b, "3", "Unsubscribe", Array.Empty<object>());
        Volatile.Write(ref access, false);
        await Notify();
        await Invoke(a, "3", "Unsubscribe", Array.Empty<object>());
        await Invoke(other, "3", "Unsubscribe", Array.Empty<object>());
        await Invoke(idle, "3", "Unsubscribe", Array.Empty<object>());
        foreach (var socket in new[] { a, b, other, idle })
            await socket.CloseAsync(System.Net.WebSockets.WebSocketCloseStatus.NormalClosure, "test complete", ct);
    }


    private static string TicketRoute(Guid session)=>$"/api/tenants/current/dining/sessions/{session}";
    private sealed class RecordingTickets(Func<SendRoundRequest,SendRoundResult> send,Func<CancelItemRequest,CancelItemResult>? cancel=null) : IDiningTicketRepository
    {
        public List<(Guid Ticket,Guid Operation)> Reprints { get; } = [];
        public Task<ReprintResult> ReprintAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,Guid operationId,CancellationToken ct)
        { Reprints.Add((ticket,operationId)); return Task.FromResult(new ReprintResult(201,EmptyTicket(Table))); }
        public List<(Guid Actor,Guid Item,CancelItemRequest Request)> Cancels { get; } = [];
        public Task<CancelItemResult> CancelItemAsync(Guid tenant,Guid outlet,Guid actor,Guid item,CancelItemRequest request,CancellationToken ct)
        { Cancels.Add((actor,item,request)); return Task.FromResult((cancel??(_=>throw new InvalidOperationException("Unexpected cancel")))(request)); }
        public List<(Guid Tenant,Guid Outlet,Guid Actor,Guid Session,SendRoundRequest Request)> Sends { get; } = [];
        public int Reads { get; private set; }
        public Task<SendRoundResult> SendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid session,SendRoundRequest request,CancellationToken ct)
        { Sends.Add((tenant,outlet,actor,session,request)); return Task.FromResult(send(request)); }
        public List<(Guid Table,SendRoundRequest Request)> TableSends { get; } = [];
        public Task<SendRoundResult> OpenAndSendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid table,SendRoundRequest request,CancellationToken ct)
        { TableSends.Add((table,request)); return Task.FromResult(send(request)); }
        public List<(Guid Session,int Guests)> GuestChanges { get; } = [];
        public Task<TicketResult> SetGuestsAsync(Guid tenant,Guid outlet,Guid actor,Guid session,int guests,CancellationToken ct)
        { GuestChanges.Add((session,guests)); return Task.FromResult(new TicketResult(200,EmptyTicket(session))); }
        public Task<TicketResult> SetWaiterAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid? waiterMemberId,CancellationToken ct)
        => Task.FromResult(new TicketResult(200,EmptyTicket(session)));
        public Task<IReadOnlyList<FloorWaiter>> ListWaitersAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
        => Task.FromResult<IReadOnlyList<FloorWaiter>>([]);
        public List<(Guid Session,Guid Order,bool Print)> DraftSends { get; } = [];
        public Task<SendRoundResult> SendDraftAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid order,bool print,CancellationToken ct)
        { DraftSends.Add((session,order,print)); return Task.FromResult(new SendRoundResult(201,EmptyTicket(Table))); }
        public Task<TicketResult> TicketAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct)
        { Reads++; return Task.FromResult(new TicketResult(200,EmptyTicket(session))); }
    }
    private static DiningTicket EmptyTicket(Guid session)=>new(session,true,false,0,0m,0,[]);
    private static object SendBody(Guid round,bool print)=>new{roundId=round,print,expectedSubtotal=120.5m,
        lines=new[]{new{lineId=Guid.NewGuid(),menuItemId=Guid.NewGuid(),quantity=2,notes="Less spicy",modifierOptionIds=new Guid[0]}}};

    [Theory]
    [InlineData("owner",false,true,503)]
    [InlineData("owner",true,false,503)]
    [InlineData("viewer",true,true,403)]
    public async Task SendRoundIsRefusedBeforeTheRepository(string role,bool ordersEnabled,bool kotEnabled,int expected)
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("Unexpected repository call"));
        using var factory=new Factory(role,ordersEnabled:ordersEnabled,kotEnabled:kotEnabled,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync(TicketRoute(Table)+"/rounds",SendBody(Guid.NewGuid(),true));
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        Assert.Empty(tickets.Sends);
    }

    private sealed class RecordingGuestDesk(GuestDecisionResult? result = null) : IGuestOrderDeskRepository
    {
        public List<string> Calls { get; } = [];
        public Task<GuestOrderDesk> WaitingAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
        { Calls.Add("list"); return Task.FromResult(new GuestOrderDesk(true, [])); }
        public Task<GuestDecisionResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid request, bool print, CancellationToken ct)
        { Assert.Equal((Tenant, Outlet, Actor), (tenant, outlet, actor)); Calls.Add($"accept {request} {print}"); return Task.FromResult(result!); }
        public Task<GuestDecisionResult> DeclineAsync(Guid tenant, Guid outlet, Guid actor, Guid request, string reason, CancellationToken ct)
        { Assert.Equal((Tenant, Outlet, Actor), (tenant, outlet, actor)); Calls.Add($"decline {request} {reason}"); return Task.FromResult(result!); }
    }
    private const string GuestOrdersRoute = "/api/tenants/current/guest-orders";

    [Fact]
    public async Task GuestOrderDecisionsPassTheOrderAndAnswerWithTheVisitOrTheReason()
    {
        Guid order = Guid.NewGuid(), visit = Guid.NewGuid();
        var desk = new RecordingGuestDesk(new(201, visit));
        using var factory = new Factory("owner", ordersEnabled: true, kotEnabled: true, guestDesk: desk);
        using var client = ScopedClient(factory);
        using var accepted = await client.PostAsJsonAsync($"{GuestOrdersRoute}/{order}/accept", new { print = true });
        Assert.Equal(HttpStatusCode.Created, accepted.StatusCode);
        Assert.Equal(visit, (await accepted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("sessionId").GetGuid());
        using var blank = await client.PostAsJsonAsync($"{GuestOrdersRoute}/{order}/decline", new { reason = "  " });
        Assert.Equal(HttpStatusCode.BadRequest, blank.StatusCode);
        Assert.Equal([$"accept {order} True"], desk.Calls);

        var refusing = new RecordingGuestDesk(new(409, Error: "This order was already accepted.", Code: "already_accepted"));
        using var other = new Factory("owner", ordersEnabled: true, kotEnabled: true, guestDesk: refusing);
        using var otherClient = ScopedClient(other);
        using var refused = await otherClient.PostAsJsonAsync($"{GuestOrdersRoute}/{order}/decline", new { reason = " Sold out " });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("already_accepted", (await refused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Equal([$"decline {order} Sold out"], refusing.Calls);
    }

    [Theory]
    [InlineData("viewer", true, 403, 403)]
    [InlineData("owner", false, 503, 200)]
    public async Task GuestOrdersAreRefusedBeforeTheRepository(string role, bool kotEnabled, int accept, int list)
    {
        var desk = new RecordingGuestDesk();
        using var factory = new Factory(role, ordersEnabled: true, kotEnabled: kotEnabled, guestDesk: desk);
        using var client = ScopedClient(factory);
        using var accepted = await client.PostAsJsonAsync($"{GuestOrdersRoute}/{Guid.NewGuid()}/accept", new { print = false });
        Assert.Equal((HttpStatusCode)accept, accepted.StatusCode);
        using var listed = await client.GetAsync(GuestOrdersRoute);
        Assert.Equal((HttpStatusCode)list, listed.StatusCode);
        Assert.Empty(desk.Calls);
    }

    private sealed class FixedApprover(Guid? approver) : IApprovalPinVerifier
    {
        public List<(string Employee,string Pin)> Tried { get; } = [];
        public Task<Guid?> VerifyAsync(Guid tenant,string employeeId,string pin,CancellationToken ct){ Tried.Add((employeeId,pin)); return Task.FromResult(approver); }
    }
    private static object CancelBody(string outcome="no_charge",object? extra=null)=>new{operationId=Guid.NewGuid(),quantity=1,reasonCode="wrong_item",note=(string?)null,outcome,
        approverEmployeeId=extra is null?null:"EMP-1",approverPin=extra is null?null:"123456"};

    private static readonly string[] FreeBillSwitches=["Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:SessionEstimatesEnabled",
        "Billing:SessionRequestsEnabled","Billing:SessionCheckoutEnabled","Billing:SettlementEnabled","Billing:SessionSettlementEnabled"];

    /// <summary>The body never names the approver; only a checked PIN does, and nothing is saved before that check.</summary>
    [Theory]
    [InlineData("owner","none",200,null)]
    [InlineData("cashier","good",200,null)]
    [InlineData("cashier","wrong",403,"approval_invalid")]
    [InlineData("cashier","needed",403,"approval_required")]
    [InlineData("owner","bad-reason",400,"invalid_complimentary")]
    [InlineData("waiter","none",403,null)]
    [InlineData("owner","off",503,null)]
    public async Task AFreeBillPassesOnlyAVerifiedApprover(string role,string scenario,int expected,string? code)
    {
        var approver=Guid.NewGuid();var visit=Guid.NewGuid();var bill=Guid.NewGuid();
        var pins=new FixedApprover(scenario=="wrong"?null:approver);
        var asked=new List<ComplimentaryRequest>();
        var repository=Stub<IComplimentaryBills>((_,args)=>{
            Assert.Equal((new BillingScope(Tenant,Outlet,Actor),visit),((BillingScope)args![0]!,(Guid)args[1]!));
            asked.Add((ComplimentaryRequest)args[2]!);
            return Task.FromResult<BillingResult<ComplimentaryBill>>(scenario=="needed"?new(BillingOutcome.Forbidden,null,"approval_required")
                :new(BillingOutcome.Success,new(null!,null!)));
        });
        using var root=new Factory(role,ordersEnabled:true,kotEnabled:true,approvals:pins,assignedOutlets:()=>[Outlet]);
        using var factory=root.WithWebHostBuilder(builder=>{
            foreach(var key in FreeBillSwitches)builder.UseSetting(key,scenario=="off"?"false":"true");
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(FreeBillSwitches.ToDictionary(k=>k,_=>(string?)(scenario=="off"?"false":"true"))));
            builder.ConfigureTestServices(services=>{services.RemoveAll<IComplimentaryBills>();services.AddSingleton(repository);});
        });
        using var client=ScopedClient(factory);
        var pin=scenario is "good" or "wrong";
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/billing/sessions/{visit}/complimentary",new{operationId=Guid.NewGuid(),
            reasonCode=scenario=="bad-reason"?"because":"long_wait",billId=bill,approvedBy=Guid.NewGuid(),
            approverEmployeeId=pin?"EMP-1":null,approverPin=pin?"123456":null});
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        if(code is not null)Assert.Equal(code,(await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        if(scenario is "wrong" or "bad-reason" or "off"||role=="waiter")Assert.Empty(asked);
        else Assert.Equal((bill,scenario=="good"?approver:(Guid?)null),(asked.Single().BillId!.Value,asked.Single().ApprovedBy));
        Assert.Equal(pin?1:0,pins.Tried.Count);
    }

    [Theory]
    [InlineData("cashier","good",200,null)]
    [InlineData("cashier","needed",403,"approval_required")]
    [InlineData("cashier","wrong",403,"approval_invalid")]
    [InlineData("cashier","bad-reason",400,"invalid_return")]
    [InlineData("waiter","none",403,null)]
    public async Task ASalesReturnPassesOnlyAVerifiedApprover(string role,string scenario,int expected,string? code)
    {
        var approver=Guid.NewGuid();var bill=Guid.NewGuid();var line=Guid.NewGuid();
        var pins=new FixedApprover(scenario=="wrong"?null:approver);
        var asked=new List<SalesReturnRequest>();
        var repository=Stub<ISalesReturns>((_,args)=>{
            Assert.Equal((new BillingScope(Tenant,Outlet,Actor),bill),((BillingScope)args![0]!,(Guid)args[1]!));
            asked.Add((SalesReturnRequest)args[2]!);
            return Task.FromResult<BillingResult<SalesReturn>>(scenario=="needed"?new(BillingOutcome.Forbidden,null,"approval_required")
                :new(BillingOutcome.Success,new(Guid.NewGuid(),"CN/INV/000001",DateTimeOffset.UtcNow,"quality",null,"cash",6000,300,0,6300,[])));
        });
        using var root=new Factory(role,ordersEnabled:true,kotEnabled:true,approvals:pins,assignedOutlets:()=>[Outlet]);
        using var factory=root.WithWebHostBuilder(builder=>builder.ConfigureTestServices(services=>{services.RemoveAll<ISalesReturns>();services.AddSingleton(repository);}));
        using var client=ScopedClient(factory);
        var pin=scenario is "good" or "wrong";
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/billing/bills/{bill}/returns",new{operationId=Guid.NewGuid(),
            lines=new[]{new{billLineId=line,quantity=1}},reasonCode=scenario=="bad-reason"?"because":"quality",refundMethod="cash",expectedTotalMinor=6300,
            approvedBy=Guid.NewGuid(),approverEmployeeId=pin?"EMP-1":null,approverPin=pin?"123456":null});
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        if(code is not null)Assert.Equal(code,(await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        if(scenario is "wrong" or "bad-reason"||role=="waiter")Assert.Empty(asked);
        else Assert.Equal((new SalesReturnPick(line,1),scenario=="good"?approver:(Guid?)null),(asked.Single().Lines.Single(),asked.Single().ApprovedBy));
        Assert.Equal(pin?1:0,pins.Tried.Count);
    }

    [Fact]
    public async Task ReprintPassesTheTicketAndOperationToTheRepository()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory("owner",ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        var ticket=Guid.NewGuid();var operation=Guid.NewGuid();
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/kot-tickets/{ticket}/reprint",new{operationId=operation});
        Assert.Equal(HttpStatusCode.OK,response.StatusCode);
        Assert.Equal((ticket,operation),tickets.Reprints.Single());
    }

    [Theory]
    [InlineData("viewer",true,403)]
    [InlineData("owner",false,503)]
    public async Task ReprintIsRefusedBeforeTheRepository(string role,bool kotEnabled,int expected)
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory(role,ordersEnabled:true,kotEnabled:kotEnabled,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/kot-tickets/{Guid.NewGuid()}/reprint",new{operationId=Guid.NewGuid()});
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        Assert.Empty(tickets.Reprints);
    }

    [Fact]
    public async Task FirstKotOnATablePassesTheTableAndRoundToTheRepository()
    {
        var tickets=new RecordingTickets(r=>new SendRoundResult(201,EmptyTicket(Table)));
        using var factory=new Factory("owner",ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        var tableId=Guid.NewGuid();var round=Guid.NewGuid();
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/tables/{tableId}/rounds",SendBody(round,true));
        Assert.Equal(HttpStatusCode.Created,response.StatusCode);
        var sent=Assert.Single(tickets.TableSends);
        Assert.Equal((tableId,round),(sent.Table,sent.Request.RoundId));
        Assert.Empty(tickets.Sends);
    }

    [Theory]
    [InlineData("viewer",true,403)]
    [InlineData("owner",false,503)]
    public async Task FirstKotOnATableIsRefusedBeforeTheRepository(string role,bool kotEnabled,int expected)
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory(role,ordersEnabled:true,kotEnabled:kotEnabled,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/tables/{Guid.NewGuid()}/rounds",SendBody(Guid.NewGuid(),false));
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        Assert.Empty(tickets.TableSends);
    }

    [Fact]
    public async Task ChangingGuestsPassesTheCountToTheRepository()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory("owner",ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PutAsJsonAsync(TicketRoute(Table)+"/guests",new{guests=3});
        Assert.Equal(HttpStatusCode.OK,response.StatusCode);
        Assert.Equal((Table,3),tickets.GuestChanges.Single());
    }

    [Fact]
    public async Task SendingAnOlderRoundPassesTheTableRoundAndPrintToTheRepository()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory("owner",ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        var round=Guid.NewGuid();
        using var response=await client.PostAsJsonAsync(TicketRoute(Table)+$"/rounds/{round}/send",new{print=true});
        Assert.Equal(HttpStatusCode.Created,response.StatusCode);
        Assert.Equal((Table,round,true),tickets.DraftSends.Single());
    }

    [Theory]
    [InlineData("viewer",true,403)]
    [InlineData("owner",false,503)]
    public async Task SendingAnOlderRoundIsRefusedBeforeTheRepository(string role,bool kotEnabled,int expected)
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory(role,ordersEnabled:true,kotEnabled:kotEnabled,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync(TicketRoute(Table)+$"/rounds/{Guid.NewGuid()}/send",new{print=false});
        Assert.Equal((HttpStatusCode)expected,response.StatusCode);
        Assert.Empty(tickets.DraftSends);
    }

    [Fact]
    public async Task CancelItemPassesTheVerifiedApproverNotTheBodyToTheRepository()
    {
        var approver=Guid.NewGuid();
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"),_=>new CancelItemResult(201,EmptyTicket(Table)));
        var pins=new FixedApprover(approver);
        using var factory=new Factory("owner",ordersEnabled:true,tickets:tickets,approvals:pins);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/order-items/{Guid.NewGuid()}/cancel",CancelBody("charge",new object()));
        Assert.Equal(HttpStatusCode.OK,response.StatusCode);
        Assert.Equal(approver,tickets.Cancels.Single().Request.ApprovedBy);
        Assert.Equal("charge",tickets.Cancels.Single().Request.Outcome);
        Assert.Equal(("EMP-1","123456"),pins.Tried.Single());
    }

    [Fact]
    public async Task CancelItemWithAWrongPinNeverReachesTheRepository()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory("owner",ordersEnabled:true,tickets:tickets,approvals:new FixedApprover(null));
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/order-items/{Guid.NewGuid()}/cancel",CancelBody("charge",new object()));
        Assert.Equal(HttpStatusCode.Forbidden,response.StatusCode);
        Assert.Contains("approval_invalid",await response.Content.ReadAsStringAsync());
        Assert.Empty(tickets.Cancels);
    }

    [Fact]
    public async Task CancelItemWithoutAnApproverLeavesTheApprovedByEmpty()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"),_=>new CancelItemResult(403,Error:"A manager must approve.",Code:"approval_required"));
        using var factory=new Factory("owner",ordersEnabled:true,tickets:tickets,approvals:new FixedApprover(Guid.NewGuid()));
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/order-items/{Guid.NewGuid()}/cancel",CancelBody());
        Assert.Equal(HttpStatusCode.Forbidden,response.StatusCode);
        Assert.Contains("approval_required",await response.Content.ReadAsStringAsync());
        Assert.Null(tickets.Cancels.Single().Request.ApprovedBy);
    }

    [Theory]
    [InlineData(false)]
    public async Task CancelItemIsRefusedWhenOrdersAreOff(bool ordersEnabled)
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("no send"));
        using var factory=new Factory("owner",ordersEnabled:ordersEnabled,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync($"/api/tenants/current/dining/order-items/{Guid.NewGuid()}/cancel",CancelBody());
        Assert.Equal(HttpStatusCode.ServiceUnavailable,response.StatusCode);
        Assert.Empty(tickets.Cancels);
    }

    [Fact]
    public async Task SendRoundRequiresSignIn()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("Unexpected repository call"));
        using var factory=new Factory(ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        client.DefaultRequestHeaders.Authorization=null;
        using var send=await client.PostAsJsonAsync(TicketRoute(Table)+"/rounds",SendBody(Guid.NewGuid(),false));
        using var read=await client.GetAsync(TicketRoute(Table)+"/ticket");
        Assert.Equal(HttpStatusCode.Unauthorized,send.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,read.StatusCode);
    }

    [Fact]
    public async Task SendRoundPassesScopeAndBodyAndDistinguishesNewFromRetry()
    {
        var round=Guid.NewGuid();
        var tickets=new RecordingTickets(request=>request.RoundId==round&&tickets_replay?new SendRoundResult(200,EmptyTicket(Table),Replayed:true):new SendRoundResult(201,EmptyTicket(Table)));
        using var factory=new Factory(ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        tickets_replay=false;
        using var created=await client.PostAsJsonAsync(TicketRoute(Table)+"/rounds",SendBody(round,true));
        Assert.Equal(HttpStatusCode.Created,created.StatusCode);
        Assert.False(JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("replayed").GetBoolean());
        var sent=Assert.Single(tickets.Sends);
        Assert.Equal((Tenant,Outlet,Actor,Table),(sent.Tenant,sent.Outlet,sent.Actor,sent.Session));
        Assert.Equal(round,sent.Request.RoundId);Assert.True(sent.Request.Print);Assert.Equal(120.5m,sent.Request.ExpectedSubtotal);
        var line=Assert.Single(sent.Request.Lines);Assert.Equal(2,line.Quantity);Assert.Equal("Less spicy",line.Notes);

        tickets_replay=true;
        using var retried=await client.PostAsJsonAsync(TicketRoute(Table)+"/rounds",SendBody(round,true));
        Assert.Equal(HttpStatusCode.OK,retried.StatusCode);
        Assert.True(JsonDocument.Parse(await retried.Content.ReadAsStringAsync()).RootElement.GetProperty("replayed").GetBoolean());
    }
    private bool tickets_replay;

    [Theory]
    [InlineData(409,"price_changed")]
    [InlineData(409,"bill_issued")]
    [InlineData(409,"item_unavailable")]
    [InlineData(400,"invalid_round")]
    public async Task SendRoundRefusalsCarryACodeTheScreenCanUse(int status,string code)
    {
        var tickets=new RecordingTickets(_=>new SendRoundResult(status,Error:"Refused.",Code:code));
        using var factory=new Factory(ordersEnabled:true,kotEnabled:true,tickets:tickets);
        using var client=ScopedClient(factory);
        using var response=await client.PostAsJsonAsync(TicketRoute(Table)+"/rounds",SendBody(Guid.NewGuid(),false));
        Assert.Equal((HttpStatusCode)status,response.StatusCode);
        var body=JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal(code,body.GetProperty("code").GetString());
        Assert.Equal("Refused.",body.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task TicketIsReadWithOrdersReadOnlyAndNeedsOrdersEnabled()
    {
        var tickets=new RecordingTickets(_=>throw new InvalidOperationException("Unexpected send"));
        using(var factory=new Factory(ordersEnabled:true,tickets:tickets))
        {
            using var client=ScopedClient(factory);
            using var response=await client.GetAsync(TicketRoute(Table)+"/ticket");
            Assert.Equal(HttpStatusCode.OK,response.StatusCode);
            Assert.Equal(Table,JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("sessionId").GetGuid());
            Assert.Equal(1,tickets.Reads);
        }
        using var off=new Factory(ordersEnabled:false,tickets:tickets);
        using var offClient=ScopedClient(off);
        using var disabled=await offClient.GetAsync(TicketRoute(Table)+"/ticket");
        Assert.Equal(HttpStatusCode.ServiceUnavailable,disabled.StatusCode);
        Assert.Equal(1,tickets.Reads);
    }

    [Fact]
    public async Task ActiveBills_Returns_Takeaway_Type_And_Kitchen_Progress()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("ActiveBillsAsync", method.Name);
            return Task.FromResult(new OrderDataResult(200, new ActiveBillPage(
            [
                new(Session, Session, Order, "A1B2C3D4E5F6", null, "Takeaway P001", null, "takeaway", "in-kitchen", 250m, "estimate",
                    DateTimeOffset.Parse("2026-12-19T10:00:00Z"), false, 1, 2, "P001")
            ], null)));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/active-bills");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var row = json.RootElement.GetProperty("rows")[0];
        Assert.Equal("takeaway", row.GetProperty("type").GetString());
        Assert.Equal("P001", row.GetProperty("pickupToken").GetString());
        Assert.Equal(1, row.GetProperty("readyCount").GetInt32());
        Assert.Equal(2, row.GetProperty("sentCount").GetInt32());
    }

    [Fact]
    public async Task OpenBillByPhone_Returns_The_Matching_Open_Visit()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("OpenBillByPhoneAsync", method.Name);
            Assert.Equal("+919999999999", (string)args![3]!);
            return Task.FromResult(new OrderDataResult(200, new
            {
                match = new OpenBillMatch(Session, Order, "A1B2C3D4E5F6", "dine-in", "T07", "Kavya")
            }));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/active-bills/open-by-phone?phone=%2B919999999999");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(Session, json.RootElement.GetProperty("match").GetProperty("sessionId").GetGuid());
    }

    [Fact]
    public async Task OpenTakeaway_Returns_A_Pickup_Token()
    {
        var operation = Guid.Parse("50000000-0000-0000-0000-000000000021");
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("OpenTakeawayAsync", method.Name);
            var request = (PosTakeawayOpenRequest)args![3]!;
            Assert.Equal(operation, request.OperationId);
            return Task.FromResult(new OrderDataResult(200, new TakeawayOpenReceipt(operation, Session, "P001")));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route + "/takeaway", new { operationId = operation, customer = (object?)null });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("P001", json.RootElement.GetProperty("pickupToken").GetString());
        Assert.Equal(Session, json.RootElement.GetProperty("sessionId").GetGuid());
    }

    [Fact]
    public async Task OpenTakeaway_Rejects_A_Missing_Operation()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("OpenTakeawayAsync", method.Name);
            return Task.FromResult(new OrderDataResult(400, Error: "A valid operation ID is required."));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route + "/takeaway", new { operationId = Guid.Empty });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task OpenTakeaway_Reports_Unavailable_Schema()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("OpenTakeawayAsync", method.Name);
            return Task.FromResult(new OrderDataResult(503, Error: "Order schema unavailable."));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route + "/takeaway", new { operationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("Order schema unavailable.", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Create_DineIn_Order_Succeeds_On_A_Seated_Visit()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("CreateAsync", method.Name);
            Assert.Equal(Session, (Guid)args![3]!);
            Assert.Equal(Order, (Guid)args[4]!);
            return Task.FromResult(new OrderResult(201, new OrderHeader(Order, Session, "draft", "INR", 0)));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route, new { sessionId = Session, orderId = Order });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    [Fact]
    public async Task Visit_Rejects_DineIn_Without_A_Table()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("VisitContextAsync", method.Name);
            return Task.FromResult(new OrderDataResult(409, Error: "This visit is no longer active in the selected outlet."));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync($"{Route}/session/{Session}/visit");
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    [Fact]
    public async Task Visit_Returns_Takeaway_Context_Without_A_Table()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("VisitContextAsync", method.Name);
            Assert.Equal(Session, (Guid)args![3]!);
            return Task.FromResult(new OrderDataResult(200, new VisitContext(Session, "takeaway", "P001", 1, [])));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync($"{Route}/session/{Session}/visit");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("takeaway", json.RootElement.GetProperty("kind").GetString());
        Assert.Equal("P001", json.RootElement.GetProperty("pickupToken").GetString());
        Assert.Equal(0, json.RootElement.GetProperty("tables").GetArrayLength());
    }

    [Fact]
    public async Task Coupon_Requires_Checkout_Permission()
    {
        var repository = Stub<IOrderRepository>((method, args) => throw new InvalidOperationException(method.Name));
        using var factory = new Factory(membershipRole: "waiter", orders: repository,
            effectiveGrants: () => ["orders:read", "tables:read", "menu:read"]);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/coupons/SAVE10");
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task MergeTakeaway_Requires_Table_Manage_Permission()
    {
        var repository = Stub<IOrderRepository>((method, args) => throw new InvalidOperationException(method.Name));
        using var factory = new Factory(membershipRole: "waiter", orders: repository,
            effectiveGrants: () => ["orders:read", "orders:update", "tables:read"]);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync(Route + "/takeaway/merge", new { sourceSessionId = Session, targetSessionId = Order });
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task Coupon_Returns_The_Outlet_Offer()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("ResolveCouponAsync", method.Name);
            Assert.Equal("SAVE10", (string)args![3]!);
            return Task.FromResult(new OrderDataResult(200, new CouponOffer("SAVE10", "percentage", 1000, 0)));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/coupons/SAVE10");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("SAVE10", json.RootElement.GetProperty("code").GetString());
        Assert.Equal(1000, json.RootElement.GetProperty("value").GetInt64());
    }

    [Fact]
    public async Task Coupon_Reports_An_Inactive_Code()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("ResolveCouponAsync", method.Name);
            return Task.FromResult(new OrderDataResult(409, Error: "This coupon is no longer active.", ConflictCode: "coupon_inactive"));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/coupons/SAVE10");
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("coupon_inactive", json.RootElement.GetProperty("code").GetString());
        Assert.Equal("This coupon is no longer active.", json.RootElement.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task Coupon_Management_Requires_Owner_Permission()
    {
        var coupons = Stub<IOutletCouponRepository>((method, args) => throw new InvalidOperationException(method.Name));
        using var factory = new Factory(membershipRole: "cashier", coupons: coupons,
            assignedOutlets: () => [Outlet],
            effectiveGrants: () => ["billing:read", "billing:checkout", "payments:collect"]);
        using var client = ScopedClient(factory);
        using var list = await client.GetAsync("/api/tenants/current/billing/coupons");
        Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);
        using var create = await client.PostAsJsonAsync("/api/tenants/current/billing/coupons",
            new { code = "SAVE10", kind = "percentage", value = 1000, minSubtotalMinor = 0 });
        Assert.Equal(HttpStatusCode.Forbidden, create.StatusCode);
    }

    [Fact]
    public async Task Owner_Can_List_Create_And_Disable_Outlet_Coupons()
    {
        var id = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
        var saved = new OutletCoupon(id, "SAVE10", "percentage", 1000, 0, true, DateTimeOffset.Parse("2026-12-24T00:00:00Z"));
        var coupons = Stub<IOutletCouponRepository>((method, args) =>
        {
            if (method.Name == "ListAsync")
                return Task.FromResult(new OutletCouponList(true, [saved]));
            if (method.Name == "CreateAsync")
            {
                var request = Assert.IsType<CreateOutletCoupon>(args![2]);
                Assert.Equal("SAVE10", request.Code);
                return Task.FromResult(new CouponWriteResult(CouponWriteOutcome.Saved, saved));
            }
            if (method.Name == "DisableAsync")
            {
                Assert.Equal(id, (Guid)args![2]!);
                return Task.FromResult(new CouponWriteResult(CouponWriteOutcome.Saved, saved with { Active = false }));
            }
            throw new InvalidOperationException(method.Name);
        });
        using var factory = new Factory(coupons: coupons);
        using var client = ScopedClient(factory);
        using var list = await client.GetAsync("/api/tenants/current/billing/coupons");
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        using var listed = JsonDocument.Parse(await list.Content.ReadAsStringAsync());
        Assert.Equal("SAVE10", listed.RootElement.GetProperty("coupons")[0].GetProperty("code").GetString());
        using var create = await client.PostAsJsonAsync("/api/tenants/current/billing/coupons",
            new { code = "SAVE10", kind = "percentage", value = 1000, minSubtotalMinor = 0 });
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        using var disable = await client.PostAsJsonAsync($"/api/tenants/current/billing/coupons/{id}/disable", new { });
        Assert.Equal(HttpStatusCode.OK, disable.StatusCode);
        using var disabled = JsonDocument.Parse(await disable.Content.ReadAsStringAsync());
        Assert.False(disabled.RootElement.GetProperty("active").GetBoolean());
    }

    [Fact]
    public async Task ActiveBills_Returns_Scoped_Open_Checks()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("ActiveBillsAsync", method.Name);
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            Assert.Equal("T07", (string?)args[3]);
            Assert.False((bool)args[4]!);
            Assert.Null(args[5]);
            Assert.Equal(30, (int)args[6]!);
            return Task.FromResult(new OrderDataResult(200, new ActiveBillPage(
            [
                new(Session, Session, Order, "A1B2C3D4E5F6", null, "T07", "Kavya", "dine-in", "in-kitchen", 1220m, "estimate",
                    DateTimeOffset.Parse("2026-12-19T10:00:00Z"), true)
            ], null)));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/active-bills?query=T07&paymentDue=false");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("T07", json.RootElement.GetProperty("rows")[0].GetProperty("tables").GetString());
        Assert.Equal("in-kitchen", json.RootElement.GetProperty("rows")[0].GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, json.RootElement.GetProperty("nextCursor").ValueKind);
    }

    [Fact]
    public async Task ActiveBills_Rejects_Invalid_Search()
    {
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("ActiveBillsAsync", method.Name);
            return Task.FromResult(new OrderDataResult(400, Error: "Invalid active bills search or limit."));
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/active-bills?query=" + new string('x', 101));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Invalid active bills search or limit.", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task ActiveBills_Stay_Unavailable_When_Orders_Are_Disabled()
    {
        var calls = 0;
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            throw new InvalidOperationException(method.Name);
        });
        using var factory = new Factory(orders: repository, ordersEnabled: false);
        using var client = ScopedClient(factory);
        using var response = await client.GetAsync(Route + "/active-bills");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("Orders are not enabled.", await response.Content.ReadAsStringAsync());
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task FirstItem_Is_Unavailable_Until_Atomic_Entry_Is_Enabled()
    {
        var calls = 0;
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            throw new InvalidOperationException(method.Name);
        });
        using var factory = new Factory(orders: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{Route}/session/{Session}/first-item", new
        {
            operationId = Guid.NewGuid(), itemId = Item, menuItemId = MenuItem, quantity = 1,
            notes = (string?)null, variantId = (Guid?)null, modifierOptionIds = Array.Empty<Guid>(), expectedLineTotal = 100m
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("Atomic item entry is unavailable.", await response.Content.ReadAsStringAsync());
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task FirstItem_Creates_The_Draft_And_Line_Together()
    {
        var operation = Guid.Parse("50000000-0000-0000-0000-000000000010");
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("AddFirstItemAsync", method.Name);
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            Assert.Equal(Session, (Guid)args[3]!);
            var request = (FirstOrderItem)args[4]!;
            Assert.Equal(operation, request.OperationId);
            Assert.Equal(Item, request.ItemId);
            Assert.Equal(2, request.Quantity);
            return Task.FromResult(new OrderDataResult(200, new FirstOrderItemReceipt(Order, Item, 1)));
        });
        using var factory = new Factory(orders: repository, atomicFirstItem: true);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{Route}/session/{Session}/first-item", new
        {
            operationId = operation, itemId = Item, menuItemId = MenuItem, quantity = 2,
            notes = "No onion", variantId = (Guid?)null, modifierOptionIds = Array.Empty<Guid>(), expectedLineTotal = 200m
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(Order, json.RootElement.GetProperty("orderId").GetGuid());
        Assert.Equal(Item, json.RootElement.GetProperty("itemId").GetGuid());
        Assert.Equal(1, json.RootElement.GetProperty("version").GetInt64());
    }

    [Fact]
    public async Task KitchenSend_Is_Unavailable_Until_Unified_Dispatch_Is_Enabled()
    {
        var calls = 0;
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            calls++;
            throw new InvalidOperationException(method.Name);
        });
        using var factory = new Factory(orders: repository, kotEnabled: true);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{Route}/{Order}/send-to-kitchen", new
        {
            operationId = Guid.NewGuid(), version = 1, expectedSubtotal = 100m, customerAcknowledged = false
        });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("Unified kitchen dispatch is unavailable.", await response.Content.ReadAsStringAsync());
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task KitchenSend_Confirms_And_Dispatches_The_Current_Round()
    {
        var operation = Guid.Parse("50000000-0000-0000-0000-000000000011");
        var ticket = Guid.Parse("50000000-0000-0000-0000-000000000012");
        var repository = Stub<IOrderRepository>((method, args) =>
        {
            Assert.Equal("SendRoundAsync", method.Name);
            Assert.Equal(Order, (Guid)args![3]!);
            var request = (SendOrderRound)args[4]!;
            Assert.Equal(operation, request.OperationId);
            Assert.Equal(1, request.Version);
            Assert.Equal(100m, request.ExpectedSubtotal);
            return Task.FromResult(new OrderDataResult(200, new OrderRoundReceipt(Order, 2, [ticket])));
        });
        using var factory = new Factory(orders: repository, kotEnabled: true, unifiedDispatch: true);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{Route}/{Order}/send-to-kitchen", new
        {
            operationId = operation, version = 1, expectedSubtotal = 100m, customerAcknowledged = false
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(Order, json.RootElement.GetProperty("orderId").GetGuid());
        Assert.Equal(ticket, json.RootElement.GetProperty("ticketIds")[0].GetGuid());
    }

    [Fact]
    public async Task OpenOrder_Returns_The_Committed_Visit_Receipt()
    {
        var operation = Guid.Parse("50000000-0000-0000-0000-000000000013");
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            Assert.Equal("OpenOrderSessionAsync", method.Name);
            Assert.Equal(Tenant, (Guid)args![0]!);
            Assert.Equal(Outlet, (Guid)args[1]!);
            Assert.Equal(Actor, (Guid)args[2]!);
            Assert.Equal(Table, (Guid)args[3]!);
            Assert.Equal(1L, (long)args[4]!);
            Assert.Equal(2, (int)args[5]!);
            Assert.Null(args[6]);
            Assert.Equal(operation, (Guid)args[7]!);
            return Task.FromResult(new LiveTableResult(200, Receipt: new ScopedOpeningReceipt(operation, Table, Session, 2)));
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-order",
            new { operationId = operation, version = 1, guestCount = 2, customer = (object?)null });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(operation, json.RootElement.GetProperty("operationId").GetGuid());
        Assert.Equal(Session, json.RootElement.GetProperty("sessionId").GetGuid());
        Assert.Equal(2, json.RootElement.GetProperty("version").GetInt64());
    }

    [Fact]
    public async Task OpenOrder_Rejects_Invalid_Guest_Count()
    {
        var calls = 0;
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            calls++;
            throw new InvalidOperationException(method.Name);
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-order",
            new { operationId = Guid.NewGuid(), version = 1, guestCount = 0 });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Valid table, operation ID, version and guest count are required.", await response.Content.ReadAsStringAsync());
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task OpenOrder_Returns_Conflict_When_The_Table_Changed()
    {
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            Assert.Equal("OpenOrderSessionAsync", method.Name);
            return Task.FromResult(new LiveTableResult(409, "Table changed or transition is invalid. Refresh and retry."));
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-order",
            new { operationId = Guid.NewGuid(), version = 1, guestCount = 2 });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("Table changed or transition is invalid.", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task OpenOrder_Stays_Unavailable_When_Consolidated_Seating_Is_Disabled()
    {
        var repository = Stub<ILiveDiningRepository>((method, args) =>
        {
            Assert.Equal("OpenOrderSessionAsync", method.Name);
            return Task.FromResult(new LiveTableResult(503, "Consolidated order seating is unavailable for this outlet."));
        });
        using var factory = new Factory(live: repository);
        using var client = ScopedClient(factory);
        using var response = await client.PostAsJsonAsync($"{LiveRoute}/{Table}/open-order",
            new { operationId = Guid.NewGuid(), version = 1, guestCount = 2 });
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("Consolidated order seating is unavailable for this outlet.", await response.Content.ReadAsStringAsync());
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

    private static string Token(string scenario,Guid? actorId=null)
    {
        var now = DateTime.UtcNow;
        var key = scenario == "wrong-signature" ? Secret + "-different" : Secret;
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: scenario == "wrong-issuer" ? "https://other.invalid/auth/v1" : Issuer,
            audience: scenario == "wrong-audience" ? "other" : "authenticated",
            claims: new[] { new Claim("sub", (actorId??Guid.Parse("20000000-0000-0000-0000-000000000001")).ToString()), new Claim("role", "authenticated") },
            notBefore: now.AddHours(-2),
            expires: scenario == "expired" ? now.AddMinutes(-10) : now.AddMinutes(10),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256)));
    }
}
