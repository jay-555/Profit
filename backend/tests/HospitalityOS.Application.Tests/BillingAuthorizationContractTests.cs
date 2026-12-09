using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Routing;
using System.Reflection;
using Xunit;

public sealed class BillingAuthorizationContractTests
{
    [Fact]
    public void AllBillingActionsRequireTenantOutletAndOwnerPermission()
    {
        var type=typeof(CheckoutBillingController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(),a=>a.Policy==PolicyNames.RequireTenant);
        Assert.Contains(type.GetCustomAttributes<RequirePermissionAttribute>(),a=>a.Policy==Permissions.TenantManage);
        Assert.NotNull(type.GetCustomAttribute<RequireOutletAttribute>());
        Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
        var actions=type.GetMethods(BindingFlags.Public|BindingFlags.Instance|BindingFlags.DeclaredOnly)
            .SelectMany(m=>m.GetCustomAttributes<HttpMethodAttribute>().Select(a=>(Method:m,Route:a))).ToArray();
        Assert.Equal(5,actions.Length);
        Assert.All(actions,a=>Assert.Null(a.Method.GetCustomAttribute<AllowAnonymousAttribute>()));
        Assert.Equal(new[]{"GET bills/{billId:guid}","GET bills/{billId:guid}/events","GET orders/{orderId:guid}/bill","POST bills","POST preview"},
            actions.SelectMany(a=>a.Route.HttpMethods.Select(h=>h+" "+a.Route.Template)).OrderBy(x=>x,StringComparer.Ordinal).ToArray());
    }
}
