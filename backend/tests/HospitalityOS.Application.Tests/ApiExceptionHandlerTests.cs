using System.Net;
using System.Text;
using System.Text.Json;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Middleware;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Authentication;
using HospitalityOS.Infrastructure.Options;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class ApiExceptionHandlerTests
{
    [Theory]
    [InlineData(PostgresErrorCodes.UndefinedTable, 503, "schema_unavailable")]
    [InlineData(PostgresErrorCodes.UndefinedColumn, 503, "schema_unavailable")]
    [InlineData(PostgresErrorCodes.InvalidSchemaName, 503, "schema_unavailable")]
    [InlineData(PostgresErrorCodes.UniqueViolation, 409, "duplicate_record")]
    [InlineData(PostgresErrorCodes.ForeignKeyViolation, 400, "reference_constraint")]
    [InlineData(PostgresErrorCodes.NotNullViolation, 400, "missing_required_value")]
    [InlineData(PostgresErrorCodes.CheckViolation, 400, "invalid_value")]
    [InlineData(PostgresErrorCodes.SerializationFailure, 409, "concurrent_conflict")]
    [InlineData("55000", 409, "immutable_record")]
    public void MapsPostgresExceptionsCleanly(string sqlState, int expectedStatus, string expectedCode)
    {
        var pg = new PostgresException("pg error", "ERROR", "ERROR", sqlState);
        var mapped = ApiExceptionHandler.MapException(pg);
        Assert.Equal(expectedStatus, mapped.Status);
        Assert.Equal(expectedCode, mapped.ErrorCode);
        Assert.DoesNotContain("pg error", mapped.Detail);
    }

    [Fact]
    public void MapsDomainAndUnexpectedExceptionsWithoutLeakingInternals()
    {
        var npg = ApiExceptionHandler.MapException(new NpgsqlException("tcp error"));
        Assert.Equal(503, npg.Status);
        Assert.Equal("database_unavailable", npg.ErrorCode);

        var supabase = ApiExceptionHandler.MapException(new SupabaseAdminException(409, "An account with this email address already exists."));
        Assert.Equal(409, supabase.Status);
        Assert.Equal("auth_provisioning_error", supabase.ErrorCode);

        var unknown = ApiExceptionHandler.MapException(new InvalidOperationException("secret connection password"));
        Assert.Equal(500, unknown.Status);
        Assert.Equal("Something went wrong on our end. Please try again.", unknown.Detail);
        Assert.DoesNotContain("secret", unknown.Detail);

        var arg = ApiExceptionHandler.MapException(new ArgumentOutOfRangeException("internalParamName", "raw range failure"));
        Assert.Equal(400, arg.Status);
        Assert.Equal("invalid_request", arg.ErrorCode);
        Assert.DoesNotContain("internalParamName", arg.Detail);

        var invite = ApiExceptionHandler.MapException(new EmployeeInvitationException(409, "An invitation is already active."));
        Assert.Equal(409, invite.Status);
        Assert.Equal("invitation_error", invite.ErrorCode);
        Assert.Equal("An invitation is already active.", invite.Detail);

        var supply = ApiExceptionHandler.MapException(new SupplyConflict("Purchase order has already been received."));
        Assert.Equal(409, supply.Status);
        Assert.Equal("supply_conflict", supply.ErrorCode);
        Assert.Equal("Purchase order has already been received.", supply.Detail);

        var catalog = ApiExceptionHandler.MapException(new CatalogIdentityException());
        Assert.Equal(409, catalog.Status);
        Assert.Equal("catalog_identity_conflict", catalog.ErrorCode);

        var openPrice = ApiExceptionHandler.MapException(new OpenPriceUnavailableException());
        Assert.Equal(503, openPrice.Status);
        Assert.Equal("open_price_unavailable", openPrice.ErrorCode);

        var orderPrices = ApiExceptionHandler.MapException(new MenuOrderPricesUnavailableException());
        Assert.Equal(503, orderPrices.Status);
        Assert.Equal("menu_order_prices_unavailable", orderPrices.ErrorCode);
    }

    [Fact]
    public async Task TryHandleAsync_WritesProblemDetailsWithErrorCodeAndTraceId()
    {
        ProblemDetails? captured = null;
        var problemService = new CapturingProblemDetailsService(ctx => captured = ctx.ProblemDetails);
        var handler = new ApiExceptionHandler(problemService, NullLogger<ApiExceptionHandler>.Instance);

        var ctx = new DefaultHttpContext();
        ctx.Request.Method = "POST";
        ctx.Request.Path = "/api/tenants/current/menu/items";

        var handled = await handler.TryHandleAsync(
            ctx,
            new PostgresException("missing table", "ERROR", "ERROR", PostgresErrorCodes.UndefinedTable),
            CancellationToken.None);

        Assert.True(handled);
        Assert.Equal(503, ctx.Response.StatusCode);
        Assert.NotNull(captured);
        Assert.Equal("schema_unavailable", captured!.Extensions["errorCode"]);
        Assert.True(captured.Extensions.ContainsKey("traceId"));
    }

    [Fact]
    public async Task SupabaseAuthAdminClient_MapsDuplicateEmailAndInvalidConfigCleanly()
    {
        var missingKeyClient = new SupabaseAuthAdminClient(
            new HttpClient(new StubHandler(HttpStatusCode.OK, "{}")),
            Options.Create(new SupabaseOptions { Url = "https://example.supabase.co", ServiceRoleKey = "" }));

        var missingEx = await Assert.ThrowsAsync<SupabaseAdminException>(() =>
            missingKeyClient.CreateConfirmedUserAsync("a@b.com", "secret123"));
        Assert.Equal(503, missingEx.StatusCode);

        var dupClient = new SupabaseAuthAdminClient(
            new HttpClient(new StubHandler(HttpStatusCode.UnprocessableEntity, "{\"msg\":\"A user with this email address has already been registered\"}")),
            Options.Create(new SupabaseOptions { Url = "https://example.supabase.co", ServiceRoleKey = "key" }));

        var dupEx = await Assert.ThrowsAsync<SupabaseAdminException>(() =>
            dupClient.CreateConfirmedUserAsync("a@b.com", "secret123"));
        Assert.Equal(409, dupEx.StatusCode);
        Assert.Equal("An account with this email address already exists.", dupEx.Message);
    }

    [Fact]
    public async Task CheckoutBillingController_ReturnsReadableHumanMessages()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Orders:Enabled"] = "true",
                ["Kot:Enabled"] = "true",
                ["Billing:Enabled"] = "true",
                ["Billing:IssuanceEnabled"] = "true"
            })
            .Build();

        var repo = new StubBillingRepo(BillingOutcome.Conflict, "bill_or_kitchen_not_eligible");
        var controller = new CheckoutBillingController(
            repo,
            new StubTenantContext(Guid.NewGuid(), AppRoles.Owner),
            new StubOutletContext(Guid.NewGuid()),
            new StubCurrentUser(Guid.NewGuid()),
            config, notifier:null!)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var result = await controller.Preview(new CheckoutPreviewInput(Guid.NewGuid(), 1, Array.Empty<RequestedItemDiscount>(), null), CancellationToken.None);
        var obj = Assert.IsType<ObjectResult>(result);
        Assert.Equal(409, obj.StatusCode);
        var problem = Assert.IsType<ProblemDetails>(obj.Value);
        Assert.Contains("kitchen", problem.Detail!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("bill_or_kitchen_not_eligible", problem.Extensions["errorCode"]);
    }

    private sealed class CapturingProblemDetailsService(Action<ProblemDetailsContext> onWrite) : IProblemDetailsService
    {
        public ValueTask WriteAsync(ProblemDetailsContext context)
        {
            onWrite(context);
            return ValueTask.CompletedTask;
        }

        public ValueTask<bool> TryWriteAsync(ProblemDetailsContext context)
        {
            onWrite(context);
            return ValueTask.FromResult(true);
        }
    }

    private sealed class StubHandler(HttpStatusCode status, string body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
    }

    private sealed class StubBillingRepo(BillingOutcome outcome, string code) : IBillingRepository
    {
        public Task<BillingResult<HistoricalBillPage>> HistoryAsync(BillingScope scope,string? number,DateTimeOffset? from,DateTimeOffset? to,string? status,int offset,int limit,CancellationToken ct,string? customerPhone=null) =>
            Task.FromResult(new BillingResult<HistoricalBillPage>(outcome, ErrorCode: code));
        public Task<BillingResult<BillPreview>> PreviewAsync(BillingScope scope, BillPreviewRequest request, CancellationToken ct) =>
            Task.FromResult(new BillingResult<BillPreview>(outcome, ErrorCode: code));
        public Task<BillingResult<IssuedBill>> IssueAsync(BillingScope scope, BillIssueRequest request, CancellationToken ct) =>
            Task.FromResult(new BillingResult<IssuedBill>(outcome, ErrorCode: code));
        public Task<BillingResult<IssuedBill>> ByOrderAsync(BillingScope scope, Guid orderId, CancellationToken ct) =>
            Task.FromResult(new BillingResult<IssuedBill>(outcome, ErrorCode: code));
        public Task<BillingResult<IssuedBill>> DetailAsync(BillingScope scope, Guid billId, CancellationToken ct) =>
            Task.FromResult(new BillingResult<IssuedBill>(outcome, ErrorCode: code));
        public Task<BillingResult<BillAuditPage>> EventsAsync(BillingScope scope, Guid billId, int offset, int limit, CancellationToken ct) =>
            Task.FromResult(new BillingResult<BillAuditPage>(outcome, ErrorCode: code));
    }

    private sealed class StubTenantContext(Guid id, string role) : ITenantContext
    {
        public Guid? TenantId => id;
        public string? TenantName => "Desk";
        public string? TenantSlug => "desk";
        public string? MembershipRole => role;
        public bool HasTenant => true;
        public void SetTenant(Guid t, string n, string s, string r) { }
    }

    private sealed class StubOutletContext(Guid id) : IOutletContext
    {
        public Guid? OutletId => id;
        public void SetOutlet(Guid id2) { }
    }

    private sealed class StubCurrentUser(Guid id) : ICurrentUserService
    {
        public Guid? UserId => id;
        public string? Email => "owner@test.com";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }
}
