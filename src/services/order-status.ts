export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'ready_for_delivery'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type PaymentStatus = 'unpaid' | 'pending' | 'paid' | 'failed' | 'refunded';

export const ORDER_STATUSES: OrderStatus[] = [
  'pending',
  'confirmed',
  'ready_for_delivery',
  'out_for_delivery',
  'delivered',
  'cancelled',
];

/** The only legal forward moves. Anything else is a 409, never a silent set. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['ready_for_delivery', 'cancelled'],
  ready_for_delivery: ['out_for_delivery'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ORDER_TRANSITIONS[from as OrderStatus];
  return Boolean(allowed && allowed.includes(to as OrderStatus));
}

/** "Pending Orders" on dashboards = awaiting confirmation or preparation. */
export const PENDING_ORDER_STATUSES: OrderStatus[] = ['pending', 'confirmed'];

export const PAYMENT_METHODS = ['cod', 'sslcommerz', 'stripe'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
