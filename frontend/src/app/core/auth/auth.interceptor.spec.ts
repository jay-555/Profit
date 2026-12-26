import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('authInterceptor', () => {
  const url = environment.apiBaseUrl + '/tenants';
  let auth: jasmine.SpyObj<Pick<AuthService, 'getAccessToken' | 'renewAccessToken' | 'logout'>>;
  let server: HttpTestingController;
  let result: { body?: unknown; error?: HttpErrorResponse };

  const settle = () => new Promise(resolve => setTimeout(resolve));

  async function send(path = url): Promise<void> {
    result = {};
    TestBed.inject(HttpClient).post(path, { quantity: 1 }).subscribe({
      next: body => { result.body = body; },
      error: error => { result.error = error; }
    });
    await settle();
  }

  async function refuse(path = url): Promise<void> {
    server.expectOne(path).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
  }

  beforeEach(() => {
    auth = jasmine.createSpyObj('AuthService', ['getAccessToken', 'renewAccessToken', 'logout']);
    auth.getAccessToken.and.resolveTo('old');
    auth.logout.and.resolveTo();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(),
        { provide: AuthService, useValue: auth }
      ]
    });
    server = TestBed.inject(HttpTestingController);
  });

  afterEach(() => server.verify());

  it('renews a refused token and repeats the request without signing out', async () => {
    auth.renewAccessToken.and.resolveTo('fresh');
    await send();
    await refuse();
    expect(auth.renewAccessToken).toHaveBeenCalledOnceWith('old');
    const retry = server.expectOne(url);
    expect(retry.request.headers.get('Authorization')).toBe('Bearer fresh');
    expect(retry.request.body).toEqual({ quantity: 1 });
    retry.flush({ saved: true });
    expect(result.body).toEqual({ saved: true });
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('signs out when the session cannot be renewed', async () => {
    auth.renewAccessToken.and.resolveTo(null);
    await send();
    await refuse();
    expect(auth.logout).toHaveBeenCalledOnceWith('/login?reason=expired');
    expect(result.error?.status).toBe(401);
  });

  it('signs out when the renewed token is refused too, without trying again', async () => {
    auth.renewAccessToken.and.resolveTo('fresh');
    await send();
    await refuse();
    await refuse();
    expect(auth.renewAccessToken).toHaveBeenCalledTimes(1);
    expect(auth.logout).toHaveBeenCalledOnceWith('/login?reason=expired');
  });

  it('keeps the user signed in when renewal cannot reach the server', async () => {
    auth.renewAccessToken.and.rejectWith(new Error('offline'));
    await send();
    await refuse();
    expect(result.error?.status).toBe(401);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('passes other errors through untouched', async () => {
    await send();
    server.expectOne(url).flush(null, { status: 500, statusText: 'Server error' });
    await settle();
    expect(result.error?.status).toBe(500);
    expect(auth.renewAccessToken).not.toHaveBeenCalled();
  });

  it('does not renew or sign out again when the PIN sign-out itself is refused', async () => {
    const path = environment.apiBaseUrl + '/staff-pin/logout';
    await send(path);
    await refuse(path);
    expect(auth.renewAccessToken).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
  });
});
