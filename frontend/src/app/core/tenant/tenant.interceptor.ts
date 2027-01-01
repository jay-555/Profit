import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { isStaffApiUrl } from '../http/public-api';
import { TenantService } from './tenant.service';

/**
 * Attaches X-Tenant-Id to outgoing .NET API requests when an active tenant is selected.
 */
export const tenantInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isStaffApiUrl(req.url)) {
    return next(req);
  }

  // Acceptance belongs to the authenticated recipient, not a selected restaurant.
  if (req.url.startsWith(environment.apiBaseUrl + '/staff/invitations/')) return next(req);
  const tenantId = inject(TenantService).activeTenantId();
  if (!tenantId) {
    return next(req);
  }

  const tenantReq = req.clone({
    setHeaders: {
      'X-Tenant-Id': tenantId
    }
  });

  return next(tenantReq);
};
