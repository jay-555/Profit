namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record KotTicket(Guid Id,Guid StationId,string StationName,string Status,long Version);
public sealed record KotDispatchResult(int StatusCode,IReadOnlyList<KotTicket>? Tickets=null,string? Error=null);
public interface IKotRepository
{
    Task<KotDispatchResult> DispatchAsync(Guid tenant,Guid outlet,Guid actor,Guid order,Guid dispatch,long version,CancellationToken ct);
}
