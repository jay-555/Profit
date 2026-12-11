import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';

export const LIVE_TABLES_HUB_BUILDER = new InjectionToken<() => HubConnectionBuilder>('Live tables hub builder', {
 providedIn: 'root', factory: () => () => new HubConnectionBuilder()
});

@Injectable()
export class LiveTablesRealtimeService {
 private readonly auth=inject(AuthService);
 private readonly buildHub=inject(LIVE_TABLES_HUB_BUILDER);
 private stopCurrent?:()=>void;
 readonly state=signal<'offline'|'connecting'|'subscribed'|'reconnecting'>('offline');
 readonly lastError=signal<string|null>(null);

 connect(tenant:string,outlet:string,user:string,changed:()=>void,ordersChanged?:()=>void,kitchenChanged?:()=>void):()=>void {
   this.stopCurrent?.();
   let active=true;
   let retry:ReturnType<typeof setTimeout>|undefined;
   let failures=0;
   let starting=false;
   let subscribed=false;
   let kitchenTimer:ReturnType<typeof setTimeout>|undefined;
   let orderTimer:ReturnType<typeof setTimeout>|undefined;
   const valid=()=>active&&this.auth.user()?.id===user;
   const connection=this.buildHub()
     .withUrl(environment.apiBaseUrl.replace(/\/api\/?$/,'')+'/hubs/live-tables',{
       accessTokenFactory:async()=>{
         if(!valid())throw new Error('Session changed');
         const token=await this.auth.getAccessToken();
         if(!valid()||!token)throw new Error('Session unavailable');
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
   // Invalidate cached state as soon as transport is lost, not only after reconnect.
   const invalidate=()=>{if(valid()){changed();ordersChanged?.();kitchenChanged?.();}};
   const subscribe=async()=>{
     subscribed=false;clearOrders();clearKitchen();
     await connection.invoke('Subscribe',tenant,outlet);
     if(valid()){subscribed=true;failures=0;this.lastError.set(null);this.state.set('subscribed');changed();queueOrders();queueKitchen();}
   };
   connection.on('FloorChanged',()=>{if(valid()&&subscribed)changed();});
   connection.on('OrdersChanged',queueOrders);
   connection.on('KitchenChanged',queueKitchen);
   connection.onreconnecting(()=>{subscribed=false;clearOrders();clearKitchen();if(valid()){this.lastError.set('Live sync interrupted. Reconnecting...');this.state.set('reconnecting');invalidate();}});
   connection.onreconnected(async()=>{
     if(!valid())return;
     try{await subscribe();}catch(err){if(valid()){this.lastError.set(err instanceof Error?err.message:'Live sync subscription failed.');this.state.set('offline');}await connection.stop().catch(()=>{});schedule();}
   });
   const schedule=()=>{
     if(!valid()||retry!==undefined)return;
     this.state.set('offline');
     retry=setTimeout(()=>{retry=undefined;void start();},retryDelay(failures++));
   };
   const start=async()=>{
     if(!valid()||starting)return;
     starting=true;
     this.state.set('connecting');
     try{await connection.start();if(valid())await subscribe();else await connection.stop();}
     catch(err){if(valid()){this.lastError.set(err instanceof Error?err.message:'Unable to connect to live updates.');this.state.set('offline');}await connection.stop().catch(()=>{});schedule();}
     finally{starting=false;}
   };
   connection.onclose((err)=>{subscribed=false;clearOrders();clearKitchen();if(valid()){if(err)this.lastError.set(err.message);this.state.set('offline');invalidate();schedule();}});
   void start();
   const stop=()=>{
     if(!active)return;
     active=false;subscribed=false;clearOrders();clearKitchen();
     if(retry!==undefined)clearTimeout(retry);
     connection.off('FloorChanged');
     connection.off('OrdersChanged');
     connection.off('KitchenChanged');
     this.state.set('offline');
     void connection.stop().catch(()=>{});
   };
   this.stopCurrent=stop;
   return stop;
 }
}

export function retryDelay(attempt:number):number { return Math.min(30000,2000*2**Math.min(attempt,4)); }


export const ORDER_COALESCE_MS=250;
