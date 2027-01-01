import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { ApplicationConfig, ErrorHandler, inject, isDevMode, provideAppInitializer } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { authInterceptor } from './core/auth/auth.interceptor';
import { AuthService } from './core/auth/auth.service';
import { errorInterceptor } from './core/http/error.interceptor';
import { GlobalErrorHandler } from './core/http/global-error.handler';
import { isGuestPage } from './core/pwa/guest-page';
import { tenantInterceptor } from './core/tenant/tenant.interceptor';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    provideRouter(routes),
    provideHttpClient(withXhr(), 
      withInterceptors([authInterceptor, tenantInterceptor, errorInterceptor])
    ),
    provideAppInitializer(() => inject(AuthService).initialize()),
    // A guest ordering from a table's QR code must not spend mobile data downloading the staff app.
    provideServiceWorker('app-sw.js', {
      enabled: !isDevMode() && !isGuestPage(location.pathname),
      registrationStrategy: 'registerWhenStable:30000'
    })
  ]
};
