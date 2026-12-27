using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using System.Reflection;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class LoyaltyPointsTests
{
    // Rs 600 after discount, Rs 30 GST.
    private static readonly LoyaltyBill Bill = new(60000, 63000, 0, 0, 0);

    [Fact]
    public void Points_Count_The_Amount_Before_Gst_And_Drop_Part_Points()
    {
        Assert.Equal(12, LoyaltyPoints.Earned(Bill, 5000));
        Assert.Equal(0, LoyaltyPoints.Earned(new(4999, 5249, 0, 0, 0), 5000));
        Assert.Equal(1, LoyaltyPoints.Earned(new(9999, 10500, 0, 0, 0), 5000));
    }

    [Fact]
    public void Part_Left_Due_Earns_Nothing()
    {
        Assert.Equal(8, LoyaltyPoints.Earned(Bill with { DueMinor = 21000 }, 5000));
        Assert.Equal(0, LoyaltyPoints.Earned(Bill with { DueMinor = 63000 }, 5000));
    }

    [Fact]
    public void Voids_And_Refunds_Lower_The_Points_Without_Counting_The_Same_Money_Twice()
    {
        Assert.Equal(6, LoyaltyPoints.Earned(Bill with { VoidedMinor = 31500 }, 5000));
        Assert.Equal(6, LoyaltyPoints.Earned(Bill with { VoidedMinor = 31500, RefundedMinor = 31500 }, 5000));
        Assert.Equal(0, LoyaltyPoints.Earned(Bill with { DueMinor = 40000, RefundedMinor = 63000 }, 5000));
    }

    [Fact]
    public void Free_And_Very_Large_Bills_Are_Safe()
    {
        Assert.Equal(0, LoyaltyPoints.Earned(new(0, 0, 0, 0, 0), 5000));
        Assert.Equal(1_000_000_000, LoyaltyPoints.Earned(new(100_000_000_000, 100_000_000_000, 0, 0, 0), 100));
    }

    [Fact]
    public void Usable_Points_Stop_At_The_Balance_The_Bill_Share_And_The_Minimum()
    {
        var rules = new LoyaltyRules(true, 5000);
        Assert.Equal(120, rules.Usable(120, 60000));
        Assert.Equal(300, rules.Usable(1000, 60000));
        Assert.Equal(0, rules.Usable(49, 60000));
        Assert.Equal(50, rules.Usable(200, 10000));
        Assert.Equal(0, rules.Usable(200, 9900));
        Assert.Equal(0, rules.Usable(-20, 60000));
        Assert.Equal(0, (rules with { Enabled = false }).Usable(120, 60000));
    }

    [Fact]
    public void Used_Points_Return_In_Step_With_The_Money()
    {
        Assert.Equal(0, LoyaltyPoints.Returned(18, 0, 44100));
        Assert.Equal(9, LoyaltyPoints.Returned(18, 22050, 44100));
        Assert.Equal(18, LoyaltyPoints.Returned(18, 44100, 44100));
        Assert.Equal(0, LoyaltyPoints.Returned(0, 100, 100));
    }

    [Fact]
    public void Split_Bills_Share_Every_Used_Point_Once()
    {
        Assert.Equal([33, 33, 34], LoyaltyPoints.Share(100, [3333, 3333, 3334]));
        Assert.Equal([0, 100], LoyaltyPoints.Share(100, [0, 10000]));
        Assert.Equal([0, 0], LoyaltyPoints.Share(100, [0, 0]));
    }

    [Fact]
    public void Rules_Accept_One_Rupee_To_Ten_Lakh_Per_Point()
    {
        Assert.True(new LoyaltyRules(true, 100).Valid);
        Assert.True(new LoyaltyRules(true, 100_000_000).Valid);
        Assert.False(new LoyaltyRules(true, 99).Valid);
        Assert.False(new LoyaltyRules(true, 100_000_001).Valid);
        Assert.False(new LoyaltyRules(true, 5000, 0).Valid);
        Assert.False(new LoyaltyRules(true, 5000, 100, 0).Valid);
        Assert.False(new LoyaltyRules(true, 5000, 100, 50, 10001).Valid);
        Assert.False(LoyaltyRules.Unavailable.Enabled);
        Assert.False(LoyaltyRules.Unavailable.Configured);
    }

    [Fact]
    public void Only_Whoever_Manages_The_Restaurant_Can_Change_The_Rules()
    {
        var type = typeof(LoyaltyRulesController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyNames.RequireTenant);
        Assert.Equal(RequirePermissionAttribute.OrSetup(Permissions.BillingRead), type.GetMethod("Get")!.GetCustomAttribute<RequirePermissionAttribute>()!.Policy);
        Assert.Equal(Permissions.TenantManage, type.GetMethod("Save")!.GetCustomAttribute<RequirePermissionAttribute>()!.Policy);
    }
}
