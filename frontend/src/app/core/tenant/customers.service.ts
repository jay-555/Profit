import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { CustomerBusiness } from './customer-business';

/** A row on the Customers page. The server masks the phone to its last four digits. */
export interface CustomerListItem { id: string; name: string | null; phone: string; visits: number; spendMinor: number; lastVisitAt: string | null; tags?: CustomerTag[] }
export type CustomerTagKind = 'general' | 'vip' | 'allergy';
export interface CustomerTag { id: string; name: string; kind: CustomerTagKind }
/** What customers with a tag get on their bill. Percentage values are basis points (1000 = 10%), rupee values are paise. */
export interface CustomerTagDiscount { kind: 'percentage' | 'fixed'; value: number; minSubtotalMinor: number }
/** discountsReady is false until the server's customer_tag_discounts database update is applied. */
export interface CustomerTagRow extends CustomerTag { customers: number; discount?: CustomerTagDiscount | null; discountsReady?: boolean }
export const CUSTOMER_TAG_KINDS: { value: CustomerTagKind; label: string }[] = [
  { value: 'general', label: 'General' }, { value: 'vip', label: 'VIP' }, { value: 'allergy', label: 'Allergy' }
];
/** Offered when a restaurant has no tags yet. */
export const SUGGESTED_CUSTOMER_TAGS: { name: string; kind: CustomerTagKind }[] = [
  { name: 'VIP', kind: 'vip' }, { name: 'Regular', kind: 'general' }, { name: 'Corporate', kind: 'general' }, { name: 'Allergy', kind: 'allergy' }
];
export const CUSTOMER_TAG_NAME_MAX = 40;
export const CUSTOMER_TAGS_PER_CUSTOMER = 10;
export const CUSTOMER_NOTES_MAX = 1000;
export const CUSTOMER_ALLERGY_MAX = 200;
export interface CustomerPage { customers: CustomerListItem[]; offset: number; limit: number; hasMore: boolean }
export interface CustomerDish { name: string; quantity: number }
export interface CustomerProfile {
  id: string; phone: string | null; name: string | null; email: string | null; birthday: string | null; anniversary: string | null;
  createdAt: string; version: number; visits: number; bills: number; spendMinor: number; averageBillMinor: number;
  firstVisitAt: string | null; lastVisitAt: string | null; topDishes: CustomerDish[];
  notes?: string | null; allergyNote?: string | null; tags?: CustomerTag[] | null;
  marketingConsent?: boolean; consentAt?: string | null; consentSource?: 'ticket' | 'profile' | null; erasedAt?: string | null;
  business?: CustomerBusiness | null;
}
/** The word staff type to confirm an erasure. */
export const ERASE_CONFIRMATION = 'ERASE';
export interface CustomerBill { billId: string; billNumber: string; outletId: string; outletName: string; issuedAt: string; totalMinor: number; status: string }
export interface CustomerBillPage { bills: CustomerBill[]; offset: number; limit: number; hasMore: boolean }
/** One change to a customer's loyalty points. */
export interface CustomerPointsEntry { kind: 'earned' | 'taken_back' | 'used' | 'returned' | 'erased'; points: number; at: string; billNumber: string | null; outletName: string | null }
/** ready is false until the server's customer_loyalty database update is applied. The balance can be below zero. */
export interface CustomerPointsPage { ready: boolean; enabled: boolean; balance: number; entries: CustomerPointsEntry[]; offset: number; limit: number; hasMore: boolean }
export interface CustomerEdit { name: string; email: string; birthday: string; anniversary: string; notes: string; allergyNote: string }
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
  if (edit.notes.trim().length > CUSTOMER_NOTES_MAX) return `Notes can be at most ${CUSTOMER_NOTES_MAX} characters.`;
  const allergy = edit.allergyNote.trim();
  if (allergy.length > CUSTOMER_ALLERGY_MAX || /[\u0000-\u001f\u007f]/.test(allergy)) return `The allergy note can be at most ${CUSTOMER_ALLERGY_MAX} characters on one line.`;
  return '';
}

