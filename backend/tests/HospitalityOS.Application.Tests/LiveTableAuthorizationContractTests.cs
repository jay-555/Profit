using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Reflection;
using Xunit;

public class LiveTableAuthorizationContractTests
{
    [Fact]
    public void ControllerRequiresTenantOutletAndPermission()
    {
        var type=typeof(LiveTablesController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(),a=>a.Policy==PolicyNames.RequireTenant);
        Assert.NotNull(type.GetCustomAttribute<RequireOutletAttribute>());
        Assert.NotNull(type.GetCustomAttribute<RequirePermissionAttribute>());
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
