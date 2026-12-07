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
    public void AllOrderActionsRequireTenantOutletAndActionPermission()
    {
        var type = typeof(OrdersController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == PolicyNames.RequireTenant);
        Assert.True(type.GetCustomAttribute<RequireOutletAttribute>()?.AllowAssigned);
        Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes<HttpMethodAttribute>().Any()).ToArray();
        Assert.Equal(14, actions.Length);
        Assert.All(actions, action =>
        {
            Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
            var expected = action.Name switch
            {
                nameof(OrdersController.Create) => Permissions.OrdersCreate,
                nameof(OrdersController.Cancel) => Permissions.OrdersCancel,
                nameof(OrdersController.Add) or nameof(OrdersController.Update) or nameof(OrdersController.Customize)
                    or nameof(OrdersController.Remove) or nameof(OrdersController.Confirm) => Permissions.OrdersUpdate,
                _ => Permissions.OrdersRead
            };
            Assert.Equal(expected, action.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        });
    }
}
