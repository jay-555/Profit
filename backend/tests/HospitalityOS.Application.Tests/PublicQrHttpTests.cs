using System.Net;
using System.Net.Http.Json;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>The public QR endpoints over real HTTP: no sign-in, limited per table, and off with the ordering switches.</summary>
public sealed class PublicQrHttpTests
{
    private const string Token = "abcdefghijklmnopqrstuv";
    private const string OtherToken = "ABCDEFGHIJKLMNOPQRSTUV";
    private static readonly string Key = new('a', 64);

    private sealed class Factory(StubOrders orders, bool ordering = true) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<IGuestOrderRepository>();
                services.AddSingleton<IGuestOrderRepository>(orders);
            });
            builder.UseEnvironment("Testing");
            builder.UseSetting("Supabase:Url", "https://fixture.invalid");
            builder.UseSetting("Supabase:Audience", "authenticated");
            builder.UseSetting("Supabase:JwtSecret", "fixture-only-signing-key-never-use-in-production-123456789");
            builder.UseSetting("Database:AutoMigrate", "false");
            builder.UseSetting("ConnectionStrings:DefaultConnection", "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1");
            builder.UseSetting("Orders:Enabled", ordering ? "true" : "false");
            builder.UseSetting("Kot:Enabled", "true");
        }
    }

    [Fact]
    public async Task Menu_OpensWithoutSignInAndIsNotCached()
    {
        await using var factory = new Factory(new());
        var reply = await Client(factory).GetAsync($"/api/public/qr/{Token}/menu");
        Assert.Equal(HttpStatusCode.OK, reply.StatusCode);
        Assert.True(reply.Headers.CacheControl!.NoStore);
        Assert.Equal("7", (await reply.Content.ReadFromJsonAsync<GuestMenu>())!.TableLabel);
    }

    [Fact]
    public async Task Menu_RefusesUnknownCodesAndSwitchedOffOrdering()
    {
        await using var factory = new Factory(new());
        Assert.Equal(HttpStatusCode.NotFound, (await Client(factory).GetAsync($"/api/public/qr/{OtherToken}/menu")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Client(factory).GetAsync("/api/public/qr/short/menu")).StatusCode);
        await using var off = new Factory(new(), ordering: false);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Client(off).GetAsync($"/api/public/qr/{Token}/menu")).StatusCode);
    }

    [Fact]
    public async Task Order_IsPassedOnWithTheTrimmedNoteAndTheGuestKey()
    {
        var orders = new StubOrders();
        await using var factory = new Factory(orders);
        var reply = await Send(Client(factory), Token, Key, quantity: 2, notes: "  Less spicy ");
        Assert.Equal(HttpStatusCode.Created, reply.StatusCode);
        var (key, order) = Assert.Single(orders.Placed);
        Assert.Equal(Key, key);
        Assert.Equal("Less spicy", Assert.Single(order.Lines).Notes);
    }

    [Fact]
    public async Task Order_IsRefusedBeforeItIsSavedWhenMalformed()
    {
        var orders = new StubOrders();
        await using var factory = new Factory(orders);
        var client = Client(factory);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(client, Token, null)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(client, Token, Key, quantity: 21)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendBody(client, Token, Key, new { requestId = Guid.NewGuid(), lines = new object?[] { null }, expectedSubtotal = 0 })).StatusCode);
        Assert.Empty(orders.Placed);
    }

    [Fact]
    public async Task Orders_NeedTheGuestKey()
    {
        await using var factory = new Factory(new());
        var client = Client(factory);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync($"/api/public/qr/{Token}/orders")).StatusCode);
        client.DefaultRequestHeaders.Add("X-Guest-Key", Key);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync($"/api/public/qr/{Token}/orders")).StatusCode);
    }

    [Fact]
    public async Task TooManyOrdersFromOneTable_DoNotBlockAnotherTable()
    {
        await using var factory = new Factory(new());
        var client = Client(factory);
        for (var i = 0; i < 10; i++) Assert.Equal(HttpStatusCode.Created, (await Send(client, Token, Key)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Send(client, Token, Key)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(client, OtherToken, Key)).StatusCode);
    }

    private static HttpClient Client(Factory factory) =>
        factory.CreateClient(new() { BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false });

    private static Task<HttpResponseMessage> Send(HttpClient client, string token, string? key, int quantity = 1, string? notes = null) =>
        SendBody(client, token, key, new { requestId = Guid.NewGuid(), lines = new[] { new { menuItemId = Guid.NewGuid(), quantity, notes } }, expectedSubtotal = 20 });

    private static Task<HttpResponseMessage> SendBody(HttpClient client, string token, string? key, object body)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/public/qr/{token}/orders") { Content = JsonContent.Create(body) };
        if (key is not null) request.Headers.Add("X-Guest-Key", key);
        return client.SendAsync(request);
    }

    private sealed class StubOrders : IGuestOrderRepository
    {
        public List<(string Key, GuestOrderSubmission Order)> Placed { get; } = [];

        public Task<GuestMenu?> MenuAsync(string token, CancellationToken ct) =>
            Task.FromResult(token == Token ? new GuestMenu("Fixture", "Main", "7", "INR", null, []) : null);

        public Task<GuestOrderResult> PlaceAsync(string token, string guestKey, GuestOrderSubmission submission, CancellationToken ct)
        {
            if (token != Token) return Task.FromResult(new GuestOrderResult(404));
            Placed.Add((guestKey, submission));
            return Task.FromResult(new GuestOrderResult(201, new(submission.RequestId, "waiting", submission.ExpectedSubtotal, DateTimeOffset.UtcNow, null, [])));
        }

        public Task<IReadOnlyList<GuestOrderView>> OrdersAsync(string token, string guestKey, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<GuestOrderView>>([]);
    }
}
