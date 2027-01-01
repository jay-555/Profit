using HospitalityOS.Application.Billing;
using Xunit;

public class BillRequestPolicyTests
{
    [Theory]
    [InlineData("pending", true, null, "ready")]
    [InlineData("pending", true, "missing_ticket", "waiting")]
    [InlineData("pending", true, "unserved", "waiting")]
    [InlineData("pending", false, "unserved", "stale")]
    [InlineData("invalidated", true, null, "stale")]
    [InlineData("issued", false, null, "issued")]
    public void QueueState(string status, bool current, string? blocker, string expected) =>
        Assert.Equal(expected, BillRequestPolicy.State(status, current, blocker));

    [Fact]
    public void RequiresOperationAndCanonicalEstimateRevision()
    {
        var valid = new RequestSessionBill(Guid.NewGuid(), new string('A', 64));
        Assert.True(BillRequestPolicy.Valid(valid));
        Assert.False(BillRequestPolicy.Valid(valid with { OperationId = Guid.Empty }));
        Assert.False(BillRequestPolicy.Valid(valid with { ExpectedRevision = "ABC" }));
        Assert.False(BillRequestPolicy.Valid(valid with { ExpectedRevision = new string('G', 64) }));
    }
}
