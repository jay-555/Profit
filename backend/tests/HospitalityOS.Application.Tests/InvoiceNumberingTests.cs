using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;
public class InvoiceNumberingTests
{
    [Theory]
    [InlineData(2027, 3, 31, "INV/2627/000001")]
    [InlineData(2027, 4, 1, "INV/2728/000001")]
    [InlineData(2028, 2, 29, "INV/2728/000001")]
    public void Formats_financial_year(int year, int month, int day, string expected)
        => Assert.Equal(expected, InvoiceNumbering.Format("INV", new DateOnly(year, month, day), 1).Number);

    [Fact]
    public void Indian_midnight_changes_financial_year()
    {
        var before = new DateTimeOffset(2027, 3, 31, 18, 29, 59, TimeSpan.Zero);
        Assert.Equal(2026, InvoiceNumbering.Format("INV", InvoiceNumbering.IndianDate(before), 1).FinancialYearStart);
        Assert.Equal(2027, InvoiceNumbering.Format("INV", InvoiceNumbering.IndianDate(before.AddSeconds(1)), 1).FinancialYearStart);
    }

    [Theory]
    [InlineData(null, 1)]
    [InlineData("", 1)]
    [InlineData("LONGPREFIX", 1)]
    [InlineData("A/B", 1)]
    [InlineData("INV", 0)]
    [InlineData("INV", 1000000)]
    public void Rejects_invalid_inputs(string? prefix, int sequence)
        => Assert.Throws<ArgumentException>(() => InvoiceNumbering.Format(prefix, new DateOnly(2026, 12, 6), sequence));

    [Fact]
    public void Maximum_length_is_sixteen_and_preview_is_deterministic()
    {
        var date = new DateOnly(2026, 12, 6);
        var result = InvoiceNumbering.Format("AB12", date, 999999);
        Assert.Equal(16, result.Number.Length);
        Assert.Equal(result, InvoiceNumbering.Format("AB12", date, 999999));
    }
}
