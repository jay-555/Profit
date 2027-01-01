import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { authInterceptor } from '../auth/auth.interceptor';
import { TenantService } from '../tenant/tenant.service';
import { tenantInterceptor } from '../tenant/tenant.interceptor';
import { errorInterceptor } from './error.interceptor';

describe('guest API calls', () => {
  it('carry no staff session or restaurant and never sign staff out or redirect', () => {
    const auth = jasmine.createSpyObj<AuthService>('AuthService', ['getAccessToken', 'logout']);
    const router = jasmine.createSpyObj<Router>('Router', ['navigateByUrl']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, tenantInterceptor, errorInterceptor])), provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
        { provide: TenantService, useValue: { activeTenantId: () => 'tenant' } }
      ]
    });
    const http = TestBed.inject(HttpClient);
    const server = TestBed.inject(HttpTestingController);
    for (const status of [401, 403]) {
      http.get(environment.apiBaseUrl + '/public/qr/code/menu').subscribe({ error: () => undefined });
      const call = server.expectOne(environment.apiBaseUrl + '/public/qr/code/menu');
      expect(call.request.headers.has('Authorization')).toBeFalse();
      expect(call.request.headers.has('X-Tenant-Id')).toBeFalse();
      call.flush(null, { status, statusText: 'Refused' });
    }
    expect(auth.getAccessToken).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
});
