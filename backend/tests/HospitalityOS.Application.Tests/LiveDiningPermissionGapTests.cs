using HospitalityOS.Infrastructure.Persistence;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class LiveDiningPermissionGapTests
{
    [Fact]
    public void OutletScopedPermissionsMissing_RecognizesTheTwoArgumentFunction()
    {
        var exception = new PostgresException(
            "function hospitality_private.effective_permissions(uuid, uuid) does not exist",
            "ERROR",
            "ERROR",
            PostgresErrorCodes.UndefinedFunction);

        Assert.True(LiveDiningRepository.OutletScopedPermissionsMissing(exception));
    }

    [Fact]
    public void OutletScopedPermissionsMissing_LeavesOtherMissingFunctionsAsFailures()
    {
        var exception = new PostgresException(
            "function hospitality_private.something_else(uuid) does not exist",
            "ERROR",
            "ERROR",
            PostgresErrorCodes.UndefinedFunction);

        Assert.False(LiveDiningRepository.OutletScopedPermissionsMissing(exception));
    }
}
