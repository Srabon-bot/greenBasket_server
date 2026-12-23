import { sslcommerz } from './sslcommerz.js';
import { stripe } from './stripe.js';

export type OnlineProvider = 'sslcommerz' | 'stripe';

/** PAYMENT_PROVIDER wins when it is usable; otherwise whichever gateway has keys. */
export function onlineProvider(): OnlineProvider {
  const preferred = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  if (preferred === 'stripe' && stripe.isConfigured()) return 'stripe';
  if (preferred === 'sslcommerz' && sslcommerz.isConfigured()) return 'sslcommerz';
  if (sslcommerz.isConfigured()) return 'sslcommerz';
  if (stripe.isConfigured()) return 'stripe';
  return preferred === 'stripe' ? 'stripe' : 'sslcommerz';
}
