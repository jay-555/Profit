import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
export type PricingKind='variants'|'modifier-options';
export interface PricingScope {tenantId:string;outletId:string}
export interface PricingConfig {variantId?:string;modifierOptionId?:string;catalogPrice:number;catalogAvailable:boolean;priceOverride:number|null;outletAvailable:boolean|null;effectivePrice:number;effectiveAvailable:boolean}
export function parseOverride(value:string):number|null|undefined {
  if(value.trim()==='')return null;
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(value.trim()))return undefined;
  return Number(value);
}
@Injectable({providedIn:'root'})
export class OutletPricingService {
  private http=inject(HttpClient);
  private url(kind:PricingKind,id:string){return environment.apiBaseUrl+'/tenants/current/menu/'+kind+'/'+encodeURIComponent(id)+'/outlet-pricing';}
  private opts(s:PricingScope){return {headers:{'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId}};}
  get(s:PricingScope,k:PricingKind,id:string){return this.http.get<PricingConfig>(this.url(k,id),this.opts(s));}
  save(s:PricingScope,k:PricingKind,id:string,priceOverride:number|null,isAvailable:boolean){return this.http.put<PricingConfig>(this.url(k,id),{priceOverride,isAvailable},this.opts(s));}
  reset(s:PricingScope,k:PricingKind,id:string){return this.http.delete<PricingConfig>(this.url(k,id),this.opts(s));}
}
