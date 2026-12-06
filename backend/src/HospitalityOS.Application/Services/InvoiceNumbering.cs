using System.Globalization;
using System.Text.RegularExpressions;

namespace HospitalityOS.Application.Services;

public sealed record InvoiceNumberPreview(string Number, int FinancialYearStart, int FinancialYearEnd, DateOnly InvoiceDate, int Sequence);

public static class InvoiceNumbering
{
    // A preview format, not an allocated or issued invoice number.
    public static InvoiceNumberPreview Format(string? prefix, DateOnly date, int sequence)
    {
        if (prefix is null || !Regex.IsMatch(prefix, @"\A[A-Za-z0-9]{1,4}\z"))
            throw new ArgumentException("For this numbering format, configure a prefix of one to four ASCII letters or digits in General Setup.");
        if (sequence is < 1 or > 999999)
            throw new ArgumentException("Sample sequence must be between 1 and 999999.");
        if (date.Year is < 2001 or > 2099)
            throw new ArgumentException("Choose a date between 2001 and 2099.");
        var start = date.Month < 4 ? date.Year - 1 : date.Year;
        var end = start + 1;
        var number = FormattableString.Invariant($"{prefix}/{start % 100:D2}{end % 100:D2}/{sequence:D6}");
        return new(number, start, end, date, sequence);
    }

    public static DateOnly IndianDate(DateTimeOffset instant) =>
        DateOnly.FromDateTime(instant.ToOffset(TimeSpan.FromMinutes(330)).DateTime);
}
