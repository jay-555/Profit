using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Free bills against a disposable database: the reason, the approval, no tax, one settle, and what the reports say.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class ComplimentaryBillIntegrationTests
{
    [OrderDisposableFact]
    public async Task AnApprovedFreeBillHasNoTaxClosesTheVisitAndIsReportedOnItsOwn()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build();
        var dining = new LiveDiningRepository(config);
        IDiningTicketRepository tickets = new OrderRepository(config);
        var kot = new KotRepository(config);
        var billing = new BillingRepository(config);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES", await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        Guid outlet = Guid.NewGuid(), category = Guid.NewGuid(), station = Guid.NewGuid(), naan = Guid.NewGuid();
        Guid cashier = Guid.NewGuid(), manager = Guid.NewGuid();
        await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Free bill fixture')", ("o", outlet), ("t", tenant));
        foreach (var (user, role) in new[] { (cashier, "cashier"), (manager, "manager") })
        {
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)", ("u", user), ("e", user + "@example.invalid"));
            var member = (Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id", ("t", tenant), ("u", user), ("r", role)))!;
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)", ("t", tenant), ("m", member), ("o", outlet));
        }
        var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id", ("o", outlet)))!;
        await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Free bill',@slug)", ("c", category), ("t", tenant), ("slug", category.ToString()));
        await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,'Tandoor')", ("s", station), ("t", tenant), ("o", outlet));
        await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price,tax_category) VALUES(@m,@t,@c,@s,'Butter Naan',60,'food')",
            ("m", naan), ("t", tenant), ("c", category), ("s", station));
        var policy = $"Billing:Policies:{tenant:D}:{outlet:D}:";
        foreach (var (key, value) in new[] { ("Approved", "true"), ("TableBillEnabled", "true"), ("Receipt:Approved", "true"), ("Receipt:Series", "FREE"),
            ("Receipt:SellerLegalName", "Test seller"), ("Receipt:SellerAddress", "Test address"), ("Receipt:Gstin", "TESTGSTIN"),
            ("Categories:food:Treatment", "IntraState"), ("Categories:food:PriceMode", "Exclusive"),
            ("Categories:food:CgstBps", "250"), ("Categories:food:SgstBps", "250"), ("Categories:food:IgstBps", "0") })
            config[policy + key] = value;
        BillingScope asCashier = new(tenant, outlet, cashier), asManager = new(tenant, outlet, manager);
        try
        {
            async Task<(Guid Table, Guid Session)> Seat(string label)
            {
                var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@l,4) RETURNING id", ("o", outlet), ("a", area), ("l", label)))!;
                Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, owner, table, LiveTableAction.Open, 0, 2, ct)).StatusCode);
                var session = (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == table).SessionId!.Value;
                Assert.Equal(201, (await tickets.SendRoundAsync(tenant, outlet, owner, session, new(Guid.NewGuid(), [new(Guid.NewGuid(), naan, null, [], 2, null)], null, false), ct)).StatusCode);
                return (table, session);
            }
            async Task Serve(Guid session)
            {
                foreach (var ticket in (await tickets.TicketAsync(tenant, outlet, owner, session, ct)).Ticket!.Rounds.SelectMany(r => r.KitchenTickets))
                {
                    var version = ticket.Version;
                    foreach (var step in new[] { "start", "ready", "serve" })
                        Assert.Equal(200, (await kot.TransitionAsync(tenant, outlet, owner, ticket.Id, version++, step, ct)).StatusCode);
                }
            }
            async Task<(Guid Request, string Revision)> AskForBill(Guid session)
            {
                var estimate = Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(asCashier, session, ct)).Data);
                return (Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(asCashier, session, new(Guid.NewGuid(), estimate.Revision), ct)).Data).RequestId, estimate.Revision);
            }
            Task<object?> Bills(Guid session) => Sql("SELECT count(*) FROM public.restaurant_bills WHERE session_id=@s", ("s", session));

            // A cashier needs a manager. Each refusal keeps nothing.
            var first = await Seat("F1");
            Assert.True((await billing.CashierStatusAsync(asCashier, first.Session, ct)).Data!.FreeBills);
            var (request, revision) = await AskForBill(first.Session);
            var ask = new ComplimentaryRequest(Guid.NewGuid(), "guest_complaint", "Cold soup", request, revision);
            Assert.Equal((BillingOutcome.Forbidden, "approval_required"), await Try(asCashier, first.Session, ask));
            Assert.Equal((BillingOutcome.Forbidden, "approval_invalid"), await Try(asCashier, first.Session, ask with { ApprovedBy = cashier }));
            var approved = ask with { ApprovedBy = manager };
            // The food is not served yet, so a free dine-in bill waits like any other.
            Assert.Equal((BillingOutcome.Conflict, "unserved"), await Try(asCashier, first.Session, approved));
            Assert.Equal(0L, await Bills(first.Session));
            await Serve(first.Session);
            (request, revision) = await AskForBill(first.Session);
            approved = approved with { RequestId = request, ExpectedRevision = revision };
            Assert.Equal((BillingOutcome.Conflict, "stale_request"), await Try(asCashier, first.Session, approved with { ExpectedRevision = new string('B', 64) }));

            var made = await billing.MakeComplimentaryAsync(asCashier, first.Session, approved, ct);
            Assert.True(made.Outcome == BillingOutcome.Success, $"free bill {made.Outcome} {made.ErrorCode}");
            var free = made.Data!.Bill;
            Assert.Equal((12000L, 12000L, 0L, 0L, 0L), (free.Totals.SubtotalMinor, free.Totals.DiscountMinor, free.Totals.TaxableMinor, free.Totals.TaxMinor, free.Totals.TotalMinor));
            Assert.Single(made.Data.Settlement.CompletedOrders);
            var id = free.BillId!.Value;
            // Tapping again after a lost answer gives the same bill. Another reason under the same id is refused.
            var again = await billing.MakeComplimentaryAsync(asCashier, first.Session, approved, ct);
            Assert.Equal((BillingOutcome.Success, (Guid?)id, made.Data.Settlement.SettledAt), (again.Outcome, again.Data?.Bill.BillId, again.Data!.Settlement.SettledAt));
            Assert.Equal((BillingOutcome.Conflict, "operation_conflict"), await Try(asCashier, first.Session, approved with { ReasonCode = "long_wait" }));
            Assert.Equal(1L, await Bills(first.Session));

            Assert.Equal("settled", (await billing.CashierStatusAsync(asCashier, first.Session, ct)).Data!.Status);
            var receipt = Assert.IsType<BillReceipt>((await billing.ReceiptAsync(asCashier, id, ct)).Data);
            Assert.Equal(("paid", "guest_complaint", 0L, 0L), (receipt.Bill.Status, receipt.Bill.Complimentary, receipt.PaidMinor, receipt.RemainingMinor));
            Assert.Equal((0L, "paid"), ((await billing.LedgerAsync(asCashier, id, ct)).Data is { } ledger ? (ledger.TotalMinor, ledger.Status) : default));
            Assert.Equal(manager, await Sql("SELECT approved_by FROM public.restaurant_complimentary_bills WHERE bill_id=@b AND requested_by=@c AND worth_minor=12000 AND note='Cold soup'", ("b", id), ("c", cashier)));
            Assert.Equal(1L, await Sql("SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=@o AND subject_name=@n AND action='bill.complimentary' AND details @> '{\"valueMinor\":12000}'",
                ("o", outlet), ("n", free.BillNumber!)));
            Assert.Equal(0L, await Sql("SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='bill.discounted'", ("o", outlet)));
            // The table can be freed now.
            var seated = (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == first.Table);
            Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, owner, first.Table, LiveTableAction.Close, seated.Version, null, ct)).StatusCode);

            // A manager approves on their own, also for a bill that was already printed: the old one is set aside.
            var second = await Seat("F2");
            await Serve(second.Session);
            (request, revision) = await AskForBill(second.Session);
            var preview = Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(asManager, second.Session, new(request, revision), ct)).Data);
            var printed = (await billing.IssueSessionAsync(asManager, second.Session, new(request, Guid.NewGuid(), preview.PreviewFingerprint), ct)).Data!;
            var swap = new ComplimentaryRequest(Guid.NewGuid(), "owner_guest", BillId: printed.BillId);
            Assert.Equal(BillingOutcome.NotFound, (await billing.MakeComplimentaryAsync(asManager, second.Session, swap with { BillId = id }, ct)).Outcome);
            var swapped = await billing.MakeComplimentaryAsync(asManager, second.Session, swap, ct);
            Assert.True(swapped.Outcome == BillingOutcome.Success, $"replaced bill {swapped.Outcome} {swapped.ErrorCode}");
            Assert.NotEqual(printed.BillNumber, swapped.Data!.Bill.BillNumber);
            Assert.Equal(swapped.Data.Bill.BillId, (await billing.MakeComplimentaryAsync(asManager, second.Session, swap, ct)).Data!.Bill.BillId);
            Assert.Equal(manager, await Sql("SELECT approved_by FROM public.restaurant_complimentary_bills WHERE replaced_bill_id=@b", ("b", printed.BillId!.Value)));
            Assert.Equal("bill_not_found", (await billing.RecordAsync(asManager, new(printed.BillId.Value, Guid.NewGuid(), 0, PaymentMethod.Upi, 100, null), ct)).ErrorCode);
            var history = (await billing.HistoryAsync(asManager, null, null, null, null, 0, 10, ct)).Data!.Bills.ToDictionary(b => b.Id);
            Assert.Equal((true, false), (history[printed.BillId.Value].Replaced, history[printed.BillId.Value].Complimentary));
            Assert.Equal((false, true), (history[id].Replaced, history[id].Complimentary));

            // Once money is taken the bill cannot be made free.
            var third = await Seat("F3");
            await Serve(third.Session);
            (request, revision) = await AskForBill(third.Session);
            preview = Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(asManager, third.Session, new(request, revision), ct)).Data);
            var part = (await billing.IssueSessionAsync(asManager, third.Session, new(request, Guid.NewGuid(), preview.PreviewFingerprint), ct)).Data!.BillId!.Value;
            Assert.Equal(BillingOutcome.Created, (await billing.RecordAsync(asManager, new(part, Guid.NewGuid(), 0, PaymentMethod.Upi, 100, null), ct)).Outcome);
            Assert.Equal((BillingOutcome.Conflict, "free_after_payment"), await Try(asManager, third.Session, new(Guid.NewGuid(), "long_wait", BillId: part)));

            // The reports count the free bills apart from the discounts, and no money or tax is added.
            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
            var sales = await new SalesReportsRepository(config).ReadAsync(tenant, outlet, owner, today, today, ct);
            Assert.True(sales.StatusCode == 200, $"sales {sales.StatusCode} {sales.Error}");
            Assert.Equal((0L, 0, 0L), (sales.Report!.DiscountMinor, sales.Report.DiscountedBillCount, sales.Report.SettledBillTotalMinor));
            Assert.Equal([("guest_complaint", 1, 12000L), ("owner_guest", 1, 12000L)], sales.Report.FreeBills!.Select(f => (f.Reason, f.Count, f.WorthMinor)));
            var shift = (await new ShiftCloseRepository(config).ReadAsync(tenant, outlet, owner, today, null, ct)).Report!;
            Assert.Equal([$"{free.BillNumber} · Guest complaint: Cold soup", $"{swapped.Data.Bill.BillNumber} · Owner's guest"],
                shift.Exceptions.Where(e => e.Kind == "complimentary" && e.AmountMinor == 12000).Select(e => e.Reason));

            async Task<(BillingOutcome, string?)> Try(BillingScope scope, Guid session, ComplimentaryRequest r)
            {
                var result = await billing.MakeComplimentaryAsync(scope, session, r, ct);
                return (result.Outcome, result.ErrorCode);
            }
        }
        finally
        {
            await Sql("UPDATE public.menu_items SET archived_at=now() WHERE category_id=@c", ("c", category));
        }
    }
}
