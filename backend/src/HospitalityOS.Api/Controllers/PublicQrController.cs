using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// The guest side of a table's QR code: see the menu, send an order and follow it. There is no sign-in.
/// The code in the address names the table, and a key made by the phone names the guest.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("api/public/qr/{token}")]
public sealed class PublicQrController(IGuestOrderRepository repository, IConfiguration configuration) : ControllerBase
{
    public const string GuestKeyHeader = "X-Guest-Key";

    [HttpGet("menu")]
    [EnableRateLimiting(GuestRateLimits.Read)]
    public async Task<IActionResult> Menu(string token, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        if (!OrderingEnabled()) return Unavailable();
        if (!TableQrToken.Valid(token)) return UnknownCode();
        return await repository.MenuAsync(token, ct) is { } menu ? Ok(menu) : UnknownCode();
    }

    [HttpPost("orders")]
    [EnableRateLimiting(GuestRateLimits.Order)]
    [RequestSizeLimit(64 * 1024)]
    public async Task<IActionResult> Place(string token, PlaceGuestOrderRequest request,
        [FromHeader(Name = GuestKeyHeader)] string? guestKey, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        if (!OrderingEnabled()) return Unavailable();
        if (!TableQrToken.Valid(token)) return UnknownCode();
        if (!GuestKey.Valid(guestKey)) return InvalidKey();
        var lines = request.Lines ?? [];
        if (lines.Any(line => line is null)) return Problem(statusCode: 400, detail: "The order could not be read. Refresh the page and try again.");
        var submission = new GuestOrderSubmission(request.RequestId,
            lines.Select(line => new GuestOrderLine(line!.MenuItemId, line.VariantId, line.ModifierOptionIds ?? [], line.Quantity,
                string.IsNullOrWhiteSpace(line.Notes) ? null : line.Notes.Trim())).ToArray(),
            request.ExpectedSubtotal);
        if (GuestOrderRules.Problem(submission) is { } problem) return Problem(statusCode: 400, detail: problem);

        var result = await repository.PlaceAsync(token, guestKey!, submission, ct);
        return result.Order is { } order
            ? StatusCode(result.StatusCode, order)
            : result.StatusCode == 404 ? UnknownCode() : Problem(statusCode: result.StatusCode, detail: result.Error);
    }

    [HttpGet("orders")]
    [EnableRateLimiting(GuestRateLimits.Read)]
    public async Task<IActionResult> Orders(string token, [FromHeader(Name = GuestKeyHeader)] string? guestKey, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        if (!TableQrToken.Valid(token)) return UnknownCode();
        return GuestKey.Valid(guestKey) ? Ok(await repository.OrdersAsync(token, guestKey!, ct)) : InvalidKey();
    }

    // Guest orders end up as kitchen tickets, so both switches must be on.
    private bool OrderingEnabled() => new[] { "Orders:Enabled", "Kot:Enabled" }
        .All(key => string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase));

    private ObjectResult Unavailable() => Problem(statusCode: 503, detail: "Ordering from your phone is not available right now. Please ask a staff member.");
    private ObjectResult UnknownCode() => Problem(statusCode: 404, detail: "This code is not taking orders. Please ask a staff member.");
    private ObjectResult InvalidKey() => Problem(statusCode: 400, detail: "This phone could not be recognised. Refresh the page and try again.");
}

public sealed record PlaceGuestOrderLine(Guid MenuItemId, Guid? VariantId, IReadOnlyList<Guid>? ModifierOptionIds, int Quantity, string? Notes);
public sealed record PlaceGuestOrderRequest(Guid RequestId, IReadOnlyList<PlaceGuestOrderLine?>? Lines, decimal ExpectedSubtotal);
