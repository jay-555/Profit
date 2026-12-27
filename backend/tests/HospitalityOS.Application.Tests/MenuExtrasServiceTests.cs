using HospitalityOS.Application.Tests;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using Xunit;

/// <summary>What the menu refuses for shared add-ons, timed menus, HSN codes, packing and combos, with the message a person sees.</summary>
public sealed class MenuExtrasServiceTests
{
    private static readonly Guid Tenant = Guid.NewGuid();
    private static readonly SaveSharedAddonGroupRequest Dips = new("Dips", 0, 1, [new("Mint", 10)], []);
    private static readonly SaveTimedMenuRequest Breakfast = new("Breakfast", [1, 2], new(7, 0), new(11, 0), [Guid.Empty]);

    [Theory]
    [InlineData("99633", "An HSN code has 4, 6 or 8 digits, such as 996331.")]
    [InlineData("ABCD", "An HSN code has 4, 6 or 8 digits, such as 996331.")]
    [InlineData("9963 31", null)]
    [InlineData("", null)]
    public async Task AnHsnCodeHasFourSixOrEightDigits(string code, string? problem)
    {
        var (menu, category) = await MenuAsync();
        Assert.Equal(problem, (await menu.CreateMenuItemAsync(Tenant, Dish(category) with { HsnCode = code })).ErrorMessage);
    }

    [Fact]
    public async Task APackingChargeCannotBeNegative()
    {
        var (menu, category) = await MenuAsync();
        Assert.Equal("Packing charge must be zero or more.",
            (await menu.CreateMenuItemAsync(Tenant, Dish(category) with { PackingCharge = -1 })).ErrorMessage);
    }

    [Fact]
    public async Task AComboNeedsDishesThatStaffCanSellWithoutAQuestion()
    {
        var (menu, category) = await MenuAsync();
        async Task<string?> Problem(Func<UpsertMenuItemRequest, UpsertMenuItemRequest> change) =>
            (await menu.CreateMenuItemAsync(Tenant, change(Dish(category, "Meal")))).ErrorMessage;
        var naan = (await menu.CreateMenuItemAsync(Tenant, Dish(category, "Naan"))).Data!;

        Assert.Null(await Problem(dish => dish with { ComboItems = [new(naan.Id, null, 2)] }));
        Assert.Equal("Each dish in a combo needs a quantity from 1 to 20.", await Problem(dish => dish with { ComboItems = [new(naan.Id, null, 0)] }));
        Assert.Equal("A dish is in the combo twice. Raise its quantity instead.", await Problem(dish => dish with { ComboItems = [new(naan.Id), new(naan.Id)] }));
        Assert.Equal("A combo cannot have variants. Make one combo for each size.",
            await Problem(dish => dish with { Variants = [new("Full", 10)], ComboItems = [new(naan.Id)] }));
        Assert.Equal("A dish in the combo was archived or deleted. Take it out of the combo.",
            await Problem(dish => dish with { ComboItems = [new(Guid.NewGuid())] }));
        Assert.StartsWith("The chosen variant of Naan", await Problem(dish => dish with { ComboItems = [new(naan.Id, Guid.NewGuid())] }));
    }

    [Fact]
    public async Task ASharedGroupOnADishNeedsNoOptionsOfItsOwn()
    {
        var (menu, category) = await MenuAsync();
        var saved = await menu.CreateMenuItemAsync(Tenant, Dish(category) with { ModifierGroups = [new("", 2, 1, SharedGroupId: Guid.NewGuid())] });
        Assert.True(saved.Succeeded, saved.ErrorMessage);
    }

    [Fact]
    public async Task ASharedGroupIsCheckedBeforeItReachesEveryDish()
    {
        var extras = Extras();
        async Task<string?> Problem(SaveSharedAddonGroupRequest group) => (await extras.SaveSharedAddonGroupAsync(Tenant, null, group)).ErrorMessage;

        Assert.Null(await Problem(Dips));
        Assert.StartsWith("Enter a group name", await Problem(Dips with { Name = " " }));
        Assert.StartsWith("Add between 1 and", await Problem(Dips with { Options = [] }));
        Assert.Equal("The group asks for at least 2 choices but has only 1.", await Problem(Dips with { MinSelections = 2, MaxSelections = 2 }));
        Assert.StartsWith("The most a customer can choose", await Problem(Dips with { MaxSelections = 0 }));
        Assert.Equal("Two add-ons in the group have the same name.", await Problem(Dips with { Options = [new("Mint"), new("mint ")] }));
        Assert.Equal("A chosen dish was deleted. Reload the page.", await Problem(Dips with { Name = "Sauces", DishIds = [Guid.NewGuid()] }));
        Assert.Equal("A shared add-on group named 'dips' already exists.", await Problem(Dips with { Name = "dips" }));
    }

