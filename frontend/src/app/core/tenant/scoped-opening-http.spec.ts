import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LiveTablesService } from './live-tables.service';

describe('Scoped opening HTTP contract',()=>{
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
