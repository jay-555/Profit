using HospitalityOS.Infrastructure.Persistence;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class DashboardSummaryBillingGapTests
{
    [Fact]
    public void MissingBillingRelation_RecognizesAnAbsentBillTable()
    {
        var exception = new PostgresException(
            "relation \"public.restaurant_bills\" does not exist",
            "ERROR",
            "ERROR",
            PostgresErrorCodes.UndefinedTable);

        Assert.True(DashboardSummaryRepository.MissingBillingRelation(exception));
    }

    [Fact]
    public void MissingBillingRelation_LeavesOtherMissingTablesAsFailures()
    {
        var exception = new PostgresException(
            "relation \"public.live_dining_tables\" does not exist",
            "ERROR",
            "ERROR",
            PostgresErrorCodes.UndefinedTable);

        Assert.False(DashboardSummaryRepository.MissingBillingRelation(exception));
    }
}
