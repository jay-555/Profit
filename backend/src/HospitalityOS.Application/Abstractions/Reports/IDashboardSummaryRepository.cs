namespace HospitalityOS.Application.Abstractions.Reports;

public sealed record DashboardHourlyPointDto(int Hour, long RevenueMinor, int TicketCount);

public sealed record DashboardTenderMixDto(string Method, long AmountMinor, int PaymentCount);

public sealed record DashboardLiveTicketDto(
    Guid OrderId,
    Guid SessionId,
    Guid OutletId,
    string OutletName,
    string TableLabel,
    string Status,
    string KitchenStatus,
    long TotalMinor,
    int ItemCount,
    DateTimeOffset CreatedAt);

public sealed record DashboardSummaryDto(
    Guid? OutletId,
    long GrossRevenueMinor,
    int TicketCount,
    long AvgTicketMinor,
    int OccupiedTables,
    int TotalTables,
    int OpenSessions,
    int RepeatGuests,
    int TotalGuests,
    int LowStockCount,
    int PendingKotCount,
    IReadOnlyList<DashboardHourlyPointDto> HourlyPace,
    IReadOnlyList<DashboardTenderMixDto> TenderMix,
    IReadOnlyList<DashboardLiveTicketDto> LiveTickets);

public interface IDashboardSummaryRepository
{
    Task<DashboardSummaryDto> GetSummaryAsync(
        Guid tenantId,
        Guid? outletId,
        IReadOnlyList<Guid>? allowedOutletIds = null,
        CancellationToken ct = default);
}
