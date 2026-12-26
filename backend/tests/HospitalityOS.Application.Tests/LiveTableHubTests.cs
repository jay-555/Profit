using HospitalityOS.Api.Realtime;
using Xunit;

public class LiveTableHubTests
{
    [Fact]
    public void GroupNamesAreScopedByBothTenantAndOutlet()
    {
        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();
        Assert.Equal($"live-tables:{tenant:N}:{outlet:N}",LiveTablesHub.GroupName(tenant,outlet));
        Assert.NotEqual(LiveTablesHub.GroupName(tenant,outlet),LiveTablesHub.GroupName(Guid.NewGuid(),outlet));
        Assert.NotEqual(LiveTablesHub.GroupName(tenant,outlet),LiveTablesHub.GroupName(tenant,Guid.NewGuid()));
    }
}
