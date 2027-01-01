export interface RunningLine {
  orderItemId: string;
  orderId: string;
  name: string;
  quantity: number;
  total: number;
  sent: boolean;
}

/** Items already sent stay off the next ticket. A repeated item id would charge the line twice. */
export function nextKitchenItems(lines: readonly RunningLine[]): RunningLine[] | null {
  if (lines.some(line => !line.orderItemId || !line.orderId || !Number.isInteger(line.quantity) || line.quantity < 1 || !Number.isFinite(line.total) || line.total < 0))
    return null;
  const ids = lines.map(line => line.orderItemId);
  if (new Set(ids).size !== ids.length) return null;
  return lines.filter(line => !line.sent);
}

export function runningTotal(lines: readonly RunningLine[]): number | null {
  const unsent = nextKitchenItems(lines);
  if (!unsent) return null;
  return Math.round(lines.reduce((sum, line) => sum + line.total, 0) * 100) / 100;
}
