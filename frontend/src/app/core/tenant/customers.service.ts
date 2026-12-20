import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';

/** A row on the Customers page. The server masks the phone to its last four digits. */
export interface CustomerListItem { id: string; name: string | null; phone: string; visits: number; spendMinor: number; lastVisitAt: string | null }
export interface CustomerPage { customers: CustomerListItem[]; offset: number; limit: number; hasMore: boolean }
export interface CustomerDish { name: string; quantity: number }
export interface CustomerProfile {
  id: string; phone: string; name: string | null; email: string | null; birthday: string | null; anniversary: string | null;
  createdAt: string; version: number; visits: number; bills: number; spendMinor: number; averageBillMinor: number;
  firstVisitAt: string | null; lastVisitAt: string | null; topDishes: CustomerDish[];
}
export interface CustomerBill { billId: string; billNumber: string; outletId: string; outletName: string; issuedAt: string; totalMinor: number; status: string }
export interface CustomerBillPage { bills: CustomerBill[]; offset: number; limit: number; hasMore: boolean }
export interface CustomerEdit { name: string; email: string; birthday: string; anniversary: string }
export interface CustomerScope { tenantId: string; outletId: string }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email = /^[^@\s]+@[^@\s]+$/;
export const CUSTOMER_QUERY_MAX = 60;

/** Mirrors the server: digits only (3 or more) search the phone, any other text searches the name. */
export function customerQuery(raw: string): string | null {
  const q = raw.trim();
  if (!q) return '';
  if (q.length > CUSTOMER_QUERY_MAX) return null;
  const digits = q.replace(/[ \-+()]/g, '');
  if (/^[\d \-+()]+$/.test(q)) return digits.length >= 3 ? digits : null;
  return /[\u0000-\u001f\u007f]/.test(q) ? null : q;
}

function istToday(now = Date.now()): string { return new Date(now + 19800000).toISOString().slice(0, 10); }
function validDate(value: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= today;
}

/** Returns the first problem with an edit, or '' when the server will accept it. */
export function customerEditError(edit: CustomerEdit, now = Date.now()): string {
  const today = istToday(now);
  if (edit.name.trim().length > 120) return 'Name can be at most 120 characters.';
  const mail = edit.email.trim();
  if (mail && (mail.length > 254 || !email.test(mail))) return 'Enter a valid email address.';
  if (edit.birthday && !validDate(edit.birthday, today)) return 'Birthday must be a real date, not in the future.';
  if (edit.anniversary && !validDate(edit.anniversary, today)) return 'Anniversary must be a real date, not in the future.';
  return '';
}

export function customerEditFrom(p: CustomerProfile): CustomerEdit {
  return { name: p.name ?? '', email: p.email ?? '', birthday: p.birthday ?? '', anniversary: p.anniversary ?? '' };
}

const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const time = (v: unknown) => v === null || (typeof v === 'string' && Number.isFinite(Date.parse(v)));
function validPaging(p: { offset: number; limit: number; hasMore: boolean }, rows: unknown[], offset: number, limit: number) {
  return p.offset === offset && p.limit === limit && typeof p.hasMore === 'boolean' && rows.length <= limit && (!p.hasMore || rows.length === limit);
}
export function validCustomerPage(p: CustomerPage, offset: number, limit: number): boolean {
  return !!p && Array.isArray(p.customers) && validPaging(p, p.customers, offset, limit) &&
    p.customers.every(c => !!c && uuid.test(c.id) && typeof c.phone === 'string' && count(c.visits) && count(c.spendMinor) && time(c.lastVisitAt));
}
export function validCustomerProfile(p: CustomerProfile, id: string): boolean {
  return !!p && p.id === id && typeof p.phone === 'string' && count(p.version) && count(p.visits) && count(p.bills) &&
    count(p.spendMinor) && count(p.averageBillMinor) && time(p.firstVisitAt) && time(p.lastVisitAt) && Array.isArray(p.topDishes);
}
export function validCustomerBillPage(p: CustomerBillPage, offset: number, limit: number): boolean {
  return !!p && Array.isArray(p.bills) && validPaging(p, p.bills, offset, limit) &&
    p.bills.every(b => !!b && uuid.test(b.billId) && uuid.test(b.outletId) && typeof b.billNumber === 'string' && count(b.totalMinor) && time(b.issuedAt));
}

@Injectable({ providedIn: 'root' })
export class CustomersService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl + '/tenants/current/customers';
  private headers(s: CustomerScope) { return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId }; }

  list(s: CustomerScope, query: string, offset: number, limit: number): Promise<CustomerPage> {
    let params = new HttpParams().set('offset', offset).set('limit', limit);
    if (query) params = params.set('q', query);
    return firstValueFrom(this.http.get<CustomerPage>(this.base, { params, headers: this.headers(s) }).pipe(timeout(15000)));
  }
  profile(s: CustomerScope, id: string): Promise<CustomerProfile> {
    return firstValueFrom(this.http.get<CustomerProfile>(`${this.base}/${id}`, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  bills(s: CustomerScope, id: string, offset: number, limit: number): Promise<CustomerBillPage> {
    const params = new HttpParams().set('offset', offset).set('limit', limit);
    return firstValueFrom(this.http.get<CustomerBillPage>(`${this.base}/${id}/bills`, { params, headers: this.headers(s) }).pipe(timeout(15000)));
  }
  update(s: CustomerScope, id: string, edit: CustomerEdit, version: number): Promise<CustomerProfile> {
    const body = {
      name: edit.name.trim() || null, email: edit.email.trim() || null,
      birthday: edit.birthday || null, anniversary: edit.anniversary || null, version
    };
    return firstValueFrom(this.http.patch<CustomerProfile>(`${this.base}/${id}`, body, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
}
