using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Routing;
using System.Reflection;
using Xunit;

public sealed class CustomerRulesTests
{
    private static readonly DateOnly Today = new(2026, 12, 20);

    [Theory]
    [InlineData(null, null, null)]
    [InlineData("  ", null, null)]
    [InlineData("3210", "3210", null)]
    [InlineData("+91 98765-43210", "919876543210", null)]
    [InlineData("Meera", null, "Meera")]
    [InlineData(" ravi k ", null, "ravi k")]
    public void SearchIsByPhoneDigitsOrByName(string? query, string? digits, string? name)
        => Assert.Equal<(string?, string?)?>((digits, name), CustomerRules.ParseQuery(query));

    [Theory]
    [InlineData("12")]
    [InlineData("+9")]
    [InlineData("name\nwith newline")]
    public void SearchRefusesTooFewDigitsAndControlCharacters(string query)
        => Assert.Null(CustomerRules.ParseQuery(query));

    [Fact]
    public void SearchRefusesVeryLongText() => Assert.Null(CustomerRules.ParseQuery(new string('a', CustomerRules.MaxQuery + 1)));

    [Fact]
    public void ProfileEditIsCleanedUp()
    {
        var (update, error) = CustomerRules.Validate(new("  Meera  ", " Meera@Example.COM ", new DateOnly(1990, 1, 2), null, 3), Today);
        Assert.Null(error);
        Assert.Equal(new CustomerUpdate("Meera", "meera@example.com", new DateOnly(1990, 1, 2), null, 3), update);
        Assert.Equal(new CustomerUpdate(null, null, null, null, 0), CustomerRules.Validate(new(" ", "", null, null, 0), Today).Update);
    }

    [Theory]
    [InlineData(null, null, null, "Reload")]
    [InlineData("x", "no-at-sign", 1L, "email")]
    [InlineData("x", "a@b@c", 1L, "email")]
    [InlineData("x", "a b@c.d", 1L, "email")]
    public void ProfileEditRefusesBadInput(string? name, string? email, long? version, string reason)
        => Assert.Contains(reason, CustomerRules.Validate(new(name, email, null, null, version), Today).Error);

    [Fact]
    public void ProfileEditRefusesFutureAndAncientDates()
    {
        Assert.NotNull(CustomerRules.Validate(new("x", null, Today.AddDays(1), null, 1), Today).Error);
        Assert.NotNull(CustomerRules.Validate(new("x", null, null, new DateOnly(1899, 12, 31), 1), Today).Error);
        Assert.NotNull(CustomerRules.Validate(new(new string('a', 121), null, null, null, 1), Today).Error);
        Assert.Null(CustomerRules.Validate(new("x", null, Today, Today, 1), Today).Error);
    }

    [Fact]
    public void PhoneIsMaskedToTheLastFourDigits() => Assert.Equal("••••3210", CustomerRules.Mask("+919876543210"));

    [Fact]
    public void CustomersPageNeedsReadAndEditingNeedsManage()
    {
        var type = typeof(CustomersController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyNames.RequireTenant);
        Assert.True(type.GetCustomAttribute<RequireOutletAttribute>()?.AllowAssigned);
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any()).ToArray();
        Assert.Equal(4, actions.Length);
        Assert.All(actions, action => Assert.Equal(
            action.Name == nameof(CustomersController.Update) ? Permissions.CustomersManage : Permissions.CustomersRead,
            Assert.Single(action.GetCustomAttributes<RequirePermissionAttribute>()).Policy));
    }

    [Fact]
    public void DefaultRolesMatchTheDatabaseGrants()
    {
        foreach (var role in new[] { AppRoles.Owner, AppRoles.Admin, AppRoles.Manager })
        {
            Assert.True(RolePermissions.HasPermission(role, Permissions.CustomersRead));
            Assert.True(RolePermissions.HasPermission(role, Permissions.CustomersManage));
        }
        Assert.True(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.CustomersRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.CustomersManage));
        foreach (var role in new[] { AppRoles.Cashier, AppRoles.Waiter })
        {
            Assert.True(RolePermissions.HasPermission(role, Permissions.GuestsManage));
            Assert.False(RolePermissions.HasPermission(role, Permissions.CustomersRead));
        }
        Assert.False(RolePermissions.HasPermission(AppRoles.KitchenStaff, Permissions.GuestsRead));
    }
}
