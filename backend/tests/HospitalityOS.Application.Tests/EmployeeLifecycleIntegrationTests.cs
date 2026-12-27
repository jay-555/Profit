using HospitalityOS.Application.Employees;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class EmployeeLifecycleIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task EmployeeInvitationLifecycleAndIsolation()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        var repo=new TenantMembershipRepository(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)
        }).Build());
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant=Guid.NewGuid();var other=Guid.NewGuid();var owner=Guid.NewGuid();var outsider=Guid.NewGuid();var employee=Guid.NewGuid();var second=Guid.NewGuid();
        var outlet=Guid.NewGuid();var foreignOutlet=Guid.NewGuid();
        string email=employee.ToString("N")+"@example.invalid",email2=second.ToString("N")+"@example.invalid";
        await Sql("""
            INSERT INTO auth.users(id,email,email_confirmed_at,encrypted_password) VALUES
                (@owner,@ownerEmail,now(),'fixture'),(@outsider,@outsiderEmail,now(),'fixture'),
                (@employee,@email,now(),'fixture'),(@second,@email2,now(),'fixture');
            INSERT INTO public.tenants(id,name,slug) VALUES (@tenant,'Employee Test',@slug),(@other,'Other Test',@otherSlug);
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner'),(@other,@outsider,'owner');
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main'),(@foreign,@other,'Other');
            """,("owner",owner),("ownerEmail",owner.ToString("N")+"@example.invalid"),("outsider",outsider),
            ("outsiderEmail",outsider.ToString("N")+"@example.invalid"),("employee",employee),("email",email),
            ("second",second),("email2",email2),("tenant",tenant),("other",other),("slug","emp-"+tenant.ToString("N")),
            ("otherSlug","emp-"+other.ToString("N")),("outlet",outlet),("foreign",foreignOutlet));
        var role=(Guid)(await Sql("SELECT id FROM public.tenant_roles WHERE tenant_id=@tenant AND role_key='staff'",("tenant",tenant)))!;
        var ownerRole=(Guid)(await Sql("SELECT id FROM public.tenant_roles WHERE tenant_id=@tenant AND role_key='owner'",("tenant",tenant)))!;
        InvitationIntent Intent(string address,Guid roleId,Guid[] outlets,Guid? operation=null)=>
            EmployeeInvitationService.Normalize(new("Employee",address,"+919876543210",roleId,outlets,operation??Guid.NewGuid()));
        var intent=Intent(email,role,new[]{outlet});
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.CreateAsync(tenant,outsider,intent,ct));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.CreateAsync(tenant,owner,Intent(email,ownerRole,Array.Empty<Guid>()),ct));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.CreateAsync(tenant,owner,Intent(email,role,new[]{foreignOutlet}),ct));
        var invite=await repo.CreateAsync(tenant,owner,intent,ct);
        Assert.Equal(invite.Id,(await repo.CreateAsync(tenant,owner,intent,ct)).Id);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.CreateAsync(tenant,owner,Intent(email,role,new[]{outlet}),ct));
        Assert.Empty(await repo.GetUserTenantsAsync(employee,ct));
        Assert.Empty(await repo.ListAsync(other,outsider,0,50,ct));
        var claim=await repo.ClaimAsync(tenant,owner,invite.Id,invite.Version,ct);
        Assert.Equal(employee,claim.ExistingUserId);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.ClaimAsync(tenant,owner,invite.Id,invite.Version,ct));
        var sent=await repo.CompleteAsync(tenant,invite.Id,claim.Version,new(InvitationDeliveryOutcome.Sent,employee),ct);
        Assert.Equal("invited",sent.State);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.ReviewAsync(invite.Id,outsider,ct));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(invite.Id,outsider,sent.Version,ct));
        await Sql("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=@id",("id",employee));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(invite.Id,employee,sent.Version,ct));
        await Sql("UPDATE auth.users SET email_confirmed_at=now(),encrypted_password=NULL WHERE id=@id",("id",employee));
        Assert.True((await repo.ReviewAsync(invite.Id,employee,ct)).PasswordSetupRequired);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(invite.Id,employee,sent.Version,ct));
        await Sql("UPDATE auth.users SET encrypted_password='fixture' WHERE id=@id",("id",employee));
        var accepted=await Task.WhenAll(repo.AcceptAsync(invite.Id,employee,sent.Version,ct),repo.AcceptAsync(invite.Id,employee,sent.Version,ct));
        Assert.Equal(accepted[0].MemberId,accepted[1].MemberId);
        var member=accepted[0].MemberId;
        Assert.Equal(1L,await Sql("SELECT count(*) FROM public.staff_outlet_assignments WHERE member_id=@id AND outlet_id=@outlet",("id",member),("outlet",outlet)));
        var details=await repo.GetDetailsAsync(tenant,owner,member,ct);
        Assert.Equal("Employee",details.FullName);
        await repo.UpdateDetailsAsync(tenant,owner,member,new("Changed","+919876543210",details.UpdatedAt),ct);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.UpdateDetailsAsync(tenant,owner,member,new("Stale",null,details.UpdatedAt),ct));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.GetDetailsAsync(other,outsider,member,ct));
        Assert.Contains(await repo.InvitationHistoryAsync(tenant,owner,invite.Id,ct),x=>x.Action=="employee.invitation_accepted");
        var history=await repo.MemberHistoryAsync(tenant,owner,member,ct);
        Assert.Contains(history,x=>x.Action=="employee.details_updated");
        Assert.Contains(history,x=>x.Action=="employee.invitation_accepted");
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.MemberHistoryAsync(other,outsider,member,ct));
        await Sql("UPDATE public.tenant_members SET is_active=false WHERE id=@id",("id",member));
        Assert.Null(await repo.GetMembershipAsync(employee,tenant,ct));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(invite.Id,employee,sent.Version,ct));
        var pending=await repo.CreateAsync(tenant,owner,Intent(email2,role,new[]{outlet}),ct);
        var c=await repo.ClaimAsync(tenant,owner,pending.Id,pending.Version,ct);
        var uncertain=await repo.CompleteAsync(tenant,pending.Id,c.Version,new(InvitationDeliveryOutcome.Uncertain),ct);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.ChangeInvitationAsync(tenant,owner,pending.Id,uncertain.Version,"retry",ct));
        var cancelled=await repo.ChangeInvitationAsync(tenant,owner,pending.Id,uncertain.Version,"cancel",ct);
        Assert.Equal("cancelled",cancelled.State);
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(pending.Id,second,cancelled.Version,ct));
        var replacement=await repo.CreateAsync(tenant,owner,Intent(email2,role,new[]{outlet}),ct);
        var replacementClaim=await repo.ClaimAsync(tenant,owner,replacement.Id,replacement.Version,ct);
        var replacementSent=await repo.CompleteAsync(tenant,replacement.Id,replacementClaim.Version,new(InvitationDeliveryOutcome.Sent,second),ct);
        await Sql("UPDATE public.tenant_roles SET revision=revision+1 WHERE id=@id",("id",role));
        await Assert.ThrowsAsync<EmployeeInvitationException>(()=>repo.AcceptAsync(replacement.Id,second,replacementSent.Version,ct));
        Assert.Empty(await repo.GetUserTenantsAsync(second,ct));
    }
}
