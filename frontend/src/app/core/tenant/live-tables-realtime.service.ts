import { Injectable, inject, signal } from '@angular/core';
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';

@Injectable()
export class LiveTablesRealtimeService {
 private readonly auth=inject(AuthService);
 readonly state=signal<'offline'|'connecting'|'subscribed'|'reconnecting'>('offline');

 connect(tenant:string,outlet:string,user:string,changed:()=>void):()=>void {
   let active=true;
   const valid=()=>active&&this.auth.user()?.id===user;
   const connection=new HubConnectionBuilder()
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
   const subscribe=async()=>{
     await connection.invoke('Subscribe',tenant,outlet);
     if(valid()){this.state.set('subscribed');changed();}
   };
   connection.on('FloorChanged',()=>{if(valid())changed();});
   connection.onreconnecting(()=>{if(valid())this.state.set('reconnecting');});
   connection.onreconnected(async()=>{
     if(!valid())return;
     try{await subscribe();}catch{if(valid())this.state.set('offline');await connection.stop();}
   });
   connection.onclose(()=>{if(valid())this.state.set('offline');});
   this.state.set('connecting');
   void (async()=>{
     try{await connection.start();if(valid())await subscribe();else await connection.stop();}
     catch{if(valid())this.state.set('offline');await connection.stop().catch(()=>{});}
   })();
   return ()=>{
     active=false;
     connection.off('FloorChanged');
     this.state.set('offline');
     void connection.stop().catch(()=>{});
   };
 }
}
