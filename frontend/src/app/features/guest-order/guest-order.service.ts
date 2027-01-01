import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { GuestMenu, GuestOrder, GuestOrderSubmission } from './guest-order.models';

/** The guest side of the API. The code in the address names the table; the key names this phone. */
@Injectable({ providedIn: 'root' })
export class GuestOrderService {
  private readonly http = inject(HttpClient);

  menu(token: string) {
    return firstValueFrom(this.http.get<GuestMenu>(this.url(token, 'menu')));
  }
  orders(token: string, guestKey: string) {
    return firstValueFrom(this.http.get<GuestOrder[]>(this.url(token, 'orders'), this.options(guestKey)).pipe(timeout(15_000)));
  }
  place(token: string, guestKey: string, submission: GuestOrderSubmission) {
    return firstValueFrom(this.http.post<GuestOrder>(this.url(token, 'orders'), submission, this.options(guestKey)));
  }

  private url(token: string, path: string) {
    return `${environment.apiBaseUrl}/public/qr/${encodeURIComponent(token)}/${path}`;
  }
  private options(guestKey: string) {
    return { headers: { 'X-Guest-Key': guestKey } };
  }
}
