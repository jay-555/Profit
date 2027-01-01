using HospitalityOS.Application.Billing;
using Xunit;

public sealed class TableBillPolicyTests
{
    private static readonly Guid Tenant = Guid.NewGuid(), Outlet = Guid.NewGuid();
    private static Dictionary<string, string?> AllOn() => TableBillPolicy.Switches.ToDictionary(key => key, _ => (string?)"true");
    private static bool OneBill(Dictionary<string, string?> settings) =>
        TableBillPolicy.OneBill(key => settings.GetValueOrDefault(key), Tenant, Outlet);

    [Fact]
    public void AnOutletWithoutASettingGetsOneBillOnceItCanBeSettled() => Assert.True(OneBill(AllOn()));

    [Fact]
    public void AnOutletWithoutASettingKeepsTheOldWayWhileAnySwitchIsOff()
    {
        Assert.False(OneBill([]));
        foreach (var key in TableBillPolicy.Switches)
        {
            var settings = AllOn();
            settings[key] = "false";
            Assert.False(OneBill(settings), key);
        }
    }

    [Fact]
    public void TheOutletsOwnSettingWins()
    {
        var off = AllOn();
        off[TableBillPolicy.OutletKey(Tenant, Outlet)] = "false";
        Assert.False(OneBill(off));
        Assert.True(OneBill(new() { [TableBillPolicy.OutletKey(Tenant, Outlet)] = "True" }));
        var other = new Dictionary<string, string?> { [TableBillPolicy.OutletKey(Tenant, Guid.NewGuid())] = "true" };
        Assert.False(OneBill(other));
    }
}
