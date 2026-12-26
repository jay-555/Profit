using System.Reflection;
using System.Text.RegularExpressions;
using HospitalityOS.Api.Controllers;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

/// <summary>
/// Two actions on the same verb and route make ASP.NET Core throw AmbiguousMatchException, which the client sees as a 500.
/// This happened when two branches each added GET billing/sessions/{sessionId}/estimate.
/// </summary>
public sealed class ApiRouteUniquenessTests
{
    [Fact]
    public void EveryVerbAndRouteMapsToOneAction()
    {
        var routes = Routes().GroupBy(r => r.Key).Where(g => g.Count() > 1)
            .Select(g => g.Key + " -> " + string.Join(", ", g.Select(r => r.Action))).ToArray();
        Assert.True(routes.Length == 0, "Ambiguous routes:\n" + string.Join("\n", routes));
    }

    [Fact]
    public void TableBillEstimateIsServedByTheTableBillControllerOnly()
    {
        var matches = Routes().Where(r => r.Key == "GET api/tenants/current/billing/sessions/{:guid}/estimate").ToArray();
        Assert.Equal(nameof(TableBillController) + "." + nameof(TableBillController.Estimate), Assert.Single(matches).Action);
    }

    private static IEnumerable<(string Key, string Action)> Routes()
    {
        var controllers = typeof(TableBillController).Assembly.GetTypes()
            .Where(t => t is { IsClass: true, IsAbstract: false } && typeof(ControllerBase).IsAssignableFrom(t));
        foreach (var controller in controllers)
        {
            var prefixes = controller.GetCustomAttributes<RouteAttribute>(true).Select(r => r.Template).DefaultIfEmpty("");
            foreach (var method in controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            foreach (var verb in method.GetCustomAttributes<HttpMethodAttribute>())
            foreach (var prefix in prefixes)
            foreach (var http in verb.HttpMethods)
                yield return (http + " " + Normalize(Combine(prefix, verb.Template), controller, method), controller.Name + "." + method.Name);
        }
    }

    private static string Combine(string prefix, string? template) => template switch
    {
        null or "" => prefix,
        _ when template.StartsWith('/') || template.StartsWith("~/") => template.TrimStart('~', '/'),
        _ => prefix.TrimEnd('/') + "/" + template
    };

    // Parameter names do not matter to the router, only their position and constraints.
    private static string Normalize(string route, Type controller, MethodInfo action) =>
        Regex.Replace(route.Replace("[controller]", controller.Name[..^"Controller".Length])
            .Replace("[action]", action.Name).Trim('/').ToLowerInvariant(), @"\{[^}:=?]+", "{");
}
