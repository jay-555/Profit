import { Routes } from '@angular/router';
import { DashboardComponent } from './components/dashboard/dashboard.component';
import { OrdersComponent } from './components/orders/orders.component';
import { PosComponent } from './components/pos/pos.component';
import { KdsComponent } from './components/kds/kds.component';
import { TablesComponent } from './components/tables/tables.component';
import { MenuComponent } from './components/menu/menu.component';
import { InventoryComponent } from './components/inventory/inventory.component';
import { CrmComponent } from './components/crm/crm.component';
import { LoyaltyComponent } from './components/loyalty/loyalty.component';
import { HotelComponent } from './components/hotel/hotel.component';
import { ReportsComponent } from './components/reports/reports.component';
import { BillingComponent } from './components/billing/billing.component';
import { SettingsComponent } from './components/settings/settings.component';
import { SetupComponent } from './components/setup/setup.component';
import { SuperAdminComponent } from './components/super-admin/super-admin.component';
import { LoginComponent } from './components/login/login.component';
import { RegisterComponent } from './components/auth/register.component';
import { ForgotPasswordComponent } from './components/auth/forgot-password.component';
import { moduleGuard, operatorOnlyGuard } from './guards/module.guard';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'login', component: LoginComponent },
  { path: 'register', component: RegisterComponent },
  { path: 'forgot-password', component: ForgotPasswordComponent },
  { path: 'dashboard', component: DashboardComponent, canActivate: [operatorOnlyGuard] },
  { path: 'orders', component: OrdersComponent, canActivate: [operatorOnlyGuard] },
  { path: 'pos', component: PosComponent, canActivate: [operatorOnlyGuard] },
  { path: 'kds', component: KdsComponent, canActivate: [operatorOnlyGuard] },
  { path: 'tables', component: TablesComponent, canActivate: [operatorOnlyGuard, moduleGuard], data: { module: 'tables' } },
  { path: 'menu', component: MenuComponent, canActivate: [operatorOnlyGuard] },
  { path: 'inventory', component: InventoryComponent, canActivate: [operatorOnlyGuard] },
  { path: 'customers', component: CrmComponent, canActivate: [operatorOnlyGuard] },
  { path: 'loyalty', component: LoyaltyComponent, canActivate: [operatorOnlyGuard] },
  { path: 'hotel', component: HotelComponent, canActivate: [operatorOnlyGuard, moduleGuard], data: { module: 'rooms' } },
  { path: 'reports', component: ReportsComponent, canActivate: [operatorOnlyGuard] },
  { path: 'billing', component: BillingComponent, canActivate: [operatorOnlyGuard] },
  { path: 'setup', component: SetupComponent, canActivate: [operatorOnlyGuard] },
  { path: 'settings', component: SettingsComponent, canActivate: [operatorOnlyGuard] },
  { path: 'super-admin', component: SuperAdminComponent },
  { path: 'super-admin/tenants', component: SuperAdminComponent },
  { path: 'super-admin/admins', component: SuperAdminComponent },
  { path: 'super-admin/entitlements', component: SuperAdminComponent },
  { path: 'super-admin/plans', component: SuperAdminComponent },
  { path: 'super-admin/analytics', component: SuperAdminComponent },
  { path: '**', redirectTo: 'dashboard' },
];
