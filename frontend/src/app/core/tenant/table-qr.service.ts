import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface TableQrCode { tableId: string; token: string; createdAt: string; }
/** available is false until the database has the QR ordering tables. */
export interface TableQrSetup { available: boolean; enabled: boolean; codes: TableQrCode[]; }

@Injectable({ providedIn: 'root' })
export class TableQrService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiBaseUrl + '/tenants/current/dining/qr';
  private options(outletId: string) {
    return { headers: { 'X-Outlet-Id': outletId } };
  }
  get(outletId: string) { return firstValueFrom(this.http.get<TableQrSetup>(this.url, this.options(outletId))); }
  setEnabled(outletId: string, enabled: boolean) {
    return firstValueFrom(this.http.put<TableQrSetup>(this.url, { enabled }, this.options(outletId)));
  }
  createMissingCodes(outletId: string) {
    return firstValueFrom(this.http.post<TableQrSetup>(this.url + '/codes', {}, this.options(outletId)));
  }
  replaceCode(outletId: string, tableId: string) {
    return firstValueFrom(this.http.post<TableQrSetup>(this.url + '/tables/' + encodeURIComponent(tableId) + '/replace', {}, this.options(outletId)));
  }
}
