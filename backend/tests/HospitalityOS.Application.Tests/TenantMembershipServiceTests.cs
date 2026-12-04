using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Domain.Entities;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class TenantMembershipServiceTests
{
    private readonly Guid _tenantId = Guid.NewGuid();
    private readonly InMemoryTenantMembershipRepository _repo = new();
    private readonly TenantMembershipService _sut;

    public TenantMembershipServiceTests()
    {
        _sut = new TenantMembershipService(_repo);
    }

    [Fact]
    public async Task AddMemberByEmail_Rejects_Invalid_Role()
    {
        var result = await _sut.AddMemberByEmailAsync(_tenantId, "a@test.com", "invalid", AppRoles.Owner);

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
    }

    [Fact]
    public async Task AddMemberByEmail_Blocks_Admin_From_Assigning_Owner()
    {
        var result = await _sut.AddMemberByEmailAsync(_tenantId, "a@test.com", AppRoles.Owner, AppRoles.Admin);

        Assert.False(result.Succeeded);
        Assert.Equal(403, result.StatusCode);
    }

    [Fact]
    public async Task AddMemberByEmail_Returns_404_When_User_Not_Registered()
    {
        var result = await _sut.AddMemberByEmailAsync(_tenantId, "missing@test.com", AppRoles.Staff, AppRoles.Owner);

        Assert.False(result.Succeeded);
        Assert.Equal(404, result.StatusCode);
    }

    [Fact]
    public async Task AddMemberByEmail_Returns_409_When_Already_Member()
    {
        var profile = _repo.SeedUser("dup@test.com");
        _repo.SeedMember(_tenantId, profile, AppRoles.Staff, isActive: true);

        var result = await _sut.AddMemberByEmailAsync(_tenantId, "dup@test.com", AppRoles.Staff, AppRoles.Owner);

        Assert.False(result.Succeeded);
        Assert.Equal(409, result.StatusCode);
    }

    [Fact]
    public async Task UpdateMember_Blocks_Demoting_Last_Active_Owner()
    {
        var profile = _repo.SeedUser("owner@test.com");
        var owner = _repo.SeedMember(_tenantId, profile, AppRoles.Owner, isActive: true);

        var result = await _sut.UpdateMemberAsync(_tenantId, owner.MemberId, AppRoles.Admin, null, AppRoles.Owner);

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
    }

    [Fact]
    public async Task RemoveMember_Blocks_Removing_Last_Active_Owner()
    {
        var profile = _repo.SeedUser("owner@test.com");
        var owner = _repo.SeedMember(_tenantId, profile, AppRoles.Owner, isActive: true);

        var result = await _sut.RemoveMemberAsync(_tenantId, owner.MemberId, AppRoles.Owner);

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
    }

    [Fact]
    public async Task RemoveMember_Allows_Removing_Owner_When_Another_Active_Owner_Exists()
    {
        var owner1 = _repo.SeedMember(_tenantId, _repo.SeedUser("owner1@test.com"), AppRoles.Owner, true);
        _repo.SeedMember(_tenantId, _repo.SeedUser("owner2@test.com"), AppRoles.Owner, true);

        var result = await _sut.RemoveMemberAsync(_tenantId, owner1.MemberId, AppRoles.Owner);

        Assert.True(result.Succeeded);
        Assert.Equal(204, result.StatusCode);
    }

    private sealed class InMemoryTenantMembershipRepository : ITenantMembershipRepository
    {
        private readonly List<UserProfile> _profiles = [];
        private readonly List<(Guid TenantId, TenantMemberDto Member)> _members = [];

        public UserProfile SeedUser(string email)
        {
            var profile = new UserProfile
            {
                Id = Guid.NewGuid(),
                Email = email,
                FullName = email,
                CreatedAt = DateTimeOffset.UtcNow
            };
            _profiles.Add(profile);
            return profile;
        }

        public TenantMemberDto SeedMember(Guid tenantId, UserProfile profile, string role, bool isActive)
        {
            var dto = new TenantMemberDto(
                Guid.NewGuid(),
                profile.Id,
                profile.Email,
                profile.FullName,
                role,
                isActive,
                DateTimeOffset.UtcNow);
            _members.Add((tenantId, dto));
            return dto;
        }

        public Task<IReadOnlyList<UserTenantDto>> GetUserTenantsAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<UserTenantDto>>([]);

        public Task<UserTenantDto?> GetMembershipAsync(Guid userId, Guid tenantId, CancellationToken ct = default) =>
            Task.FromResult<UserTenantDto?>(null);

        public Task<IReadOnlyList<TenantMemberDto>> GetTenantMembersAsync(Guid tenantId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<TenantMemberDto>>(
                _members.Where(m => m.TenantId == tenantId).Select(m => m.Member).ToList());

        public Task<UserProfile?> FindUserProfileByEmailAsync(string email, CancellationToken ct = default) =>
            Task.FromResult(_profiles.FirstOrDefault(p => p.Email.Equals(email, StringComparison.OrdinalIgnoreCase)));

        public Task<TenantMemberDto?> AddMemberAsync(Guid tenantId, UserProfile userProfile, string role, CancellationToken ct = default)
        {
            if (_members.Any(m => m.TenantId == tenantId && m.Member.UserId == userProfile.Id))
            {
                return Task.FromResult<TenantMemberDto?>(null);
            }
            return Task.FromResult<TenantMemberDto?>(SeedMember(tenantId, userProfile, role, true));
        }

        public Task<TenantMemberDto?> GetMemberByIdAsync(Guid tenantId, Guid memberId, CancellationToken ct = default) =>
            Task.FromResult<TenantMemberDto?>(_members.FirstOrDefault(m => m.TenantId == tenantId && m.Member.MemberId == memberId).Member);

        public Task<int> CountActiveOwnersAsync(Guid tenantId, CancellationToken ct = default) =>
            Task.FromResult(_members.Count(m => m.TenantId == tenantId && m.Member.Role == AppRoles.Owner && m.Member.IsActive));

        public Task UpdateMemberAsync(Guid tenantId, Guid memberId, string role, bool isActive, CancellationToken ct = default)
        {
            var idx = _members.FindIndex(m => m.TenantId == tenantId && m.Member.MemberId == memberId);
            if (idx >= 0)
            {
                var existing = _members[idx].Member;
                _members[idx] = (tenantId, existing with { Role = role, IsActive = isActive });
            }
            return Task.CompletedTask;
        }

        public Task RemoveMemberAsync(Guid tenantId, Guid memberId, CancellationToken ct = default)
        {
            _members.RemoveAll(m => m.TenantId == tenantId && m.Member.MemberId == memberId);
            return Task.CompletedTask;
        }
    }
}
