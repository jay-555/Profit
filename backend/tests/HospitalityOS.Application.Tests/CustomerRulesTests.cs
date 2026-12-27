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

    [Theory]
    [InlineData("27AAPFU0939F1ZV", true)]
    [InlineData("29AAGCB7383J1Z4", true)]
    [InlineData("27AAPFU0939F1ZW", false)] // last character does not match the rest
    [InlineData("27AAPFU0993F1ZV", false)] // two digits swapped
    [InlineData("27AAPFU0939F1Z", false)]
    [InlineData("27AAPFU0939F1ZV\n", false)]
    [InlineData("AAPFU0939F", false)]
    [InlineData("", false)]
    public void GstinIsCheckedForFormatAndTypingMistakes(string gstin, bool valid) => Assert.Equal(valid, CustomerRules.IsGstin(gstin));

    [Fact]
    public void BusinessDetailsAreCleanedUpAndCanBeCleared()
    {
        var (business, error) = CustomerRules.ValidateBusiness(" 27aapfu 0939f1zv ", " Asha  Traders ", " 12 MG Road\n Pune 411001 ");
        Assert.Null(error);
        Assert.Equal(new CustomerBusiness("27AAPFU0939F1ZV", "Asha Traders", "12 MG Road Pune 411001"), business);
        Assert.Equal(new CustomerBusiness(null, null, null), CustomerRules.ValidateBusiness(" ", null, "").Business);
    }

    [Theory]
    [InlineData("27AAPFU0939F1ZX", "Asha Traders", "12 MG Road", "GSTIN")]
    [InlineData(null, "Asha Traders", "12 MG Road", "GSTIN")]
    [InlineData("27AAPFU0939F1ZV", " ", "12 MG Road", "business name")]
    [InlineData("27AAPFU0939F1ZV", "Asha Traders", "Pune", "business address")]
    public void BusinessDetailsNeedAValidGstinNameAndAddress(string? gstin, string? name, string? address, string reason)
    {
        var (business, error) = CustomerRules.ValidateBusiness(gstin, name, address);
        Assert.Null(business);
        Assert.Contains(reason, error);
    }

    [Fact]
    public void BusinessDetailsRefuseVeryLongText()
    {
        Assert.NotNull(CustomerRules.ValidateBusiness("27AAPFU0939F1ZV", new string('a', CustomerRules.MaxBusinessName + 1), "12 MG Road").Error);
        Assert.NotNull(CustomerRules.ValidateBusiness("27AAPFU0939F1ZV", "Asha Traders", new string('a', CustomerRules.MaxBusinessAddress + 1)).Error);
    }

    [Theory]
    [InlineData(null, 0, 0, null)] // removes the discount
    [InlineData("percentage", 1000, 0, null)]
    [InlineData("percentage", 10000, 50000, null)]
    [InlineData("fixed", 5000, 100000, null)]
    [InlineData("percentage", 0, 0, "percentage")]
    [InlineData("percentage", 10001, 0, "percentage")]
    [InlineData("fixed", 0, 0, "rupees")]
    [InlineData("fixed", 10000001, 0, "rupees")]
    [InlineData("fixed", 5000, -1, "minimum")]
    [InlineData("points", 5, 0, "Choose")]
    public void TagDiscountIsCheckedBeforeItIsSaved(string? kind, long value, long minimum, string? reason)
    {
        var error = CustomerRules.TagDiscountError(new(kind, value, minimum));
        if (reason is null) Assert.Null(error); else Assert.Contains(reason, error);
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
        Assert.Equal(15, actions.Length);
        string[] reads = [nameof(CustomersController.List), nameof(CustomersController.Profile), nameof(CustomersController.Bills), nameof(CustomersController.Points), nameof(CustomersController.Tags)];
        Assert.All(actions, action => Assert.Equal(
            action.Name == nameof(CustomersController.Export) ? Permissions.CustomersExport
            : action.Name == nameof(CustomersController.SetTagDiscount) ? Permissions.TenantManage
            : action.Name == nameof(CustomersController.Erase) ? Permissions.CustomersErase
            : reads.Contains(action.Name) ? Permissions.CustomersRead : Permissions.CustomersManage,
            Assert.Single(action.GetCustomAttributes<RequirePermissionAttribute>()).Policy));
    }

    [Theory]
    [InlineData("  Window   seat ", null, "Window seat", "general")]
    [InlineData("VIP", " VIP ", "VIP", "vip")]
    [InlineData("Peanuts", "allergy", "Peanuts", "allergy")]
    public void TagsAreTrimmedAndDefaultToGeneral(string name, string? kind, string expectedName, string expectedKind)
    {
        var (cleanName, cleanKind, error) = CustomerRules.ValidateTag(new(name, kind));
        Assert.Null(error);
        Assert.Equal((expectedName, expectedKind), (cleanName, cleanKind));
    }

    [Theory]
    [InlineData("", null)]
    [InlineData("   ", null)]
    [InlineData("This tag name is far too long to be useful", null)]
    [InlineData("Gold", "gold")]
    [InlineData("Bad\u0007", null)]
    public void BadTagsAreRefused(string name, string? kind) => Assert.NotNull(CustomerRules.ValidateTag(new(name, kind)).Error);

    [Fact]
    public void NotesAndAllergyNoteAreTrimmedAndLimited()
    {
        var (update, error) = CustomerRules.Validate(new("x", null, null, null, 1, " Likes the window\nNo onions ", "  Peanuts "), Today);
        Assert.Null(error);
        Assert.Equal(("Likes the window\nNo onions", "Peanuts"), (update!.Notes, update.AllergyNote));
        Assert.Null(CustomerRules.Validate(new("x", null, null, null, 1, "  ", ""), Today).Update!.Notes);
        Assert.NotNull(CustomerRules.Validate(new("x", null, null, null, 1, new string('a', 1001), null), Today).Error);
        Assert.NotNull(CustomerRules.Validate(new("x", null, null, null, 1, null, new string('a', 201)), Today).Error);
        Assert.NotNull(CustomerRules.Validate(new("x", null, null, null, 1, null, "Peanuts\nShellfish"), Today).Error);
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
        // Export and erase stay with the owner, as in crm_customer_consent.sql. So does downloading the activity log.
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.AuditExport));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.CustomersExport));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.CustomersErase));
        foreach (var role in new[] { AppRoles.Admin, AppRoles.Manager, AppRoles.Cashier, AppRoles.Waiter, AppRoles.Viewer })
        {
            Assert.False(RolePermissions.HasPermission(role, Permissions.CustomersExport));
            Assert.False(RolePermissions.HasPermission(role, Permissions.CustomersErase));
            Assert.False(RolePermissions.HasPermission(role, Permissions.AuditExport));
        }
    }

    [Fact]
    public void CsvKeepsPhonesAndStopsFormulas()
    {
        Assert.Equal("+919876543210", CustomerCsv.Cell("+919876543210"));
        Assert.Equal("'=HYPERLINK(1)", CustomerCsv.Cell("=HYPERLINK(1)"));
        Assert.Equal("'+SUM(A1)", CustomerCsv.Cell("+SUM(A1)"));
        Assert.Equal("'@x", CustomerCsv.Cell("@x"));
        Assert.Equal("\"Shah, Meera\"", CustomerCsv.Cell("Shah, Meera"));
        Assert.Equal("\"Say \"\"hi\"\"\"", CustomerCsv.Cell("Say \"hi\""));
        Assert.Equal("", CustomerCsv.Cell(null));
        var csv = CustomerCsv.Write([new("Meera", "+919876543210", null, new DateOnly(1990, 5, 4), null, 2, 123450,
            new DateTimeOffset(2026, 12, 20, 18, 45, 0, TimeSpan.Zero), "VIP; Regular", true, null, new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero))]);
        Assert.StartsWith("\uFEFFName,Mobile,", csv);
        Assert.Contains("\r\nMeera,+919876543210,,1990-05-04,,2,1234.50,2026-12-21 00:15,VIP; Regular,Yes,,2026-01-01 05:30\r\n", csv);
    }
}
