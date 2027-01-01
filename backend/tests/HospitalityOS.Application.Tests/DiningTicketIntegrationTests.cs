using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>The table ticket (send round and read ticket) against a disposable database with the order, KOT and print schemas applied.</summary>
public sealed class DiningTicketIntegrationTests
{
    [OrderDisposableFact]
    public async Task TableTicketSendsRetriesAndRefusals()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var actor=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var dining=new LiveDiningRepository(config);
        var orders=new OrderRepository(config);
        IDiningTicketRepository tickets=orders;
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args){
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var outlet=Guid.NewGuid();var other=Guid.NewGuid();var category=Guid.NewGuid();
        var hot=Guid.NewGuid();var cold=Guid.NewGuid();var idle=Guid.NewGuid();
        var naan=Guid.NewGuid();var chaas=Guid.NewGuid();var dal=Guid.NewGuid();var orphan=Guid.NewGuid();
        var group=Guid.NewGuid();var butter=Guid.NewGuid();
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Ticket fixture'),(@x,@t,'Ticket isolation fixture')",("o",outlet),("x",other),("t",tenant));
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'T4',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Ticket test',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor'),(@b,@t,@o,'Bar'),(@c,@t,@o,'Closed station')",("a",hot),("b",cold),("c",idle),("t",tenant),("o",outlet));
            await Sql("UPDATE public.kitchen_stations SET is_active=false WHERE id=@c",("c",idle));
            await Sql("""
                INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES
                (@naan,@t,@c,@hot,'Butter Naan',60),(@chaas,@t,@c,@cold,'Masala Chaas',50),(@dal,@t,@c,@hot,'Dal Makhani',240),(@orphan,@t,@c,@idle,'No station dish',10)
                """,("naan",naan),("chaas",chaas),("dal",dal),("orphan",orphan),("t",tenant),("c",category),("hot",hot),("cold",cold),("idle",idle));
            await Sql("INSERT INTO public.modifier_groups(id,tenant_id,menu_item_id,name,min_selections,max_selections) VALUES(@g,@t,@m,'Extras',0,1)",("g",group),("t",tenant),("m",dal));
            await Sql("INSERT INTO public.modifier_options(id,tenant_id,modifier_group_id,name,price) VALUES(@o,@t,@g,'Extra butter',30)",("o",butter),("t",tenant),("g",group));

            static SendRoundLine Line(Guid menu,int quantity,string? notes=null,params Guid[] options)=>new(Guid.NewGuid(),menu,null,options,quantity,notes);
            Task<SendRoundResult> Send(SendRoundRequest request,Guid? as_=null)=>tickets.SendRoundAsync(tenant,outlet,as_??actor,session,request,ct);
            async Task<long> Count(string sql)=>(long)(await Sql(sql,("o",outlet)))!;
            async Task<long> Orders()=>await Count("SELECT count(*) FROM public.restaurant_orders WHERE outlet_id=@o");

            // A new table has an empty ticket.
            var empty=await tickets.TicketAsync(tenant,outlet,actor,session,ct);
            Assert.Equal(200,empty.StatusCode);
            Assert.Empty(empty.Ticket!.Rounds);Assert.True(empty.Ticket.SessionOpen);Assert.False(empty.Ticket.BillIssued);Assert.Equal(0m,empty.Ticket.Subtotal);

            // Malformed sends are refused before touching the database.
            Assert.Equal("invalid_round",(await Send(new(Guid.NewGuid(),[],null,false))).Code);
            Assert.Equal("invalid_round",(await Send(new(Guid.Empty,[Line(naan,1)],null,false))).Code);
            Assert.Equal(0L,await Orders());

            // First order: KOT & Print creates one round, one kitchen ticket per station and one print job per ticket.
            var first=new SendRoundRequest(Guid.NewGuid(),[Line(naan,2,"Less spicy"),Line(chaas,1)],170m,true);
            var sent=await Send(first);
            Assert.Equal(201,sent.StatusCode);Assert.False(sent.Replayed);
            var round=Assert.Single(sent.Ticket!.Rounds);
            Assert.Equal(1,round.KotNumber);Assert.Equal("confirmed",round.Status);Assert.Equal(actor,round.SentBy);Assert.NotNull(round.SentAt);
            Assert.Equal(2,round.KitchenTickets.Count);
            var kitchenDetail=Assert.IsType<KotDetail>((await new KotRepository(config).DetailAsync(tenant,outlet,actor,round.KitchenTickets[0].Id,ct)).Data);
            Assert.Equal(round.KotNumber,kitchenDetail.KotNumber);
            Assert.Equal("T4",kitchenDetail.PlaceLabel);
            Assert.NotNull(kitchenDetail.SentAt);
            Assert.True(kitchenDetail.SentAt>=round.SentAt);
            Assert.All(round.Lines,l=>Assert.Equal("queued",l.KitchenStatus));
            Assert.Equal("Less spicy",round.Lines.Single(l=>l.MenuItemId==naan).Notes);
            Assert.Equal(170m,sent.Ticket.Subtotal);

            // Reprint: another slip is queued for that kitchen ticket, once per reprint id.
            var firstTicket=round.KitchenTickets[0];var secondTicket=round.KitchenTickets[1];
            Assert.All(sent.Ticket.Rounds.Single().Prints,p=>Assert.Equal(1,p.Jobs));
            var reprintId=Guid.NewGuid();
            var again=await tickets.ReprintAsync(tenant,outlet,actor,firstTicket.Id,reprintId,ct);
            Assert.Equal(201,again.StatusCode);
            Assert.Equal(2,again.Ticket!.Rounds.Single().Prints.Single(p=>p.TicketId==firstTicket.Id).Jobs);
            Assert.Equal(1,again.Ticket.Rounds.Single().Prints.Single(p=>p.TicketId==secondTicket.Id).Jobs);
            var retried=await tickets.ReprintAsync(tenant,outlet,actor,firstTicket.Id,reprintId,ct);
            Assert.Equal(200,retried.StatusCode);Assert.True(retried.Replayed);
            Assert.Equal(2,retried.Ticket!.Rounds.Single().Prints.Single(p=>p.TicketId==firstTicket.Id).Jobs);
            Assert.Equal("operation_conflict",(await tickets.ReprintAsync(tenant,outlet,actor,secondTicket.Id,reprintId,ct)).Code);
            Assert.Equal("not_found",(await tickets.ReprintAsync(tenant,outlet,actor,Guid.NewGuid(),Guid.NewGuid(),ct)).Code);

            // Floor tile facts: nothing ready yet, then one ready ticket, and no bill.
            async Task<SessionOrderSummary> Summary()=>Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>((await orders.SessionSummariesAsync(tenant,outlet,actor,[session],ct)).Data));
            var tile=await Summary();
            Assert.True(tile.OpenedAt is { } opened && opened>DateTimeOffset.UtcNow.AddHours(-1));
            Assert.Equal((0L,false),(tile.FoodReadyCount,tile.BillIssued));
            var kitchen=new KotRepository(config);
            Assert.Equal(200,(await kitchen.TransitionAsync(tenant,outlet,actor,firstTicket.Id,firstTicket.Version,"start",ct)).StatusCode);
            Assert.Equal(200,(await kitchen.TransitionAsync(tenant,outlet,actor,firstTicket.Id,firstTicket.Version+1,"ready",ct)).StatusCode);
            tile=await Summary();
            Assert.Equal((1L,false),(tile.FoodReadyCount,tile.BillIssued));
            Assert.Equal(3L,await Count("SELECT count(*) FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o AND status='queued'"));
            Assert.Equal(2L,await Count("SELECT count(*) FROM public.restaurant_order_events WHERE outlet_id=@o"));

            // The print station reads the waiting slips with what goes on paper, then reports each one back.
            var printing=new KotPrintRepository(config);
            var queue=await printing.QueueAsync(tenant,outlet,actor,20,ct);
            Assert.Equal(200,queue.StatusCode);
            Assert.Equal(3,queue.Slips!.Count);
            Assert.All(queue.Slips,slip=>{Assert.Equal("kot",slip.Kind);Assert.Equal(1,slip.KotNumber);Assert.Equal("T4",slip.Tables);});
            var tandoor=queue.Slips.Single(x=>x.Lines.Any(l=>l.Name=="Butter Naan"));
            Assert.Equal("Tandoor",tandoor.StationName);
            var naanLine=Assert.Single(tandoor.Lines);
            Assert.Equal((2,"Butter Naan","Less spicy"),(naanLine.Quantity,naanLine.Name,naanLine.Notes));
            Assert.Single(printing.QueueAsync(tenant,outlet,actor,1,ct).Result.Slips!);
            Assert.Equal(200,(await printing.RetryAsync(tenant,outlet,actor,tandoor.JobId,"printed",ct)).StatusCode);
            Assert.Equal(2,(await printing.QueueAsync(tenant,outlet,actor,20,ct)).Slips!.Count);
            Assert.DoesNotContain((await printing.QueueAsync(tenant,outlet,actor,20,ct)).Slips!,x=>x.JobId==tandoor.JobId);
            Assert.Equal(0,(await printing.QueueAsync(tenant,outlet,Guid.NewGuid(),20,ct)).Slips?.Count ?? 0);

            // A retry after a dropped connection returns the same result and prints nothing new.
            var replay=await Send(first);
            Assert.Equal(200,replay.StatusCode);Assert.True(replay.Replayed);
            Assert.Equal(sent.Ticket.Rounds.Select(r=>r.OrderId),replay.Ticket!.Rounds.Select(r=>r.OrderId));
            Assert.Equal(1L,await Orders());
            Assert.Equal(2L,await Count("SELECT count(*) FROM public.restaurant_kot_tickets WHERE outlet_id=@o"));
            Assert.Equal(3L,await Count("SELECT count(*) FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o"));

            // The same round id with different items is not a retry.
            var changed=first with {Lines=[first.Lines[0] with {Quantity=3},first.Lines[1]]};
            Assert.Equal("round_conflict",(await Send(changed)).Code);

            // Add-ons after the first KOT, by two staff at the same moment: both land as separate rounds.
            var both=await Task.WhenAll(Send(new(Guid.NewGuid(),[Line(chaas,2)],100m,false)),Send(new(Guid.NewGuid(),[Line(dal,1,null,butter)],270m,false)));
            Assert.All(both,r=>Assert.Equal(201,r.StatusCode));
            var ticket=(await tickets.TicketAsync(tenant,outlet,actor,session,ct)).Ticket!;
            Assert.Equal(new[]{1,2,3},ticket.Rounds.Select(r=>r.KotNumber));
            Assert.Equal(540m,ticket.Subtotal);
            var dalLine=ticket.Rounds.SelectMany(r=>r.Lines).Single(l=>l.MenuItemId==dal);
            Assert.Equal(new[]{"Extra butter"},dalLine.Modifiers);Assert.Equal(new[]{butter},dalLine.ModifierOptionIds);Assert.Null(dalLine.VariantId);Assert.Equal(270m,dalLine.LineTotal);
            Assert.Equal(0L,await Count("SELECT count(*) FROM public.restaurant_kot_print_jobs j JOIN public.restaurant_kot_tickets t ON t.id=j.ticket_id WHERE t.order_id<>'"+first.RoundId+"' AND j.outlet_id=@o"));
            Assert.True(ticket.TicketVersion>sent.Ticket.TicketVersion);

            // A price change while the cart was open is refused and nothing is saved.
            await Sql("UPDATE public.menu_items SET base_price=70 WHERE id=@m",("m",naan));
            var stale=await Send(new(Guid.NewGuid(),[Line(naan,1)],60m,true));
            Assert.Equal(409,stale.StatusCode);Assert.Equal("price_changed",stale.Code);Assert.Contains("70.00",stale.Error);
            Assert.Equal(3L,await Orders());

            // A sold-out dish is refused and nothing is saved.
            await Sql("UPDATE public.menu_items SET is_available=false WHERE id=@m",("m",chaas));
            Assert.Equal("item_unavailable",(await Send(new(Guid.NewGuid(),[Line(naan,1),Line(chaas,1)],null,false))).Code);
            await Sql("UPDATE public.menu_items SET is_available=true WHERE id=@m",("m",chaas));
            Assert.Equal(3L,await Orders());

            // All lines are saved in one round trip, but the answer is still the first problem in line order and nothing is saved.
            var badOption=await Send(new(Guid.NewGuid(),[Line(naan,1),Line(dal,1,null,Guid.NewGuid())],null,false));
            Assert.Equal("item_unavailable",badOption.Code);Assert.StartsWith("Invalid modifier selection.",badOption.Error);
            await Sql("UPDATE public.menu_items SET is_available=false WHERE id=@m",("m",chaas));
            Assert.StartsWith("Invalid modifier selection.",(await Send(new(Guid.NewGuid(),[Line(dal,1,null,Guid.NewGuid()),Line(chaas,1)],null,false))).Error);
            Assert.StartsWith("Menu item or variant unavailable",(await Send(new(Guid.NewGuid(),[Line(chaas,1),Line(dal,1,null,butter)],null,false))).Error);
            await Sql("UPDATE public.menu_items SET is_available=true WHERE id=@m",("m",chaas));
            Assert.Equal(3L,await Orders());
            Assert.Equal(0L,await Count("SELECT count(*) FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o AND order_item_id NOT IN (SELECT id FROM public.restaurant_order_items)"));

            // A dish without an active kitchen station is refused and nothing is saved.
            Assert.Equal("no_station",(await Send(new(Guid.NewGuid(),[Line(orphan,1)],null,false))).Code);
            Assert.Equal(3L,await Orders());
            Assert.Equal(4L,await Count("SELECT count(*) FROM public.restaurant_kot_tickets WHERE outlet_id=@o"));

            // A draft left by the old order screen is listed as not sent (number 0), is not billed yet, and does not block sending.
            var oldRound=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,oldRound,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,oldRound,Guid.NewGuid(),naan,0,2,null,OrderItemAction.Add,ct)).StatusCode);
            var withDraft=await Send(new(Guid.NewGuid(),[Line(naan,1)],70m,false));
            Assert.Equal(201,withDraft.StatusCode);
            Assert.Equal(1,withDraft.Ticket!.UnsentDraftCount);Assert.Equal(5,withDraft.Ticket.Rounds.Count);
            var notSent=Assert.Single(withDraft.Ticket.Rounds,r=>r.Status=="draft");
            Assert.Equal(0,notSent.KotNumber);Assert.Equal(oldRound,notSent.OrderId);Assert.Equal(2,Assert.Single(notSent.Lines).Quantity);Assert.Empty(notSent.KitchenTickets);
            Assert.Equal(withDraft.Ticket.Rounds.Where(r=>r.Status!="draft").Sum(r=>r.Lines.Sum(l=>l.LineTotal)),withDraft.Ticket.Subtotal);
            Assert.Equal(new[]{1,2,3,4},withDraft.Ticket.Rounds.Where(r=>r.Status!="draft").Select(r=>r.KotNumber));

            // Sending the older round puts it in the kitchen once; asking resent changes nothing.
            Assert.Equal("not_found",(await tickets.SendDraftAsync(tenant,outlet,actor,session,Guid.NewGuid(),false,ct)).Code);
            var sentOld=await tickets.SendDraftAsync(tenant,outlet,actor,session,oldRound,true,ct);
            Assert.Equal(201,sentOld.StatusCode);Assert.Equal(0,sentOld.Ticket!.UnsentDraftCount);
            Assert.Equal(1,Assert.Single(sentOld.Ticket.Rounds,r=>r.OrderId==oldRound).Prints.Sum(p=>p.Jobs));
            Assert.True(sentOld.Ticket.Rounds.Single(r=>r.OrderId==oldRound).KotNumber>0);
            var tickCount=await Count("SELECT count(*) FROM public.restaurant_kot_tickets WHERE outlet_id=@o");
            var resent=await tickets.SendDraftAsync(tenant,outlet,actor,session,oldRound,true,ct);
            Assert.Equal(200,resent.StatusCode);Assert.True(resent.Replayed);
            Assert.Equal(tickCount,await Count("SELECT count(*) FROM public.restaurant_kot_tickets WHERE outlet_id=@o"));
            var emptyRound=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,emptyRound,ct)).StatusCode);
            Assert.Equal("empty",(await tickets.SendDraftAsync(tenant,outlet,actor,session,emptyRound,false,ct)).Code);
            await Sql("DELETE FROM public.restaurant_order_events WHERE order_id=@id",("id",emptyRound));
            await Sql("DELETE FROM public.restaurant_orders WHERE id=@id",("id",emptyRound));

            // First KOT on a free table opens it (1 guest) and sends in one step; a tableSecond device lands on the same session; a retry adds nothing.
            var freeTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) SELECT @o,area_id,'F1',4 FROM public.dining_tables WHERE id=@t RETURNING id",("o",outlet),("t",table)))!;
            var firstRound=new SendRoundRequest(Guid.NewGuid(),[Line(naan,1)],null,false);
            var tableOpened=await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,freeTable,firstRound,ct);
            Assert.Equal(201,tableOpened.StatusCode);
            var newSession=tableOpened.Ticket!.SessionId;
            Assert.NotEqual(session,newSession);
            Assert.Equal("occupied",(string)(await Sql("SELECT status FROM public.live_dining_tables WHERE table_id=@t",("t",freeTable)))!);
            Assert.Equal(1,(int)(await Sql("SELECT guest_count FROM public.dining_sessions WHERE id=@s",("s",newSession)))!);
            var tableRetried=await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,freeTable,firstRound,ct);
            Assert.Equal(200,tableRetried.StatusCode);Assert.True(tableRetried.Replayed);Assert.Equal(newSession,tableRetried.Ticket!.SessionId);
            var tableSecond=await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,freeTable,new(Guid.NewGuid(),[Line(naan,2)],null,false),ct);
            Assert.Equal(201,tableSecond.StatusCode);Assert.Equal(newSession,tableSecond.Ticket!.SessionId);Assert.Equal(2,tableSecond.Ticket.Rounds.Count);
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.dining_sessions WHERE table_id=@t",("t",freeTable)))!);
            // Guests can be changed up to the seats; a table that is cleaning refuses the first KOT and opens nothing.
            Assert.Equal(200,(await tickets.SetGuestsAsync(tenant,outlet,actor,newSession,3,ct)).StatusCode);
            Assert.Equal(400,(await tickets.SetGuestsAsync(tenant,outlet,actor,newSession,9,ct)).StatusCode);
            Assert.Equal(400,(await tickets.SetGuestsAsync(tenant,outlet,actor,newSession,0,ct)).StatusCode);
            var cleaningTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) SELECT @o,area_id,'F2',4 FROM public.dining_tables WHERE id=@t RETURNING id",("o",outlet),("t",table)))!;
            await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@t,@tn,@o,'cleaning')",("t",cleaningTable),("tn",tenant),("o",outlet));
            Assert.Equal("table_unavailable",(await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,cleaningTable,new(Guid.NewGuid(),[Line(naan,1)],null,false),ct)).Code);
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.dining_sessions WHERE table_id=@t",("t",cleaningTable)))!);
            // Old data: an open session on a table shown as free. With orders it is taken back; empty, it is closed and a fresh one opens.
            var orphanFull=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) SELECT @o,area_id,'F3',4 FROM public.dining_tables WHERE id=@t RETURNING id",("o",outlet),("t",table)))!;
            await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@t,@tn,@o)",("t",orphanFull),("tn",tenant),("o",outlet));
            var orphanFullSession=(Guid)(await Sql("INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tn,@o,@t,2,@a) RETURNING id",("tn",tenant),("o",outlet),("t",orphanFull),("a",actor)))!;
            await Sql("INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,version,created_by) VALUES(@tn,@o,@s,'confirmed',1,@a)",("tn",tenant),("o",outlet),("s",orphanFullSession),("a",actor));
            var adopted=await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,orphanFull,new(Guid.NewGuid(),[Line(naan,1)],null,false),ct);
            Assert.Equal(201,adopted.StatusCode);Assert.Equal(orphanFullSession,adopted.Ticket!.SessionId);
            var orphanEmpty=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) SELECT @o,area_id,'F4',4 FROM public.dining_tables WHERE id=@t RETURNING id",("o",outlet),("t",table)))!;
            await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@t,@tn,@o)",("t",orphanEmpty),("tn",tenant),("o",outlet));
            var orphanEmptySession=(Guid)(await Sql("INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tn,@o,@t,2,@a) RETURNING id",("tn",tenant),("o",outlet),("t",orphanEmpty),("a",actor)))!;
            var fresh=await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,orphanEmpty,new(Guid.NewGuid(),[Line(naan,1)],null,false),ct);
            Assert.Equal(201,fresh.StatusCode);Assert.NotEqual(orphanEmptySession,fresh.Ticket!.SessionId);
            Assert.NotNull(await Sql("SELECT closed_at FROM public.dining_sessions WHERE id=@s",("s",orphanEmptySession)) is DBNull?null:"closed");
            Assert.Equal("table_not_found",(await tickets.OpenAndSendRoundAsync(tenant,outlet,actor,Guid.NewGuid(),new(Guid.NewGuid(),[Line(naan,1)],null,false),ct)).Code);

            // Open price: the typed price is required and used; on an ordinary dish a typed price is ignored.
            await Sql("UPDATE public.menu_items SET is_open_price=true WHERE id=@d",("d",dal));
            SendRoundRequest Priced(decimal? price,decimal? expected)=>new(Guid.NewGuid(),[Line(dal,2,null,butter) with {UnitPrice=price},Line(naan,1) with {UnitPrice=1m}],expected,false);
            foreach(var bad in new decimal?[]{null,0m,-1m,1.005m}){
                var refused=await Send(Priced(bad,null));
                Assert.Equal((400,"price_required"),(refused.StatusCode,refused.Code));
            }
            Assert.Equal("price_changed",(await Send(Priced(455.50m,1m))).Code);
            // 2 x (455.50 typed + 30 add-on) + 70 menu price.
            var openPriced=Priced(455.50m,1041m);
            var openSent=await Send(openPriced);
            Assert.Equal(201,openSent.StatusCode);
            Assert.Equal(971m,openSent.Ticket!.Rounds.Single(r=>r.OrderId==openPriced.RoundId).Lines.Single(l=>l.MenuItemId==dal).LineTotal);
            Assert.True((await Send(openPriced)).Replayed);
            Assert.Equal("round_conflict",(await Send(openPriced with {Lines=openPriced.Lines.Select(l=>l.MenuItemId==dal?l with {UnitPrice=400m}:l).ToArray()})).Code);
            // The older item-by-item path has no price field, so it refuses the dish and says why.
            var oldPath=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,oldPath,ct)).StatusCode);
            var noPrice=await orders.ChangeItemAsync(tenant,outlet,actor,oldPath,Guid.NewGuid(),dal,0,1,null,OrderItemAction.Add,ct);
            Assert.Equal(409,noPrice.StatusCode);Assert.Contains("open price",noPrice.Error);
            await Sql("UPDATE public.menu_items SET is_open_price=false WHERE id=@d",("d",dal));
            // The menu editor saves the setting; an older screen that does not send it leaves it alone.
            var menu=new MenuRepository(new NpgsqlDbConnectionFactory(config));
            var editing=(await menu.GetMenuItemByIdAsync(tenant,chaas,ct))!;
            HospitalityOS.Application.DTOs.Menu.UpsertMenuItemRequest Edit(HospitalityOS.Application.DTOs.Menu.MenuItemDto d,bool? open)=>new(d.CategoryId,d.StationId,d.Name,d.ShortCode,d.Description,d.ImageUrl,d.DietaryType,d.IsBestseller,d.IsAvailable,d.BasePrice,d.CostPrice,d.PrepTimeMinutes,d.TaxCategory,ExpectedUpdatedAt:d.UpdatedAt,IsOpenPrice:open);
            Assert.False(editing.IsOpenPrice);
            editing=(await menu.UpdateMenuItemAsync(tenant,chaas,Edit(editing,true),ct))!;Assert.True(editing.IsOpenPrice);
            editing=(await menu.UpdateMenuItemAsync(tenant,chaas,Edit(editing,null),ct))!;Assert.True(editing.IsOpenPrice);
            editing=(await menu.UpdateMenuItemAsync(tenant,chaas,Edit(editing,false),ct))!;Assert.False(editing.IsOpenPrice);

            // Other outlets and strangers cannot read or send.
            Assert.Equal(404,(await tickets.TicketAsync(tenant,other,actor,session,ct)).StatusCode);
            Assert.Equal("session_closed",(await tickets.SendRoundAsync(tenant,other,actor,session,new(Guid.NewGuid(),[Line(naan,1)],null,false),ct)).Code);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>tickets.TicketAsync(tenant,outlet,Guid.NewGuid(),session,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>Send(new(Guid.NewGuid(),[Line(naan,1)],null,false),Guid.NewGuid()));

            // Someone deletes another station while a round is sent: the send neither waits for them nor is refused.
            await using(var editor=new NpgsqlConnection(connection)){
                await editor.OpenAsync(ct);
                async Task Station(NpgsqlTransaction edit,string sql,Guid station){
                    await using var cmd=new NpgsqlCommand(sql,editor,edit);cmd.Parameters.AddWithValue("s",station);
                    await cmd.ExecuteNonQueryAsync(ct);
                }
                await using(var edit=await editor.BeginTransactionAsync(ct)){
                    await Station(edit,"UPDATE public.kitchen_stations SET sort_order=9 WHERE id=@s",idle);
                    var during=Send(new(Guid.NewGuid(),[Line(naan,1)],null,false));
                    await Task.WhenAny(during,Task.Delay(TimeSpan.FromSeconds(5),ct));
                    await Station(edit,"DELETE FROM public.kitchen_stations WHERE id=@s",idle);
                    await edit.CommitAsync(ct);
                    var sentDuring=await during;
                    Assert.True(sentDuring.StatusCode==201,sentDuring.Error);
                }
                // The dish's own station is being closed: the send waits for that change and then follows it.
                await using(var edit=await editor.BeginTransactionAsync(ct)){
                    await Station(edit,"UPDATE public.kitchen_stations SET is_active=false WHERE id=@s",hot);
                    var closing=Send(new(Guid.NewGuid(),[Line(naan,1)],null,false));
                    while((long)(await Sql("SELECT count(*) FROM pg_stat_activity WHERE @pid=ANY(pg_blocking_pids(pid))",("pid",editor.ProcessID)))! == 0L){
                        Assert.False(closing.IsCompleted);
                        await Task.Delay(20,ct);
                    }
                    await edit.CommitAsync(ct);
                    var refused=await closing;
                    Assert.Equal((409,"no_station"),(refused.StatusCode,refused.Code));
                    await Sql("UPDATE public.kitchen_stations SET is_active=true WHERE id=@s",("s",hot));
                }
            }

            // Once billing has started, sending is refused with a clear code.
            await Sql("UPDATE public.restaurant_orders SET status='completed' WHERE id=@id",("id",first.RoundId));
            var billed=await Send(new(Guid.NewGuid(),[Line(naan,1)],null,false));
            Assert.Equal("bill_issued",billed.Code);
            Assert.True((await tickets.TicketAsync(tenant,outlet,actor,session,ct)).Ticket!.BillIssued);
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.modifier_options WHERE id=@opt;
                DELETE FROM public.modifier_groups WHERE id=@g;
                DELETE FROM public.menu_items WHERE category_id=@c;
                DELETE FROM public.kitchen_stations WHERE outlet_id=@o;
                DELETE FROM public.menu_categories WHERE id=@c;
                DELETE FROM public.outlets WHERE id IN (@o,@x);
                """;
            foreach(var (name,value) in new[]{("o",outlet),("x",other),("c",category),("g",group),("opt",butter)})cleanup.Parameters.AddWithValue(name,value);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
