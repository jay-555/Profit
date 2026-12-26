using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

public abstract class MenuControllerBase : ControllerBase
{
    private readonly ITenantContext _tenantContext;

    protected MenuControllerBase(ITenantContext tenantContext)
    {
        _tenantContext = tenantContext;
    }

    protected bool TryGetTenantId(out Guid tenantId, out IActionResult? errorResult)
    {
        if (_tenantContext.TenantId is { } id)
        {
            tenantId = id;
            errorResult = null;
            return true;
        }

        tenantId = Guid.Empty;
        errorResult = Problem(
            statusCode: StatusCodes.Status400BadRequest,
            title: "Tenant context missing",
            detail: "An active tenant context is required.");
        return false;
    }

    protected IActionResult ToActionResult<T>(MenuResult<T> result)
    {
        if (!result.Succeeded)
        {
            return Problem(
                statusCode: result.StatusCode,
                detail: result.ErrorMessage ?? "Request failed.");
        }

        if (result.StatusCode == StatusCodes.Status204NoContent)
        {
            return NoContent();
        }

        return StatusCode(result.StatusCode, result.Data);
    }
}
