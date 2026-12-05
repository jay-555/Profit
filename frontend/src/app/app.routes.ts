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
    path: 'super-admin',
    canActivate: [authGuard, platformAdminGuard],
    loadComponent: () =>
      import('./features/super-admin/super-admin-shell.component').then(
        (m) => m.SuperAdminShellComponent
      ),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/super-admin/super-admin-overview.component').then(
            (m) => m.SuperAdminOverviewComponent
          )
      },
      {
        path: 'restaurants',
        loadComponent: () =>
          import('./features/super-admin/super-admin-restaurants.component').then(
            (m) => m.SuperAdminRestaurantsComponent
          )
      },
      {
        path: 'admins',
        loadComponent: () =>
          import('./features/super-admin/super-admin-admins.component').then(
            (m) => m.SuperAdminAdminsComponent
          )
      },
      {
        path: 'admins/register',
        loadComponent: () =>
          import('./features/super-admin/super-admin-register.component').then(
            (m) => m.SuperAdminRegisterComponent
          )
      }
    ]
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
