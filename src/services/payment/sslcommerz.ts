export type InitPaymentInput = {
  tranId: string;
  amountPoisha: number;
  customerName: string;
  customerEmail: string;
  phone: string;
  address: string;
  productName: string;
  itemCount: number;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
};

export type ValidateResult = {
  valid: boolean;
  amountPoisha?: number;
  tranId?: string;
  raw: Record<string, unknown>;
};

type GatewayConfig = { storeId: string; storePassword: string; baseUrl: string };

function gatewayConfig(): GatewayConfig | null {
  const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim();
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD?.trim();
  if (!storeId || !storePassword || storeId.includes('replace-with')) return null;
  const baseUrl = (
    process.env.SSLCOMMERZ_BASE_URL || 'https://sandbox.sslcommerz.com'
  ).replace(/\/+$/, '');
  return { storeId, storePassword, baseUrl };
}

/**
 * Minimal SSLCommerz client over fetch (sandbox/live via SSLCOMMERZ_BASE_URL).
 * Deliberately no gateway SDK dependency: init + server-side validation only.
 */
export const sslcommerz = {
  isConfigured(): boolean {
    return gatewayConfig() != null;
  },

  async initPayment(input: InitPaymentInput): Promise<{ gatewayUrl: string }> {
    const config = gatewayConfig();
    if (!config) throw new Error('SSLCommerz is not configured');

    const params = new URLSearchParams({
      store_id: config.storeId,
      store_passwd: config.storePassword,
      total_amount: (input.amountPoisha / 100).toFixed(2),
      currency: 'BDT',
      tran_id: input.tranId,
      success_url: input.successUrl,
      fail_url: input.failUrl,
      cancel_url: input.cancelUrl,
      ipn_url: input.ipnUrl,
      emi_option: '0',
      cus_name: input.customerName,
      cus_email: input.customerEmail || 'customer@greenbasket.local',
      cus_add1: input.address,
      cus_city: 'Dhaka',
      cus_phone: input.phone,
      ship_name: input.customerName,
      ship_add1: input.address,
      ship_city: 'Dhaka',
      ship_postcode: '1207',
      ship_country: 'Bangladesh',
      shipping_method: 'Courier',
      product_name: input.productName.slice(0, 100),
      product_category: 'Grocery',
      product_profile: 'general',
      num_of_item: String(input.itemCount),
    });

    const response = await fetch(`${config.baseUrl}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const data = (await response.json()) as Record<string, unknown>;
    const gatewayUrl = typeof data.GatewayPageURL === 'string' ? data.GatewayPageURL : '';
    if (!response.ok || data.status !== 'SUCCESS' || !gatewayUrl) {
      const reason = typeof data.failedreason === 'string' ? data.failedreason : 'unknown error';
      throw new Error(`SSLCommerz init failed (${String(data.status ?? response.status)}): ${reason}`);
    }
    return { gatewayUrl };
  },

  async validate(valId: string): Promise<ValidateResult> {
    const config = gatewayConfig();
    if (!config) throw new Error('SSLCommerz is not configured');

    const query = new URLSearchParams({
      val_id: valId,
      store_id: config.storeId,
      store_passwd: config.storePassword,
      v: '1',
      format: 'json',
    });
    const response = await fetch(
      `${config.baseUrl}/validator/api/validationserverAPI.php?${query.toString()}`,
    );
    const raw = (await response.json()) as Record<string, unknown>;
    const status = typeof raw.status === 'string' ? raw.status : '';
    const valid = status === 'VALID' || status === 'VALIDATED';
    const amountTaka = typeof raw.amount === 'string' ? Number(raw.amount) : NaN;
    return {
      valid,
      amountPoisha: Number.isFinite(amountTaka) ? Math.round(amountTaka * 100) : undefined,
      tranId: typeof raw.tran_id === 'string' ? raw.tran_id : undefined,
      raw,
    };
  },
};
