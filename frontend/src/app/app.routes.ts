import { Routes } from '@angular/router';
import { platformAdminGuard } from './core/admin/platform-admin.guard';
import { authGuard } from './core/auth/auth.guard';
import { guestGuard } from './core/auth/guest.guard';
import { permissionGuard } from './core/auth/permission.guard';
import { tenantGuard } from './core/tenant/tenant.guard';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/login.component').then((m) => m.LoginComponent)
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/register.component').then((m) => m.RegisterComponent)
  },
  {
    path: 'forgot-password',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/forgot-password.component').then((m) => m.ForgotPasswordComponent)
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./features/auth/reset-password.component').then((m) => m.ResetPasswordComponent)
  },
  {
    path: 'select-tenant',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/tenant/select-tenant.component').then((m) => m.SelectTenantComponent)
  },
  {
    path: 'admin/restaurants',
    canActivate: [authGuard, platformAdminGuard],
    loadComponent: () =>
      import('./features/admin/admin-restaurants.component').then(
        (m) => m.AdminRestaurantsComponent
      )
  },
  {
    path: 'unauthorized',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/unauthorized/unauthorized.component').then((m) => m.UnauthorizedComponent)
  },
  {
    path: 'members',
    canActivate: [authGuard, tenantGuard, permissionGuard('members:read')],
    loadComponent: () =>
      import('./features/members/members.component').then((m) => m.MembersComponent)
  },
  {
    path: '',
    canActivate: [authGuard, tenantGuard],
    loadComponent: () =>
      import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent)
  },
  {
    path: '**',
    redirectTo: ''
  }
];
