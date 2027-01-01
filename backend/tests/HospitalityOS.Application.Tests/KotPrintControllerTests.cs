using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class KotPrintControllerTests
{
    private static readonly Guid Tenant = Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid Outlet = Guid.Parse("30000000-0000-0000-0000-000000000001");
    private static readonly Guid Actor = Guid.Parse("20000000-0000-0000-0000-000000000001");
    private static readonly Guid Ticket = Guid.Parse("81000000-0000-0000-0000-000000000001");
    private static readonly Guid Job = Guid.Parse("82000000-0000-0000-0000-000000000001");
    private static readonly Guid Operation = Guid.Parse("83000000-0000-0000-0000-000000000001");

    [Theory]
    [InlineData("Production")]
    [InlineData("Staging")]
    public async Task Print_RejectsAClientRequestedFailedOutcomeOutsideDevelopmentOrTest(string environment)
    {
        var prints = new StubPrints();
        var controller = Controller(prints, environment);

        var result = await controller.Print(Ticket, new PrintInput(Operation, "failed"), CancellationToken.None);

        var problem = Assert.IsType<ObjectResult>(result);
        Assert.Equal(StatusCodes.Status400BadRequest, problem.StatusCode);
        Assert.Null(prints.LastPrintOutcome);
        Assert.Equal(0, prints.PrintCalls);
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Testing")]
    public async Task Print_AllowsAClientRequestedFailedOutcomeInDevelopmentOrTest(string environment)
    {
        var prints = new StubPrints();
        var controller = Controller(prints, environment);

        var result = await controller.Print(Ticket, new PrintInput(Operation, "failed"), CancellationToken.None);

        var created = Assert.IsType<ObjectResult>(result);
        Assert.Equal(StatusCodes.Status201Created, created.StatusCode);
        Assert.Equal("failed", prints.LastPrintOutcome);
    }

    [Fact]
    public async Task Print_StillRecordsAPrintedReprintInProduction()
    {
        var prints = new StubPrints();
        var controller = Controller(prints, "Production");

        var result = await controller.Print(Ticket, new PrintInput(Operation, "printed"), CancellationToken.None);

        var created = Assert.IsType<ObjectResult>(result);
        Assert.Equal(StatusCodes.Status201Created, created.StatusCode);
        Assert.Equal("printed", prints.LastPrintOutcome);
    }

    [Fact]
    public async Task Retry_StillAcceptsAPrintStationFailedOutcomeInProduction()
    {
        var prints = new StubPrints();
        var controller = Controller(prints, "Production");

        var result = await controller.Retry(Job, new PrintRetryInput("failed"), CancellationToken.None);

        var ok = Assert.IsType<ObjectResult>(result);
        Assert.Equal(StatusCodes.Status200OK, ok.StatusCode);
        Assert.Equal("failed", prints.LastRetryOutcome);
    }

    [Fact]
    public async Task Retry_StillRecordsASuccessfulRetryOfAFailedJob()
    {
        var prints = new StubPrints();
        var controller = Controller(prints, "Production");

        var result = await controller.Retry(Job, new PrintRetryInput("printed"), CancellationToken.None);

        var ok = Assert.IsType<ObjectResult>(result);
        Assert.Equal(StatusCodes.Status200OK, ok.StatusCode);
        Assert.Equal("printed", prints.LastRetryOutcome);
    }

    private static KotPrintController Controller(StubPrints prints, string environment) =>
        new(prints, new FakeTenant(), new FakeOutlet(), new FakeUser(), new StubEnvironment(environment))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

    private sealed class StubPrints : IKotPrintRepository
    {
        public int PrintCalls { get; private set; }
        public string? LastPrintOutcome { get; private set; }
        public string? LastRetryOutcome { get; private set; }

        public Task<PrintQueueResult> QueueAsync(Guid tenant, Guid outlet, Guid actor, int limit, CancellationToken ct) =>
            Task.FromResult(new PrintQueueResult(200, []));

        public Task<PrintJobResult> PrintAsync(Guid tenant, Guid outlet, Guid actor, Guid ticketId, Guid operationId, string outcome, CancellationToken ct)
        {
            PrintCalls++;
            LastPrintOutcome = outcome;
            return Task.FromResult(new PrintJobResult(201, new PrintJobRecord(Job, ticketId, outcome, 1, operationId)));
        }

        public Task<PrintJobResult> RetryAsync(Guid tenant, Guid outlet, Guid actor, Guid jobId, string outcome, CancellationToken ct)
        {
            LastRetryOutcome = outcome;
            return Task.FromResult(new PrintJobResult(200, new PrintJobRecord(jobId, Ticket, outcome, 2, Operation)));
        }
    }

    private sealed class FakeTenant : ITenantContext
    {
        public Guid? TenantId => Tenant;
        public string? TenantName => "Fixture";
        public string? TenantSlug => "fixture";
        public string? MembershipRole => AppRoles.Owner;
        public IReadOnlyCollection<string> EffectivePermissions => HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(AppRoles.Owner);
        public bool HasTenant => true;
        public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole) { }
    }

    private sealed class FakeOutlet : IOutletContext
    {
        public Guid? OutletId => Outlet;
        public void SetOutlet(Guid outletId) { }
    }

    private sealed class FakeUser : ICurrentUserService
    {
        public Guid? UserId => Actor;
        public string? Email => "chef@test.local";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }

    private sealed class StubEnvironment(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "HospitalityOS.Api";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