export function customerEditFrom(p: CustomerProfile): CustomerEdit {
  return { name: p.name ?? '', email: p.email ?? '', birthday: p.birthday ?? '', anniversary: p.anniversary ?? '', notes: p.notes ?? '', allergyNote: p.allergyNote ?? '' };
}

const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const time = (v: unknown) => v === null || (typeof v === 'string' && Number.isFinite(Date.parse(v)));
function validPaging(p: { offset: number; limit: number; hasMore: boolean }, rows: unknown[], offset: number, limit: number) {
  return p.offset === offset && p.limit === limit && typeof p.hasMore === 'boolean' && rows.length <= limit && (!p.hasMore || rows.length === limit);
}
/** Trims and collapses spaces; returns null when the name cannot be saved. */
export function customerTagName(raw: string): string | null {
  const name = raw.trim().split(/\s+/).filter(Boolean).join(' ');
  return name && name.length <= CUSTOMER_TAG_NAME_MAX && !/[\u0000-\u001f\u007f]/.test(name) ? name : null;
}
const tagKinds = new Set(['general', 'vip', 'allergy']);
const validTag = (t: CustomerTag) => !!t && uuid.test(t.id) && typeof t.name === 'string' && tagKinds.has(t.kind);
export function validCustomerTags(rows: CustomerTagRow[]): boolean {
  return Array.isArray(rows) && rows.every(r => validTag(r) && count(r.customers) &&
    (r.discount == null || (['percentage', 'fixed'].includes(r.discount.kind) && count(r.discount.value) && count(r.discount.minSubtotalMinor))));
}

export function validCustomerPage(p: CustomerPage, offset: number, limit: number): boolean {
  return !!p && Array.isArray(p.customers) && validPaging(p, p.customers, offset, limit) &&
    p.customers.every(c => !!c && uuid.test(c.id) && typeof c.phone === 'string' && count(c.visits) && count(c.spendMinor) && time(c.lastVisitAt) &&
      (c.tags === undefined || (Array.isArray(c.tags) && c.tags.every(validTag))));
}
export function validCustomerProfile(p: CustomerProfile, id: string): boolean {
  return !!p && p.id === id && (typeof p.phone === 'string' || (p.phone === null && !!p.erasedAt)) && count(p.version) && count(p.visits) && count(p.bills) &&
    count(p.spendMinor) && count(p.averageBillMinor) && time(p.firstVisitAt) && time(p.lastVisitAt) && Array.isArray(p.topDishes) &&
    (p.tags == null || (Array.isArray(p.tags) && p.tags.every(validTag)));
}
export function validCustomerBillPage(p: CustomerBillPage, offset: number, limit: number): boolean {
  return !!p && Array.isArray(p.bills) && validPaging(p, p.bills, offset, limit) &&
    p.bills.every(b => !!b && uuid.test(b.billId) && uuid.test(b.outletId) && typeof b.billNumber === 'string' && count(b.totalMinor) && time(b.issuedAt));
}
export function validCustomerPointsPage(p: CustomerPointsPage, offset: number, limit: number): boolean {
  return !!p && typeof p.ready === 'boolean' && typeof p.enabled === 'boolean' && Number.isSafeInteger(p.balance) && Array.isArray(p.entries) &&
    validPaging(p, p.entries, offset, limit) &&
    p.entries.every(e => !!e && ['earned', 'taken_back', 'used', 'returned', 'erased'].includes(e.kind) && Number.isSafeInteger(e.points) && typeof e.at === 'string' && time(e.at));
}

