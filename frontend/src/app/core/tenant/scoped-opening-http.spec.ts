import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LiveTablesService } from './live-tables.service';

describe('Scoped opening HTTP contract',()=>{
  it('reuses the desk seating operation after an uncertain response', async () => {
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});
    const service = TestBed.inject(LiveTablesService);
    const http = TestBed.inject(HttpTestingController);
    const scope = {tenantId:'tenant',outletId:'outlet'};
    const table = {tableId:'table',areaId:'area',areaName:'Floor',label:'T1',seats:4,status:'available' as const,version:3,sessionId:null,guestCount:null};
    const first = service.seatForOrder(scope,'actor',table,2,null);
    const initial = http.expectOne(r=>r.url.endsWith('/live-tables/table/open-order'));
    initial.error(new ProgressEvent('network error'));
    await expectAsync(first).toBeRejected();

    const retried = service.seatForOrder(scope,'actor',table,2,null);
    const replay = http.expectOne(r=>r.url.endsWith('/live-tables/table/open-order'));
    expect(replay.request.body).toEqual(initial.request.body);
    expect(replay.request.headers.get('X-Tenant-Id')).toBe('tenant');
    expect(replay.request.headers.get('X-Outlet-Id')).toBe('outlet');
    replay.flush({operationId:initial.request.body.operationId,tableId:'table',sessionId:'session',version:4});
    await expectAsync(retried).toBeResolvedTo('session');
    http.verify();
  });

  it('uses the scoped route with explicit tenant/outlet and no legacy fallback',()=>{
    TestBed.configureTestingModule({providers:[provideHttpClient(),provideHttpClientTesting()]});
    const service=TestBed.inject(LiveTablesService), http=TestBed.inject(HttpTestingController);
    service.openScoped({tenantId:'tenant',outletId:'outlet'},'table',3,2,{phone:'9876543210',name:null},'operation').subscribe(receipt=>expect(receipt.sessionId).toBe('session'));
    const request=http.expectOne(r=>r.url.endsWith('/live-tables/table/open-scoped'));
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('X-Tenant-Id')).toBe('tenant');
    expect(request.request.headers.get('X-Outlet-Id')).toBe('outlet');
    expect(request.request.body).toEqual({operationId:'operation',version:3,guestCount:2,customer:{phone:'9876543210',name:null}});
    request.flush({operationId:'operation',tableId:'table',sessionId:'session',version:4});
    http.verify();
  });
});
