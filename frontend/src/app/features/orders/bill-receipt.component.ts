import { apiFailureReason } from '../../core/http/error.interceptor';
import { validTotals } from '../billing/bill-totals.component';
import { Component, ChangeDetectionStrategy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { OrderScope } from '../../core/models/order.models';

interface ReceiptLine {orderItemId:string;itemName:string;variantName:string|null;quantity:number;unitMinor:number;modifierMinor:number;modifiers:{groupName:string;optionName:string;unitMinor:number}[];grossMinor:number;taxableMinor:number;taxMinor:number;totalMinor:number;taxComponents:{code:string;rateBps:number;amountMinor:number}[];}
interface Receipt {sellerLegalName:string;sellerAddress:string;gstin:string;paperWidth:number;footer:string;showPayment:boolean;paidMinor:number;remainingMinor:number;payments:{id:string;method:number;amountMinor:number;cashTenderedMinor:number|null;changeMinor:number}[];bill:{id:string;sessionId?:string|null;billNumber:string;issuedAt:string;currency:string;status:string;totals:{subtotalMinor:number;discountMinor:number;serviceMinor:number;taxableMinor:number;taxMinor:number;roundingMinor:number;totalMinor:number};lines:ReceiptLine[]};}
const money=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=100000000000;
export function validReceipt(r:Receipt,id:string,total:number):boolean{
 return !!r&&!!r.bill&&r.bill.id===id&&r.bill.currency==='INR'&&['issued','partially_paid','paid'].includes(r.bill.status)&&typeof r.bill.billNumber==='string'&&!!r.bill.billNumber.trim()&&Number.isFinite(Date.parse(r.bill.issuedAt))&&[r.sellerLegalName,r.sellerAddress,r.gstin].every(s=>typeof s==='string'&&!!s.trim())&&[58,80].includes(r.paperWidth)&&typeof r.footer==='string'&&r.footer.length<=200&&typeof r.showPayment==='boolean'&&validTotals(r.bill.totals)&&r.bill.totals.totalMinor===total&&money(total)&&money(r.paidMinor)&&money(r.remainingMinor)&&r.paidMinor+r.remainingMinor===total&&((r.bill.status==='paid'&&r.remainingMinor===0)||(r.bill.status==='issued'&&r.paidMinor===0)||(r.bill.status==='partially_paid'&&r.paidMinor>0&&r.remainingMinor>0))&&Array.isArray(r.bill.lines)&&r.bill.lines.length>0&&r.bill.lines.length<=1000&&r.bill.lines.every(l=>!!l&&typeof l.itemName==='string'&&Number.isInteger(l.quantity)&&l.quantity>0&&money(l.unitMinor)&&money(l.totalMinor)&&money(l.taxableMinor)&&money(l.taxMinor)&&l.totalMinor===l.taxableMinor+l.taxMinor&&Array.isArray(l.modifiers)&&Array.isArray(l.taxComponents)&&l.taxComponents.every(t=>['CGST','SGST','IGST'].includes(t.code)&&money(t.amountMinor)&&Number.isInteger(t.rateBps)))&&
   r.bill.lines.reduce((sum,line)=>sum+line.totalMinor,0)+r.bill.totals.roundingMinor===total&&
   Array.isArray(r.payments)&&new Set(r.payments.map(p=>p.id)).size===r.payments.length&&r.payments.every(p=>Number.isInteger(p.method)&&p.method>=0&&p.method<4&&money(p.amountMinor)&&money(p.changeMinor)&&p.amountMinor>0&&(p.method===0
     ? money(p.cashTenderedMinor!)&&p.cashTenderedMinor===p.amountMinor+p.changeMinor
     : p.cashTenderedMinor===null&&p.changeMinor===0))&&(!r.showPayment?r.payments.length===0:r.payments.reduce((n,p)=>n+p.amountMinor,0)===r.paidMinor);
}
@Component({selector:'app-bill-receipt',standalone:true,imports:[CurrencyPipe,DatePipe],changeDetection:ChangeDetectionStrategy.Eager,templateUrl:'./bill-receipt.component.html',styleUrl:'./bill-receipt.component.css'})
export class BillReceiptComponent{
 readonly scope=input.required<OrderScope&{userId:string}>();readonly billId=input.required<string>();readonly totalMinor=input.required<number>();readonly billStatus=input.required<string>();readonly disabled=input(false);
 readonly paymentVersion=input(0);
 readonly paidMinor = input<number | null>(null);
 readonly statusLabel = computed(() => this.billStatus() === 'partially_paid' ? 'Partially paid' :
   this.billStatus() === 'paid' ? 'Paid' : 'Issued');
 readonly receipt=signal<Receipt|null>(null);readonly width=signal(80);readonly busy=signal(false);readonly error=signal('');
 readonly methods=['Cash','UPI','Debit card','Credit card'];
 private readonly http=inject(HttpClient);private generation=0;
 private readonly key=computed(()=>{const s=this.scope();return [s.userId,s.tenantId,s.outletId,this.billId(),this.billStatus(),this.paymentVersion(),this.paidMinor()].join(':');});
 constructor(){effect(cleanup=>{this.key();this.totalMinor();untracked(()=>{this.generation++;this.receipt.set(null);this.busy.set(false);this.error.set('');});cleanup(()=>{this.generation++;});});}
 async load(){
  if(this.disabled()||this.busy())return;
  const seq=++this.generation,key=this.key(),id=this.billId(),s=this.scope(),total=this.totalMinor();
  this.receipt.set(null);this.busy.set(true);this.error.set('');
  try{const r=await firstValueFrom(this.http.get<Receipt>(environment.apiBaseUrl+'/tenants/current/billing/bills/'+encodeURIComponent(id)+'/receipt',{headers:{'X-Tenant-Id':s.tenantId,'X-Outlet-Id':s.outletId}}).pipe(timeout(15000)));
   if(seq!==this.generation||key!==this.key())return;
   if (!validReceipt(r,id,total) || r.bill.status !== this.billStatus() ||
       (this.paidMinor() !== null && r.paidMinor !== this.paidMinor())) {
     this.error.set('Receipt details do not match this bill. Refresh payments or the invoice before printing.');
     return;
   }
   this.width.set(r.paperWidth);this.receipt.set(r);
  }catch(e){if(seq===this.generation)this.error.set(apiFailureReason(e)+'Receipt could not be verified. Refresh before printing.');}
  finally{if(seq===this.generation)this.busy.set(false);}
 }
 print(){
  if(this.disabled()||this.busy()||!this.receipt())return;
  const r=this.receipt()!,doc=window.open('','_blank','width=480,height=720');
  if(!doc){this.error.set('Allow pop-ups to print the receipt.');return;}
  // Build text-only DOM; no interpolated HTML, scripts or external resources.
  doc.opener=null;doc.document.title='Receipt '+r.bill.billNumber;
  const style=doc.document.createElement('style');style.textContent='@page{margin:2mm}body{margin:0;width:'+(this.width()-4)+'mm;font:11px/1.4 monospace;color:#000;overflow-wrap:anywhere}p{margin:3px 0}h2{font-size:14px}';doc.document.head.appendChild(style);
  const line=(v:string,tag='p')=>{const e=doc.document.createElement(tag);e.textContent=v;doc.document.body.appendChild(e);};
  const fmt=(n:number)=>'INR '+(n/100).toFixed(2);
  line(r.sellerLegalName,'h2');line(r.sellerAddress);line('GSTIN: '+r.gstin);line((r.bill.sessionId?'Session invoice ':'Invoice ')+r.bill.billNumber);line(new Date(r.bill.issuedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST');
  for(const l of r.bill.lines){line(l.itemName+(l.variantName?' ('+l.variantName+')':''),'strong');line(l.quantity+' x '+fmt(l.unitMinor)+' | Line total '+fmt(l.totalMinor));for(const m of l.modifiers)line(m.groupName+': '+m.optionName+' '+fmt(m.unitMinor));for(const t of l.taxComponents)line(t.code+' '+t.rateBps/100+'%: '+fmt(t.amountMinor));}
  const t=r.bill.totals;for(const [name,value] of [['Subtotal',t.subtotalMinor],['Discount',t.discountMinor],['Service charge',t.serviceMinor],['Taxable',t.taxableMinor],['GST',t.taxMinor],['Round-off',t.roundingMinor],['Total',t.totalMinor],['Paid',r.paidMinor],['Balance',r.remainingMinor]] as [string,number][])line(name+': '+fmt(value));
  line('Status: '+this.statusLabel());if(r.showPayment)for(const p of r.payments){line(this.methods[p.method]+': '+fmt(p.amountMinor));if(p.cashTenderedMinor!==null){line('Cash received: '+fmt(p.cashTenderedMinor));line('Change: '+fmt(p.changeMinor));}}line(r.footer);
  doc.focus();doc.print();
 }
}
