using System.Reflection;
using System.Security.Claims;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class MenuControllersAndAuthorizationTests
{
    [Theory]
    [InlineData(AppRoles.Owner, Permissions.MenuRead, true)]
    [InlineData(AppRoles.Owner, Permissions.MenuManage, true)]
    [InlineData(AppRoles.Owner, Permissions.MenuToggleAvailability, true)]
    [InlineData(AppRoles.Admin, Permissions.MenuRead, true)]
    [InlineData(AppRoles.Admin, Permissions.MenuManage, true)]
    [InlineData(AppRoles.Admin, Permissions.MenuToggleAvailability, true)]
    [InlineData(AppRoles.Staff, Permissions.MenuRead, true)]
    [InlineData(AppRoles.Staff, Permissions.MenuManage, false)]
    [InlineData(AppRoles.Staff, Permissions.MenuToggleAvailability, false)]
    [InlineData(AppRoles.Viewer, Permissions.MenuRead, true)]
    [InlineData(AppRoles.Viewer, Permissions.MenuManage, false)]
    [InlineData(AppRoles.Viewer, Permissions.MenuToggleAvailability, false)]
    public async Task PermissionHandler_EnforcesRoleMatrix_IncludingWaiter86Restriction(
        string role,
        string permission,
        bool expectedAllowed)
    {
        var tenantContext = new FakeTenantContext(Guid.NewGuid(), role, hasTenant: true);
        var handler = new PermissionHandler(tenantContext);
        var requirement = new PermissionRequirement(permission);
        var context = new AuthorizationHandlerContext([requirement], new ClaimsPrincipal(new ClaimsIdentity("jwt")), resource: null);

        await handler.HandleAsync(context);

        Assert.Equal(expectedAllowed, context.HasSucceeded);
    }

    [Fact]
    public async Task PermissionHandler_Fails_WhenTenantContextMissing()
    {
        var tenantContext = new FakeTenantContext(null, AppRoles.Owner, hasTenant: false);
        var handler = new PermissionHandler(tenantContext);
        var requirement = new PermissionRequirement(Permissions.MenuRead);
        var context = new AuthorizationHandlerContext([requirement], new ClaimsPrincipal(new ClaimsIdentity("jwt")), resource: null);

        await handler.HandleAsync(context);

        Assert.False(context.HasSucceeded);
    }

    [Fact]
    public void MenuControllers_DeclareExpectedRequirePermissionAttributes()
    {
        var toggleMethod = typeof(MenuItemsController).GetMethod(nameof(MenuItemsController.ToggleOutletAvailability))!;
        var patchToggleMethod = typeof(MenuItemsController).GetMethod(nameof(MenuItemsController.ToggleAvailability))!;
        var reorderMethod = typeof(MenuCategoriesController).GetMethod(nameof(MenuCategoriesController.ReorderCategories))!;
        var getStationsMethod = typeof(KitchenStationsController).GetMethod(nameof(KitchenStationsController.GetKitchenStations))!;

        Assert.Equal(Permissions.MenuToggleAvailability, toggleMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.Equal(Permissions.MenuToggleAvailability, patchToggleMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.Equal(Permissions.MenuManage, reorderMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.Equal(Permissions.MenuRead, getStationsMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        var bulkAdd = typeof(MenuItemsController).GetMethod(nameof(MenuItemsController.BulkAddDishes))!;
        var bulkEdit = typeof(MenuItemsController).GetMethod(nameof(MenuItemsController.BulkEditDishes))!;
        Assert.Equal(Permissions.MenuManage, bulkEdit.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.Equal(Permissions.MenuManage, bulkAdd.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        var getTaxCategories = typeof(MenuTaxCategoriesController).GetMethod(nameof(MenuTaxCategoriesController.GetTaxCategories))!;
        Assert.Equal(Permissions.MenuRead, getTaxCategories.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
    }

    [Fact]
    public async Task MenuControllers_ReturnExpectedStatusCodes_AndForwardActorUserId()
    {
        var tenantId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var service = new StubMenuService();
        var tenantContext = new FakeTenantContext(tenantId, AppRoles.Admin, hasTenant: true);
        var currentUser = new FakeCurrentUserService(userId);

        var itemsController = new MenuItemsController(tenantContext, service, currentUser)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var created = await itemsController.CreateMenuItem(
            new UpsertMenuItemRequest(Guid.NewGuid(), null, "Masala Chai", "MC", null, null, "veg", false, true, 60m, 15m, 5, "food"),
            CancellationToken.None);
        var createdResult = Assert.IsType<ObjectResult>(created);
        Assert.Equal(StatusCodes.Status201Created, createdResult.StatusCode);

        var outletId = Guid.NewGuid();
        var itemId = Guid.NewGuid();
        var toggled = await itemsController.ToggleOutletAvailability(
            itemId,
            outletId,
            new ToggleOutletAvailabilityRequest(false, "Milk finished"),
            CancellationToken.None);
        var toggleResult = Assert.IsType<ObjectResult>(toggled);
        Assert.Equal(StatusCodes.Status200OK, toggleResult.StatusCode);
        Assert.Equal(userId, service.LastActorUserId);
        Assert.Equal(outletId, service.LastToggleRequest?.OutletId);
        Assert.False(service.LastToggleRequest?.IsAvailable);

        var categoriesController = new MenuCategoriesController(tenantContext, service)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var archiveBlocked = await categoriesController.SetCategoryArchived(Guid.NewGuid(), true, CancellationToken.None);
        var problemResult = Assert.IsType<ObjectResult>(archiveBlocked);
        Assert.Equal(StatusCodes.Status409Conflict, problemResult.StatusCode);
    }

    private sealed class FakeTenantContext(Guid? tenantId, string? role, bool hasTenant) : ITenantContext
    {
        public Guid? TenantId { get; private set; } = tenantId;
        public string? TenantName { get; private set; } = "Test Kitchen";
        public string? TenantSlug { get; private set; } = "test-kitchen";
        public string? MembershipRole { get; private set; } = role;
        public bool HasTenant { get; private set; } = hasTenant;
        public IReadOnlyCollection<string> EffectivePermissions => HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(MembershipRole);

        public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole)
        {
            TenantId = tenantId;
            TenantName = tenantName;
            TenantSlug = tenantSlug;
            MembershipRole = membershipRole;
            HasTenant = true;
        }
    }

    private sealed class FakeCurrentUserService(Guid? userId) : ICurrentUserService
    {
        public Guid? UserId { get; } = userId;
        public string? Email => "admin@test.com";
        public string? Role => "authenticated";
        public bool IsAuthenticated => UserId.HasValue;
    }

    private sealed class StubMenuService : IMenuService
    {
        public Guid? LastActorUserId { get; private set; }
        public ToggleMenuAvailabilityRequest? LastToggleRequest { get; private set; }

        public Task<OutletDto?> GetActiveOutletAsync(Guid tenantId, Guid outletId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid tenantId, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<OutletDto>>([]);
        public Task<MenuResult<OutletDto>> CreateOutletAsync(Guid tenantId, UpsertOutletRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<OutletDto>> UpdateOutletAsync(Guid tenantId, Guid outletId, UpsertOutletRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(Guid tenantId, Guid? outletId = null, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<KitchenStationDto>>([]);
        public Task<MenuResult<KitchenStationDto>> CreateKitchenStationAsync(Guid tenantId, UpsertKitchenStationRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<KitchenStationDto>> UpdateKitchenStationAsync(Guid tenantId, Guid stationId, UpsertKitchenStationRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<bool>> DeleteKitchenStationAsync(Guid tenantId, Guid stationId, bool leaveDishesWithoutStation = false, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(Guid tenantId, bool includeArchived = false, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<MenuCategoryDto>>([]);
        public Task<MenuResult<MenuCategoryDto>> CreateCategoryAsync(Guid tenantId, UpsertMenuCategoryRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<MenuCategoryDto>> UpdateCategoryAsync(Guid tenantId, Guid categoryId, UpsertMenuCategoryRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<IReadOnlyList<MenuCategoryDto>>> ReorderCategoriesAsync(Guid tenantId, ReorderMenuCategoriesRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<MenuCategoryDto>> SetCategoryArchivedAsync(Guid tenantId, Guid categoryId, bool archived, CancellationToken ct = default) =>
            Task.FromResult(new MenuResult<MenuCategoryDto>(false, 409, "Cannot archive category with active items."));
        public Task<MenuResult<bool>> DeleteCategoryAsync(Guid tenantId, Guid categoryId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(Guid tenantId, Guid? categoryId = null, Guid? outletId = null, bool includeArchived = false, string? dietaryType = null, bool only86 = false, string? search = null, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<MenuItemDto>>([]);
        public Task<MenuResult<MenuItemDto>> GetMenuItemByIdAsync(Guid tenantId, Guid itemId, CancellationToken ct = default) => throw new NotImplementedException();

        public Task<MenuResult<bool>> UndoBulkAsync(Guid tenantId, UndoBulkRequest request, Guid? actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<BulkEditDishesResult>> BulkEditDishesAsync(Guid tenantId, BulkEditDishesRequest request, Guid? actorUserId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<BulkAddDishesResult>> BulkAddDishesAsync(Guid tenantId, BulkAddDishesRequest request, CancellationToken ct = default, Guid? actorUserId = null) => throw new NotImplementedException();
        public Task<MenuResult<MenuItemDto>> CreateMenuItemAsync(Guid tenantId, UpsertMenuItemRequest req, CancellationToken ct = default)
        {
            var now = DateTimeOffset.UtcNow;
            var dto = new MenuItemDto(Guid.NewGuid(), tenantId, req.CategoryId, "Beverages", req.StationId, null, req.Name, req.ShortCode, req.Description, req.ImageUrl, req.DietaryType, req.IsBestseller, req.IsAvailable, req.BasePrice, req.CostPrice, req.PrepTimeMinutes, req.TaxCategory, null, now, now, [], [], [], req.BasePrice, req.IsAvailable);
            return Task.FromResult(new MenuResult<MenuItemDto>(true, 201, Data: dto));
        }

        public Task<MenuResult<MenuItemDto>> UpdateMenuItemAsync(Guid tenantId, Guid itemId, UpsertMenuItemRequest req, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<MenuItemDto>> SetMenuItemArchivedAsync(Guid tenantId, Guid itemId, bool archived, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<bool>> DeleteMenuItemAsync(Guid tenantId, Guid itemId, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<OutletMenuItemOverrideDto>> UpsertOutletMenuItemAsync(Guid tenantId, Guid outletId, Guid menuItemId, UpsertOutletMenuItemRequest req, Guid? actorUserId, CancellationToken ct = default) => throw new NotImplementedException();

        public Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(Guid tenantId, Guid menuItemId, ToggleMenuAvailabilityRequest req, Guid? actorUserId, CancellationToken ct = default)
        {
            LastActorUserId = actorUserId;
            LastToggleRequest = req;
            var now = DateTimeOffset.UtcNow;
            var dto = new MenuItemDto(menuItemId, tenantId, Guid.NewGuid(), "Beverages", null, null, "Masala Chai", "MC", null, null, "veg", false, req.IsAvailable, 60m, 15m, 5, "food", null, now, now, [], [], [], 60m, req.IsAvailable);
            return Task.FromResult(new MenuResult<MenuItemDto>(true, 200, Data: dto));
        }

        public Task<MenuResult<IReadOnlyList<MenuAvailabilityLogDto>>> GetAvailabilityLogsAsync(Guid tenantId, Guid menuItemId, CancellationToken ct = default) => throw new NotImplementedException();
    }
}
