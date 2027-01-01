import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';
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

type Refresh = () => void;
interface Listener {
  floor?: Refresh;
  orders?: Refresh;
  kitchen?: Refresh;
  billing?: Refresh;
  notifications?: Refresh;
}
type Topic = keyof Listener;

interface Subscription {
  key: string;
  listeners: Set<Listener>;
  stop: () => void;
}

/** One authenticated transport per tab. Pages own listeners, never the underlying socket. */
@Injectable({ providedIn: 'root' })
export class OutletRealtime {
  private readonly access = inject(RealtimeAccess);
  private readonly auth = inject(AuthService);
  private readonly buildHub = inject(LIVE_TABLES_HUB_BUILDER);
  private current?: Subscription;
  readonly state = signal<'offline' | 'connecting' | 'subscribed' | 'reconnecting'>('offline');
  readonly lastError = signal<string | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.current?.stop());
  }

  listen(tenant: string, outlet: string, user: string, listener: Listener): () => void {
    const key = JSON.stringify([tenant, outlet, user]);
    if (this.current?.key !== key) {
      this.current?.stop();
      const listeners = new Set<Listener>();
      this.current = { key, listeners, stop: this.open(tenant, outlet, user, listeners) };
    }
    const subscription = this.current;
    subscription.listeners.add(listener);
    return () => {
      if (!subscription.listeners.delete(listener)) return;
      if (!subscription.listeners.size && subscription === this.current) {
        this.current = undefined;
        subscription.stop();
      }
    };
  }

  private open(tenant: string, outlet: string, user: string, listeners: Set<Listener>): () => void {
    let active = true;
    let subscribed = false;
    let starting = false;
    let failures = 0;
    let serverOff = false;
    let generation = 0;
    let subscriptionTimeout: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let batch: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<Refresh>();
    const valid = () => active && this.auth.user()?.id === user;
    const connection = this.buildHub()
      .withUrl(environment.apiBaseUrl.replace(/\/api\/?$/, '') + '/hubs/live-tables', {
        accessTokenFactory: async () => {
          if (!valid()) throw new Error('Visit changed');
          const token = await this.auth.getAccessToken();
          if (!valid() || !token) throw new Error('Live updates unavailable');
          return token;
        }
      })
      .configureLogging(LogLevel.None)
      .withAutomaticReconnect()
      .build();

    const callbacks = (...topics: Topic[]) => {
      const result = new Set<Refresh>();
      for (const listener of listeners) {
        for (const topic of topics) {
          const fn = listener[topic];
          if (fn) result.add(fn);
        }
      }
      return result;
    };
    const pageReads = () => callbacks('floor', 'orders', 'kitchen', 'billing');
    const kitchenChanged = () => this.access.kitchenEvents.update(n => n + 1);
    const billingChanged = () => this.access.billingEvents.set({ tenant, outlet, user });
    const cancelBatch = () => {
      clearTimeout(batch);
      batch = undefined;
      pending.clear();
    };
    const enqueue = (reads: Set<Refresh>) => {
      if (!valid() || !subscribed) return;
      for (const read of reads) pending.add(read);
      if (batch !== undefined || !pending.size) return;
      batch = setTimeout(() => {
        batch = undefined;
        const current = callbacks('orders', 'kitchen', 'billing', 'notifications');
        const queued = [...pending];
        pending.clear();
        for (const read of queued) {
          if (!valid() || !subscribed) break;
          if (current.has(read) || read === kitchenChanged || read === billingChanged) read();
        }
      }, ORDER_COALESCE_MS);
    };
    const reconcile = () => {
      if (!valid() || document.hidden) return;
      kitchenChanged();
      for (const read of pageReads()) read();
    };
    const resume = () => {
      if (!valid() || document.hidden) return;
      cancelBatch();
      billingChanged();
      reconcile();
      for (const read of callbacks('notifications')) read();
      this.access.revision.update(n => n + 1);
    };
    const disconnected = () => {
      if (!active) return;
      clearTimeout(subscriptionTimeout);
      generation++;
      const wasLive = subscribed;
      subscribed = false;
      this.access.online.set(false);
      cancelBatch();
      if (wasLive && valid() && !document.hidden) {
        for (const read of pageReads()) read();
      }
      if (valid() && poll === undefined) poll = setInterval(reconcile, 30_000);
    };
    const subscribe = async () => {
      const attempt = ++generation;
      clearTimeout(subscriptionTimeout);
      // A healthy transport can still have a stalled authorization call.
      subscriptionTimeout = setTimeout(() => {
        if (valid() && attempt === generation) void failed(new Error('Live sync timed out. Retrying...'));
      }, 20_000);
      let enabled: boolean;
      try {
        enabled = await connection.invoke<boolean>('Subscribe', tenant, outlet);
      } catch (error) {
        // A closed transport may reject its invocation after the replacement has joined.
        if (valid() && attempt === generation) await failed(error);
        return;
      } finally {
        if (attempt === generation) clearTimeout(subscriptionTimeout);
      }
      if (!valid() || attempt !== generation) return;
      serverOff = enabled !== true;
      if (serverOff) return failed(new Error('Live updates are switched off on the server. Pages refresh every 30 seconds instead.'));
      clearInterval(poll);
      poll = undefined;
      subscribed = true;
      this.access.online.set(true);
      if (failures || this.state() === 'reconnecting') {
        this.access.revision.update(n => n + 1);
        billingChanged();
      }
      failures = 0;
      this.lastError.set(null);
      this.state.set('subscribed');
      // Close the gap between the first REST snapshot and joining the authorized outlet.
      kitchenChanged();
      const immediate = callbacks('floor', 'notifications');
      const later = callbacks('orders', 'kitchen', 'billing');
      for (const read of immediate) {
        later.delete(read);
        read();
      }
      enqueue(later);
    };
    const schedule = () => {
      if (!valid() || retry !== undefined) return;
      disconnected();
      this.state.set('offline');
      retry = setTimeout(() => {
        retry = undefined;
        void start();
      }, serverOff ? SERVER_OFF_RETRY_MS : retryDelay(failures++));
    };
    const failed = async (error: unknown) => {
      if (!valid()) return;
      disconnected();
      this.lastError.set(error instanceof Error ? error.message : 'Live sync subscription failed.');
      await connection.stop().catch(() => undefined);
      schedule();
    };
    const start = async () => {
      if (!valid() || starting) return;
      starting = true;
      serverOff = false;
      this.state.set('connecting');
      try {
        await connection.start();
      } catch (error) {
        await failed(error);
        return;
      } finally {
        starting = false;
      }
      if (valid()) await subscribe();
      else await connection.stop().catch(() => undefined);
    };

    const networkRestored = () => {
      if (!valid() || document.hidden) return;
      // SignalR owns automatic reconnect. Only expedite our own backoff timer.
      if (retry !== undefined && !serverOff && !starting) {
        clearTimeout(retry);
        retry = undefined;
        void start();
      }
      resume();
    };
    const restoredPage = (event: PageTransitionEvent) => {
      if (event.persisted) networkRestored();
    };

    connection.on('AccessChanged', () => {
      if (valid()) this.access.revision.update(n => n + 1);
    });
    connection.on('FloorChanged', () => {
      if (valid() && subscribed) for (const read of callbacks('floor')) read();
    });
    connection.on('OrdersChanged', () => enqueue(callbacks('orders')));
    connection.on('KitchenChanged', () => enqueue(callbacks('kitchen').add(kitchenChanged)));
    connection.on('BillingChanged', () => enqueue(callbacks('billing').add(billingChanged)));
    connection.on('NotificationsChanged', () => enqueue(callbacks('notifications')));
    connection.onreconnecting(() => {
      disconnected();
      if (valid()) {
        this.lastError.set('Live sync interrupted. Reconnecting...');
        this.state.set('reconnecting');
      }
    });
    connection.onreconnected(async () => {
      if (!valid()) return;
      await subscribe();
    });
    connection.onclose(error => {
      if (!valid()) return;
      if (error) this.lastError.set(error.message);
      schedule();
    });
    window.addEventListener('online', networkRestored);
    window.addEventListener('pageshow', restoredPage);
    document.addEventListener('visibilitychange', resume);
    void start();
    return () => {
      active = false;
      listeners.clear();
      cancelBatch();
      clearInterval(poll);
      clearTimeout(retry);
      clearTimeout(subscriptionTimeout);
      window.removeEventListener('online', networkRestored);
      window.removeEventListener('pageshow', restoredPage);
      document.removeEventListener('visibilitychange', resume);
      for (const event of ['AccessChanged', 'FloorChanged', 'OrdersChanged', 'KitchenChanged', 'BillingChanged', 'NotificationsChanged']) {
        connection.off?.(event);
      }
      this.access.online.set(false);
      this.access.billingEvents.set(null);
      this.state.set('offline');
      this.lastError.set(null);
      void connection.stop().catch(() => undefined);
    };
  }
}

@Injectable()
export class LiveTablesRealtimeService {
  private readonly hub = inject(OutletRealtime);
  private stopCurrent?: () => void;
  readonly state = this.hub.state;
  readonly lastError = this.hub.lastError;

  connect(tenant: string, outlet: string, user: string, floor: Refresh, orders?: Refresh, kitchen?: Refresh, billing?: Refresh) {
    this.stopCurrent?.();
    this.stopCurrent = this.hub.listen(tenant, outlet, user, { floor, orders, kitchen, billing });
    return this.stopCurrent;
  }
}

/** How often to re-check live updates after the server said they are switched off. */
export const SERVER_OFF_RETRY_MS=5*60_000;
export function retryDelay(attempt:number):number { return Math.min(30000,2000*2**Math.min(attempt,4)); }


export const ORDER_COALESCE_MS=250;
