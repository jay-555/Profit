using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>The outlet's shared favourite dishes. Anyone who can read the menu sees them; menu managers change them.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/menu/favourites")]
public sealed class OutletFavouritesController(
    IOutletFavouritesRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        return Ok(await repository.GetAsync(t, o, ct));
    }

    [HttpPut("{itemId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> Add(Guid itemId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        return Result(await repository.AddAsync(t, o, itemId, u, ct));
    }

    [HttpDelete("{itemId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> Remove(Guid itemId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        return Result(await repository.RemoveAsync(t, o, itemId, ct));
    }

    private IActionResult Result(FavouriteWriteResult result) => result switch
    {
        FavouriteWriteResult.Saved => NoContent(),
        FavouriteWriteResult.UnknownDish => Problem(statusCode: 404, detail: "This dish is not on the menu."),
        _ => Problem(statusCode: 409, detail: "Favourites are not set up in this database yet."),
    };
}
