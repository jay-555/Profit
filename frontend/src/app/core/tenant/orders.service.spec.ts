import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { OrdersService } from './orders.service';
import { environment } from '../../../environments/environment';
describe('OrdersService',()=>{
  const scope={tenantId:'tenant-a',outletId:'outlet-b'};
  const url=environment.apiBaseUrl+'/tenants/current/orders';
  let api:OrdersService,http:HttpTestingController;
  beforeEach(()=>{TestBed.configureTestingModule({providers:[provideHttpClient(withXhr()),provideHttpClientTesting()]});api=TestBed.inject(OrdersService);http=TestBed.inject(HttpTestingController);});
  afterEach(()=>http.verify());
  it('sends explicit scope and paging for session orders',()=>{
    api.list(scope,'session',10,20).subscribe();
    const req=http.expectOne(r=>r.url===url+'/session/session');
    expect(req.request.headers.get('X-Tenant-Id')).toBe('tenant-a');
    expect(req.request.headers.get('X-Outlet-Id')).toBe('outlet-b');
    expect(req.request.params.get('offset')).toBe('10');expect(req.request.params.get('limit')).toBe('20');
    req.flush({orders:[],offset:10,limit:20,hasMore:false});
  });
  it('sends only selection and version when adding an item',()=>{
    const body={itemId:'line',menuItemId:'menu',quantity:2,notes:null,version:3};
    api.add(scope,'order',body).subscribe();
    const req=http.expectOne(url+'/order/items');expect(req.request.method).toBe('POST');expect(req.request.body).toEqual(body);req.flush({});
  });
  it('replaces customization using scoped PUT and no client prices',()=>{
    const body={version:3,quantity:2,notes:'Edited',variantId:'variant',modifierOptionIds:['option']};
    api.customize(scope,'order','line',body).subscribe();
    const req=http.expectOne(url+'/order/items/line/customization');
    expect(req.request.method).toBe('PUT');
    expect(req.request.headers.get('X-Tenant-Id')).toBe(scope.tenantId);
    expect(req.request.headers.get('X-Outlet-Id')).toBe(scope.outletId);
    expect(req.request.body).toEqual(body);req.flush({});
  });
  it('reads audit events with explicit scope and pagination',()=>{
    api.events(scope,'order',1,10).subscribe();
    const req=http.expectOne(r=>r.url===url+'/order/events');
    expect(req.request.method).toBe('GET');
    expect(req.request.headers.get('X-Tenant-Id')).toBe(scope.tenantId);
    expect(req.request.headers.get('X-Outlet-Id')).toBe(scope.outletId);
    expect(req.request.params.get('offset')).toBe('1');
    expect(req.request.params.get('limit')).toBe('10');
    req.flush({events:[],offset:1,limit:10,hasMore:false});
  });
  it('sends expected version in delete query',()=>{
    api.remove(scope,'order','line',4).subscribe();
    const req=http.expectOne(r=>r.url===url+'/order/items/line');expect(req.request.method).toBe('DELETE');expect(req.request.params.get('version')).toBe('4');req.flush({});
  });
  it('sends acknowledgment and reviewed subtotal for waiter confirmation without changing POS payload',()=>{
    api.confirm(scope,'order',4,390,true).subscribe();
    const waiter=http.expectOne(url+'/order/confirm');expect(waiter.request.body).toEqual({version:4,expectedSubtotal:390,customerAcknowledged:true});waiter.flush({});
    api.confirm(scope,'order',4).subscribe();
    const pos=http.expectOne(url+'/order/confirm');expect(pos.request.body).toEqual({version:4});pos.flush({});
  });
  it('opens a takeaway sale and looks up an open bill by phone',()=>{
    api.openTakeaway(scope,'op-1',null).subscribe();
    const takeaway=http.expectOne(url+'/takeaway');
    expect(takeaway.request.method).toBe('POST');
    expect(takeaway.request.body).toEqual({operationId:'op-1',customer:null});
    takeaway.flush({operationId:'op-1',sessionId:'session',pickupToken:'P001'});
    api.openBillByPhone(scope,'+919999999999').subscribe();
    const phone=http.expectOne(r=>r.url===url+'/active-bills/open-by-phone');
    expect(phone.request.params.get('phone')).toBe('+919999999999');
    phone.flush({match:null});
    api.visit(scope,'session').subscribe();
    http.expectOne(url+'/session/session/visit').flush({sessionId:'session',kind:'takeaway',pickupToken:'P001',guestCount:1,tables:[]});
    api.coupon(scope,'SAVE10').subscribe();
    http.expectOne(url+'/coupons/SAVE10').flush({code:'SAVE10',kind:'percentage',value:1000,minSubtotalMinor:0});
  });
});
