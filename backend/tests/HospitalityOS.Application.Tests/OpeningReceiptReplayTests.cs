using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;

public sealed class OpeningReceiptReplayTests
{
    private readonly Guid operation=Guid.NewGuid(), table=Guid.NewGuid(), session=Guid.NewGuid();
    private readonly byte[] fingerprint=Enumerable.Repeat((byte)42,32).ToArray();

    [Fact]
    public void SamePayloadReturnsOriginalReceipt()
    {
        var result=OpeningReceiptReplay.Resolve(operation,table,3,fingerprint,table,session,3,fingerprint.ToArray());
        Assert.Equal(200,result.StatusCode);
        Assert.True(result.Replayed);
        Assert.Equal(new ScopedOpeningReceipt(operation,table,session,4),result.Receipt);
    }

    [Theory]
    [InlineData("digest")]
    [InlineData("length")]
    [InlineData("table")]
    [InlineData("version")]
    [InlineData("overflow")]
    public void ChangedOrInvalidPayloadCannotReplay(string change)
    {
        var digest=change=="digest"?new byte[32]:change=="length"?new byte[31]:fingerprint;
        var storedVersion=change=="version"?4:change=="overflow"?long.MaxValue:3;
        var requestedVersion=change=="overflow"?long.MaxValue:3;
        var result=OpeningReceiptReplay.Resolve(operation,table,requestedVersion,fingerprint,
            change=="table"?Guid.NewGuid():table,session,storedVersion,digest);
        Assert.Equal(409,result.StatusCode);
        Assert.Null(result.Receipt);
        Assert.False(result.Replayed);
    }
}