    [Fact]
    public async Task ATimedMenuNeedsADayTwoTimesAndADish()
    {
        var extras = Extras();
        async Task<string?> Problem(SaveTimedMenuRequest menu) => (await extras.SaveTimedMenuAsync(Tenant, null, menu)).ErrorMessage;

        Assert.Equal("Choose at least one day.", await Problem(Breakfast with { Days = [] }));
        Assert.Equal("Choose at least one day.", await Problem(Breakfast with { Days = [7] }));
        Assert.Equal("The start and end time are the same. Choose when this menu ends.", await Problem(Breakfast with { EndsAt = Breakfast.StartsAt }));
        Assert.Equal("Choose at least one dish.", await Problem(Breakfast with { DishIds = [] }));
    }

    [Fact]
    public async Task BeforeTheDatabaseUpdateEveryPageSaysWhatIsMissing()
    {
        var extras = Extras(updated: false);
        Assert.Equal((503, MenuExtrasService.UpdateNeeded), Answer(await extras.GetSharedAddonGroupsAsync(Tenant)));
        Assert.Equal((503, MenuExtrasService.UpdateNeeded), Answer(await extras.GetTimedMenusAsync(Tenant)));
        Assert.Equal((503, MenuExtrasService.UpdateNeeded), Answer(await extras.SaveAreaPricesAsync(Tenant, Guid.NewGuid(), new([]))));
    }

    private static (int, string?) Answer<T>(MenuResult<T> result) => (result.StatusCode, result.ErrorMessage);

    private static UpsertMenuItemRequest Dish(Guid category, string name = "Dal") =>
        new(category, null, name, null, null, null, "veg", false, true, 100, 0, 15, "food");

    private static async Task<(MenuService Menu, Guid Category)> MenuAsync()
    {
        var menu = new MenuService(new MenuServiceTests.InMemoryMenuRepository());
        return (menu, (await menu.CreateCategoryAsync(Tenant, new("Mains"))).Data!.Id);
    }

    private static MenuExtrasService Extras(bool updated = true) =>
        new(new InMemoryExtras(updated), new MenuServiceTests.InMemoryMenuRepository());

    private sealed class InMemoryExtras(bool updated) : IMenuExtrasRepository
    {
        private readonly List<SharedAddonGroupDto> groups = [];

        private T IfUpdated<T>(T value) => updated ? value : throw new MenuExtrasUnavailableException();

        public Task<IReadOnlyList<SharedAddonGroupDto>> GetSharedAddonGroupsAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(IfUpdated<IReadOnlyList<SharedAddonGroupDto>>(groups));

        public Task<SharedAddonGroupDto?> SaveSharedAddonGroupAsync(Guid tenantId, Guid? id, SaveSharedAddonGroupRequest request, CancellationToken cancellationToken = default)
        {
            groups.Add(new(Guid.NewGuid(), request.Name, request.MinSelections, request.MaxSelections, [], request.DishIds ?? []));
            return Task.FromResult<SharedAddonGroupDto?>(groups[^1]);
        }

        public Task<bool> DeleteSharedAddonGroupAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task<IReadOnlyList<TimedMenuDto>> GetTimedMenusAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(IfUpdated<IReadOnlyList<TimedMenuDto>>([]));
        public Task<TimedMenuDto?> SaveTimedMenuAsync(Guid tenantId, Guid? id, SaveTimedMenuRequest request, CancellationToken cancellationToken = default) =>
            Task.FromResult<TimedMenuDto?>(null);
        public Task<bool> DeleteTimedMenuAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) => Task.FromResult(false);
        public Task<bool> TimeZoneWorksAsync(Guid tenantId, CancellationToken cancellationToken = default) => Task.FromResult(true);
        public Task<IReadOnlyList<AreaPricesDto>> GetAreaPricesAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(IfUpdated<IReadOnlyList<AreaPricesDto>>([]));
        public Task<AreaPricesDto?> SaveAreaPricesAsync(Guid tenantId, Guid areaId, IReadOnlyList<AreaPriceDto> prices, CancellationToken cancellationToken = default) =>
            Task.FromResult(IfUpdated<AreaPricesDto?>(null));
    }
}
