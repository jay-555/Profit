using System.Reflection;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Inventory;
using HospitalityOS.Application.Services;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class Phase2BomAndDashboardTests
{
    [Fact]
    public void OrderBomConsumptionCalculator_PrefersVariantRecipesAndAggregatesAcrossLines()
    {
        var dishA = Guid.NewGuid();
        var variantHalf = Guid.NewGuid();
        var variantLarge = Guid.NewGuid();
        var dishB = Guid.NewGuid();

        var paneerId = Guid.NewGuid();
        var butterId = Guid.NewGuid();

        var recipes = new[]
        {
            // Dish A base: 200g Paneer, 30g Butter
            new OrderBomRecipeLine(dishA, null, paneerId, 200m, "g", "kg"),
            new OrderBomRecipeLine(dishA, null, butterId, 30m, "g", "kg"),
            // Dish A Half variant override: 100g Paneer only
            new OrderBomRecipeLine(dishA, variantHalf, paneerId, 100m, "g", "kg"),
            // Dish B base: 150g Paneer
            new OrderBomRecipeLine(dishB, null, paneerId, 150m, "g", "kg")
        };

        var orderLines = new[]
        {
            new OrderBomOrderLine(dishA, variantHalf, 2),  // 2 * 100g = 0.200 kg Paneer
            new OrderBomOrderLine(dishA, variantLarge, 1), // falls back to base: 0.200 kg Paneer + 0.030 kg Butter
            new OrderBomOrderLine(dishB, null, 1)          // 0.150 kg Paneer
        };

        var requirements = OrderBomConsumptionCalculator.ComputeRequirements(orderLines, recipes);

        var paneerReq = Assert.Single(requirements, r => r.InventoryItemId == paneerId);
        Assert.Equal(0.550m, paneerReq.RequiredBaseQuantity);
        Assert.Equal("kg", paneerReq.BaseUnit);

        var butterReq = Assert.Single(requirements, r => r.InventoryItemId == butterId);
        Assert.Equal(0.030m, butterReq.RequiredBaseQuantity);
        Assert.Equal("kg", butterReq.BaseUnit);
    }

    [Fact]
    public void OrderBomConsumptionCalculator_ClampsDeductionAtZeroWithoutNegativeBalance()
    {
        var full = OrderBomConsumptionCalculator.ComputeClampedDeduction(1.500m, 0.400m);
        Assert.Equal(0.400m, full.DeductQuantity);
        Assert.Equal(1.100m, full.NewBalance);
        Assert.Equal(0m, full.ShortfallQuantity);

        var clamped = OrderBomConsumptionCalculator.ComputeClampedDeduction(0.250m, 0.400m);
        Assert.Equal(0.250m, clamped.DeductQuantity);
        Assert.Equal(0m, clamped.NewBalance);
        Assert.Equal(0.150m, clamped.ShortfallQuantity);

        var empty = OrderBomConsumptionCalculator.ComputeClampedDeduction(0m, 0.400m);
        Assert.Equal(0m, empty.DeductQuantity);
        Assert.Equal(0m, empty.NewBalance);
        Assert.Equal(0.400m, empty.ShortfallQuantity);
    }

    [Fact]
    public async Task MenuService_DeleteMenuItemAsync_Returns409WhenItemHasRecipesOrOrders()
    {
        var repo = DispatchProxy.Create<IMenuRepository, MenuDependencyProxy>();
        var proxy = (MenuDependencyProxy)(object)repo;
        proxy.HasDependencies = true;
        var service = new MenuService(repo);

        var result = await service.DeleteMenuItemAsync(Guid.NewGuid(), Guid.NewGuid());

        Assert.False(result.Succeeded);
        Assert.Equal(409, result.StatusCode);
        Assert.Contains("Archive it instead", result.ErrorMessage);
        Assert.False(proxy.DeleteCalled);
    }

    [Fact]
    public async Task DashboardSummaryController_RequiresSelectedOutletForNonOwners()
    {
        var tenantId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var assignedOutlet = Guid.NewGuid();

        var tc = new TenantContext();
        tc.SetTenant(tenantId, "Demo", "demo", "manager");

        var oc = new OutletContext(); // No X-Outlet-Id selected
        var repo = new RecordingDashboardRepo();
        var controller = new DashboardSummaryController(
            tc,
            oc,
            new StubUser(userId),
            repo);

        Assert.IsType<ForbidResult>(await controller.GetSummary(CancellationToken.None));
        oc.SetOutlet(assignedOutlet);
        var response = await controller.GetSummary(CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(response);
        Assert.NotNull(ok.Value);
        Assert.Equal(new[] { assignedOutlet }, repo.CapturedAllowedOutlets);
    }

    public class MenuDependencyProxy : DispatchProxy
    {
        public bool HasDependencies { get; set; }
        public bool DeleteCalled { get; private set; }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => targetMethod?.Name switch
        {
            nameof(IMenuRepository.MenuItemHasDependenciesAsync) => Task.FromResult(HasDependencies),
            nameof(IMenuRepository.DeleteMenuItemAsync) => MarkDeleted(),
            _ => throw new NotImplementedException(targetMethod?.Name)
        };

        private Task<bool> MarkDeleted()
        {
            DeleteCalled = true;
            return Task.FromResult(true);
        }
    }

    private sealed class StubUser(Guid userId) : ICurrentUserService
    {
        public bool IsAuthenticated => true;
        public Guid? UserId => userId;
        public string? Email => "manager@example.com";
        public string? Role => "authenticated";
    }

    private sealed class RecordingDashboardRepo : IDashboardSummaryRepository
    {
        public IReadOnlyList<Guid>? CapturedAllowedOutlets { get; private set; }

        public Task<DashboardSummaryDto> GetSummaryAsync(
            Guid tenantId,
            Guid? outletId,
            IReadOnlyList<Guid>? allowedOutletIds = null,
            CancellationToken ct = default)
        {
            CapturedAllowedOutlets = allowedOutletIds;
            return Task.FromResult(new DashboardSummaryDto(
                outletId, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                Array.Empty<DashboardHourlyPointDto>(),
                Array.Empty<DashboardTenderMixDto>(),
                Array.Empty<DashboardLiveTicketDto>()));
        }
    }
}
