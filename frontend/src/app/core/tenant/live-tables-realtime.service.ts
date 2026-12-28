import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';

export const LIVE_TABLES_HUB_BUILDER = new InjectionToken<() => HubConnectionBuilder>('Live tables hub builder', {
 providedIn: 'root', factory: () => () => new HubConnectionBuilder()
});

@Injectable({providedIn:'root'})
export class RealtimeAccess {
 readonly online=signal(false);
 readonly revision=signal(0);
 /** Bumps on every kitchen change notification, resubscribe or offline poll, so app-wide watchers can react without opening a second hub connection. */
 readonly kitchenEvents=signal(0);
 readonly billingEvents=signal<{tenant:string;outlet:string;user:string}|null>(null);
}

@Injectable()
export class LiveTablesRealtimeService {
 private readonly access=inject(RealtimeAccess);
 private readonly auth=inject(AuthService);
 private readonly buildHub=inject(LIVE_TABLES_HUB_BUILDER);
 private stopCurrent?:()=>void;
 readonly state=signal<'offline'|'connecting'|'subscribed'|'reconnecting'>('offline');
 readonly lastError=signal<string|null>(null);

 connect(tenant:string,outlet:string,user:string,changed:()=>void,ordersChanged?:()=>void,kitchenChanged?:()=>void,billingChanged?:()=>void):()=>void {
   this.stopCurrent?.();
   let active=true;
   let retry:ReturnType<typeof setTimeout>|undefined;
   let failures=0;
   let starting=false;
   let subscribed=false;
   // Pages only need a catch-up reload after live updates actually dropped, not after a failed first connect.
   let everSubscribed=false;
   // The server answered that live updates are switched off; retrying fast cannot change that.
   let serverOff=false;
   let kitchenTimer:ReturnType<typeof setTimeout>|undefined;
   let orderTimer:ReturnType<typeof setTimeout>|undefined;
   const valid=()=>active&&this.auth.user()?.id===user;
   const connection=this.buildHub()
     .withUrl(environment.apiBaseUrl.replace(/\/api\/?$/,'')+'/hubs/live-tables',{
       accessTokenFactory:async()=>{
         if(!valid())throw new Error('Visit changed');
         const token=await this.auth.getAccessToken();
         if(!valid()||!token)throw new Error('Live updates unavailable');
         return token;
       }
     })
     .configureLogging(LogLevel.None)
     .withAutomaticReconnect()
     .build();
   const clearOrders=()=>{if(orderTimer!==undefined){clearTimeout(orderTimer);orderTimer=undefined;}};
   const queueOrders=()=>{
     if(!valid()||!subscribed||!ordersChanged||orderTimer!==undefined)return;
     orderTimer=setTimeout(()=>{orderTimer=undefined;if(valid()&&subscribed)ordersChanged();},ORDER_COALESCE_MS);
   };
   const clearKitchen=()=>{if(kitchenTimer!==undefined){clearTimeout(kitchenTimer);kitchenTimer=undefined;}};
   const queueKitchen=()=>{if(!valid()||!subscribed||!kitchenChanged||kitchenTimer!==undefined)return;
     kitchenTimer=setTimeout(()=>{kitchenTimer=undefined;if(valid()&&subscribed)kitchenChanged();},ORDER_COALESCE_MS);};
   let billingTimer:ReturnType<typeof setTimeout>|undefined;
   const queueBilling=()=>{
     if(!valid() || !subscribed || !billingChanged || billingTimer!==undefined)return;
     billingTimer=setTimeout(()=>{
       billingTimer=undefined;
       if(valid() && subscribed)billingChanged();
     },ORDER_COALESCE_MS);
   };
   const clearBilling=()=>{if(billingTimer!==undefined){clearTimeout(billingTimer);billingTimer=undefined;}};
   let poll:ReturnType<typeof setInterval>|undefined;
   const invalidate=()=>{if(valid()){changed();ordersChanged?.();kitchenChanged?.();billingChanged?.();}};
   const disconnected=()=>{
     this.access.online.set(false);
     subscribed=false;
     clearOrders();clearKitchen();clearBilling();
     if(everSubscribed){everSubscribed=false;invalidate();}
     if(valid() && poll===undefined)poll=setInterval(()=>{
       if(!valid() || subscribed)return;
       this.access.kitchenEvents.update(n=>n+1);
       for(const refresh of new Set([changed,ordersChanged,kitchenChanged,billingChanged]))refresh?.();
     },30000);
   };
   const stopPolling=()=>{clearInterval(poll);poll=undefined;};
   const subscribe=async()=>{
     subscribed=false;clearOrders();clearKitchen();
     const enabled=await connection.invoke<boolean>('Subscribe',tenant,outlet);
     if(enabled!==true){serverOff=true;throw new Error('Live updates are switched off on the server. Pages refresh every 30 seconds instead.');}
     serverOff=false;
     if(valid()){
       stopPolling();
       this.access.online.set(true);
       if(failures || this.state()==='reconnecting')this.access.revision.update(n=>n+1);
     }
     if(valid()){subscribed=true;everSubscribed=true;failures=0;this.lastError.set(null);this.state.set('subscribed');this.access.kitchenEvents.update(n=>n+1);changed();queueOrders();queueKitchen();queueBilling();}
   };
   connection.on('AccessChanged',()=>{
     if(valid() && subscribed)this.access.revision.update(n=>n+1);
   });
   connection.on('FloorChanged',()=>{if(valid()&&subscribed)changed();});
   connection.on('OrdersChanged',queueOrders);
   connection.on('KitchenChanged',()=>{if(valid()&&subscribed)this.access.kitchenEvents.update(n=>n+1);queueKitchen();});
   connection.on('BillingChanged',()=>{
     if(valid() && subscribed)this.access.billingEvents.set({tenant,outlet,user});
     queueBilling();
   });
   connection.onreconnecting(()=>{disconnected();if(valid()){this.lastError.set('Live sync interrupted. Reconnecting...');this.state.set('reconnecting');}});
   connection.onreconnected(async()=>{
     if(!valid())return;
     try{await subscribe();}catch(err){if(valid()){this.lastError.set(err instanceof Error?err.message:'Live sync subscription failed.');this.state.set('offline');}await connection.stop().catch(()=>{});schedule();}
   });
   const schedule=()=>{
     if(!valid()||retry!==undefined)return;
     // An initial negotiation failure need not trigger SignalR's onclose callback.
     disconnected();
     this.state.set('offline');
     retry=setTimeout(()=>{retry=undefined;void start();},serverOff?SERVER_OFF_RETRY_MS:retryDelay(failures++));
   };
   const start=async()=>{
     if(!valid()||starting)return;
     starting=true;
     this.state.set('connecting');
     try{await connection.start();if(valid())await subscribe();else await connection.stop();}
     catch(err){if(valid()){this.lastError.set(err instanceof Error?err.message:'Unable to connect to live updates.');this.state.set('offline');}await connection.stop().catch(()=>{});schedule();}
     finally{starting=false;}
   };
   connection.onclose((err)=>{disconnected();if(valid()){if(err)this.lastError.set(err.message);this.state.set('offline');schedule();}});
   void start();
   const stop=()=>{
     if(!active)return;
     active=false;disconnected();stopPolling();
     if(retry!==undefined)clearTimeout(retry);
     connection.off('AccessChanged');
     connection.off('FloorChanged');
     connection.off('OrdersChanged');
     connection.off('KitchenChanged');
     connection.off('BillingChanged');
     this.state.set('offline');
     void connection.stop().catch(()=>{});
   };
   this.stopCurrent=stop;
   return stop;
 }
}

/** How often to re-check live updates after the server said they are switched off. */
export const SERVER_OFF_RETRY_MS=5*60_000;
export function retryDelay(attempt:number):number { return Math.min(30000,2000*2**Math.min(attempt,4)); }


export const ORDER_COALESCE_MS=250;
