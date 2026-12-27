using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.DTOs.Admin;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Entities;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class PlatformAdminServiceTests
{
    private static readonly Guid Actor = Guid.NewGuid();
    private readonly FakePlatformAdminRepository _repository = new();
    private readonly FakeAuthAdminClient _auth = new();
    private readonly PlatformAdminService _sut;

    public PlatformAdminServiceTests()
    {
        _sut = new PlatformAdminService(_repository, _auth);
    }

    [Fact]
    public async Task RegisterRestaurant_Rejects_Blank_Name()
    {
        var result = await _sut.RegisterRestaurantAsync("   ", "jaipur", "owner@test.com", Actor, "secret12");

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Null(_repository.Created);
    }

    [Fact]
    public async Task RegisterRestaurant_Rejects_Invalid_Slug()
    {
        var result = await _sut.RegisterRestaurantAsync("Jaipur", "bad_slug", "owner@test.com", Actor, "secret12");

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Contains("Slug", result.ErrorMessage);
    }

    [Fact]
    public async Task RegisterRestaurant_Normalizes_Slug_Before_Save()
    {
        _repository.ExistingUser = new UserProfile { Id = Guid.NewGuid(), Email = "owner@test.com" };

        var result = await _sut.RegisterRestaurantAsync("  Amber House  ", "  Amber House  ", "owner@test.com", Actor);

        Assert.True(result.Succeeded);
        Assert.Equal("amber-house", _repository.Created?.Slug);
        Assert.Equal("Amber House", _repository.Created?.Name);
    }

    [Fact]
    public async Task RegisterRestaurant_Rejects_Duplicate_Slug()
    {
        _repository.SlugTaken = true;

        var result = await _sut.RegisterRestaurantAsync("Amber", "amber", "owner@test.com", Actor, "secret12");

        Assert.False(result.Succeeded);
        Assert.Equal(409, result.StatusCode);
        Assert.Null(_repository.Created);
    }

    [Fact]
    public async Task RegisterRestaurant_Requires_Password_For_New_Owner()
    {
        var result = await _sut.RegisterRestaurantAsync("Amber", "amber", "new@test.com", Actor, "123");

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Null(_auth.CreatedUserId);
    }

    [Fact]
    public async Task RegisterRestaurant_Rejects_Seven_Character_Owner_Password()
    {
        var result = await _sut.RegisterRestaurantAsync("Amber", "amber", "new@test.com", Actor, "1234567");

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Null(_auth.CreatedUserId);
    }

    [Fact]
    public async Task RegisterRestaurant_Reuses_Existing_Owner_Without_Creating_Auth_User()
    {
        var ownerId = Guid.NewGuid();
        _repository.ExistingUser = new UserProfile { Id = ownerId, Email = "owner@test.com", FullName = "Old" };

        var result = await _sut.RegisterRestaurantAsync("Amber", "amber", " owner@test.com ", Actor, ownerName: "  Kabir Sharma  ");

        Assert.True(result.Succeeded);
        Assert.Equal(201, result.StatusCode);
        Assert.Equal(ownerId, _repository.CreatedOwnerId);
        Assert.Equal(Actor, _repository.ActorId);
        Assert.Equal("Kabir Sharma", _repository.CreatedOwnerName);
        Assert.Null(_auth.CreatedUserId);
    }

    [Fact]
    public async Task RegisterRestaurant_Creates_Auth_User_Then_Restaurant()
    {
        var result = await _sut.RegisterRestaurantAsync(
            "Amber",
            "amber",
            "new@test.com",
            Actor,
            "secret12",
            "Kabir Sharma");

        Assert.True(result.Succeeded);
        Assert.Equal(_auth.CreatedUserId, _repository.CreatedOwnerId);
        Assert.Equal("new@test.com", _auth.Email);
        Assert.Equal("secret12", _auth.Password);
        Assert.Equal("Kabir Sharma", _auth.FullName);
        Assert.Equal(1, result.Restaurant?.ActiveMemberCount);
    }

    [Fact]
    public async Task SetRestaurantStatus_Returns_Not_Found()
    {
        var result = await _sut.SetRestaurantStatusAsync(Guid.NewGuid(), false, Actor);

        Assert.False(result.Succeeded);
        Assert.Equal(404, result.StatusCode);
    }

    [Fact]
    public async Task SetRestaurantStatus_Returns_Updated_Restaurant()
    {
        var tenantId = Guid.NewGuid();
        _repository.StatusResult = new RestaurantSummaryDto(tenantId, "Amber", "amber", false, 2, DateTimeOffset.UtcNow);

        var result = await _sut.SetRestaurantStatusAsync(tenantId, false, Actor);

        Assert.True(result.Succeeded);
        Assert.Equal(200, result.StatusCode);
        Assert.False(result.Restaurant?.IsActive);
        Assert.Equal(tenantId, _repository.StatusTenantId);
        Assert.False(_repository.StatusValue);
        Assert.Equal(Actor, _repository.ActorId);
    }

    [Fact]
    public async Task Lists_Come_From_The_Repository()
    {
        var userId = Guid.NewGuid();
        _repository.IsAdmin = true;
        _repository.Restaurants = [new RestaurantSummaryDto(Guid.NewGuid(), "Amber", "amber", true, 1, DateTimeOffset.UtcNow)];
        _repository.Admins = [new RegisteredAdminDto(Guid.NewGuid(), userId, "Kabir", "k@test.com", "owner", true, Guid.NewGuid(), "Amber", "amber", DateTimeOffset.UtcNow)];

        Assert.True(await _sut.IsPlatformAdminAsync(userId));
        Assert.Single(await _sut.GetAllRestaurantsAsync());
        Assert.Single(await _sut.GetRegisteredAdminsAsync());
    }

    [Theory]
    [InlineData("tenant:read")]
    [InlineData("bookings:manage")]
    [InlineData("made:up")]
    public async Task Access_Rejects_Permissions_That_Are_Not_Switchable(string permission)
    {
        var result = await _sut.SetAdminAccessAsync(Guid.NewGuid(), Guid.NewGuid(), new Dictionary<string, bool> { [permission] = false }, null);

        Assert.Equal(400, result.StatusCode);
        Assert.Null(_repository.Changes);
    }

    [Fact]
    public async Task Access_Reports_An_Unknown_Admin()
    {
        var result = await _sut.SetAdminAccessAsync(Guid.NewGuid(), Guid.NewGuid(), new Dictionary<string, bool> { ["reports:read"] = false }, null);

        Assert.Equal(404, result.StatusCode);
    }

    private sealed class FakePlatformAdminRepository : IPlatformAdminRepository
    {
        public bool IsAdmin { get; set; }
        public bool SlugTaken { get; set; }
        public UserProfile? ExistingUser { get; set; }
        public IReadOnlyList<RestaurantSummaryDto> Restaurants { get; set; } = [];
        public IReadOnlyList<RegisteredAdminDto> Admins { get; set; } = [];
        public RestaurantSummaryDto? Created { get; private set; }
        public Guid? CreatedOwnerId { get; private set; }
        public string? CreatedOwnerName { get; private set; }
        public RestaurantSummaryDto? StatusResult { get; set; }
        /// <summary>Who the activity log will name.</summary>
        public Guid? ActorId { get; private set; }
        public Guid? StatusTenantId { get; private set; }
        public bool StatusValue { get; private set; }

        public Task<bool> IsPlatformAdminAsync(Guid userId, CancellationToken cancellationToken = default) =>
            Task.FromResult(IsAdmin);

        public Task<IReadOnlyList<RestaurantSummaryDto>> GetAllRestaurantsAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(Restaurants);

        public Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(Admins);

        public IReadOnlyDictionary<string, bool>? Changes { get; private set; }

        public Task<AdminAccessDto?> GetAdminAccessAsync(Guid membershipId, CancellationToken cancellationToken = default) =>
            Task.FromResult(Admins.Where(a => a.MembershipId == membershipId)
                .Select(a => new AdminAccessDto(a, false, [])).FirstOrDefault());

        public Task<bool> SetAdminAccessAsync(Guid membershipId, Guid actorId, IReadOnlyDictionary<string, bool> changes, string? reason, CancellationToken cancellationToken = default)
        {
            Changes = changes;
            return Task.FromResult(Admins.Any(a => a.MembershipId == membershipId));
        }

        public Task<bool> SlugExistsAsync(string slug, CancellationToken cancellationToken = default) =>
            Task.FromResult(SlugTaken);

        public Task<UserProfile?> FindUserProfileByEmailAsync(string email, CancellationToken cancellationToken = default) =>
            Task.FromResult(ExistingUser);

        public Task<RestaurantSummaryDto> CreateRestaurantWithOwnerAsync(
            string name,
            string slug,
            Guid ownerUserId,
            Guid actorId,
            string? ownerName = null,
            CancellationToken cancellationToken = default)
        {
            CreatedOwnerId = ownerUserId;
            ActorId = actorId;
            CreatedOwnerName = ownerName;
            Created = new RestaurantSummaryDto(Guid.NewGuid(), name, slug, true, 1, DateTimeOffset.UtcNow);
            return Task.FromResult(Created);
        }

        public Task<RestaurantSummaryDto?> UpdateRestaurantStatusAsync(
            Guid tenantId,
            bool isActive,
            Guid actorId,
            CancellationToken cancellationToken = default)
        {
            StatusTenantId = tenantId;
            StatusValue = isActive;
            ActorId = actorId;
            return Task.FromResult(StatusResult);
        }
    }

    private sealed class FakeAuthAdminClient : ISupabaseAuthAdminClient
    {
        public Guid? CreatedUserId { get; private set; }
        public string? Email { get; private set; }
        public string? Password { get; private set; }
        public string? FullName { get; private set; }

        public Task<Guid> CreateConfirmedUserAsync(
            string email,
            string password,
            string? fullName = null,
            CancellationToken cancellationToken = default)
        {
            CreatedUserId = Guid.NewGuid();
            Email = email;
            Password = password;
            FullName = fullName;
            return Task.FromResult(CreatedUserId.Value);
        }
    }
}
