import { createHmac, timingSafeEqual } from 'node:crypto';

type StripeConfig = { secretKey: string; currency: string; webhookSecret: string | null };

function stripeConfig(): StripeConfig | null {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey || secretKey.includes('replace-with')) return null;
  return {
    secretKey,
    currency: (process.env.STRIPE_CURRENCY || 'BDT').trim().toUpperCase(),
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() || null,
  };
}

export type StripeCheckoutInput = {
  tranId: string;
  orderId: string;
  amountPoisha: number;
  productName: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
};

/**
 * Minimal Stripe client over fetch (no SDK dependency, same style as the
 * SSLCommerz adapter): hosted Checkout Session creation plus webhook
 * signature verification with node:crypto.
 */
export const stripe = {
  isConfigured(): boolean {
    return stripeConfig() != null;
  },

  isWebhookConfigured(): boolean {
    return stripeConfig()?.webhookSecret != null;
  },

  async createCheckoutSession(input: StripeCheckoutInput): Promise<{ gatewayUrl: string; sessionId: string }> {
    const config = stripeConfig();
    if (!config) throw new Error('Stripe is not configured');

    const params = new URLSearchParams();
    params.set('mode', 'payment');
    params.set('success_url', input.successUrl);
    params.set('cancel_url', input.cancelUrl);
    params.set('client_reference_id', input.tranId);
    params.set('metadata[tranId]', input.tranId);
    params.set('metadata[orderId]', input.orderId);
    if (input.customerEmail) params.set('customer_email', input.customerEmail);
    params.set('line_items[0][quantity]', '1');
    params.set('line_items[0][price_data][currency]', config.currency);
    // Poisha is BDT's minor unit, so the stored integer amount is passed as-is.
    params.set('line_items[0][price_data][unit_amount]', String(input.amountPoisha));
    params.set('line_items[0][price_data][product_data][name]', input.productName.slice(0, 120));

    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    const data = (await response.json()) as Record<string, unknown>;
    const gatewayUrl = typeof data.url === 'string' ? data.url : '';
    const sessionId = typeof data.id === 'string' ? data.id : '';
    if (!response.ok || !gatewayUrl || !sessionId) {
      const message =
        data.error && typeof data.error === 'object'
          ? String((data.error as Record<string, unknown>).message ?? 'unknown error')
          : 'unknown error';
      throw new Error(`Stripe checkout failed (${response.status}): ${message}`);
    }
    return { gatewayUrl, sessionId };
  },

  /**
   * Verify the Stripe-Signature header over the raw body and return the
   * parsed event, or null when the signature is missing/invalid/too old.
   */
  verifyWebhook(rawBody: Buffer | string, signatureHeader: string | undefined): Record<string, unknown> | null {
    const config = stripeConfig();
    if (!config?.webhookSecret || !signatureHeader) return null;

    let timestamp = '';
    const signatures: string[] = [];
    for (const part of signatureHeader.split(',')) {
      const [key, value] = part.trim().split('=', 2) as [string, string];
      if (key === 't') timestamp = value;
      if (key === 'v1' && value) signatures.push(value);
    }
    if (!timestamp || signatures.length === 0) return null;

    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!Number.isFinite(age) || age > 300) return null; // replay window

    const payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
    const expected = createHmac('sha256', config.webhookSecret)
      .update(`${timestamp}.`)
      .update(payload)
      .digest();
    const matches = signatures.some((signature) => {
      const candidate = Buffer.from(signature, 'hex');
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    });
    if (!matches) return null;

    try {
      return JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
    } catch {
      return null;
    }
  },
};
