using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Routing;
using System.Reflection;
using Xunit;

public sealed class OrderAuthorizationContractTests
{
    [Fact]
    public void AllOrderActionsRequireTenantOutletAndOwnerPermission()
    {
        var type = typeof(OrdersController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyNames.RequireTenant);
        Assert.Contains(type.GetCustomAttributes<RequirePermissionAttribute>(), a => a.Policy == Permissions.TenantManage);
        Assert.NotNull(type.GetCustomAttribute<RequireOutletAttribute>());
        Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any()).ToArray();
        Assert.Equal(14, actions.Length);
        Assert.All(actions, action => Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>()));
    }
}
