const fs=require('node:fs');
const assert=require('node:assert/strict');
const baseline={
 'employee-onboarding.spec.cjs':['invite submits once and sends the saved version','employee registration creates pending intent and cancels with audit history','ambiguous employee creation retries identical operation on mobile','disabled employee registration preserves existing account flow','recipient reviews and explicitly accepts without tenant header','wrong recipient cannot accept invitation','register new member creates a PIN account and shows the setup code'],
 'pos.spec.cjs':['a dish is returned from the order screen with a second person and a printed credit note','sales return is not offered to staff who cannot take payment','a cashier gives a served table a free bill with a manager approval','a printed bill is replaced by a free one','POS creates and reopens server-backed draft with effective prices','a new order keeps the POS header above the order screen','holds a new order on the device and resumes it','choosing a running table on a new order opens its order with the dishes typed','a table on the floor opens the same Point of Sale screen with that table already chosen','an item with a note stays plain with its cross, pen and one joined quantity control','the customer dialog takes an optional name and the row shows only that name beside the order note pen','the whole order panel fits a short laptop screen and only the dishes scroll','dialogs on the order screen end with two matching buttons','the order panel shows the total with tax as dishes are added','a takeaway is sent and paid before it is served','an Other payment with a tip is named, then taken in one tap','UPI closes the bill in one tap at an outlet with payment checks','a table whose food is not served can print its bill but not take payment','discount, points and split open inside the payment dialog','part is taken in cash and the rest by UPI in the payment dialog','one header carries the order buttons and the details row works before the first KOT','permitted custom role opens a running table ticket from the floor on mobile','viewer is denied direct POS access','POS handles missing outlet','floor seats a real scoped session and attaches customer without creating orders','read-only role cannot open dining or attach customers from the floor','POS dispatches once and displays current kitchen progress across terminals','POS gates checkout until served and retrieves issued bill on another terminal','viewer cannot open invoice history or historical detail','POS customizes a dish in a dialog before creating the cart and reviews it on mobile','POS workspace fits narrow phones and tablets without horizontal overflow','waiter without checkout grant cannot apply a POS coupon','POS dine-in session billing requests a visit invoice after serve','Active bills opens the ticket bill dialog','prints a bill from the floor without leaving the page','prints a bill from the order without leaving the page','prints a bill from Active bills without leaving the page','settles a printed bill from the floor in two taps','settles an unprinted order in cash and shows the change','settles from Active bills without leaving the page'],
 'checkout.spec.cjs':['checkout previews GST and issues only after explicit confirmation','lost bill response recovers identical issuance after reload'],
 'kitchen.spec.cjs':['confirmed dispatch and kitchen lifecycle with conflict recovery','lost kitchen dispatch response retries identical request after reload','kitchen terminals synchronize and recover missed events after reconnect'],
 'auth-smoke.spec.cjs':['anonymous protected routes redirect to login','login form requires valid email and password'],
 'authenticated-context.spec.cjs':['owner restores outlet selection across reload','multiple memberships require organization selection','viewer cannot navigate to order workspace','platform admin with no restaurant lands on the Super Admin dashboard'],
 'live-dining.spec.cjs':['floor filters and dining lifecycle','transfer, merge and release preserve session link','floor fits a phone without sideways scrolling and works from the keyboard'],
 'order-customization.spec.cjs':['required selections, effective pricing and editing customization'],
 'order-items.spec.cjs':['create draft, edit items, reopen and remove'],
 'order-lifecycle.spec.cjs':['confirm draft after review and retain read-only audit','cancel requires reason and acknowledgement and preserves history'],
 'order-realtime.spec.cjs':['floor and Active bills follow mixed rounds, served, new items and payment without navigation','two terminals synchronize orders and recover missed updates after reconnect','remote order updates preserve unsaved notes and reject stale saves','live order updates keep the workspace mounted'],
 'ready-alert.spec.cjs':['floor staff get a live alert when the kitchen marks an order ready'],
 'send-to-kitchen.spec.cjs':['Send to kitchen confirms and dispatches the round in one tap'],
 'takeaway.spec.cjs':['takeaway explains when it is switched off','takeaway: token, kitchen, bill, payment and close'],
 'delivery.spec.cjs':['delivery: customer, address, kitchen, bill, payment and close','Active bills can filter Delivery','a new delivery takes its customer and address in a dialog','delivery explains when it needs a database update'],
 'today-alerts.spec.cjs':['Today lists what needs attention and links to it'],
 'dues.spec.cjs':['Dues lists what customers owe and collects part of it in cash'],
 'order-recovery.spec.cjs':['stale mutation requires refresh before retry','lost create response retries same ID after reload','unsaved notes block navigation and outlet switch until discarded'],
 'ticket-floor-usability.spec.cjs':['ticket opens on Favourites when the outlet has favourites','ticket opens on All dishes when the outlet has no favourites','each sent KOT shows whether it was printed','floor tiles show days after 24 hours and keep bill-printed, food-ready and running distinct'],
 'coupons.spec.cjs':['ticket bill dialog applies a valid coupon and shows the code on the bill','ticket bill dialog names invalid, inactive and below-minimum coupons','cashier discount limit does not block an owner coupon','owner can create, disable and list coupons for an outlet','cashier cannot open coupon management'],
 'corrections.spec.cjs':['manager can start a void from the bill dialog of an issued bill','invoice detail reprints the same bill number and accepts a correction request','a different manager can approve a pending correction'],
 'part-payment.spec.cjs':['ticket bill records mixed part payments and shows the remaining balance','split into equal parts shows each share and records one share per payment','a partially paid bill shows as partially paid on the floor and in Active bills'],
 'reports.spec.cjs':['Reports show item, category, GST, payment and correction totals for a date range','cashier without reporting access cannot open Reports'],
 'waiter-assignment.spec.cjs':['ticket header assigns a waiter and the floor bill panel shows the name','sales by waiter is listed on Reports'],
 'open-items.spec.cjs':['staff add an open item that appears on the KOT, bill and reports','a waiter without the open item grant cannot see the action'],
 'split-bill.spec.cjs':['split bill choice is separate from payment shares','equal-portion split creates separate numbered bills','item split assigns quantities to separate bills','table stays occupied until every split bill is settled'],
 'aggregator-orders.spec.cjs':['aggregator order appears in the queue with channel, alert, accept and unmapped flag','channel sales appear on Reports'],
 'table-qr.spec.cjs':['owner turns on QR ordering, views, replaces and prints table codes','a cashier cannot open Table Setup'],
 'guest-order.spec.cjs':['guest scans a table code, orders without signing in and sees staff accept','a changed menu asks the guest to check the order again','a signed-in owner opening a guest link sends no staff details, and an unknown code is explained'],
 'guest-orders-desk.spec.cjs':['staff are alerted to a guest order, accept it and see it marked in the kitchen','staff decline a guest order with a reason, and a bill already printed leaves only Decline','the bill warns a cashier about guest orders nobody has accepted']
};
const report=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
assert.deepEqual(report.errors,[],'Runner errors');
const seen=new Set();
function visit(suite){
 for(const spec of suite.specs??[]){
  const key=spec.file.split('/').pop()+': '+spec.title;
  assert(!seen.has(key),'Duplicate scenario: '+key);
  assert.equal(spec.ok,true,key);
  assert.equal(spec.tests.length,1,key+' must execute once');
  const test=spec.tests[0];
  assert.equal(test.expectedStatus,'passed',key);
  assert.equal(test.status,'expected',key);
  assert.equal(test.results.length,1,key+' must not retry');
  assert.equal(test.results[0].status,'passed',key);
  seen.add(key);
 }
 for(const child of suite.suites??[])visit(child);
}
for(const suite of report.suites)visit(suite);
for(const [file,titles] of Object.entries(baseline))for(const title of titles)assert(seen.has(file+': '+title),'Missing baseline: '+file+': '+title);
assert.equal(report.stats.skipped,0);
assert.equal(report.stats.unexpected,0);
assert.equal(report.stats.flaky,0);
assert.equal(report.stats.expected,seen.size);
assert.equal(seen.size,Object.values(baseline).flat().length,'Unreviewed scenario inventory drift');
console.log('Browser regression gate passed: '+seen.size+' scenarios');
