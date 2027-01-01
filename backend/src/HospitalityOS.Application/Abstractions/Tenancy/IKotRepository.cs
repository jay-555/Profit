namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record KotTicket(Guid Id,Guid StationId,string StationName,string Status,long Version);
public sealed record KotDispatchResult(int StatusCode,IReadOnlyList<KotTicket>? Tickets=null,string? Error=null);
/// <summary>Quantity is what is still to be cooked; CancelledQuantity was sent and then cancelled.</summary>
public sealed record KotLine(Guid Id,string ItemName,string? VariantName,int Quantity,string? Notes,System.Text.Json.JsonElement Modifiers,int CancelledQuantity=0);
public sealed record KotDetail(KotTicket Ticket,Guid OrderId,Guid SessionId,IReadOnlyList<KotLine> Lines,string? PlaceLabel=null,int KotNumber=0,DateTimeOffset? SentAt=null,bool GuestQr=false);
public sealed record KotPage(IReadOnlyList<KotTicket> Tickets,int Offset,int Limit,bool HasMore);
public sealed record KotEvent(long Version,string EventType,Guid ActorId,DateTimeOffset OccurredAt);
public sealed record KotResult(int StatusCode,object? Data=null,string? Error=null);
public static class KotLifecycle
{
    public static string? Next(string status,string action) => (status,action) switch {
        ("queued","start")=>"preparing",("preparing","ready")=>"ready",("ready","serve")=>"served",_=>null
    };
}
public interface IKotRepository
{
    Task<KotResult> ListAsync(Guid tenant,Guid outlet,Guid actor,Guid? station,string? status,int offset,int limit,CancellationToken ct);
    Task<KotResult> OrderTicketsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,CancellationToken ct);
    Task<KotResult> DetailAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,CancellationToken ct);
    Task<KotResult> EventsAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,int offset,int limit,CancellationToken ct);
    Task<KotResult> TransitionAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,long version,string action,CancellationToken ct);
    Task<KotDispatchResult> DispatchAsync(Guid tenant,Guid outlet,Guid actor,Guid order,Guid dispatch,long version,CancellationToken ct);
}