@Injectable({ providedIn: 'root' })
export class CustomersService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl + '/tenants/current/customers';
  private readonly tagBase = environment.apiBaseUrl + '/tenants/current/customer-tags';
  private headers(s: CustomerScope) { return { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId }; }

  list(s: CustomerScope, query: string, offset: number, limit: number, tag = ''): Promise<CustomerPage> {
    let params = new HttpParams().set('offset', offset).set('limit', limit);
    if (query) params = params.set('q', query);
    if (tag) params = params.set('tag', tag);
    return firstValueFrom(this.http.get<CustomerPage>(this.base, { params, headers: this.headers(s) }).pipe(timeout(15000)));
  }
  profile(s: CustomerScope, id: string): Promise<CustomerProfile> {
    return firstValueFrom(this.http.get<CustomerProfile>(`${this.base}/${id}`, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  bills(s: CustomerScope, id: string, offset: number, limit: number): Promise<CustomerBillPage> {
    const params = new HttpParams().set('offset', offset).set('limit', limit);
    return firstValueFrom(this.http.get<CustomerBillPage>(`${this.base}/${id}/bills`, { params, headers: this.headers(s) }).pipe(timeout(15000)));
  }
  points(s: CustomerScope, id: string, offset: number, limit: number): Promise<CustomerPointsPage> {
    const params = new HttpParams().set('offset', offset).set('limit', limit);
    return firstValueFrom(this.http.get<CustomerPointsPage>(`${this.base}/${id}/points`, { params, headers: this.headers(s) }).pipe(timeout(15000)));
  }
  update(s: CustomerScope, id: string, edit: CustomerEdit, version: number): Promise<CustomerProfile> {
    const body = {
      name: edit.name.trim() || null, email: edit.email.trim() || null,
      birthday: edit.birthday || null, anniversary: edit.anniversary || null, version,
      notes: edit.notes.trim() || null, allergyNote: edit.allergyNote.trim() || null
    };
    return firstValueFrom(this.http.patch<CustomerProfile>(`${this.base}/${id}`, body, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  setTags(s: CustomerScope, id: string, tagIds: string[], version: number): Promise<CustomerProfile> {
    return firstValueFrom(this.http.put<CustomerProfile>(`${this.base}/${id}/tags`, { tagIds, version }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  setBusiness(s: CustomerScope, id: string, business: CustomerBusiness, version: number): Promise<CustomerProfile> {
    return firstValueFrom(this.http.put<CustomerProfile>(`${this.base}/${id}/business`, { ...business, version }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  setConsent(s: CustomerScope, id: string, consent: boolean, version: number): Promise<CustomerProfile> {
    return firstValueFrom(this.http.put<CustomerProfile>(`${this.base}/${id}/consent`, { consent, version }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  erase(s: CustomerScope, id: string, version: number): Promise<CustomerProfile> {
    return firstValueFrom(this.http.post<CustomerProfile>(`${this.base}/${id}/erase`, { version }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  /** The CSV file, named by IST date. The server logs every export. */
  async exportCsv(s: CustomerScope, consentedOnly: boolean, now = Date.now()): Promise<{ blob: Blob; name: string }> {
    const params = consentedOnly ? new HttpParams().set('consented', true) : undefined;
    const blob = await firstValueFrom(this.http.get(`${this.base}/export.csv`, { params, headers: this.headers(s), responseType: 'blob' }).pipe(timeout(60000)));
    return { blob, name: `customers-${istToday(now)}${consentedOnly ? '-opted-in' : ''}.csv` };
  }
  tags(s: CustomerScope): Promise<CustomerTagRow[]> {
    return firstValueFrom(this.http.get<CustomerTagRow[]>(this.tagBase, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  createTag(s: CustomerScope, name: string, kind: CustomerTagKind): Promise<CustomerTagRow> {
    return firstValueFrom(this.http.post<CustomerTagRow>(this.tagBase, { name, kind }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  updateTag(s: CustomerScope, id: string, name: string, kind: CustomerTagKind): Promise<CustomerTagRow> {
    return firstValueFrom(this.http.patch<CustomerTagRow>(`${this.tagBase}/${id}`, { name, kind }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  /** Null removes the discount. Only people who manage the restaurant may set one. */
  setTagDiscount(s: CustomerScope, id: string, discount: CustomerTagDiscount | null): Promise<CustomerTagRow> {
    return firstValueFrom(this.http.put<CustomerTagRow>(`${this.tagBase}/${id}/discount`, discount ?? { kind: null, value: 0, minSubtotalMinor: 0 }, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
  deleteTag(s: CustomerScope, id: string): Promise<unknown> {
    return firstValueFrom(this.http.delete(`${this.tagBase}/${id}`, { headers: this.headers(s) }).pipe(timeout(15000)));
  }
}
