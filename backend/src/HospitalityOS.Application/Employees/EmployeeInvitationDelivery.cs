namespace HospitalityOS.Application.Employees;

public enum InvitationDeliveryOutcome { Sent, Rejected, Uncertain }
public sealed record InvitationDeliveryResult(InvitationDeliveryOutcome Outcome, Guid? UserId = null);
public sealed record InvitationDeliveryClaim(Guid Id, string Email, long Version, Guid? ExistingUserId);
public interface IEmployeeInvitationProvider
{
    Task<InvitationDeliveryResult> SendAsync(InvitationDeliveryClaim claim, CancellationToken ct);
}
public interface IEmployeeInvitationDeliveryRepository
{
    Task<InvitationDeliveryClaim> ClaimAsync(Guid tenant, Guid actor, Guid id, long version, CancellationToken ct);
    Task<EmployeeInvitation> CompleteAsync(Guid tenant, Guid id, long claimedVersion, InvitationDeliveryResult outcome, CancellationToken ct);
}
public sealed class EmployeeInvitationDeliveryService(IEmployeeInvitationDeliveryRepository repository, IEmployeeInvitationProvider provider)
{
    public async Task<EmployeeInvitation> SendAsync(Guid tenant, Guid actor, Guid id, long version, CancellationToken ct)
    {
        if(id==Guid.Empty || version<0)throw new EmployeeInvitationException(400,"Invalid invitation version.");
        var claim=await repository.ClaimAsync(tenant,actor,id,version,ct);
        InvitationDeliveryResult result;
        // Once claimed, do not blindly retry a provider call even on cancellation.
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try { result=await provider.SendAsync(claim,timeout.Token); }
        catch { result=new(InvitationDeliveryOutcome.Uncertain); }
        using var finalize=new CancellationTokenSource(TimeSpan.FromSeconds(10));
        return await repository.CompleteAsync(tenant,id,claim.Version,result,finalize.Token);
    }
}
