using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Photos of dishes. Staff who manage the menu send one; anyone with its address can see it, as guests do on the QR menu.
/// A photo never changes under its address, so browsers may keep it.
/// </summary>
[ApiController]
public sealed class MenuPhotosController(ITenantContext tenantContext, IMenuPhotoRepository photos) : MenuControllerBase(tenantContext)
{
    public const int MaxBytes = 1024 * 1024;

    [HttpPost("api/tenants/current/menu/photos")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.MenuManage)]
    [RequestSizeLimit(MaxBytes)]
    public async Task<IActionResult> Upload(CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult)) return errorResult!;

        using var body = new MemoryStream();
        await Request.Body.CopyToAsync(body, cancellationToken);
        var content = body.ToArray();
        // The first bytes decide the type, whatever the request says it is, so nothing but a picture is ever served from here.
        if (PictureType(content) is not { } type)
        {
            return Problem(statusCode: StatusCodes.Status400BadRequest, detail: "Choose a JPG, PNG or WebP photo.");
        }

        try
        {
            var id = await photos.SaveAsync(tenantId, new MenuPhoto(type, content), cancellationToken);
            return Ok(new { url = MenuUpkeepRepository.PhotoPath + id.ToString("D") });
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Problem(statusCode: StatusCodes.Status503ServiceUnavailable, detail: MenuService.OrderPricesUpdateNeeded);
        }
    }

    [HttpGet("api/menu-photos/{id:guid}")]
    [AllowAnonymous]
    public async Task<IActionResult> Get(Guid id, CancellationToken cancellationToken)
    {
        if (await photos.FindAsync(id, cancellationToken) is not { } photo) return NotFound();
        Response.Headers.CacheControl = "public, max-age=31536000, immutable";
        Response.Headers.XContentTypeOptions = "nosniff";
        return File(photo.Content, photo.ContentType);
    }

    public static string? PictureType(ReadOnlySpan<byte> content) =>
        content.StartsWith((ReadOnlySpan<byte>)[0xFF, 0xD8, 0xFF]) ? "image/jpeg"
        : content.StartsWith((ReadOnlySpan<byte>)[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) ? "image/png"
        : content.Length > 12 && content.StartsWith("RIFF"u8) && content[8..].StartsWith("WEBP"u8) ? "image/webp"
        : null;
}
