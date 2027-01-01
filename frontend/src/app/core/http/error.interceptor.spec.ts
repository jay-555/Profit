import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';
import { apiFailureReason, extractApiErrorInfo, extractApiErrorMessage } from './error.interceptor';

describe('API error messages', () => {
  it('uses friendly copy even when a server 500 response includes an internal detail', () => {
    const error = new HttpErrorResponse({
      status: 500,
      error: { detail: 'Internal dependency failure', traceId: 'trace-123' }
    });
    expect(extractApiErrorMessage(error)).toContain('Support reference trace-123');
    expect(extractApiErrorMessage(error)).not.toContain('Internal dependency failure');
    expect(extractApiErrorInfo(error).traceId).toBe('trace-123');
  });

  it('explains a switched-off feature in plain words', () => {
    const info = extractApiErrorInfo(new HttpErrorResponse({ status: 503, error: { detail: 'Orders are not enabled.' } }));
    expect(info.message).toBe('Ordering is switched off on the server. An admin needs to turn it on in the API settings and restart the API.');
  });

  it('preserves safe 503 operational details', () => {
    const error = new HttpErrorResponse({
      status: 503,
      error: { detail: 'Table maintenance is running.', errorCode: 'orders_disabled' }
    });
    const info = extractApiErrorInfo(error);
    expect(info.message).toBe('Table maintenance is running.');
    expect(info.code).toBe('orders_disabled');
  });

  it('preserves actionable validation details and ValidationProblemDetails field errors', () => {
    const simple = new HttpErrorResponse({ status: 400, error: { detail: 'Outlet name is required.' } });
    expect(extractApiErrorMessage(simple)).toBe('Outlet name is required.');

    const validation = new HttpErrorResponse({
      status: 400,
      error: {
        title: 'One or more validation errors occurred.',
        errors: {
          Email: ['The Email field is not a valid e-mail address.'],
          Role: ['Role is required.']
        }
      }
    });
    const info = extractApiErrorInfo(validation);
    expect(info.message).toContain('not a valid e-mail address');
    expect(info.fieldErrors['Email']).toEqual(['The Email field is not a valid e-mail address.']);
  });

  it('returns clear offline message for status 0 instead of sign-in copy and hides raw Angular URLs', () => {
    const offline = new HttpErrorResponse({ status: 0, url: 'http://localhost:4200/api/orders' });
    expect(extractApiErrorMessage(offline)).not.toContain('sign-in');
    expect(extractApiErrorMessage(offline)).toContain('Unable to reach the server');

    const notFound = new HttpErrorResponse({ status: 404, url: 'http://localhost:4200/api/orders/1' });
    expect(extractApiErrorMessage(notFound)).not.toContain('http://localhost:4200');
    expect(extractApiErrorMessage(notFound)).toContain('not found');
  });

  it('surfaces backend order conflict reasons clearly', () => {
    const conflict = new HttpErrorResponse({
      status: 409,
      error: { detail: 'Confirmed order cancellation is unavailable until kitchen and checkout safeguards are implemented.' }
    });
    expect(extractApiErrorMessage(conflict)).toContain('Confirmed order cancellation is unavailable');
  });
  it('shows the field message from a validation response', () => {
    const error = new HttpErrorResponse({
      status: 400,
      error: { title: 'One or more validation errors occurred.', errors: { Key: ['The Key field is required.'] } }
    });
    expect(extractApiErrorMessage(error)).toBe('The Key field is required.');
  });
  it('accepts a single string validation field message', () => {
    const error = new HttpErrorResponse({status:400,error:{errors:{Key:'Invalid role key.'}}});
    expect(extractApiErrorInfo(error).fieldErrors['Key']).toEqual(['Invalid role key.']);
  });
  it('prefixes the server reason for HTTP failures only', () => {
    const http = new HttpErrorResponse({status:403,error:{detail:'Choose an assigned outlet'}});
    expect(apiFailureReason(http)).toBe('Choose an assigned outlet. ');
    expect(apiFailureReason(new Error('Invalid invoice'))).toBe('');
  });

  it('maps RxJS TimeoutError and backend errorCodes to friendly user messages', () => {
    const timeoutInfo = extractApiErrorInfo(new TimeoutError());
    expect(timeoutInfo.status).toBe(504);
    expect(timeoutInfo.code).toBe('request_timeout');
    expect(timeoutInfo.message).toContain('timed out');

    const coded = new HttpErrorResponse({ status: 503, error: { errorCode: 'menu_order_prices_unavailable' } });
    expect(extractApiErrorMessage(coded)).toContain('Takeaway and delivery pricing needs a database update');

    const jsError = new TypeError("Cannot read properties of undefined (reading 'id')");
    expect(extractApiErrorMessage(jsError)).not.toContain('Cannot read properties');
    expect(extractApiErrorMessage(jsError)).toContain('Something went wrong');
  });
});
