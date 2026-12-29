using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Sales returns against a disposable database: the second person, the credit note, the refund limits and what the reports say.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class SalesReturnIntegrationTests
{
    [OrderDisposableFact]
    public async Task AReturnedDishIsRefundedOnceWithItsOwnCreditNote()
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
        Guid cashier = Guid.NewGuid(), manager = Guid.NewGuid(), otherCashier = Guid.NewGuid();
        await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Return fixture')", ("o", outlet), ("t", tenant));
        foreach (var (user, role) in new[] { (cashier, "cashier"), (manager, "manager"), (otherCashier, "cashier") })
        {
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)", ("u", user), ("e", user + "@example.invalid"));
            var member = (Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id", ("t", tenant), ("u", user), ("r", role)))!;
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)", ("t", tenant), ("m", member), ("o", outlet));
        }
        var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id", ("o", outlet)))!;
        await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Returns',@slug)", ("c", category), ("t", tenant), ("slug", category.ToString()));
        await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,'Tandoor')", ("s", station), ("t", tenant), ("o", outlet));
        await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price,tax_category) VALUES(@m,@t,@c,@s,'Butter Naan',60,'food')",
            ("m", naan), ("t", tenant), ("c", category), ("s", station));
        var policy = $"Billing:Policies:{tenant:D}:{outlet:D}:";
        foreach (var (key, value) in new[] { ("Approved", "true"), ("TableBillEnabled", "true"), ("Receipt:Approved", "true"), ("Receipt:Series", "RETN"),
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
            async Task<Guid> Pay(Guid session, params (PaymentMethod Method, long Amount)[] payments)
            {
                var (request, revision) = await AskForBill(session);
                var preview = Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(asCashier, session, new(request, revision), ct)).Data);
                var bill = (await billing.IssueSessionAsync(asCashier, session, new(request, Guid.NewGuid(), preview.PreviewFingerprint), ct)).Data!.BillId!.Value;
                var version = 0L;
                foreach (var (method, amount) in payments)
                    Assert.Equal(BillingOutcome.Created, (await billing.RecordAsync(asCashier, new(bill, Guid.NewGuid(), version++, method, amount, method == PaymentMethod.Cash ? amount : null), ct)).Outcome);
                return bill;
            }
            // Two naan at 60 with 5% GST: 126.00.
            var first = await Seat("R1");
            await Serve(first.Session);
            var bill = await Pay(first.Session, (PaymentMethod.Cash, 7600), (PaymentMethod.Upi, 5000));
            var view = Assert.IsType<SalesReturnView>((await billing.ReturnsAsync(asCashier, bill, ct)).Data);
            var line = Assert.Single(view.Lines);
            Assert.Equal((null, "cash", 12600L, 0), (view.Blocked, view.RefundMethod, view.RefundableMinor, line.Returned));
            Assert.Equal([6300L, 12600L], line.Amounts);
            var ask = new SalesReturnRequest(Guid.NewGuid(), [new(line.BillLineId, 1)], "wrong_dish", "Asked for roti", "cash", 6300);

            // It takes a second person who may approve. Each refusal keeps nothing.
            Assert.Equal((BillingOutcome.Forbidden, "approval_required"), await Try(asCashier, bill, ask));
            Assert.Equal((BillingOutcome.Forbidden, "approval_invalid"), await Try(asCashier, bill, ask with { ApprovedBy = otherCashier }));
            Assert.Equal((BillingOutcome.Forbidden, "approval_same_person"), await Try(asManager, bill, ask with { ApprovedBy = manager }));
            var approved = ask with { ApprovedBy = manager };
            Assert.Equal((BillingOutcome.Conflict, "return_changed"), await Try(asCashier, bill, approved with { ExpectedTotalMinor = 6200 }));
            Assert.Equal((BillingOutcome.Conflict, "return_changed"), await Try(asCashier, bill, approved with { Lines = [new(line.BillLineId, 3)] }));
            Assert.Equal((BillingOutcome.NotFound, "return_line_not_found"), await Try(asCashier, bill, approved with { Lines = [new(Guid.NewGuid(), 1)] }));
            Assert.Equal(0L, await Sql("SELECT count(*) FROM public.restaurant_financial_corrections WHERE bill_id=@b", ("b", bill)));

            // Two taps at once save one credit note.
            var both = await Task.WhenAll(billing.ReturnAsync(asCashier, bill, approved, ct), billing.ReturnAsync(asCashier, bill, approved, ct));
            Assert.Single(both, r => r.Outcome == BillingOutcome.Created);
            Assert.Single(both, r => r.Outcome == BillingOutcome.Success);
            Assert.Single(both.Select(r => r.Data!.Id).Distinct());
            var note = both[0].Data!;
            Assert.Equal(("CN/RETN/000001", 6000L, 300L, 0L, 6300L), (note.CreditNoteNumber, note.TaxableMinor, note.TaxMinor, note.RoundingMinor, note.TotalMinor));
            Assert.Equal([("CGST", 250, 150L), ("SGST", 250, 150L)], note.Lines.Single().TaxComponents.Select(t => (t.Code, t.RateBps, t.AmountMinor)));
            Assert.Equal((BillingOutcome.Conflict, "operation_conflict"), await Try(asCashier, bill, approved with { ReasonCode = "quality" }));

            // The other refund tools know the dish and the money are gone.
            var corrections = new FinancialCorrectionRepository(config);
            Assert.Equal("item_returned", (await corrections.RequestAsync(tenant, outlet, cashier, bill, "void", "Again", 100, line.OrderItemId, null, Guid.NewGuid(), ct)).Error);
            var cash = (Guid)(await Sql("SELECT id FROM public.restaurant_bill_payments WHERE bill_id=@b AND method='cash'", ("b", bill)))!;
            Assert.Equal("amount_exceeds_source", (await corrections.RequestAsync(tenant, outlet, cashier, bill, "refund", "Again", 1400, null, cash, Guid.NewGuid(), ct)).Error);

            // The second naan: 13.00 of cash is left, so the rest comes off the UPI payment.
            var last = await billing.ReturnAsync(asCashier, bill, new(Guid.NewGuid(), [new(line.BillLineId, 1)], "quality", null, "cash", 6300, manager), ct);
            Assert.True(last.Outcome == BillingOutcome.Created, $"second return {last.Outcome} {last.ErrorCode}");
            Assert.Equal("CN/RETN/000002", last.Data!.CreditNoteNumber);
            Assert.Equal("1300,5000", await Sql("SELECT string_agg(f.amount_minor::text,',' ORDER BY f.amount_minor) FROM public.restaurant_sales_return_refunds l JOIN public.restaurant_financial_corrections f ON f.id=l.correction_id WHERE l.return_id=@r AND f.status='approved' AND f.approved_by=@m AND f.requested_by=@c",
                ("r", last.Data.Id), ("m", manager), ("c", cashier)));
            view = (await billing.ReturnsAsync(asCashier, bill, ct)).Data!;
            Assert.Equal(("return_nothing_left", 0L, 2, 2), (view.Blocked, view.RefundableMinor, view.Lines.Single().Returned, view.Returns.Count));
            Assert.Equal((BillingOutcome.Conflict, "return_nothing_left"), await Try(asCashier, bill, approved with { OperationId = Guid.NewGuid() }));
            // The bill keeps its own amounts and status.
            Assert.Equal(("paid", 12600L), ((await billing.DetailAsync(asCashier, bill, ct)).Data is { } kept ? (kept.Status, kept.Totals.TotalMinor) : default));
            Assert.Equal(3L, await Sql("SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='refund.approved' AND reason LIKE 'CN/RETN/%'", ("o", outlet)));

            // An unpaid bill has nothing to give back, and money still owed cannot be refunded.
            var second = await Seat("R2");
            await Serve(second.Session);
            Assert.Equal("return_not_paid", (await billing.ReturnsAsync(asCashier, await Pay(second.Session), ct)).Data!.Blocked);

            // Another restaurant's or outlet's bill is not found. The number finds a bill by its last digits.
            Assert.Equal(BillingOutcome.NotFound, (await billing.ReturnsAsync(asCashier, Guid.NewGuid(), ct)).Outcome);
            var number = (await billing.DetailAsync(asCashier, bill, ct)).Data!.BillNumber;
            Assert.Equal([bill], (await billing.HistoryAsync(asCashier, number.Split('/')[1].TrimStart('0'), null, null, null, 0, 10, ct)).Data!.Bills.Select(b => b.Id));

            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
            var sales = await new SalesReportsRepository(config).ReadAsync(tenant, outlet, owner, today, today, ct);
            Assert.True(sales.StatusCode == 200, $"sales {sales.StatusCode} {sales.Error}");
            var returns = sales.Report!.Returns!;
            Assert.Equal((2, 12000L, 600L, 12600L), (returns.Count, returns.TaxableMinor, returns.TaxMinor, returns.TotalMinor));
            Assert.Equal([(500, 12000L, 300L, 300L)], returns.Gst.Select(g => (g.RateBps, g.TaxableMinor, g.CgstMinor, g.SgstMinor)));
            Assert.Equal((12600L, 0), (sales.Report.SettledBillTotalMinor, sales.Report.Corrections.Count));
            var shift = (await new ShiftCloseRepository(config).ReadAsync(tenant, outlet, owner, today, null, ct)).Report!;
            // 76.00 came in as cash and 126.00 went out as cash.
            Assert.Equal((0L, -5000L, 12600L), (shift.TenderTotalMinor, shift.CashExpectedMinor, shift.RefundMinor));
            Assert.Equal([$"CN/RETN/000001 · Bill {number} · Wrong dish served: Asked for roti · Given back by cash", $"CN/RETN/000002 · Bill {number} · Food quality · Given back by cash"],
                shift.Exceptions.Select(e => e.Reason));

            async Task<(BillingOutcome, string?)> Try(BillingScope scope, Guid id, SalesReturnRequest r)
            {
                var result = await billing.ReturnAsync(scope, id, r, ct);
                return (result.Outcome, result.ErrorCode);
            }
        }
        finally
        {
            await Sql("UPDATE public.menu_items SET archived_at=now() WHERE category_id=@c", ("c", category));
        }
    }
}
