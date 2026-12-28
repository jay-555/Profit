import { deviceOrderOwner } from '../../core/auth/till.service';
import { SendQueue } from './send-queue';
import { CartStorage, cartKey, loadCart } from './ticket-cart';

/** Lines and sends for this order that are still only on this device, so a bill would leave them out. */
export function pendingOnDevice(storage: CartStorage, queue: SendQueue, scope: { tenantId: string; outletId: string; userId: string }, session: string): number {
  queue.attach(scope);
  return loadCart(storage, cartKey(scope.tenantId, scope.outletId, deviceOrderOwner(scope.userId), session)).lines.length
    + queue.entries().filter(e => e.session === session).length;
}
