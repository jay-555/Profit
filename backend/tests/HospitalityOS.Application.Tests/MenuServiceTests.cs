using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class MenuServiceTests
{
    private readonly Guid _tenantId = Guid.NewGuid();
    private readonly InMemoryMenuRepository _repository = new();
    private readonly MenuService _service;

    public MenuServiceTests()
    {
        _service = new MenuService(_repository);
    }

    [Fact]
    public async Task ActiveOutletLookupChecksTenantAndCurrentStatus()
    {
        var request = new UpsertOutletRequest("Airport", "AIR");
        var outlet = (await _service.CreateOutletAsync(_tenantId, request)).Data!;
        Assert.Equal(outlet.Id, (await _service.GetActiveOutletAsync(_tenantId, outlet.Id))?.Id);
        Assert.Null(await _service.GetActiveOutletAsync(Guid.NewGuid(), outlet.Id));
        Assert.Null(await _service.GetActiveOutletAsync(_tenantId, Guid.NewGuid()));
        await _service.UpdateOutletAsync(_tenantId, outlet.Id, request with { IsActive = false });
        Assert.Null(await _service.GetActiveOutletAsync(_tenantId, outlet.Id));
        await _service.UpdateOutletAsync(_tenantId, outlet.Id, request);
        Assert.NotNull(await _service.GetActiveOutletAsync(_tenantId, outlet.Id));
    }

    [Fact]
    public async Task CreateCategory_AutoGeneratesSlug_AndRejectsDuplicateSlug()
    {
        var first = await _service.CreateCategoryAsync(
            _tenantId,
            new UpsertMenuCategoryRequest("Tandoor Specials", Description: "Charcoal clay oven"));

        Assert.True(first.Succeeded);
        Assert.Equal(201, first.StatusCode);
        Assert.Equal("tandoor-specials", first.Data!.Slug);

        var duplicate = await _service.CreateCategoryAsync(
            _tenantId,
            new UpsertMenuCategoryRequest("Tandoor Specials!", Slug: "tandoor-specials"));

        Assert.False(duplicate.Succeeded);
        Assert.Equal(409, duplicate.StatusCode);
    }

    [Fact]
    public async Task CreateMenuItem_RejectsOpenPriceWithVariants()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Specials"))).Data!;
        var plain = ValidItemRequest(category.Id) with { IsOpenPrice = true, Variants = [] };
        Assert.True((await _service.CreateMenuItemAsync(_tenantId, plain)).Succeeded);
        var sized = await _service.CreateMenuItemAsync(_tenantId, plain with { ShortCode = "OPN2", Variants = [new UpsertMenuItemVariantRequest("Half", 10)] });
        Assert.Equal(400, sized.StatusCode);
        Assert.Contains("open price", sized.ErrorMessage, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task CreateMenuItem_RejectsNegativePrice_ZeroPrepTime_InvalidDiet_AndInvalidModifierBounds()
    {
        var category = (await _service.CreateCategoryAsync(
            _tenantId,
            new UpsertMenuCategoryRequest("Mains"))).Data!;

        var negativePrice = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with { BasePrice = -10 });
        Assert.False(negativePrice.Succeeded);
        Assert.Equal(400, negativePrice.StatusCode);

        var zeroPrep = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with { PrepTimeMinutes = 0 });
        Assert.False(zeroPrep.Succeeded);
        Assert.Equal(400, zeroPrep.StatusCode);

        var badDiet = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with { DietaryType = "keto" });
        Assert.False(badDiet.Succeeded);
        Assert.Equal(400, badDiet.StatusCode);

        var badModifier = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with
            {
                ModifierGroups = [new UpsertModifierGroupRequest("Toppings", MinSelections: 3, MaxSelections: 2)]
            });
        Assert.False(badModifier.Succeeded);
        Assert.Equal(400, badModifier.StatusCode);

        var missingCategory = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(Guid.NewGuid()));
        Assert.False(missingCategory.Succeeded);
        Assert.Equal(404, missingCategory.StatusCode);
    }

    [Fact]
    public async Task CreateMenuItem_AcceptsNullableImageUrl_Variants_AndModifiers()
    {
        var category = (await _service.CreateCategoryAsync(
            _tenantId,
            new UpsertMenuCategoryRequest("Curries"))).Data!;

        var result = await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with
            {
                ImageUrl = null,
                Variants = [new UpsertMenuItemVariantRequest("Half", 240m, 80m, "PB-H", 1)],
                ModifierGroups =
                [
                    new UpsertModifierGroupRequest(
                        "Spice Level",
                        MinSelections: 1,
                        MaxSelections: 1,
                        Options: [new UpsertModifierOptionRequest("Medium", 0m, "veg")])
                ]
            });

        Assert.True(result.Succeeded);
        Assert.Equal(201, result.StatusCode);
        Assert.Null(result.Data!.ImageUrl);
        Assert.Single(result.Data.Variants);
        Assert.Single(result.Data.ModifierGroups);
        Assert.Single(result.Data.ModifierGroups[0].Options);
    }

    [Fact]
    public async Task UpsertOutletMenuItem_ValidatesNegativePrice_MissingEntities_AndSavesOverride()
    {
        var outlet = (await _service.CreateOutletAsync(_tenantId, new UpsertOutletRequest("Airport", "AIR"))).Data!;
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Breads"))).Data!;
        var item = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id))).Data!;
        var actorId = Guid.NewGuid();

        var negative = await _service.UpsertOutletMenuItemAsync(
            _tenantId,
            outlet.Id,
            item.Id,
            new UpsertOutletMenuItemRequest(PriceOverride: -5m),
            actorId);
        Assert.False(negative.Succeeded);
        Assert.Equal(400, negative.StatusCode);

        var missingOutlet = await _service.UpsertOutletMenuItemAsync(
            _tenantId,
            Guid.NewGuid(),
            item.Id,
            new UpsertOutletMenuItemRequest(PriceOverride: 399m),
            actorId);
        Assert.False(missingOutlet.Succeeded);
        Assert.Equal(404, missingOutlet.StatusCode);

        var saved = await _service.UpsertOutletMenuItemAsync(
            _tenantId,
            outlet.Id,
            item.Id,
            new UpsertOutletMenuItemRequest(IsEnabled: true, IsAvailable: false, PriceOverride: 449m, Reason: "Kitchen closed"),
            actorId);
        Assert.True(saved.Succeeded);
        Assert.Equal(449m, saved.Data!.PriceOverride);
        Assert.False(saved.Data.IsAvailable);
        Assert.Equal(actorId, saved.Data.UpdatedBy);
    }

    [Fact]
    public async Task ToggleAvailability_AppendsAuditLog_WithActorAndReason()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Desserts"))).Data!;
        var item = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id))).Data!;
        var actorId = Guid.NewGuid();

        var toggled = await _service.ToggleAvailabilityAsync(
            _tenantId,
            item.Id,
            new ToggleMenuAvailabilityRequest(IsAvailable: false, Reason: "Out of stock for evening shift"),
            actorId);

        Assert.True(toggled.Succeeded);
        Assert.False(toggled.Data!.IsAvailable);

        var logs = await _service.GetAvailabilityLogsAsync(_tenantId, item.Id);
        Assert.True(logs.Succeeded);
        var log = Assert.Single(logs.Data!);
        Assert.True(log.PreviousAvailable);
        Assert.False(log.NewAvailable);
        Assert.Equal("Out of stock for evening shift", log.Reason);
        Assert.Equal(actorId, log.ChangedBy);
    }

    [Fact]
    public async Task ReorderCategories_UpdatesSortOrder_AndRejectsEmptyOrUnknownIds()
    {
        var first = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Starters", SortOrder: 1))).Data!;
        var second = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Mains", SortOrder: 2))).Data!;

        var empty = await _service.ReorderCategoriesAsync(_tenantId, new ReorderMenuCategoriesRequest([]));
        Assert.False(empty.Succeeded);
        Assert.Equal(400, empty.StatusCode);

        var missing = await _service.ReorderCategoriesAsync(
            _tenantId,
            new ReorderMenuCategoriesRequest([new CategorySortOrderItem(Guid.NewGuid(), 0)]));
        Assert.False(missing.Succeeded);
        Assert.Equal(404, missing.StatusCode);

        var reordered = await _service.ReorderCategoriesAsync(
            _tenantId,
            new ReorderMenuCategoriesRequest([
                new CategorySortOrderItem(second.Id, 0),
                new CategorySortOrderItem(first.Id, 1)
            ]));
        Assert.True(reordered.Succeeded);
        Assert.Equal(second.Id, reordered.Data![0].Id);
        Assert.Equal(0, reordered.Data[0].SortOrder);
    }

    [Fact]
    public async Task ArchiveCategory_BlocksWhenActiveItemsExist_AndAllowsAfterItemArchived()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Drinks"))).Data!;
        var item = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id))).Data!;

        var blocked = await _service.SetCategoryArchivedAsync(_tenantId, category.Id, true);
        Assert.False(blocked.Succeeded);
        Assert.Equal(409, blocked.StatusCode);

        await _service.SetMenuItemArchivedAsync(_tenantId, item.Id, true);

        var allowed = await _service.SetCategoryArchivedAsync(_tenantId, category.Id, true);
        Assert.True(allowed.Succeeded);
        Assert.NotNull(allowed.Data!.ArchivedAt);
    }

    [Fact]
    public async Task GetMenuItems_ResolvesEffectiveOutletPriceAndAvailability_AndFiltersByOnly86DietAndSearch()
    {
        var outlet = (await _service.CreateOutletAsync(_tenantId, new UpsertOutletRequest("Airport", "AIR"))).Data!;
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Grill"))).Data!;

        var vegDish = (await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with { Name = "Paneer Tikka", ShortCode = "PTK", DietaryType = "veg", BasePrice = 300m })).Data!;

        var nonVegDish = (await _service.CreateMenuItemAsync(
            _tenantId,
            ValidItemRequest(category.Id) with { Name = "Chicken Seekh", ShortCode = "CSK", DietaryType = "non_veg", BasePrice = 420m })).Data!;

        await _service.UpsertOutletMenuItemAsync(
            _tenantId,
            outlet.Id,
            vegDish.Id,
            new UpsertOutletMenuItemRequest(IsEnabled: true, IsAvailable: false, PriceOverride: 380m),
            Guid.NewGuid());

        var outletView = await _service.GetMenuItemsAsync(_tenantId, outletId: outlet.Id);
        Assert.Equal(2, outletView.Count);

        var resolvedVeg = Assert.Single(outletView, x => x.Id == vegDish.Id);
        Assert.Equal(380m, resolvedVeg.EffectivePrice);
        Assert.False(resolvedVeg.EffectiveAvailable);

        var resolvedNonVeg = Assert.Single(outletView, x => x.Id == nonVegDish.Id);
        Assert.Equal(420m, resolvedNonVeg.EffectivePrice);
        Assert.True(resolvedNonVeg.EffectiveAvailable);

        var only86Items = await _service.GetMenuItemsAsync(_tenantId, outletId: outlet.Id, only86: true);
        Assert.Single(only86Items);
        Assert.Equal(vegDish.Id, only86Items[0].Id);

        var searchMatches = await _service.GetMenuItemsAsync(_tenantId, dietaryType: "non_veg", search: "csk");
        Assert.Single(searchMatches);
        Assert.Equal(nonVegDish.Id, searchMatches[0].Id);
    }

    [Fact]
    public async Task GetMenuItems_ShowsADishAsSoldOutAtEveryOutlet_WhenItIs86dForAllOutlets()
    {
        var outlet = (await _service.CreateOutletAsync(_tenantId, new UpsertOutletRequest("Airport", "AIR"))).Data!;
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Grill"))).Data!;
        var dish = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id))).Data!;
        await _service.UpsertOutletMenuItemAsync(
            _tenantId,
            outlet.Id,
            dish.Id,
            new UpsertOutletMenuItemRequest(IsEnabled: true, IsAvailable: true, PriceOverride: 380m),
            Guid.NewGuid());
        Assert.True((await _service.GetMenuItemsAsync(_tenantId, outletId: outlet.Id))[0].EffectiveAvailable);

        await _service.ToggleAvailabilityAsync(_tenantId, dish.Id, new ToggleMenuAvailabilityRequest(false), Guid.NewGuid());
        Assert.False((await _service.GetMenuItemsAsync(_tenantId, outletId: outlet.Id))[0].EffectiveAvailable);

        await _service.ToggleAvailabilityAsync(_tenantId, dish.Id, new ToggleMenuAvailabilityRequest(true), Guid.NewGuid());
        Assert.True((await _service.GetMenuItemsAsync(_tenantId, outletId: outlet.Id))[0].EffectiveAvailable);
    }

    [Fact]
    public async Task DeleteStation_RemovesAnUnusedStation_AndReportsAMissingOne()
    {
        var station = (await _service.CreateKitchenStationAsync(_tenantId, new UpsertKitchenStationRequest("Tandoor"))).Data!;

        Assert.Equal(204, (await _service.DeleteKitchenStationAsync(_tenantId, station.Id)).StatusCode);
        Assert.Equal(404, (await _service.DeleteKitchenStationAsync(_tenantId, station.Id)).StatusCode);
    }

    [Fact]
    public async Task DeleteStation_IsRefusedWhileDishesUseIt_UnlessTheCallerAcceptsThat()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Grill"))).Data!;
        var station = (await _service.CreateKitchenStationAsync(_tenantId, new UpsertKitchenStationRequest("Tandoor"))).Data!;
        await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id) with { StationId = station.Id });

        var refused = await _service.DeleteKitchenStationAsync(_tenantId, station.Id);
        Assert.Equal(409, refused.StatusCode);
        Assert.Contains("1 dish uses this station", refused.ErrorMessage);
        Assert.Single(await _service.GetKitchenStationsAsync(_tenantId));

        var accepted = await _service.DeleteKitchenStationAsync(_tenantId, station.Id, leaveDishesWithoutStation: true);
        Assert.Equal(204, accepted.StatusCode);
    }

    private static BulkAddDish BulkRow(int row, string category, string name, string? shortCode = null, decimal price = 100m) =>
        new(row, category, ValidItemRequest(Guid.Empty) with { Name = name, ShortCode = shortCode, BasePrice = price });

    [Fact]
    public async Task BulkAdd_AddsDishesAndCreatesEachMissingCategoryOnce()
    {
        await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Main Course"));
        var request = new BulkAddDishesRequest(
        [
            BulkRow(2, "main course", "Dal Makhani", "DM"),
            BulkRow(3, "Starters", "Paneer Tikka"),
            BulkRow(4, "STARTERS", "Hara Bhara Kebab"),
            BulkRow(5, "मिठाई", "Gulab Jamun")
        ]);

        var check = await _service.BulkAddDishesAsync(_tenantId, request with { CheckOnly = true });
        Assert.Empty(check.Data!.Problems);
        Assert.Equal(["Starters", "मिठाई"], check.Data.NewCategories);
        Assert.Empty(await _service.GetMenuItemsAsync(_tenantId));

        var saved = await _service.BulkAddDishesAsync(_tenantId, request);
        Assert.Equal(4, saved.Data!.SavedCount);
        Assert.Equal(4, (await _service.GetMenuItemsAsync(_tenantId)).Count);
        Assert.Equal(["Main Course", "Starters", "मिठाई"], (await _service.GetCategoriesAsync(_tenantId)).Select(c => c.Name));
    }

    [Fact]
    public async Task BulkAdd_ReportsEveryBadRow_AndSavesNothing()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Grill"))).Data!;
        await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id) with { Name = "Seekh Kebab", ShortCode = "SK" });
        var impossible = new UpsertModifierGroupRequest("Dips", MinSelections: 2, MaxSelections: 2, Options: [new("Mint")]);

        var result = (await _service.BulkAddDishesAsync(_tenantId, new BulkAddDishesRequest(
        [
            BulkRow(2, "Grill", "Good dish"),
            BulkRow(3, "Grill", "seekh kebab"),
            BulkRow(4, "Grill", "Tikka", "sk"),
            BulkRow(5, "", "Naan"),
            BulkRow(6, "Grill", "Roti", price: -5m),
            BulkRow(7, "Grill", "Kulcha", price: 1_000_000_000m),
            BulkRow(8, "Grill", new string('x', 201)),
            BulkRow(9, "Grill", "GOOD DISH"),
            new(10, "Grill", BulkRow(10, "Grill", "Platter").Dish with { ModifierGroups = [impossible] })
        ]))).Data!;

        Assert.Equal(0, result.SavedCount);
        Assert.Equal([3, 4, 5, 6, 7, 8, 9, 10], result.Problems.Select(p => p.Row));
        Assert.Contains("already in Grill", result.Problems[0].Message);
        Assert.Contains("Short code 'sk'", result.Problems[1].Message);
        Assert.Single(await _service.GetMenuItemsAsync(_tenantId));
    }

    [Fact]
    public async Task BulkAdd_NeedsAKnownStation_OnceTheRestaurantHasOne()
    {
        var station = (await _service.CreateKitchenStationAsync(_tenantId, new UpsertKitchenStationRequest("Tandoor"))).Data!;
        BulkAddDish At(int row, Guid? stationId) => new(row, "Grill", ValidItemRequest(Guid.Empty) with { Name = $"Dish {row}", ShortCode = null, StationId = stationId });

        var result = (await _service.BulkAddDishesAsync(_tenantId, new BulkAddDishesRequest(
            [At(2, station.Id), At(3, null), At(4, Guid.NewGuid())]))).Data!;

        Assert.Equal([3, 4], result.Problems.Select(p => p.Row));
        Assert.Contains("Choose a kitchen station", result.Problems[0].Message);
        Assert.Contains("not found", result.Problems[1].Message);
    }

    [Fact]
    public async Task BulkAdd_RefusesAnArchivedCategory_AnEmptyList_AndAMenuThatChangedMeanwhile()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Old"))).Data!;
        await _service.SetCategoryArchivedAsync(_tenantId, category.Id, true);
        var archived = await _service.BulkAddDishesAsync(_tenantId, new BulkAddDishesRequest([BulkRow(2, "old", "Tea")]));
        Assert.Contains("archived", Assert.Single(archived.Data!.Problems).Message);

        Assert.Equal(400, (await _service.BulkAddDishesAsync(_tenantId, new BulkAddDishesRequest([]))).StatusCode);

        _repository.RefuseBulkSave = true;
        var conflict = await _service.BulkAddDishesAsync(_tenantId, new BulkAddDishesRequest([BulkRow(2, "New", "Tea")]));
        Assert.Equal(409, conflict.StatusCode);
        Assert.Contains("nothing was saved", conflict.ErrorMessage);
    }

    [Fact]
    public async Task Categories_InHindiNeedNoEnglishName_AndKeepTheirSlugWhenRenamed()
    {
        var created = await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("पनीर"));
        Assert.Equal(201, created.StatusCode);
        Assert.StartsWith("category-", created.Data!.Slug);

        var renamed = await _service.UpdateCategoryAsync(_tenantId, created.Data.Id, new UpsertMenuCategoryRequest("पनीर स्पेशल"));
        Assert.Equal(("पनीर स्पेशल", created.Data.Slug), (renamed.Data!.Name, renamed.Data.Slug));

        var again = await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("पनीर स्पेशल"));
        Assert.Equal(409, again.StatusCode);
        Assert.Contains("already exists", again.ErrorMessage);
    }

    [Fact]
    public async Task SaveDish_RefusesWhatCouldNeverBeOrdered_WithAPlainMessage()
    {
        var category = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Mains"))).Data!;
        var valid = ValidItemRequest(category.Id);
        async Task<string?> Refusal(UpsertMenuItemRequest dish)
        {
            var result = await _service.CreateMenuItemAsync(_tenantId, dish);
            Assert.Equal(400, result.StatusCode);
            return result.ErrorMessage;
        }

        Assert.Contains("at least 2 choices but has only 1", await Refusal(valid with { ModifierGroups = [new("Dips", 2, 2, Options: [new("Mint")])] }));
        Assert.Contains("at least 1 choices but has only 0", await Refusal(valid with { ModifierGroups = [new("Dips", 1, 1)] }));
        Assert.Contains("longer than 200", await Refusal(valid with { Name = new string('x', 201) }));
        Assert.Contains("too large", await Refusal(valid with { BasePrice = 100_000_000m }));

        var dish = (await _service.CreateMenuItemAsync(_tenantId, valid)).Data!;
        var outlet = (await _service.CreateOutletAsync(_tenantId, new UpsertOutletRequest("Airport"))).Data!;
        var outletPrice = await _service.UpsertOutletMenuItemAsync(_tenantId, outlet.Id, dish.Id, new(PriceOverride: 100_000_000m), null);
        Assert.Equal(400, outletPrice.StatusCode);
    }

    [Fact]
    public async Task ArchivedCategory_TakesNoNewDishes_AndItsDishesStayArchived()
    {
        var old = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Old"))).Data!;
        var current = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Current"))).Data!;
        var archived = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(old.Id))).Data!;
        await _service.SetMenuItemArchivedAsync(_tenantId, archived.Id, true);
        await _service.SetCategoryArchivedAsync(_tenantId, old.Id, true);

        Assert.Equal(409, (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(old.Id) with { ShortCode = "NEW" })).StatusCode);
        var dish = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(current.Id) with { ShortCode = "CUR" })).Data!;
        Assert.Equal(409, (await _service.UpdateMenuItemAsync(_tenantId, dish.Id, ValidItemRequest(old.Id) with { ShortCode = "CUR" })).StatusCode);

        var restored = await _service.SetMenuItemArchivedAsync(_tenantId, archived.Id, false);
        Assert.Equal(409, restored.StatusCode);
        Assert.Contains("'Old' is archived", restored.ErrorMessage);
        // Its own details can still be corrected.
        Assert.True((await _service.UpdateMenuItemAsync(_tenantId, archived.Id, ValidItemRequest(old.Id))).Succeeded);
    }

    [Fact]
    public async Task BulkEdit_ChangesPricesOfDishesAndVariants_OnlyAfterACheck()
    {
        var plain = await AddDishAsync("Dal", 107);
        var sized = await AddDishAsync("Biryani", 200, new("Half", 150), new("Full", 283));
        var free = await AddDishAsync("Papad", 0);
        var open = await SaveDishAsync("Fish", 500, isOpenPrice: true, []);
        var request = Edit(plain, sized, free, open) with { PriceChange = new("percent", 10, RoundTo: 5) };

        var check = (await _service.BulkEditDishesAsync(_tenantId, request with { CheckOnly = true }, null)).Data!;
        Assert.Equal(
            [("Dal", 107m, 120m), ("Biryani", 200m, 220m), ("Biryani (Half)", 150m, 165m), ("Biryani (Full)", 283m, 310m)],
            check.Prices.Select(p => (p.Name, p.OldPrice, p.NewPrice)));
        Assert.Equal(107, (await _service.GetMenuItemByIdAsync(_tenantId, plain.Id)).Data!.BasePrice);

        Assert.Equal(4, (await _service.BulkEditDishesAsync(_tenantId, request, null)).Data!.SavedCount);
        Assert.Equal([165m, 310m], (await _service.GetMenuItemByIdAsync(_tenantId, sized.Id)).Data!.Variants.Select(v => v.Price));

        // Sending it again would raise the prices twice, so the old versions are refused.
        var twice = (await _service.BulkEditDishesAsync(_tenantId, request, null)).Data!;
        Assert.Equal((0, 4), (twice.SavedCount, twice.Problems.Count));
        Assert.Contains("changed by someone else", twice.Problems[0].Message);
    }

    [Fact]
    public async Task BulkEdit_SavesNothing_WhenOneDishWouldBeFree()
    {
        var cheap = await AddDishAsync("Roti", 15);
        var dear = await AddDishAsync("Naan", 60);

        var result = (await _service.BulkEditDishesAsync(_tenantId, Edit(cheap, dear) with { PriceChange = new("amount", -20) }, null)).Data!;

        Assert.Equal(0, result.SavedCount);
        Assert.Contains("Roti would cost -5.00", Assert.Single(result.Problems).Message);
        Assert.Equal(60, (await _service.GetMenuItemByIdAsync(_tenantId, dear.Id)).Data!.BasePrice);
    }

    [Fact]
    public async Task BulkEdit_RefusesUnknownChoicesAndEmptyRequests()
    {
        var dish = await AddDishAsync("Dal", 100);
        async Task<int> Status(BulkEditDishesRequest request) => (await _service.BulkEditDishesAsync(_tenantId, request, null)).StatusCode;

        Assert.Equal(400, await Status(Edit(dish)));
        Assert.Equal(400, await Status(Edit() with { IsAvailable = false }));
        Assert.Equal(400, await Status(Edit(dish, dish) with { IsAvailable = false }));
        Assert.Equal(400, await Status(Edit(dish) with { PriceChange = new("double", 2) }));
        Assert.Equal(400, await Status(Edit(dish) with { PriceChange = new("percent", 0) }));
        Assert.Equal(404, await Status(Edit(dish) with { CategoryId = Guid.NewGuid() }));
        Assert.Equal(404, await Status(Edit(dish) with { StationId = Guid.NewGuid() }));
        Assert.Equal(404, await Status(Edit(dish) with { IsAvailable = false, OutletId = Guid.NewGuid() }));

        _repository.RefuseBulkSave = true;
        Assert.Equal(409, await Status(Edit(dish) with { IsAvailable = false }));
    }

    [Fact]
    public async Task BulkEdit_ExplainsDishesThatCannotBeChanged()
    {
        var outlet = (await _service.CreateOutletAsync(_tenantId, new UpsertOutletRequest("Airport"))).Data!;
        var soldOut = await AddDishAsync("Dal", 100);
        var gone = await AddDishAsync("Naan", 60);
        await _service.SetMenuItemArchivedAsync(_tenantId, gone.Id, true);
        soldOut = (await _service.ToggleAvailabilityAsync(_tenantId, soldOut.Id, new(false), null)).Data!;

        var result = (await _service.BulkEditDishesAsync(_tenantId, Edit(soldOut, gone) with { IsAvailable = true, OutletId = outlet.Id }, null)).Data!;

        Assert.Equal(0, result.SavedCount);
        Assert.Contains("sold out at every outlet", result.Problems[0].Message);
        Assert.Contains("archived or deleted", result.Problems[1].Message);
    }

    private Task<MenuItemDto> AddDishAsync(string name, decimal price, params UpsertMenuItemVariantRequest[] variants) =>
        SaveDishAsync(name, price, false, variants);

    private async Task<MenuItemDto> SaveDishAsync(string name, decimal price, bool isOpenPrice, UpsertMenuItemVariantRequest[] variants)
    {
        var category = (await _service.GetCategoriesAsync(_tenantId)).FirstOrDefault()
            ?? (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Mains"))).Data!;
        return (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(category.Id) with
        {
            Name = name, ShortCode = null, BasePrice = price, IsOpenPrice = isOpenPrice, Variants = variants
        })).Data!;
    }

    private static BulkEditDishesRequest Edit(params MenuItemDto[] dishes) =>
        new(dishes.Select(dish => new BulkEditDish(dish.Id, dish.UpdatedAt)).ToArray());

    [Fact]
    public async Task TenantIsolation_OtherTenantCannotReadOrMutateMenu()
    {
        var otherTenantId = Guid.NewGuid();
        var cat = (await _service.CreateCategoryAsync(_tenantId, new UpsertMenuCategoryRequest("Chef Specials"))).Data!;
        var item = (await _service.CreateMenuItemAsync(_tenantId, ValidItemRequest(cat.Id))).Data!;

        Assert.Empty(await _service.GetMenuItemsAsync(otherTenantId));
        var otherLookup = await _service.GetMenuItemByIdAsync(otherTenantId, item.Id);
        Assert.False(otherLookup.Succeeded);
        Assert.Equal(404, otherLookup.StatusCode);

        var otherToggle = await _service.ToggleAvailabilityAsync(
            otherTenantId,
            item.Id,
            new ToggleMenuAvailabilityRequest(false, Reason: "Unauthorized"),
            Guid.NewGuid());
        Assert.False(otherToggle.Succeeded);
        Assert.Equal(404, otherToggle.StatusCode);
    }

    private static UpsertMenuItemRequest ValidItemRequest(Guid categoryId) => new(
        CategoryId: categoryId,
        StationId: null,
        Name: "Paneer Tikka",
        ShortCode: "PTK",
        Description: "Smoked cottage cheese",
        ImageUrl: null,
        DietaryType: "veg",
        IsBestseller: true,
        IsAvailable: true,
        BasePrice: 320m,
        CostPrice: 95m,
        PrepTimeMinutes: 15,
        TaxCategory: "gst_5");

    internal sealed class InMemoryMenuRepository : IMenuRepository
    {
        private readonly List<OutletDto> _outlets = [];
        private readonly List<KitchenStationDto> _stations = [];
        private readonly List<MenuCategoryDto> _categories = [];
        private readonly List<MenuItemDto> _items = [];
        private readonly List<OutletMenuItemOverrideDto> _overrides = [];
        private readonly List<MenuAvailabilityLogDto> _logs = [];

        public Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<OutletDto>>(_outlets.Where(x => x.TenantId == tenantId).ToList());

        public Task<OutletDto?> GetOutletByIdAsync(Guid tenantId, Guid outletId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_outlets.FirstOrDefault(x => x.TenantId == tenantId && x.Id == outletId));

        public Task<bool> OutletCodeExistsAsync(Guid tenantId, string code, Guid? excludeOutletId = null, CancellationToken cancellationToken = default) =>
            Task.FromResult(_outlets.Any(x => x.TenantId == tenantId && x.Code == code && x.Id != excludeOutletId));

        public Task<OutletDto> CreateOutletAsync(Guid tenantId, UpsertOutletRequest request, CancellationToken cancellationToken = default)
        {
            var now = DateTimeOffset.UtcNow;
            var dto = new OutletDto(Guid.NewGuid(), tenantId, request.Name, request.Code, request.IsActive, now, now);
            _outlets.Add(dto);
            return Task.FromResult(dto);
        }

        public Task<OutletDto?> UpdateOutletAsync(Guid tenantId, Guid outletId, UpsertOutletRequest request, CancellationToken cancellationToken = default)
        {
            var idx = _outlets.FindIndex(x => x.TenantId == tenantId && x.Id == outletId);
            if (idx < 0) return Task.FromResult<OutletDto?>(null);
            var updated = _outlets[idx] with { Name = request.Name, Code = request.Code, IsActive = request.IsActive, UpdatedAt = DateTimeOffset.UtcNow };
            _outlets[idx] = updated;
            return Task.FromResult<OutletDto?>(updated);
        }

        public Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(Guid tenantId, Guid? outletId = null, CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<KitchenStationDto>>(_stations.Where(x => x.TenantId == tenantId && (outletId == null || x.OutletId == outletId)).ToList());

        public Task<KitchenStationDto?> GetKitchenStationByIdAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_stations.FirstOrDefault(x => x.TenantId == tenantId && x.Id == stationId));

        public Task<bool> KitchenStationNameExistsAsync(Guid tenantId, Guid? outletId, string name, Guid? excludeStationId = null, CancellationToken cancellationToken = default) =>
            Task.FromResult(_stations.Any(x => x.TenantId == tenantId && x.OutletId == outletId && x.Name.Equals(name, StringComparison.OrdinalIgnoreCase) && x.Id != excludeStationId));

        public Task<KitchenStationDto> CreateKitchenStationAsync(Guid tenantId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default)
        {
            var now = DateTimeOffset.UtcNow;
            var dto = new KitchenStationDto(Guid.NewGuid(), tenantId, request.OutletId, request.Name, request.SortOrder, request.IsActive, now, now);
            _stations.Add(dto);
            return Task.FromResult(dto);
        }

        public Task<KitchenStationDto?> UpdateKitchenStationAsync(Guid tenantId, Guid stationId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default)
        {
            var idx = _stations.FindIndex(x => x.TenantId == tenantId && x.Id == stationId);
            if (idx < 0) return Task.FromResult<KitchenStationDto?>(null);
            var updated = _stations[idx] with { OutletId = request.OutletId, Name = request.Name, SortOrder = request.SortOrder, IsActive = request.IsActive, UpdatedAt = DateTimeOffset.UtcNow };
            _stations[idx] = updated;
            return Task.FromResult<KitchenStationDto?>(updated);
        }

        public Task<int> CountDishesAtStationAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.Count(x => x.TenantId == tenantId && x.StationId == stationId && x.ArchivedAt is null));

        public Task<bool> DeleteKitchenStationAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_stations.RemoveAll(x => x.TenantId == tenantId && x.Id == stationId) > 0);

        public Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(Guid tenantId, bool includeArchived = false, CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<MenuCategoryDto>>(_categories.Where(x => x.TenantId == tenantId && (includeArchived || x.ArchivedAt == null)).ToList());

        public Task<MenuCategoryDto?> GetCategoryByIdAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_categories.FirstOrDefault(x => x.TenantId == tenantId && x.Id == categoryId));

        public Task<bool> CategorySlugExistsAsync(Guid tenantId, string slug, Guid? excludeCategoryId = null, CancellationToken cancellationToken = default) =>
            Task.FromResult(_categories.Any(x => x.TenantId == tenantId && x.Slug == slug && x.Id != excludeCategoryId));

        public Task<MenuCategoryDto> CreateCategoryAsync(Guid tenantId, UpsertMenuCategoryRequest request, string normalizedSlug, CancellationToken cancellationToken = default)
        {
            var now = DateTimeOffset.UtcNow;
            var dto = new MenuCategoryDto(Guid.NewGuid(), tenantId, request.Name, normalizedSlug, request.Description, request.SortOrder, request.IsActive, null, now, now);
            _categories.Add(dto);
            return Task.FromResult(dto);
        }

        public Task<MenuCategoryDto?> UpdateCategoryAsync(Guid tenantId, Guid categoryId, UpsertMenuCategoryRequest request, string normalizedSlug, CancellationToken cancellationToken = default)
        {
            var idx = _categories.FindIndex(x => x.TenantId == tenantId && x.Id == categoryId);
            if (idx < 0) return Task.FromResult<MenuCategoryDto?>(null);
            var updated = _categories[idx] with { Name = request.Name, Slug = normalizedSlug, Description = request.Description, SortOrder = request.SortOrder, IsActive = request.IsActive, UpdatedAt = DateTimeOffset.UtcNow };
            _categories[idx] = updated;
            return Task.FromResult<MenuCategoryDto?>(updated);
        }

        public Task<MenuCategoryDto?> SetCategoryArchivedAsync(Guid tenantId, Guid categoryId, bool archived, CancellationToken cancellationToken = default)
        {
            var idx = _categories.FindIndex(x => x.TenantId == tenantId && x.Id == categoryId);
            if (idx < 0) return Task.FromResult<MenuCategoryDto?>(null);
            var updated = _categories[idx] with { ArchivedAt = archived ? DateTimeOffset.UtcNow : null, IsActive = !archived, UpdatedAt = DateTimeOffset.UtcNow };
            _categories[idx] = updated;
            return Task.FromResult<MenuCategoryDto?>(updated);
        }

        public Task<IReadOnlyList<MenuCategoryDto>> ReorderCategoriesAsync(Guid tenantId, IReadOnlyList<CategorySortOrderItem> items, CancellationToken cancellationToken = default)
        {
            var orderMap = items.ToDictionary(x => x.CategoryId, x => x.SortOrder);
            for (var i = 0; i < _categories.Count; i++)
            {
                if (_categories[i].TenantId == tenantId && orderMap.TryGetValue(_categories[i].Id, out var sort))
                {
                    _categories[i] = _categories[i] with { SortOrder = sort, UpdatedAt = DateTimeOffset.UtcNow };
                }
            }

            return Task.FromResult<IReadOnlyList<MenuCategoryDto>>(
                _categories.Where(x => x.TenantId == tenantId).OrderBy(x => x.SortOrder).ThenBy(x => x.Name).ToList());
        }

        public Task<bool> CategoryHasActiveItemsAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.Any(x => x.TenantId == tenantId && x.CategoryId == categoryId && x.ArchivedAt == null));

        public Task<bool> CategoryHasItemsAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.Any(x => x.TenantId == tenantId && x.CategoryId == categoryId));

        public Task<bool> DeleteCategoryAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_categories.RemoveAll(x => x.TenantId == tenantId && x.Id == categoryId) > 0);

        public Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(
            Guid tenantId,
            Guid? categoryId = null,
            Guid? outletId = null,
            bool includeArchived = false,
            string? dietaryType = null,
            bool only86 = false,
            string? search = null,
            CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<MenuItemDto>>(
                _items.Where(x => x.TenantId == tenantId && (categoryId == null || x.CategoryId == categoryId) && (includeArchived || x.ArchivedAt == null))
                    .Select(x => x with { OutletOverrides = _overrides.Where(o => o.MenuItemId == x.Id).ToList() })
                    .ToList());

        public Task<MenuItemDto?> GetMenuItemByIdAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.FirstOrDefault(x => x.TenantId == tenantId && x.Id == itemId));

        public Task<bool> ShortCodeExistsAsync(Guid tenantId, string shortCode, Guid? excludeItemId = null, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.Any(x => x.TenantId == tenantId && x.ShortCode == shortCode && x.Id != excludeItemId));

        public Task<MenuItemDto> CreateMenuItemAsync(Guid tenantId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default)
        {
            var itemId = Guid.NewGuid();
            var dto = BuildMenuItem(tenantId, itemId, request);
            _items.Add(dto);
            return Task.FromResult(dto);
        }

        /// <summary>Set to act as if another person changed the menu between the check and the save.</summary>
        public bool RefuseBulkSave { get; set; }

        public async Task<bool> TryAddDishesAsync(Guid tenantId, IReadOnlyList<NewMenuCategory> categories, IReadOnlyList<UpsertMenuItemRequest> dishes, CancellationToken cancellationToken = default)
        {
            if (RefuseBulkSave) return false;
            var now = DateTimeOffset.UtcNow;
            _categories.AddRange(categories.Select(c => new MenuCategoryDto(c.Id, tenantId, c.Name, c.Slug, null, c.SortOrder, true, null, now, now)));
            foreach (var dish in dishes) await CreateMenuItemAsync(tenantId, dish, cancellationToken);
            return true;
        }

        public Task<bool> TryEditDishesAsync(Guid tenantId, BulkEditDishesRequest request, IReadOnlyList<BulkNewPrice> prices, Guid? actorUserId, CancellationToken cancellationToken = default)
        {
            if (RefuseBulkSave) return Task.FromResult(false);
            foreach (var id in request.Dishes.Select(d => d.Id))
            {
                var idx = _items.FindIndex(x => x.TenantId == tenantId && x.Id == id);
                decimal PriceOf(Guid? variantId, decimal current) =>
                    prices.FirstOrDefault(p => p.DishId == id && p.VariantId == variantId)?.NewPrice ?? current;
                _items[idx] = _items[idx] with
                {
                    CategoryId = request.CategoryId ?? _items[idx].CategoryId,
                    StationId = request.StationId ?? _items[idx].StationId,
                    IsAvailable = request.OutletId is null ? request.IsAvailable ?? _items[idx].IsAvailable : _items[idx].IsAvailable,
                    BasePrice = PriceOf(null, _items[idx].BasePrice),
                    Variants = _items[idx].Variants.Select(v => v with { Price = PriceOf(v.Id, v.Price) }).ToList(),
                    UpdatedAt = _items[idx].UpdatedAt.AddSeconds(1)
                };
            }
            return Task.FromResult(true);
        }

        public Task<MenuItemDto?> UpdateMenuItemAsync(Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default)
        {
            var idx = _items.FindIndex(x => x.TenantId == tenantId && x.Id == itemId);
            if (idx < 0) return Task.FromResult<MenuItemDto?>(null);
            var dto = BuildMenuItem(tenantId, itemId, request);
            _items[idx] = dto;
            return Task.FromResult<MenuItemDto?>(dto);
        }

        public Task<MenuItemDto?> SetMenuItemArchivedAsync(Guid tenantId, Guid itemId, bool archived, CancellationToken cancellationToken = default)
        {
            var idx = _items.FindIndex(x => x.TenantId == tenantId && x.Id == itemId);
            if (idx < 0) return Task.FromResult<MenuItemDto?>(null);
            var updated = _items[idx] with { ArchivedAt = archived ? DateTimeOffset.UtcNow : null, IsAvailable = !archived, UpdatedAt = DateTimeOffset.UtcNow };
            _items[idx] = updated;
            return Task.FromResult<MenuItemDto?>(updated);
        }

        public Task<bool> DeleteMenuItemAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default) =>
            Task.FromResult(_items.RemoveAll(x => x.TenantId == tenantId && x.Id == itemId) > 0);

        public Task<OutletMenuItemOverrideDto> UpsertOutletMenuItemAsync(
            Guid tenantId,
            Guid outletId,
            Guid menuItemId,
            UpsertOutletMenuItemRequest request,
            Guid? actorUserId,
            CancellationToken cancellationToken = default)
        {
            var dto = new OutletMenuItemOverrideDto(Guid.NewGuid(), tenantId, outletId, menuItemId, request.IsEnabled, request.IsAvailable, request.PriceOverride, actorUserId, DateTimeOffset.UtcNow);
            _overrides.RemoveAll(x => x.TenantId == tenantId && x.OutletId == outletId && x.MenuItemId == menuItemId);
            _overrides.Add(dto);
            return Task.FromResult(dto);
        }

        public Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(
            Guid tenantId,
            Guid menuItemId,
            ToggleMenuAvailabilityRequest request,
            Guid? actorUserId,
            CancellationToken cancellationToken = default)
        {
            var idx = _items.FindIndex(x => x.TenantId == tenantId && x.Id == menuItemId);
            if (idx < 0)
            {
                return Task.FromResult(new MenuResult<MenuItemDto>(false, 404, "Menu item not found."));
            }

            var current = _items[idx];
            _logs.Add(new MenuAvailabilityLogDto(Guid.NewGuid(), tenantId, request.OutletId, menuItemId, request.VariantId, current.IsAvailable, request.IsAvailable, request.Reason, actorUserId, DateTimeOffset.UtcNow));
            var updated = current with { IsAvailable = request.IsAvailable, UpdatedAt = DateTimeOffset.UtcNow };
            _items[idx] = updated;
            return Task.FromResult(new MenuResult<MenuItemDto>(true, 200, Data: updated));
        }

        public Task<IReadOnlyList<MenuAvailabilityLogDto>> GetAvailabilityLogsAsync(Guid tenantId, Guid menuItemId, CancellationToken cancellationToken = default) =>
            Task.FromResult<IReadOnlyList<MenuAvailabilityLogDto>>(_logs.Where(x => x.TenantId == tenantId && x.MenuItemId == menuItemId).ToList());

        private MenuItemDto BuildMenuItem(Guid tenantId, Guid itemId, UpsertMenuItemRequest request)
        {
            var now = DateTimeOffset.UtcNow;
            var categoryName = _categories.FirstOrDefault(c => c.Id == request.CategoryId)?.Name ?? "Category";
            var stationName = _stations.FirstOrDefault(s => s.Id == request.StationId)?.Name;
            var variants = (request.Variants ?? []).Select(v => new MenuItemVariantDto(Guid.NewGuid(), tenantId, itemId, v.Name, v.Price, v.CostPrice, v.Sku, v.SortOrder, v.IsAvailable)).ToList();
            var groups = (request.ModifierGroups ?? []).Select(g =>
            {
                var groupId = Guid.NewGuid();
                var opts = (g.Options ?? []).Select(o => new ModifierOptionDto(Guid.NewGuid(), tenantId, groupId, o.Name, o.Price, o.DietaryType, o.IsAvailable, o.SortOrder)).ToList();
                return new ModifierGroupDto(groupId, tenantId, itemId, g.Name, g.MinSelections, g.MaxSelections, g.SortOrder, opts);
            }).ToList();

            return new MenuItemDto(itemId, tenantId, request.CategoryId, categoryName, request.StationId, stationName, request.Name, request.ShortCode, request.Description, request.ImageUrl, request.DietaryType, request.IsBestseller, request.IsAvailable, request.BasePrice, request.CostPrice, request.PrepTimeMinutes, request.TaxCategory, null, now, now, variants, groups, _overrides.Where(o => o.MenuItemId == itemId).ToList(), IsOpenPrice: request.IsOpenPrice == true);
        }
    }
}
