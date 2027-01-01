using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

public sealed class WaiterOpeningRehearsalFactAttribute : FactAttribute
{
    public WaiterOpeningRehearsalFactAttribute()
    {
        if(Environment.GetEnvironmentVariable("HOS_WTR_REHEARSAL")!="YES")
            Skip="Requires isolated activation rehearsal build and disposable PostgreSQL.";
    }
}

public sealed class WaiterOpeningActivationRehearsalTests
{
    [WaiterOpeningRehearsalFact]
    public async Task ScopedOpeningReplayConcurrencyRollbackAndIsolation()
    {
        Assert.Contains(Permissions.DiningOpenSession,Permissions.All);
        Assert.Contains(Permissions.DiningCustomerAttach,Permissions.All);
        Assert.Contains(Permissions.DiningCustomerRead,Permissions.All);
        var connection="Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable";
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant=Guid.NewGuid();var actor=Guid.NewGuid();var second=Guid.NewGuid();var manager=Guid.NewGuid();
        await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'WTR rehearsal',@slug)",("t",tenant),("slug","wtr-"+tenant.ToString("N")));
        foreach(var u in new[]{actor,second,manager})
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@email)",("u",u),("email",u+"@example.invalid"));
        await Sql("UPDATE public.tenant_roles SET permission_keys=permission_keys || ARRAY['dining:open_session','dining:customer_attach','dining:customer_read'] WHERE tenant_id=@t AND role_key='waiter'",("t",tenant));
        async Task<Guid> Member(Guid user,string role)=>(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
        var member=await Member(actor,"waiter");var secondMember=await Member(second,"waiter");var managerMember=await Member(manager,"manager");
        async Task<Guid> Outlet()=>(Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id",("t",tenant),("n",Guid.NewGuid().ToString())))!;
        var outlet=await Outlet();var other=await Outlet();
        foreach(var m in new[]{member,secondMember,managerMember})
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",m),("o",outlet));
        async Task<Guid> Table(Guid o)
        {
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,@n) RETURNING id",("o",o),("n",Guid.NewGuid().ToString())))!;
            return (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@n,4) RETURNING id",("o",o),("a",area),("n",Guid.NewGuid().ToString())))!;
        }
        var a=await Table(outlet);var b=await Table(outlet);var c=await Table(outlet);var d=await Table(outlet);var foreign=await Table(other);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection),
            ["WaiterOpening:FingerprintKey"]=Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32))
        }).Build();
        var repo=new LiveDiningRepository(config);
        var customer=new DiningCustomerInput("9876543210","Fixture");
        Task<LiveTableResult> Open(Guid table,Guid op,Guid user,int guests=2,DiningCustomerInput? input=null,long version=0)
            =>repo.OpenScopedSessionAsync(tenant,outlet,user,table,version,guests,input??customer,ct,op);
        async Task<long> Count(string relation,Guid table)
        {
            var predicate=relation=="dining_session_customers"?"session_id IN (SELECT id FROM public.dining_sessions WHERE table_id=@b)":"table_id=@b";
            return (long)(await Sql($"SELECT count(*) FROM public.{relation} WHERE tenant_id=@t AND outlet_id=@o AND {predicate}",("t",tenant),("o",outlet),("b",table)))!;
        }
        // Available table lifecycle: rejected operations must not materialize any state.
        var lifecycle=await Table(outlet);
        async Task<LiveTableDto> LifecycleRow()=>(await repo.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==lifecycle);
        var available=await LifecycleRow();
        Assert.Equal("available",available.Status);Assert.Equal(0L,available.Version);Assert.Null(available.SessionId);
        Assert.Equal(400,(await Open(lifecycle,Guid.NewGuid(),actor,5)).StatusCode);
        Assert.Equal(400,(await Open(lifecycle,Guid.NewGuid(),actor,0)).StatusCode);
        Assert.Equal(400,(await Open(lifecycle,Guid.NewGuid(),actor,-1)).StatusCode);
        Assert.Equal(400,(await Open(lifecycle,Guid.NewGuid(),actor,input:new("invalid",null))).StatusCode);
        Assert.Equal(400,(await Open(lifecycle,Guid.Empty,actor)).StatusCode);
        Assert.Equal(409,(await Open(lifecycle,Guid.NewGuid(),actor,version:1)).StatusCode);
        Assert.Equal(404,(await Open(foreign,Guid.NewGuid(),actor)).StatusCode);
        Assert.Equal(available,await LifecycleRow());
        Assert.Equal(0L,await Count("dining_sessions",lifecycle));Assert.Equal(0L,await Count("waiter_opening_operations",lifecycle));
        var lifeOp=Guid.NewGuid();
        var opened=await Open(lifecycle,lifeOp,actor,4,input:new("7654321098",null));
        Assert.Equal(200,opened.StatusCode);Assert.NotNull(opened.Receipt);
        var occupied=await LifecycleRow();
        Assert.Equal("occupied",occupied.Status);Assert.Equal(1L,occupied.Version);Assert.Equal(opened.Receipt!.SessionId,occupied.SessionId);
        Assert.Equal(4,occupied.GuestCount);
        Assert.Equal(409,(await Open(lifecycle,Guid.NewGuid(),actor,version:1)).StatusCode);
        Assert.Equal(204,(await repo.ChangeAsync(tenant,outlet,manager,lifecycle,LiveTableAction.Close,1,null,ct)).StatusCode);
        Assert.Equal("available",(await LifecycleRow()).Status);
        // A screen that has not seen the table being freed is still refused.
        Assert.Equal(409,(await Open(lifecycle,Guid.NewGuid(),actor,version:1)).StatusCode);
        Assert.Equal(1L,await Count("dining_sessions",lifecycle));Assert.Equal(1L,await Count("waiter_opening_operations",lifecycle));
        Assert.Equal(1L,await Count("dining_session_customers",lifecycle));
        // Mobile-first: name is optional, normalized number is unique within tenant.
        var mobileOnly=await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone='+917654321098' AND display_name IS NULL",("t",tenant));
        Assert.Equal(1L,mobileOnly);
        var repeatTable=await Table(outlet);
        Assert.Equal(200,(await Open(repeatTable,Guid.NewGuid(),actor,input:new("+91 76543 21098",null))).StatusCode);
        Assert.Equal(1L,await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone='+917654321098'",("t",tenant)));
        Assert.Equal(2L,await Sql("SELECT count(*) FROM public.dining_session_customers sc JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=sc.tenant_id WHERE rc.tenant_id=@t AND rc.phone='+917654321098'",("t",tenant)));
        // Legacy POS authorization stays separate from the reserved waiter grants.
        var owner=(Guid)(await Sql("SELECT user_id FROM public.tenant_members WHERE tenant_id=@t AND role='owner' LIMIT 1",("t",tenant)) ?? Guid.Empty);
        // The fixture tenant has no owner member; create one using an independent user.
        if(owner==Guid.Empty){
            owner=Guid.NewGuid();
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@email)",("u",owner),("email",owner+"@example.invalid"));
            await Member(owner,"owner");
        }
        var posTable=await Table(outlet);
        Assert.Equal(204,(await repo.ChangeAsync(tenant,outlet,owner,posTable,LiveTableAction.Open,0,2,ct)).StatusCode);
        var posSession=(await repo.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==posTable).SessionId!.Value;
        var emptyCustomer=await repo.ReadSessionCustomerAsync(tenant,outlet,owner,posSession,ct);
        Assert.True(emptyCustomer.SessionExists);Assert.Null(emptyCustomer.Customer);
        var attach=new DiningCustomerInput("8765432101",null);
        var attachments=await Task.WhenAll(repo.AttachCustomerAsync(tenant,outlet,owner,posSession,attach,ct),repo.AttachCustomerAsync(tenant,outlet,owner,posSession,attach,ct));
        Assert.All(attachments,r=>Assert.Equal(204,r.StatusCode));
        var linkedCustomer=await repo.ReadSessionCustomerAsync(tenant,outlet,owner,posSession,ct);
        Assert.Equal("+918765432101",linkedCustomer.Customer?.Phone);
        Assert.Null(linkedCustomer.Customer?.Name);
        Assert.Equal(204,(await repo.AttachCustomerAsync(tenant,outlet,owner,posSession,new("8765432102","Changed"),ct)).StatusCode);
        Assert.Equal("+918765432102",(await repo.ReadSessionCustomerAsync(tenant,outlet,owner,posSession,ct)).Customer?.Phone);
        Assert.Equal(1L,await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone='+918765432102'",("t",tenant)));
        Assert.Equal(1L,await Count("dining_session_customers",posTable));
        Assert.False((await repo.ReadSessionCustomerAsync(tenant,other,owner,posSession,ct)).SessionExists);
        // CRM gives the system waiter role guests:read, so the waiter sees the session's customer.
        Assert.Equal("+918765432102",(await repo.ReadSessionCustomerAsync(tenant,outlet,actor,posSession,ct)).Customer?.Phone);
        var operation=Guid.NewGuid();
        var same=await Task.WhenAll(Open(a,operation,actor),Open(a,operation,actor));
        Assert.All(same,r=>Assert.Equal(200,r.StatusCode));
        Assert.NotNull(same[0].Receipt);Assert.Equal(same[0].Receipt,same[1].Receipt);
        Assert.Single(same.Where(r=>r.Replayed));
        Assert.Equal(1L,await Count("dining_sessions",a));Assert.Equal(1L,await Count("waiter_opening_operations",a));
        Assert.Equal(1L,await Count("dining_session_customers",a));Assert.Equal(1L,await Count("dining_session_table_assignments",a));
        Assert.Equal(409,(await Open(a,operation,actor,3)).StatusCode);
        Assert.Equal(409,(await Open(a,operation,actor,input:new("9876543210","Changed"))).StatusCode);
        Assert.Equal(409,(await Open(b,operation,actor)).StatusCode);
        var crossActor=await Open(a,operation,second);Assert.Equal(409,crossActor.StatusCode);Assert.Null(crossActor.Receipt);
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.OpenScopedSessionAsync(tenant,other,actor,foreign,0,2,customer,ct,operation));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.OpenScopedSessionAsync(Guid.NewGuid(),outlet,actor,a,0,2,customer,ct,operation));
        var different=await Task.WhenAll(Open(b,Guid.NewGuid(),actor),Open(b,Guid.NewGuid(),second));
        Assert.Equal(new[]{200,409},different.Select(r=>r.StatusCode).OrderBy(x=>x).ToArray());
        Assert.Equal(1L,await Count("dining_sessions",b));Assert.Equal(1L,await Count("waiter_opening_operations",b));
        var mixed=await Task.WhenAll(Open(c,Guid.NewGuid(),actor),repo.ChangeAsync(tenant,outlet,manager,c,LiveTableAction.Open,0,2,ct));
        Assert.Single(mixed.Where(r=>r.StatusCode==409));Assert.Single(mixed.Where(r=>r.StatusCode is 200 or 204));
        Assert.Equal(1L,await Count("dining_sessions",c));
        // Force receipt insertion to fail with a real unique violation after session/customer/assignment writes.
        var constraint="wtr_test_fail_"+d.ToString("N");
        await Sql($"CREATE FUNCTION public.{constraint}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.table_id='{d}'::uuid THEN RAISE unique_violation USING MESSAGE='fixture failure'; END IF; RETURN NEW; END $$");
        await Sql($"CREATE TRIGGER {constraint} BEFORE INSERT ON public.waiter_opening_operations FOR EACH ROW EXECUTE FUNCTION public.{constraint}()");
        try
        {
            Assert.Equal(409,(await Open(d,Guid.NewGuid(),actor,input:new("8765432109","Rollback fixture"))).StatusCode);
            Assert.Equal(0L,await Count("dining_sessions",d));Assert.Equal(0L,await Count("waiter_opening_operations",d));
            Assert.Equal(0L,await Count("dining_session_table_assignments",d));Assert.Equal(0L,await Count("dining_session_customers",d));
            Assert.Equal(0L,await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone='+918765432109'",("t",tenant)));
            var row=(await repo.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==d);
            Assert.Equal("available",row.Status);Assert.Equal(0L,row.Version);
        }
        finally
        {
            await Sql($"DROP TRIGGER {constraint} ON public.waiter_opening_operations");
            await Sql($"DROP FUNCTION public.{constraint}()");
        }
        // WTR-2.7.2g: exercise independent outlet locks and the shared tenant/phone
        // unique index. Use a barrier at the database so both writers really contend.
        await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",secondMember),("o",other));
        var raceA=await Table(outlet);var raceB=await Table(other);
        const string sharedPhone="+917654321011";
        await using(var blocker=new NpgsqlConnection(connection))
        {
            await blocker.OpenAsync(ct);
            await using var gate=await blocker.BeginTransactionAsync(ct);
            // Both writers need RowExclusiveLock on the shared customer table.
            // SHARE mode blocks those writes without serializing their outlet locks.
            await using(var hold=new NpgsqlCommand("LOCK TABLE public.restaurant_customers IN SHARE MODE",blocker,gate))
                await hold.ExecuteNonQueryAsync(ct);
            var first=Open(raceA,Guid.NewGuid(),actor,input:new("7654321011","First candidate"));
            var secondOpen=repo.OpenScopedSessionAsync(tenant,other,second,raceB,0,2,new("+91 76543 21011","Second candidate"),ct,Guid.NewGuid());
            try
            {
                using var wait=new CancellationTokenSource(TimeSpan.FromSeconds(15));
                using var linked=CancellationTokenSource.CreateLinkedTokenSource(ct,wait.Token);
                while(true)
                {
                    var waiting=(long)(await Sql("""
                        SELECT count(*) FROM pg_locks WHERE relation='public.restaurant_customers'::regclass
                        AND mode='RowExclusiveLock' AND NOT granted
                        """))!;
                    if(waiting>=2)break;
                    Assert.False(first.IsCompleted,"First writer completed before reaching contention barrier");
                    Assert.False(secondOpen.IsCompleted,"Second writer completed before reaching contention barrier");
                    await Task.Delay(50,linked.Token);
                }
            }
            finally {await gate.RollbackAsync(CancellationToken.None);}
            var raced=await Task.WhenAll(first,secondOpen);
            Assert.All(raced,r=>{Assert.Equal(200,r.StatusCode);Assert.NotNull(r.Receipt);});
            Assert.NotEqual(raced[0].Receipt!.SessionId,raced[1].Receipt!.SessionId);
        }
        async Task<long> PhoneCount(Guid t,string phone)=>(long)(await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",t),("p",phone)))!;
        async Task<Guid> CustomerId(Guid t,string phone)=>(Guid)(await Sql("SELECT id FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",t),("p",phone)))!;
        Assert.Equal(1L,await PhoneCount(tenant,sharedPhone));
        var sharedId=await CustomerId(tenant,sharedPhone);
        Assert.Equal(2L,await Sql("SELECT count(*) FROM public.dining_session_customers WHERE tenant_id=@t AND customer_id=@c",("t",tenant),("c",sharedId)));
        Assert.Equal(2L,await Sql("SELECT count(DISTINCT outlet_id) FROM public.dining_session_customers WHERE tenant_id=@t AND customer_id=@c",("t",tenant),("c",sharedId)));
        var winner=await repo.FindCustomerAsync(tenant,outlet,owner,sharedPhone,ct);
        Assert.NotNull(winner);Assert.Contains(winner!.Name,new[]{"First candidate","Second candidate"});
        var nextVisit=await Table(other);
        Assert.Equal(204,(await repo.ChangeAsync(tenant,other,owner,nextVisit,LiveTableAction.Open,0,2,ct,new(sharedPhone,"Must not overwrite"))).StatusCode);
        // The new visit keeps the saved name; the CRM visit count now includes it.
        var afterVisit=await repo.FindCustomerAsync(tenant,other,owner,sharedPhone,ct);
        Assert.Equal(winner.Name,afterVisit?.Name);
        Assert.Equal(winner.Visits+1,afterVisit?.Visits);
        Assert.Equal(sharedId,await CustomerId(tenant,sharedPhone));
        // Mixed POS/waiter writes for a new number at independent outlets.
        var mixA=await Table(outlet);var mixB=await Table(other);
        var mixCustomer=new DiningCustomerInput("7654321012","Mixed fixture");
        var mixedCustomers=await Task.WhenAll(
            Open(mixA,Guid.NewGuid(),actor,input:mixCustomer),
            repo.ChangeAsync(tenant,other,owner,mixB,LiveTableAction.Open,0,2,ct,mixCustomer));
        Assert.Equal(200,mixedCustomers[0].StatusCode);Assert.Equal(204,mixedCustomers[1].StatusCode);
        Assert.Equal(1L,await PhoneCount(tenant,"+917654321012"));
        Assert.Equal(2L,await Sql("SELECT count(*) FROM public.dining_session_customers WHERE tenant_id=@t AND customer_id=@c",("t",tenant),("c",await CustomerId(tenant,"+917654321012"))));
        // A real second tenant may independently register the same phone.
        var isolated=Guid.NewGuid();var isolatedOwner=Guid.NewGuid();
        await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'WTR isolated',@slug)",("t",isolated),("slug","wtr-"+isolated.ToString("N")));
        await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@email)",("u",isolatedOwner),("email",isolatedOwner+"@example.invalid"));
        await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'owner')",("t",isolated),("u",isolatedOwner));
        var isolatedOutlet=(Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,'Isolated outlet') RETURNING id",("t",isolated)))!;
        var isolatedTable=await Table(isolatedOutlet);
        Assert.Null(await repo.FindCustomerAsync(isolated,isolatedOutlet,isolatedOwner,sharedPhone,ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindCustomerAsync(isolated,isolatedOutlet,owner,sharedPhone,ct));
        Assert.Equal(204,(await repo.ChangeAsync(isolated,isolatedOutlet,isolatedOwner,isolatedTable,LiveTableAction.Open,0,2,ct,new(sharedPhone,"Other tenant"))).StatusCode);
        Assert.Equal(1L,await PhoneCount(isolated,sharedPhone));Assert.Equal(1L,await PhoneCount(tenant,sharedPhone));
        Assert.NotEqual(sharedId,await CustomerId(isolated,sharedPhone));
        Assert.Equal("Other tenant",(await repo.FindCustomerAsync(isolated,isolatedOutlet,isolatedOwner,sharedPhone,ct))?.Name);
        Assert.Equal(winner.Name,(await repo.FindCustomerAsync(tenant,outlet,owner,sharedPhone,ct))?.Name);
        Assert.Equal(winner.Name,(await repo.FindScopedCustomerAsync(tenant,outlet,actor,sharedPhone,ct))?.Name);
        Assert.Equal(winner.Name,(await repo.FindScopedCustomerAsync(tenant,other,second,sharedPhone,ct))?.Name);
        var unnamed=await repo.FindScopedCustomerAsync(tenant,outlet,actor,"+917654321098",ct);
        Assert.NotNull(unnamed);Assert.Null(unnamed!.Name);
        Assert.Null(await repo.FindScopedCustomerAsync(tenant,outlet,actor,"+917654321099",ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(tenant,outlet,actor,"7654321011",ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(tenant,other,actor,sharedPhone,ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(isolated,isolatedOutlet,actor,sharedPhone,ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(tenant,outlet,manager,sharedPhone,ct));
        // Permission revoked independently of membership and outlet assignment.
        await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'dining:customer_read',false)",("m",member));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(tenant,outlet,actor,sharedPhone,ct));
        await Sql("DELETE FROM public.tenant_permission_overrides WHERE member_id=@m AND permission_key='dining:customer_read'",("m",member));
        Assert.Equal(winner.Name,(await repo.FindScopedCustomerAsync(tenant,outlet,actor,sharedPhone,ct))?.Name);
        await Sql("DELETE FROM public.staff_outlet_assignments WHERE member_id=@m AND outlet_id=@o",("m",secondMember),("o",other));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindScopedCustomerAsync(tenant,other,second,sharedPhone,ct));
        var scopedSession=(await repo.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==raceA).SessionId!.Value;
        var scopedCustomer=await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,scopedSession,ct);
        Assert.True(scopedCustomer.SessionExists);Assert.Equal(sharedPhone,scopedCustomer.Customer?.Phone);
        Assert.Equal(winner!.Name,scopedCustomer.Customer?.Name);
        Assert.False((await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,Guid.NewGuid(),ct)).SessionExists);
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadScopedSessionCustomerAsync(tenant,other,actor,scopedSession,ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadScopedSessionCustomerAsync(isolated,isolatedOutlet,actor,scopedSession,ct));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadScopedSessionCustomerAsync(tenant,outlet,manager,scopedSession,ct));
        Assert.False((await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,opened.Receipt!.SessionId,ct)).SessionExists);
        // Manager changes the physical table assignment while a waiter reviews the visit.
        var destination=await Table(outlet);var linkedTable=await Table(outlet);
        Assert.Equal(204,(await repo.TransferAsync(tenant,outlet,manager,raceA,destination,1,0,ct)).StatusCode);
        var moved=(await repo.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==destination);
        Assert.Equal(scopedSession,moved.SessionId);Assert.Equal("occupied",moved.Status);
        Assert.Equal(scopedCustomer,await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,scopedSession,ct));
        Assert.Equal(204,(await repo.MergeAsync(tenant,outlet,manager,destination,linkedTable,moved.Version,0,ct)).StatusCode);
        var group=(await repo.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==scopedSession).ToArray();
        Assert.Equal(2,group.Length);
        Assert.Equal(scopedCustomer,await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,scopedSession,ct));
        var linkedRow=group.Single(x=>x.TableId==linkedTable);
        Assert.Equal(204,(await repo.ReleaseAsync(tenant,outlet,manager,linkedTable,linkedRow.Version,ct)).StatusCode);
        Assert.Single((await repo.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==scopedSession));
        var finalTable=(await repo.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==destination);
        Assert.Equal(204,(await repo.ChangeAsync(tenant,outlet,manager,destination,LiveTableAction.Close,finalTable.Version,null,ct)).StatusCode);
        Assert.False((await repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,scopedSession,ct)).SessionExists);
        await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'dining:customer_read',false)",("m",member));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadScopedSessionCustomerAsync(tenant,outlet,actor,posSession,ct));
        await Sql("DELETE FROM public.tenant_permission_overrides WHERE member_id=@m AND permission_key='dining:customer_read'",("m",member));
        var isolatedSession=(await repo.ReadAsync(isolated,isolatedOutlet,isolatedOwner,ct)).Single(x=>x.TableId==isolatedTable).SessionId!.Value;
        Assert.False((await repo.ReadSessionCustomerAsync(tenant,outlet,owner,isolatedSession,ct)).SessionExists);
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadSessionCustomerAsync(isolated,isolatedOutlet,owner,isolatedSession,ct));
        // A caller may not substitute another tenant's outlet even with a valid local membership.
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.FindCustomerAsync(tenant,isolatedOutlet,owner,sharedPhone,ct));
        Assert.Equal(204,(await repo.ChangeAsync(tenant,outlet,manager,a,LiveTableAction.Close,1,null,ct)).StatusCode);
        var historical=await Open(a,operation,actor);Assert.True(historical.Replayed);Assert.Equal(same[0].Receipt,historical.Receipt);
        await Sql("UPDATE public.tenant_members SET is_active=false WHERE id=@m",("m",member));
        await Assert.ThrowsAsync<LiveDiningAccessException>(()=>Open(a,operation,actor));
        // Fixtures remain only in the isolated CI database, destroyed with the job.
    }
}
