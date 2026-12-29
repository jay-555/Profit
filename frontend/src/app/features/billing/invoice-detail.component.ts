import { paymentName } from '../orders/payment-labels';
import { apiFailureReason } from '../../core/http/error.interceptor';
import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { BillTotalsComponent } from './bill-totals.component';
import { Component, ChangeDetectionStrategy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { environment } from '../../../environments/environment';
import { BillReceiptComponent } from '../orders/bill-receipt.component';
import { BillCorrectionComponent } from '../orders/bill-correction.component';
import { SalesReturnComponent } from './sales-return.component';
import { Ledger, validLedger } from '../orders/payment-recording.component';

interface BillDetail {
 id:string;orderId:string|null;sessionId?:string|null;billNumber:string;currency:string;status:string;issuedAt:string;version:number;complimentary?:string|null;
 totals:{subtotalMinor:number;discountMinor:number;serviceMinor:number;taxableMinor:number;taxMinor:number;roundingMinor:number;totalMinor:number};
 lines:{orderItemId:string;itemName:string;hsnCode?:string|null;quantity:number;unitMinor:number;totalMinor:number;taxComponents:{code:string;rateBps:number;amountMinor:number}[]}[];
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const minor=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=100000000000;
export function validDetail(b:BillDetail,id:string):boolean{
 const t=b?.totals;
 return !!b&&b.id===id&&(b.orderId===null?uuid.test(b.sessionId??''):uuid.test(b.orderId)&&!b.sessionId)&&b.currency==='INR'&&['issued','partially_paid','paid'].includes(b.status)&&typeof b.billNumber==='string'&&!!b.billNumber.trim()&&Number.isFinite(Date.parse(b.issuedAt))&&Number.isSafeInteger(b.version)&&b.version>=0&&!!t&&[t.subtotalMinor,t.discountMinor,t.serviceMinor,t.taxableMinor,t.taxMinor,t.totalMinor].every(minor)&&Number.isInteger(t.roundingMinor)&&t.roundingMinor>=-49&&t.roundingMinor<=50&&t.taxableMinor+t.taxMinor+t.roundingMinor===t.totalMinor&&Array.isArray(b.lines)&&b.lines.length>0&&b.lines.length<=1000&&b.lines.every(l=>!!l&&uuid.test(l.orderItemId)&&typeof l.itemName==='string'&&Number.isInteger(l.quantity)&&l.quantity>=1&&l.quantity<=99&&minor(l.unitMinor)&&minor(l.totalMinor)&&Array.isArray(l.taxComponents)&&l.taxComponents.every(c=>!!c&&['CGST','SGST','IGST'].includes(c.code)&&minor(c.amountMinor)&&Number.isInteger(c.rateBps)));
}
@Component({standalone:true,imports:[OperationsHeaderComponent,BillTotalsComponent,CurrencyPipe,DatePipe,RouterLink,BillReceiptComponent,BillCorrectionComponent,SalesReturnComponent],templateUrl:'./invoice-detail.component.html',styleUrl:'./invoice-history.component.css',changeDetection:ChangeDetectionStrategy.Eager})
export class InvoiceDetailComponent {
 private readonly route=inject(ActivatedRoute);private readonly auth=inject(AuthService);private readonly tenant=inject(TenantService);private readonly permissions=inject(PermissionService);readonly outlets=inject(OutletSelectionService);private readonly http=inject(HttpClient);
 private readonly params=toSignal(this.route.paramMap,{initialValue:this.route.snapshot.paramMap});
 private readonly query=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
 readonly billId=computed(()=>this.params().get('billId')??'');
 readonly scope=computed(()=>{const t=this.tenant.activeTenantId(),o=this.outlets.selected(),u=this.auth.user()?.id;return this.permissions.hasPermission('billing:read')&&t&&u&&o?.isActive&&o.tenantId===t&&o.id===this.query().get('outlet')&&uuid.test(this.billId())?{tenantId:t,outletId:o.id,userId:u}:null;},{equal:(a,b)=>a===b||!!a&&!!b&&a.tenantId===b.tenantId&&a.outletId===b.outletId&&a.userId===b.userId});
 private readonly state=signal<{key:string;bill:BillDetail|null;ledger:Ledger|null;error:string;ledgerError:string;loading:boolean}|null>(null);
 private readonly key=computed(()=>{const s=this.scope();return s?JSON.stringify([s.tenantId,s.outletId,s.userId,this.billId()]):null;});
 readonly current=computed(()=>{const s=this.state();return s?.key===this.key()?s:null;});
 readonly paymentName=paymentName;private generation=0;
 private readonly receiptView=viewChild(BillReceiptComponent);
 async reprint(){
  const view=this.receiptView();
  if(!view||view.disabled())return;
  if(!view.receipt())await view.load();
  if(view.receipt())view.print();
 }
 constructor(){effect(cleanup=>{this.key();untracked(()=>{this.generation++;this.state.set(null);void this.load();});cleanup(()=>{this.generation++;});});}
 async load(){
  const scope=this.scope(),key=this.key(),id=this.billId(),seq=++this.generation;if(!scope||!key)return;
  const live=()=>seq===this.generation&&this.key()===key;
  const url=environment.apiBaseUrl+'/tenants/current/billing/bills/'+encodeURIComponent(id);
  const options={headers:{'X-Tenant-Id':scope.tenantId,'X-Outlet-Id':scope.outletId}};
  this.state.set({key,bill:null,ledger:null,error:'',ledgerError:'',loading:true});
  try{
   const bill=await firstValueFrom(this.http.get<BillDetail>(url,options).pipe(timeout(15000)));
   if(!live())return;if(!validDetail(bill,id))throw Error('Invalid invoice');
   let ledger:Ledger|null=null,ledgerError='';
   try{const l=await firstValueFrom(this.http.get<Ledger>(url+'/payments',options).pipe(timeout(15000)));if(!validLedger(l,id,bill.totals.totalMinor)||l.version!==bill.version||l.status!==bill.status)throw Error('Payment state changed');ledger=l;}
   catch{ledgerError='Payment history could not be verified. Refresh the invoice before relying on its payment status.';}
   if(live())this.state.set({key,bill,ledger,error:'',ledgerError,loading:false});
  }catch(e){if(live())this.state.set({key,bill:null,ledger:null,error:apiFailureReason(e)+'Invoice unavailable in the selected outlet.',ledgerError:'',loading:false});}
 }
}
