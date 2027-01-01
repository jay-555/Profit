using System.Text.RegularExpressions;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.DTOs.Admin;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed partial class PlatformAdminService : IPlatformAdminService
{
    private readonly IPlatformAdminRepository _repository;
    private readonly ISupabaseAuthAdminClient _authAdminClient;

    public PlatformAdminService(
        IPlatformAdminRepository repository,
        ISupabaseAuthAdminClient authAdminClient)
    {
        _repository = repository;
        _authAdminClient = authAdminClient;
    }

    public Task<bool> IsPlatformAdminAsync(Guid userId, CancellationToken cancellationToken = default) =>
        _repository.IsPlatformAdminAsync(userId, cancellationToken);

    public Task<IReadOnlyList<RestaurantSummaryDto>> GetAllRestaurantsAsync(
        CancellationToken cancellationToken = default) =>
        _repository.GetAllRestaurantsAsync(cancellationToken);

    public Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(
        CancellationToken cancellationToken = default) =>
        _repository.GetRegisteredAdminsAsync(cancellationToken);

    public Task<AdminAccessDto?> GetAdminAccessAsync(
        Guid membershipId,
        CancellationToken cancellationToken = default) =>
        _repository.GetAdminAccessAsync(membershipId, cancellationToken);

    public async Task<AdminAccessResult> SetAdminAccessAsync(
        Guid membershipId,
        Guid actorId,
        IReadOnlyDictionary<string, bool> changes,
        string? reason,
        CancellationToken cancellationToken = default)
    {
        if (changes.Count == 0)
        {
            return new AdminAccessResult(false, 400, "Choose at least one change.");
        }

        if (changes.Keys.Any(key => !Permissions.SuperAdminControlled.Contains(key)))
        {
            return new AdminAccessResult(false, 400, "One of these features can't be switched here.");
        }

        var note = string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();
        return await _repository.SetAdminAccessAsync(membershipId, actorId, changes, note, cancellationToken)
            ? new AdminAccessResult(true, 200, Access: await _repository.GetAdminAccessAsync(membershipId, cancellationToken))
            : new AdminAccessResult(false, 404, "Admin not found.");
    }

    public async Task<RestaurantMutationResult> RegisterRestaurantAsync(
        string name,
        string slug,
        string ownerEmail,
        Guid actorId,
        string? ownerPassword = null,
        string? ownerName = null,
        CancellationToken cancellationToken = default)
    {
        var trimmedName = name.Trim();
        var trimmedEmail = ownerEmail.Trim();
        var trimmedOwnerName = string.IsNullOrWhiteSpace(ownerName) ? null : ownerName.Trim();
        var normalizedSlug = NormalizeSlug(slug);

        if (string.IsNullOrWhiteSpace(trimmedName))
        {
            return new RestaurantMutationResult(false, 400, "Restaurant name is required.");
        }

        if (string.IsNullOrWhiteSpace(normalizedSlug) || !SlugPattern().IsMatch(normalizedSlug))
        {
            return new RestaurantMutationResult(
                false,
                400,
                "Slug must contain only lowercase letters, numbers, and hyphens.");
        }

        if (await _repository.SlugExistsAsync(normalizedSlug, cancellationToken))
        {
            return new RestaurantMutationResult(
                false,
                409,
                $"A restaurant with slug '{normalizedSlug}' already exists.");
        }

        var owner = await _repository.FindUserProfileByEmailAsync(trimmedEmail, cancellationToken);
        Guid ownerUserId;

        if (owner is not null)
        {
            ownerUserId = owner.Id;
        }
        else
        {
            if (string.IsNullOrWhiteSpace(ownerPassword) || ownerPassword.Length < 8)
            {
                return new RestaurantMutationResult(
                    false,
                    400,
                    "Owner does not have an account yet. Provide an Owner Password (at least 8 characters) to create their account.");
            }

            ownerUserId = await _authAdminClient.CreateConfirmedUserAsync(
                trimmedEmail,
                ownerPassword,
                trimmedOwnerName,
                cancellationToken);
        }

        var created = await _repository.CreateRestaurantWithOwnerAsync(
            trimmedName,
            normalizedSlug,
            ownerUserId,
            actorId,
            trimmedOwnerName,
            cancellationToken);

        return new RestaurantMutationResult(true, 201, Restaurant: created);
    }

    public async Task<RestaurantMutationResult> SetRestaurantStatusAsync(
        Guid tenantId,
        bool isActive,
        Guid actorId,
        CancellationToken cancellationToken = default)
    {
        var updated = await _repository.UpdateRestaurantStatusAsync(tenantId, isActive, actorId, cancellationToken);
        if (updated is null)
        {
            return new RestaurantMutationResult(false, 404, "Restaurant not found.");
        }

        return new RestaurantMutationResult(true, 200, Restaurant: updated);
    }

    private static string NormalizeSlug(string raw) =>
        raw.Trim().ToLowerInvariant().Replace(' ', '-');

    [GeneratedRegex("^[a-z0-9]+(?:-[a-z0-9]+)*$")]
    private static partial Regex SlugPattern();
}
