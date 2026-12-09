import { HttpErrorResponse } from '@angular/common/http';
import { extractApiErrorMessage } from './error.interceptor';

describe('API error messages', () => {
  it('uses friendly copy even when a server response includes an internal detail', () => {
    const error = new HttpErrorResponse({ status: 500, error: { detail: 'Internal dependency failure' } });
    expect(extractApiErrorMessage(error)).toBe('Something went wrong on our end. Please try again.');
  });

  it('preserves actionable validation details', () => {
    const error = new HttpErrorResponse({ status: 400, error: { detail: 'Outlet name is required.' } });
    expect(extractApiErrorMessage(error)).toBe('Outlet name is required.');
  });

  it('shows the field message from a validation response', () => {
    const error = new HttpErrorResponse({
      status: 400,
      error: { title: 'One or more validation errors occurred.', errors: { Key: ['The Key field is required.'] } }
    });
    expect(extractApiErrorMessage(error)).toBe('The Key field is required.');
  });
});
