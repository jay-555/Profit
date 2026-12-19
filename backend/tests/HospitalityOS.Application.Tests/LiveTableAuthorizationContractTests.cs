using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using System.Reflection;
using Xunit;

public class LiveTableAuthorizationContractTests
{
    [Fact]
    public void ControllerRequiresTenantOutletAndPermission()
    {
        var type=typeof(LiveTablesController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(),a=>a.Policy==PolicyNames.RequireTenant);
        Assert.True(type.GetCustomAttribute<RequireOutletAttribute>()?.AllowAssigned);
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(method => method.GetCustomAttributes<HttpMethodAttribute>().Any()).ToArray();
        Assert.Equal(15, actions.Length);
        Assert.All(actions, action =>
        {
            if (action.Name == nameof(LiveTablesController.OpenOrder))
            {
                Assert.Equal("{id:guid}/open-order", action.GetCustomAttribute<HttpPostAttribute>()?.Template);
                Assert.Equal(new[]{Permissions.TablesManage,Permissions.TablesRead,Permissions.OrdersRead,Permissions.MenuRead}.OrderBy(x=>x),
                    action.GetCustomAttributes<RequirePermissionAttribute>().Select(x=>x.Policy).OrderBy(x=>x));
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                return;
            }
            if (action.Name == nameof(LiveTablesController.OpenScoped))
            {
                Assert.Equal("WtrScopedSessionOpen", action.GetCustomAttribute<AuthorizeAttribute>()?.Policy);
                Assert.Equal("{id:guid}/open-scoped", action.GetCustomAttribute<HttpPostAttribute>()?.Template);
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                return;
            }
            if(action.Name==nameof(LiveTablesController.FindScopedCustomer))
            {
                Assert.Equal("WtrScopedCustomerLookup",action.GetCustomAttribute<AuthorizeAttribute>()?.Policy);
                Assert.Equal("customers/lookup-scoped",action.GetCustomAttribute<HttpPostAttribute>()?.Template);
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                return;
            }
            if(action.Name==nameof(LiveTablesController.ReadScopedSessionCustomer))
            {
                Assert.Equal("WtrScopedCustomerLookup",action.GetCustomAttribute<AuthorizeAttribute>()?.Policy);
                Assert.Equal("sessions/{sessionId:guid}/customer-scoped",action.GetCustomAttribute<HttpGetAttribute>()?.Template);
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                return;
            }
            if(action.Name==nameof(LiveTablesController.ReadSessionCustomer))
            {
                Assert.Equal("sessions/{sessionId:guid}/customer",action.GetCustomAttribute<HttpGetAttribute>()?.Template);
                Assert.Equal(new[]{Permissions.GuestsRead,Permissions.TablesRead}.OrderBy(x=>x),action.GetCustomAttributes<RequirePermissionAttribute>().Select(x=>x.Policy).OrderBy(x=>x));
                return;
            }
            var expected = action.Name switch
            {
                nameof(LiveTablesController.Get) or nameof(LiveTablesController.GetOne) => Permissions.TablesRead,
                nameof(LiveTablesController.FindCustomer) => Permissions.GuestsRead,
                nameof(LiveTablesController.AttachCustomer) => Permissions.GuestsManage,
                _ => Permissions.TablesManage
            };
            Assert.Equal(expected, action.GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        });
    }

    [Theory]
    [InlineData("Open","{id:guid}/open")]
    [InlineData("Close","{id:guid}/close")]
    [InlineData("Ready","{id:guid}/ready")]
    [InlineData("Transfer","{id:guid}/transfer")]
    [InlineData("Merge","{id:guid}/merge")]
    [InlineData("Release","{id:guid}/release")]
    public void MutationRoutesRetainControllerAuthorization(string method,string route)
    {
        var action=typeof(LiveTablesController).GetMethod(method)!;
        Assert.Equal(route,action.GetCustomAttribute<HttpPostAttribute>()?.Template);
        Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Null(typeof(LiveTablesController).GetCustomAttribute<AllowAnonymousAttribute>());
    }

    [Fact]
    public void HubRequiresAuthentication()
    {
        Assert.NotNull(typeof(LiveTablesHub).GetCustomAttribute<AuthorizeAttribute>());
        Assert.Null(typeof(LiveTablesHub).GetCustomAttribute<AllowAnonymousAttribute>());
    }
}
