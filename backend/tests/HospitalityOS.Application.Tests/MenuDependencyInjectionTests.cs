using HospitalityOS.Api.Controllers;
using HospitalityOS.Application;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class MenuDependencyInjectionTests
{
    [Fact]
    public void MenuServicesAndControllersResolveInRequestScope()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["Supabase:Url"] = "https://tests.example",
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Database=tests"
            }).Build();

        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(configuration);
        services.AddLogging();
        services.AddApplication().AddInfrastructure(configuration);

        using var provider = services.BuildServiceProvider(validateScopes: true);
        using var scope = provider.CreateScope();
        var scopedServices = scope.ServiceProvider;

        var menuService = Assert.IsType<MenuService>(scopedServices.GetRequiredService<IMenuService>());
        Assert.Same(menuService, scopedServices.GetRequiredService<IMenuService>());
        using var otherScope = provider.CreateScope();
        Assert.NotSame(menuService, otherScope.ServiceProvider.GetRequiredService<IMenuService>());

        ActivatorUtilities.CreateInstance<OutletsController>(scopedServices);
        ActivatorUtilities.CreateInstance<KitchenStationsController>(scopedServices);
        ActivatorUtilities.CreateInstance<MenuCategoriesController>(scopedServices);
        ActivatorUtilities.CreateInstance<MenuItemsController>(scopedServices);
    }
}
