using System.Reflection;
using System.Security.Claims;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Inventory;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class InventoryServiceTests
{
    private readonly Guid _tenantId = Guid.NewGuid();
    private readonly Guid _outletId = Guid.NewGuid();
    private readonly InMemoryInventoryRepository _repo = new();
    private readonly StubMenuRepository _menuRepo = new();
    private readonly InventoryService _service;

    public InventoryServiceTests()
    {
        _service = new InventoryService(_repo, _menuRepo);
    }

    [Fact]
    public async Task CreateSupplier_And_CreateItem_EnforceUniquenessAndValidUnits()
    {
        var supplier = await _service.CreateSupplierAsync(
            _tenantId,
            new UpsertInventorySupplierRequest("Fresh Dairy Co", Phone: "9999999999"));
        Assert.True(supplier.Succeeded);
        Assert.Equal(201, supplier.StatusCode);

        var dupSupplier = await _service.CreateSupplierAsync(
            _tenantId,
            new UpsertInventorySupplierRequest("fresh dairy co"));
        Assert.Equal(409, dupSupplier.StatusCode);

        var badUnit = await _service.CreateItemAsync(
            _tenantId,
            new UpsertInventoryItemRequest("Paneer", "PAN-1", "Dairy & Fresh", "boxes"));
        Assert.Equal(400, badUnit.StatusCode);

        var item1 = await _service.CreateItemAsync(
            _tenantId,
            new UpsertInventoryItemRequest("Malai Paneer", "PAN-1", "Dairy & Fresh", "kg", supplier.Data!.Id, true, 10m, 4m),
            _outletId);
        Assert.True(item1.Succeeded);

        var dupSku = await _service.CreateItemAsync(
            _tenantId,
            new UpsertInventoryItemRequest("Cheddar", "pan-1", "Dairy & Fresh", "kg"));
        Assert.Equal(409, dupSku.StatusCode);
    }

    [Fact]
    public async Task Restock_And_Adjust_UpdateWeightedAverageCost_EnforceNonNegative_AndLogMovements()
    {
        var item = (await _service.CreateItemAsync(
            _tenantId,
            new UpsertInventoryItemRequest("Paneer", "PAN-01", "Dairy & Fresh", "kg", InitialParLevel: 10m, InitialReorderPoint: 4m),
            _outletId)).Data!;
        var actorId = Guid.NewGuid();

        var missingKey = await _service.RestockAsync(
            _tenantId, _outletId, item.Id,
            new RestockInventoryRequest(10m, 100m, "grn_receipt", Reason: "Missing key"),
            actorId);
        Assert.Equal(400, missingKey.StatusCode);

        var firstIn = await _service.RestockAsync(
            _tenantId, _outletId, item.Id,
            new RestockInventoryRequest(10m, 100m, "grn_receipt", Reason: "Morning delivery", IdempotencyKey: "grn-001"),
            actorId);
        Assert.True(firstIn.Succeeded);
        Assert.Equal(10m, firstIn.Data!.QuantityOnHand);
        Assert.Equal(100m, firstIn.Data.AvgUnitCost);
        Assert.Equal("healthy", firstIn.Data.StockLevel);
        Assert.Equal(2L, firstIn.Data.Version); // 1 from CreateItem initial par + 1 from restock

        // Retry with same idempotency key does NOT double-credit
        var replayIn = await _service.RestockAsync(
            _tenantId, _outletId, item.Id,
            new RestockInventoryRequest(10m, 100m, "grn_receipt", Reason: "Morning delivery", IdempotencyKey: "grn-001"),
            actorId);
        Assert.True(replayIn.Succeeded);
        Assert.Equal(10m, replayIn.Data!.QuantityOnHand);

        var secondIn = await _service.RestockAsync(
            _tenantId, _outletId, item.Id,
            new RestockInventoryRequest(10m, 140m, "grn_receipt", Reason: "Evening topup", IdempotencyKey: "grn-002"),
            actorId);
        Assert.True(secondIn.Succeeded);
        Assert.Equal(20m, secondIn.Data!.QuantityOnHand);
        Assert.Equal(120m, secondIn.Data.AvgUnitCost);
        Assert.Equal(3L, secondIn.Data.Version);

        // Missing reason blocked
        var noReason = await _service.AdjustStockAsync(
            _tenantId, _outletId, item.Id,
            new AdjustInventoryRequest("wastage", 2m, "   "),
            actorId);
        Assert.Equal(400, noReason.StatusCode);

        // Insufficient stock blocked
        var tooMuch = await _service.AdjustStockAsync(
            _tenantId, _outletId, item.Id,
            new AdjustInventoryRequest("wastage", 25m, "Spoiled"),
            actorId);
        Assert.Equal(409, tooMuch.StatusCode);

        // Stock take without ExpectedVersion rejected (400); stale version rejected (409)
        var missingVersion = await _service.AdjustStockAsync(
            _tenantId, _outletId, item.Id,
            new AdjustInventoryRequest("stock_take", 3m, "Night audit"),
            actorId);
        Assert.Equal(400, missingVersion.StatusCode);

        var staleVersion = await _service.AdjustStockAsync(
            _tenantId, _outletId, item.Id,
            new AdjustInventoryRequest("stock_take", 3m, "Night audit", ExpectedVersion: 1L),
            actorId);
        Assert.Equal(409, staleVersion.StatusCode);

        // Stock take with matching version down to 3kg flips stock level to critical (<= reorder 4)
        var stockTake = await _service.AdjustStockAsync(
            _tenantId, _outletId, item.Id,
            new AdjustInventoryRequest("stock_take", 3m, "Night audit", ExpectedVersion: secondIn.Data.Version),
            actorId);
        Assert.True(stockTake.Succeeded);
        Assert.Equal(3m, stockTake.Data!.QuantityOnHand);
        Assert.Equal("critical", stockTake.Data.StockLevel);
        Assert.Equal(4L, stockTake.Data.Version);

        var movements = await _service.GetMovementsAsync(_tenantId, _outletId, item.Id);
        Assert.Equal(3, movements.Count);
        Assert.Equal(-17m, movements[0].QuantityDelta);
    }

    [Fact]
    public async Task SaveMenuItemRecipe_ValidatesDishIngredientsAndUnitFamilies()
    {
        var menuItem = _menuRepo.SeedItem(_tenantId, "Matar Paneer");
        var paneer = (await _service.CreateItemAsync(_tenantId, new UpsertInventoryItemRequest("Paneer", null, "Dairy & Fresh", "kg"))).Data!;

        var zeroQty = await _service.SaveMenuItemRecipeAsync(
            _tenantId,
            menuItem.Id,
            new SaveMenuItemRecipeRequest([new RecipeIngredientInput(paneer.Id, 0m)]));
        Assert.Equal(400, zeroQty.StatusCode);

        var incompatibleUnit = await _service.SaveMenuItemRecipeAsync(
            _tenantId,
            menuItem.Id,
            new SaveMenuItemRecipeRequest([new RecipeIngredientInput(paneer.Id, 150m, "ml")]));
        Assert.Equal(400, incompatibleUnit.StatusCode);

        var dupIng = await _service.SaveMenuItemRecipeAsync(
            _tenantId,
            menuItem.Id,
            new SaveMenuItemRecipeRequest([
                new RecipeIngredientInput(paneer.Id, 150m, "g"),
                new RecipeIngredientInput(paneer.Id, 50m, "g")
            ]));
        Assert.Equal(400, dupIng.StatusCode);

        var saved = await _service.SaveMenuItemRecipeAsync(
            _tenantId,
            menuItem.Id,
            new SaveMenuItemRecipeRequest([new RecipeIngredientInput(paneer.Id, 150m, "g")]));
        Assert.True(saved.Succeeded);
        Assert.Single(saved.Data!);
        Assert.Equal("g", saved.Data![0].Unit);

        Assert.Equal(0.15m, InventoryUnits.ConvertQuantity(150m, "g", "kg"));
        Assert.Equal(0.52m, InventoryUnits.ConvertCostPerUnit(520m, "kg", "g"));
    }

    [Theory]
    [InlineData(AppRoles.Owner, Permissions.InventoryManage, true)]
    [InlineData(AppRoles.Admin, Permissions.InventoryManage, true)]
    [InlineData(AppRoles.Staff, Permissions.InventoryRead, true)]
    [InlineData(AppRoles.Staff, Permissions.InventoryManage, false)]
    [InlineData(AppRoles.Viewer, Permissions.InventoryRead, true)]
    [InlineData(AppRoles.Viewer, Permissions.InventoryManage, false)]
    public async Task PermissionHandler_And_InventoryController_EnforceRbacAndRequireOutlet(
        string role,
        string permission,
        bool expectedAllowed)
    {
        var tenantCtx = new FakeTenantContext(_tenantId, role);
        var handler = new PermissionHandler(tenantCtx);
        var req = new PermissionRequirement(permission);
        var authCtx = new AuthorizationHandlerContext([req], new ClaimsPrincipal(new ClaimsIdentity("jwt")), null);

        await handler.HandleAsync(authCtx);
        Assert.Equal(expectedAllowed, authCtx.HasSucceeded);

        var createItemMethod = typeof(InventoryController).GetMethod(nameof(InventoryController.CreateItem))!;
        var createOutletAttr = createItemMethod.GetCustomAttribute<RequireOutletAttribute>();
        Assert.NotNull(createOutletAttr);
        Assert.True(createOutletAttr!.AllowAssigned);
        Assert.True(createOutletAttr.Optional);

        var stockMethod = typeof(InventoryController).GetMethod(nameof(InventoryController.GetStock))!;
        var restockMethod = typeof(InventoryController).GetMethod(nameof(InventoryController.Restock))!;
        var stockOutletAttr = stockMethod.GetCustomAttribute<RequireOutletAttribute>();
        Assert.NotNull(stockOutletAttr);
        Assert.True(stockOutletAttr!.AllowAssigned);
        Assert.False(stockOutletAttr.Optional);
        Assert.Equal(Permissions.InventoryRead, stockMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.Equal(Permissions.InventoryManage, restockMethod.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);

        // Missing outlet context returns 400 on outlet-scoped GetStock
        var controller = new InventoryController(tenantCtx, new FakeOutletContext(null), new FakeUser(Guid.NewGuid()), _service)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var res = await controller.GetStock();
        var obj = Assert.IsType<ObjectResult>(res);
        Assert.Equal(StatusCodes.Status400BadRequest, obj.StatusCode);
    }

    [Fact]
    public async Task InventoryController_HandlesPostgresExceptionsGracefully()
    {
        var tenantCtx = new FakeTenantContext(_tenantId, AppRoles.Owner);
        var outletCtx = new FakeOutletContext(_outletId);
        var user = new FakeUser(Guid.NewGuid());

        var schemaErrorService = new ThrowingInventoryService(
            new Npgsql.PostgresException(
                "relation \"public.menu_item_recipes\" does not exist",
                "ERROR",
                "ERROR",
                Npgsql.PostgresErrorCodes.UndefinedTable));
        var schemaController = new InventoryController(tenantCtx, outletCtx, user, schemaErrorService)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var schemaRes = Assert.IsType<ObjectResult>(await schemaController.GetRecipes());
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, schemaRes.StatusCode);

        var dupService = new ThrowingInventoryService(
            new Npgsql.PostgresException(
                "duplicate key value violates unique constraint",
                "ERROR",
                "ERROR",
                Npgsql.PostgresErrorCodes.UniqueViolation));
        var dupController = new InventoryController(tenantCtx, outletCtx, user, dupService)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var dupRes = Assert.IsType<ObjectResult>(await dupController.CreateSupplier(new UpsertInventorySupplierRequest("Test"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status409Conflict, dupRes.StatusCode);

        var connController = new InventoryController(
            tenantCtx,
            outletCtx,
            user,
            new ThrowingInventoryService(new Npgsql.NpgsqlException("Connection refused")))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
        var connRes = Assert.IsType<ObjectResult>(await connController.GetStock());
        Assert.Equal(StatusCodes.Status503ServiceUnavailable, connRes.StatusCode);
    }

    private sealed class ThrowingInventoryService(Exception toThrow) : IInventoryService
    {
        public Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(Guid tenantId, CancellationToken ct = default) => Task.FromException<IReadOnlyList<InventorySupplierDto>>(toThrow);
        public Task<InventoryResult<InventorySupplierDto>> CreateSupplierAsync(Guid tenantId, UpsertInventorySupplierRequest request, CancellationToken ct = default) => Task.FromException<InventoryResult<InventorySupplierDto>>(toThrow);
        public Task<InventoryResult<InventorySupplierDto>> UpdateSupplierAsync(Guid tenantId, Guid supplierId, UpsertInventorySupplierRequest request, CancellationToken ct = default) => Task.FromException<InventoryResult<InventorySupplierDto>>(toThrow);
        public Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(Guid tenantId, CancellationToken ct = default) => Task.FromException<IReadOnlyList<InventoryItemDto>>(toThrow);
        public Task<InventoryResult<InventoryItemDto>> CreateItemAsync(Guid tenantId, UpsertInventoryItemRequest request, Guid? outletId = null, CancellationToken ct = default) => Task.FromException<InventoryResult<InventoryItemDto>>(toThrow);
        public Task<InventoryResult<InventoryItemDto>> UpdateItemAsync(Guid tenantId, Guid itemId, UpsertInventoryItemRequest request, CancellationToken ct = default) => Task.FromException<InventoryResult<InventoryItemDto>>(toThrow);
        public Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(Guid tenantId, Guid outletId, string? storeCategory = null, string? level = null, string? search = null, CancellationToken ct = default) => Task.FromException<IReadOnlyList<OutletStockItemDto>>(toThrow);
        public Task<InventoryResult<OutletStockItemDto>> UpdateOutletParAsync(Guid tenantId, Guid outletId, Guid itemId, UpdateOutletParRequest request, CancellationToken ct = default) => Task.FromException<InventoryResult<OutletStockItemDto>>(toThrow);
        public Task<InventoryResult<OutletStockItemDto>> RestockAsync(Guid tenantId, Guid outletId, Guid itemId, RestockInventoryRequest request, Guid? actorId, CancellationToken ct = default) => Task.FromException<InventoryResult<OutletStockItemDto>>(toThrow);
        public Task<InventoryResult<OutletStockItemDto>> AdjustStockAsync(Guid tenantId, Guid outletId, Guid itemId, AdjustInventoryRequest request, Guid? actorId, CancellationToken ct = default) => Task.FromException<InventoryResult<OutletStockItemDto>>(toThrow);
        public Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(Guid tenantId, Guid outletId, Guid? itemId = null, int limit = 100, CancellationToken ct = default) => Task.FromException<IReadOnlyList<InventoryMovementDto>>(toThrow);
        public Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(Guid tenantId, Guid? menuItemId = null, CancellationToken ct = default) => Task.FromException<IReadOnlyList<MenuItemRecipeLineDto>>(toThrow);
        public Task<InventoryResult<IReadOnlyList<MenuItemRecipeLineDto>>> SaveMenuItemRecipeAsync(Guid tenantId, Guid menuItemId, SaveMenuItemRecipeRequest request, CancellationToken ct = default) => Task.FromException<InventoryResult<IReadOnlyList<MenuItemRecipeLineDto>>>(toThrow);
    }

    private sealed class FakeTenantContext(Guid tenantId, string role) : ITenantContext
    {
        public Guid? TenantId => tenantId;
        public string? TenantName => "Desk";
        public string? TenantSlug => "desk";
        public string? MembershipRole => role;
        public IReadOnlyCollection<string> EffectivePermissions => HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(role);
        public bool HasTenant => true;
        public void SetTenant(Guid id, string n, string s, string r) { }
    }

    private sealed class FakeOutletContext(Guid? outletId) : IOutletContext
    {
        public Guid? OutletId { get; private set; } = outletId;
        public void SetOutlet(Guid id) => OutletId = id;
    }

    private sealed class FakeUser(Guid userId) : ICurrentUserService
    {
        public Guid? UserId => userId;
        public string? Email => "admin@test.com";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }

    private sealed class StubMenuRepository : IMenuRepository
    {
        private readonly List<MenuItemDto> _items = [];

        public MenuItemDto SeedItem(Guid tenantId, string name)
        {
            var dto = new MenuItemDto(
                Guid.NewGuid(), tenantId, Guid.NewGuid(), "Mains", null, null,
                name, null, null, null, "veg", false, true, 250m, 80m, 15, "food",
                null, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, [], [], [], 250m, true);
            _items.Add(dto);
            return dto;
        }

        public Task<MenuItemDto?> GetMenuItemByIdAsync(Guid t, Guid id, CancellationToken ct = default) =>
            Task.FromResult(_items.FirstOrDefault(x => x.TenantId == t && x.Id == id));

        public Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid t, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<OutletDto?> GetOutletByIdAsync(Guid t, Guid o, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> OutletCodeExistsAsync(Guid t, string c, Guid? e = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<OutletDto> CreateOutletAsync(Guid t, UpsertOutletRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<OutletDto?> UpdateOutletAsync(Guid t, Guid o, UpsertOutletRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(Guid t, Guid? o = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<KitchenStationDto?> GetKitchenStationByIdAsync(Guid t, Guid s, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> KitchenStationNameExistsAsync(Guid t, Guid? o, string n, Guid? e = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<KitchenStationDto> CreateKitchenStationAsync(Guid t, UpsertKitchenStationRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<KitchenStationDto?> UpdateKitchenStationAsync(Guid t, Guid s, UpsertKitchenStationRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<int> CountDishesAtStationAsync(Guid t, Guid s, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> DeleteKitchenStationAsync(Guid t, Guid s, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(Guid t, bool a = false, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuCategoryDto?> GetCategoryByIdAsync(Guid t, Guid c, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> CategorySlugExistsAsync(Guid t, string s, Guid? e = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuCategoryDto> CreateCategoryAsync(Guid t, UpsertMenuCategoryRequest r, string s, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuCategoryDto?> UpdateCategoryAsync(Guid t, Guid c, UpsertMenuCategoryRequest r, string s, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuCategoryDto>> ReorderCategoriesAsync(Guid t, IReadOnlyList<CategorySortOrderItem> i, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuCategoryDto?> SetCategoryArchivedAsync(Guid t, Guid c, bool a, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> CategoryHasActiveItemsAsync(Guid t, Guid c, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> CategoryHasItemsAsync(Guid t, Guid c, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> DeleteCategoryAsync(Guid t, Guid c, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(Guid t, Guid? c = null, Guid? o = null, bool i = false, string? d = null, bool b = false, string? s = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> ShortCodeExistsAsync(Guid t, string s, Guid? e = null, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> TryEditDishesAsync(Guid t, BulkEditDishesRequest r, IReadOnlyList<BulkNewPrice> p, Guid? a, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> TryAddDishesAsync(Guid t, IReadOnlyList<NewMenuCategory> c, IReadOnlyList<UpsertMenuItemRequest> d, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuItemDto> CreateMenuItemAsync(Guid t, UpsertMenuItemRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuItemDto?> UpdateMenuItemAsync(Guid t, Guid i, UpsertMenuItemRequest r, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuItemDto?> SetMenuItemArchivedAsync(Guid t, Guid i, bool a, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<bool> DeleteMenuItemAsync(Guid t, Guid i, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<OutletMenuItemOverrideDto> UpsertOutletMenuItemAsync(Guid t, Guid o, Guid m, UpsertOutletMenuItemRequest r, Guid? a, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(Guid t, Guid m, ToggleMenuAvailabilityRequest r, Guid? a, CancellationToken ct = default) => throw new NotImplementedException();
        public Task<IReadOnlyList<MenuAvailabilityLogDto>> GetAvailabilityLogsAsync(Guid t, Guid m, CancellationToken ct = default) => throw new NotImplementedException();
    }

    private sealed class InMemoryInventoryRepository : IInventoryRepository
    {
        private readonly List<InventorySupplierDto> _suppliers = [];
        private readonly List<InventoryItemDto> _items = [];
        private readonly List<OutletStockItemDto> _stock = [];
        private readonly List<InventoryMovementDto> _movements = [];
        private readonly List<MenuItemRecipeLineDto> _recipes = [];
        private readonly Dictionary<(Guid TenantId, Guid OutletId, string Key), Guid> _idempotency = [];

        public Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(Guid tenantId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<InventorySupplierDto>>(_suppliers.Where(s => s.TenantId == tenantId).ToList());

        public Task<InventorySupplierDto?> GetSupplierByIdAsync(Guid tenantId, Guid id, CancellationToken ct = default) =>
            Task.FromResult(_suppliers.FirstOrDefault(s => s.TenantId == tenantId && s.Id == id));

        public Task<bool> SupplierNameExistsAsync(Guid tenantId, string name, Guid? excludeId = null, CancellationToken ct = default) =>
            Task.FromResult(_suppliers.Any(s => s.TenantId == tenantId && s.Name.Equals(name, StringComparison.OrdinalIgnoreCase) && s.Id != excludeId));

        public Task<InventorySupplierDto> CreateSupplierAsync(Guid tenantId, UpsertInventorySupplierRequest req, CancellationToken ct = default)
        {
            var now = DateTimeOffset.UtcNow;
            var dto = new InventorySupplierDto(Guid.NewGuid(), tenantId, req.Name, req.ContactName, req.Phone, req.Email, req.GstNumber, req.IsActive, now, now);
            _suppliers.Add(dto);
            return Task.FromResult(dto);
        }

        public Task<InventorySupplierDto?> UpdateSupplierAsync(Guid tenantId, Guid id, UpsertInventorySupplierRequest req, CancellationToken ct = default)
        {
            var idx = _suppliers.FindIndex(s => s.TenantId == tenantId && s.Id == id);
            if (idx < 0) return Task.FromResult<InventorySupplierDto?>(null);
            var updated = _suppliers[idx] with { Name = req.Name, ContactName = req.ContactName, Phone = req.Phone, Email = req.Email, GstNumber = req.GstNumber, IsActive = req.IsActive };
            _suppliers[idx] = updated;
            return Task.FromResult<InventorySupplierDto?>(updated);
        }

        public Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(Guid tenantId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<InventoryItemDto>>(_items.Where(i => i.TenantId == tenantId).ToList());

        public Task<InventoryItemDto?> GetItemByIdAsync(Guid tenantId, Guid id, CancellationToken ct = default) =>
            Task.FromResult(_items.FirstOrDefault(i => i.TenantId == tenantId && i.Id == id));

        public Task<bool> SkuExistsAsync(Guid tenantId, string sku, Guid? excludeId = null, CancellationToken ct = default) =>
            Task.FromResult(_items.Any(i => i.TenantId == tenantId && string.Equals(i.Sku, sku, StringComparison.OrdinalIgnoreCase) && i.Id != excludeId));

        public Task<InventoryItemDto> CreateItemAsync(Guid tenantId, UpsertInventoryItemRequest req, Guid? initialOutletId = null, CancellationToken ct = default)
        {
            var sup = _suppliers.FirstOrDefault(s => s.Id == req.DefaultSupplierId);
            var now = DateTimeOffset.UtcNow;
            var dto = new InventoryItemDto(Guid.NewGuid(), tenantId, req.Name, req.Sku, req.StoreCategory, req.BaseUnit, req.DefaultSupplierId, sup?.Name, req.IsActive, now, now);
            _items.Add(dto);
            if (initialOutletId is Guid outletId && (req.InitialParLevel is > 0 || req.InitialReorderPoint is > 0))
            {
                var par = Math.Max(0, req.InitialParLevel ?? 0);
                var reo = Math.Max(0, req.InitialReorderPoint ?? 0);
                _stock.Add(new OutletStockItemDto(dto.Id, tenantId, outletId, dto.Name, dto.Sku, dto.StoreCategory, dto.BaseUnit, dto.DefaultSupplierName, 0m, par, reo, 0m, 0m, InventoryStockLevels.Compute(0m, par, reo), null, now, 1));
            }
            return Task.FromResult(dto);
        }

        public Task<InventoryItemDto?> UpdateItemAsync(Guid tenantId, Guid id, UpsertInventoryItemRequest req, CancellationToken ct = default)
        {
            var idx = _items.FindIndex(i => i.TenantId == tenantId && i.Id == id);
            if (idx < 0) return Task.FromResult<InventoryItemDto?>(null);
            var sup = _suppliers.FirstOrDefault(s => s.Id == req.DefaultSupplierId);
            var updated = _items[idx] with { Name = req.Name, Sku = req.Sku, StoreCategory = req.StoreCategory, BaseUnit = req.BaseUnit, DefaultSupplierId = req.DefaultSupplierId, DefaultSupplierName = sup?.Name, IsActive = req.IsActive };
            _items[idx] = updated;
            return Task.FromResult<InventoryItemDto?>(updated);
        }

        public Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(Guid tenantId, Guid outletId, string? storeCategory = null, string? level = null, string? search = null, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<OutletStockItemDto>>(_stock.Where(s => s.TenantId == tenantId && s.OutletId == outletId).ToList());

        public Task<OutletStockItemDto?> UpdateOutletParAsync(Guid tenantId, Guid outletId, Guid itemId, decimal parLevel, decimal reorderPoint, CancellationToken ct = default)
        {
            var item = _items.First(i => i.Id == itemId);
            var idx = _stock.FindIndex(s => s.OutletId == outletId && s.InventoryItemId == itemId);
            var existing = idx >= 0 ? _stock[idx] : new OutletStockItemDto(itemId, tenantId, outletId, item.Name, item.Sku, item.StoreCategory, item.BaseUnit, item.DefaultSupplierName, 0m, parLevel, reorderPoint, 0m, 0m, InventoryStockLevels.Compute(0m, parLevel, reorderPoint), null, DateTimeOffset.UtcNow, 0);
            var updated = existing with { ParLevel = parLevel, ReorderPoint = reorderPoint, StockLevel = InventoryStockLevels.Compute(existing.QuantityOnHand, parLevel, reorderPoint), Version = existing.Version + 1 };
            if (idx >= 0) _stock[idx] = updated; else _stock.Add(updated);
            return Task.FromResult<OutletStockItemDto?>(updated);
        }

        public Task<InventoryResult<OutletStockItemDto>> ApplyInboundMovementAsync(Guid tenantId, Guid outletId, Guid itemId, decimal quantity, decimal unitCost, string movementType, string? referenceType, Guid? referenceId, string? reason, Guid? actorId, string idempotencyKey, CancellationToken ct = default)
        {
            var item = _items.First(i => i.Id == itemId);
            if (_idempotency.TryGetValue((tenantId, outletId, idempotencyKey), out var existingItemId))
            {
                if (existingItemId != itemId)
                {
                    return Task.FromResult(new InventoryResult<OutletStockItemDto>(false, 409, "Idempotency key already used for another item."));
                }
                var replay = _stock.First(s => s.OutletId == outletId && s.InventoryItemId == itemId);
                return Task.FromResult(new InventoryResult<OutletStockItemDto>(true, 200, Data: replay));
            }
            var idx = _stock.FindIndex(s => s.OutletId == outletId && s.InventoryItemId == itemId);
            var current = idx >= 0 ? _stock[idx] : new OutletStockItemDto(itemId, tenantId, outletId, item.Name, item.Sku, item.StoreCategory, item.BaseUnit, item.DefaultSupplierName, 0m, 0m, 0m, 0m, 0m, "healthy", null, DateTimeOffset.UtcNow, 0);
            var newQty = current.QuantityOnHand + quantity;
            var newAvg = newQty > 0 ? Math.Round(((current.QuantityOnHand * current.AvgUnitCost) + (quantity * unitCost)) / newQty, 2) : unitCost;
            var updated = current with { QuantityOnHand = newQty, AvgUnitCost = newAvg, Valuation = Math.Round(newQty * newAvg, 2), StockLevel = InventoryStockLevels.Compute(newQty, current.ParLevel, current.ReorderPoint), LastRestockedAt = DateTimeOffset.UtcNow, Version = current.Version + 1 };
            if (idx >= 0) _stock[idx] = updated; else _stock.Add(updated);
            _idempotency[(tenantId, outletId, idempotencyKey)] = itemId;
            _movements.Insert(0, new InventoryMovementDto(Guid.NewGuid(), tenantId, outletId, itemId, item.Name, item.BaseUnit, movementType, quantity, newQty, unitCost, referenceType, referenceId, reason, actorId, DateTimeOffset.UtcNow));
            return Task.FromResult(new InventoryResult<OutletStockItemDto>(true, 200, Data: updated));
        }

        public Task<InventoryResult<OutletStockItemDto>> ApplyAdjustmentMovementAsync(Guid tenantId, Guid outletId, Guid itemId, string movementType, decimal quantity, string reason, Guid? actorId, long? expectedVersion = null, CancellationToken ct = default)
        {
            var item = _items.First(i => i.Id == itemId);
            var idx = _stock.FindIndex(s => s.OutletId == outletId && s.InventoryItemId == itemId);
            var current = idx >= 0 ? _stock[idx] : new OutletStockItemDto(itemId, tenantId, outletId, item.Name, item.Sku, item.StoreCategory, item.BaseUnit, item.DefaultSupplierName, 0m, 0m, 0m, 0m, 0m, "healthy", null, DateTimeOffset.UtcNow, 0);
            if (expectedVersion.HasValue && current.Version != expectedVersion.Value)
            {
                return Task.FromResult(new InventoryResult<OutletStockItemDto>(false, 409, "Balance changed; refresh and retry."));
            }
            var delta = movementType is "wastage" or "spoilage" ? -Math.Abs(quantity) : movementType == "stock_take" ? quantity - current.QuantityOnHand : quantity;
            var newQty = current.QuantityOnHand + delta;
            if (newQty < 0) return Task.FromResult(new InventoryResult<OutletStockItemDto>(false, 409, "Insufficient stock."));
            var updated = current with { QuantityOnHand = newQty, Valuation = Math.Round(newQty * current.AvgUnitCost, 2), StockLevel = InventoryStockLevels.Compute(newQty, current.ParLevel, current.ReorderPoint), Version = current.Version + 1 };
            if (idx >= 0) _stock[idx] = updated; else _stock.Add(updated);
            _movements.Insert(0, new InventoryMovementDto(Guid.NewGuid(), tenantId, outletId, itemId, item.Name, item.BaseUnit, movementType, delta, newQty, current.AvgUnitCost, null, null, reason, actorId, DateTimeOffset.UtcNow));
            return Task.FromResult(new InventoryResult<OutletStockItemDto>(true, 200, Data: updated));
        }

        public Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(Guid tenantId, Guid outletId, Guid? itemId = null, int limit = 100, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<InventoryMovementDto>>(_movements.Where(m => m.TenantId == tenantId && m.OutletId == outletId && (itemId == null || m.InventoryItemId == itemId)).Take(limit).ToList());

        public Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(Guid tenantId, Guid? menuItemId = null, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<MenuItemRecipeLineDto>>(_recipes.Where(r => menuItemId == null || r.MenuItemId == menuItemId).ToList());

        public Task<IReadOnlyList<MenuItemRecipeLineDto>> ReplaceMenuItemRecipeAsync(Guid tenantId, Guid menuItemId, IReadOnlyList<RecipeIngredientInput> ingredients, CancellationToken ct = default)
        {
            _recipes.RemoveAll(r => r.MenuItemId == menuItemId);
            foreach (var l in ingredients)
            {
                var ing = _items.First(i => i.Id == l.InventoryItemId);
                _recipes.Add(new MenuItemRecipeLineDto(Guid.NewGuid(), menuItemId, l.VariantId, l.InventoryItemId, ing.Name, l.QuantityRequired, l.Unit!, 0m));
            }
            return Task.FromResult<IReadOnlyList<MenuItemRecipeLineDto>>(_recipes.Where(r => r.MenuItemId == menuItemId).ToList());
        }
    }
}
