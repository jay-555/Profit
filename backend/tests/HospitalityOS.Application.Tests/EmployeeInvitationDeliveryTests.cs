using HospitalityOS.Application.Employees;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class EmployeeInvitationDeliveryTests
{
    private sealed class Repo:IEmployeeInvitationDeliveryRepository
    {
        public int Claims;public InvitationDeliveryResult? Outcome;
        public Task<InvitationDeliveryClaim> ClaimAsync(Guid tenant,Guid actor,Guid id,long version,CancellationToken ct)
        {
            if(Claims++>0)throw new EmployeeInvitationException(409,"Already claimed");
            return Task.FromResult(new InvitationDeliveryClaim(id,"employee@example.invalid",version+1,null));
        }
        public Task<EmployeeInvitation> CompleteAsync(Guid tenant,Guid id,long version,InvitationDeliveryResult outcome,CancellationToken ct)
        {
            Outcome=outcome;
            return Task.FromResult(new EmployeeInvitation(id,"employee@example.invalid",null,"staff","provisioning","uncertain",version+1,DateTime.UtcNow.AddHours(1)));
        }
    }
    private sealed class Provider:IEmployeeInvitationProvider
    {
        public int Calls;
        public Task<InvitationDeliveryResult> SendAsync(InvitationDeliveryClaim claim,CancellationToken ct)
        {Calls++;throw new HttpRequestException("simulated timeout");}
    }
    [Fact]
    public async Task AmbiguousOutcomeRecordedAndClaimCannotSendTwice()
    {
        var repo=new Repo();var provider=new Provider();var service=new EmployeeInvitationDeliveryService(repo,provider);
        var tenant=Guid.NewGuid();var actor=Guid.NewGuid();var id=Guid.NewGuid();
        await service.SendAsync(tenant,actor,id,0,default);
        Assert.Equal(InvitationDeliveryOutcome.Uncertain,repo.Outcome!.Outcome);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>service.SendAsync(tenant,actor,id,0,default));
        Assert.Equal(1,provider.Calls);
    }
}
