using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OutletSelectionTests
{
    [Fact]
    public void RejectsMissingMalformedAndDuplicateHeaders()
    {
        Assert.False(OutletSelection.TryParse([], out _));
        Assert.False(OutletSelection.TryParse(["bad"], out _));
        Assert.False(OutletSelection.TryParse([Guid.Empty.ToString()], out _));
        var id = Guid.NewGuid();
        Assert.False(OutletSelection.TryParse([id.ToString(), id.ToString()], out _));
        Assert.True(OutletSelection.TryParse([id.ToString()], out var parsed));
        Assert.Equal(id, parsed);
    }
    [Fact]
    public void FiltersForeignAndInactiveOutlets()
    {
        var tenant = Guid.NewGuid();
        OutletDto Make(Guid owner, bool active) => new(Guid.NewGuid(), owner, "Outlet", null, active, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow);
        var allowed = Make(tenant, true);
        Assert.Equal(allowed, Assert.Single(OutletSelection.Accessible(tenant, [allowed, Make(tenant, false), Make(Guid.NewGuid(), true)])));
    }
    [Fact]
    public void AssignmentsNeverGrantForeignInactiveOrUnassignedOutlets()
    {
        var tenant = Guid.NewGuid();
        OutletDto Make(Guid owner, bool active) => new(Guid.NewGuid(), owner, "Outlet", null, active, DateTimeOffset.UtcNow, DateTimeOffset.UtcNow);
        var allowed = Make(tenant, true);
        var foreign = Make(Guid.NewGuid(), true);
        var inactive = Make(tenant, false);
        var unassigned = Make(tenant, true);
        OutletDto[] outlets = [allowed, foreign, inactive, unassigned];
        Assert.Equal(allowed, Assert.Single(OutletSelection.Assigned(tenant, outlets, [allowed.Id, foreign.Id, inactive.Id])));
        Assert.Empty(OutletSelection.Assigned(tenant, outlets, []));
    }
}
