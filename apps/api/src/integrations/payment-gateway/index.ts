import crypto from 'crypto';
import { PaymentMethod } from '@prisma/client';
import { env } from '../../config/env';

export interface CreateGatewayPaymentInput {
  invoiceId: string;
  invoiceNo: string;
  amount: number;
  customerName: string;
  customerPhone: string;
  channel: 'QRIS' | 'BRIVA' | 'BCAVA' | 'MANDIRIVA' | 'OVO' | 'DANA';
  returnUrl: string;
}

export interface GatewayPaymentResult {
  provider: string;
  reference: string;
  channel: string;
  paymentMethod: PaymentMethod;
  checkoutUrl: string;
  payCode?: string;
  qrString?: string;
  amount: number;
  expiredAt: string;
}

export interface VerifiedWebhookPayload {
  gatewayRef: string;
  invoiceNo: string;
  amount: number;
  status: 'PAID' | 'EXPIRED' | 'FAILED';
  paymentMethod: PaymentMethod;
  raw: Record<string, unknown>;
}

export function mapChannelToMethod(channel: string): PaymentMethod {
  const upper = channel.toUpperCase();
  if (upper.includes('QRIS')) return 'PG_QRIS';
  if (upper.includes('OVO') || upper.includes('DANA') || upper.includes('SHOPEE') || upper.includes('GOPAY')) {
    return 'PG_EWALLET';
  }
  return 'PG_VA';
}

export async function createPaymentGatewayTransaction(
  input: CreateGatewayPaymentInput,
): Promise<GatewayPaymentResult> {
  const provider = env.PAYMENT_GATEWAY_PROVIDER;
  const expiredAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  if (provider === 'tripay' && env.TRIPAY_API_KEY && env.TRIPAY_PRIVATE_KEY && env.TRIPAY_MERCHANT_CODE) {
    const baseUrl =
      env.TRIPAY_SANDBOX === 'true'
        ? 'https://tripay.co.id/api-sandbox'
        : 'https://tripay.co.id/api';
    const signature = crypto
      .createHmac('sha256', env.TRIPAY_PRIVATE_KEY)
      .update(`${env.TRIPAY_MERCHANT_CODE}${input.invoiceNo}${input.amount}`)
      .digest('hex');

    const res = await fetch(`${baseUrl}/transaction/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.TRIPAY_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        method: input.channel,
        merchant_ref: input.invoiceNo,
        amount: input.amount,
        customer_name: input.customerName,
        customer_email: `${input.invoiceNo.toLowerCase()}@customer.local`,
        customer_phone: input.customerPhone,
        order_items: [
          {
            name: `Tagihan Internet ${input.invoiceNo}`,
            price: input.amount,
            quantity: 1,
          },
        ],
        return_url: input.returnUrl,
        expired_time: Math.floor(Date.now() / 1000) + 86400,
        signature,
      }),
    });

    const json = (await res.json()) as {
      success: boolean;
      message?: string;
      data?: {
        reference: string;
        checkout_url: string;
        pay_code?: string;
        qr_string?: string;
      };
    };

    if (!res.ok || !json.success || !json.data) {
      throw new Error(`Tripay error: ${json.message || res.statusText}`);
    }

    return {
      provider: 'tripay',
      reference: json.data.reference,
      channel: input.channel,
      paymentMethod: mapChannelToMethod(input.channel),
      checkoutUrl: json.data.checkout_url,
      payCode: json.data.pay_code,
      qrString: json.data.qr_string,
      amount: input.amount,
      expiredAt,
    };
  }

  if (provider === 'midtrans' && env.MIDTRANS_SERVER_KEY) {
    const baseUrl =
      env.MIDTRANS_SANDBOX === 'true'
        ? 'https://app.sandbox.midtrans.com/snap/v1/transactions'
        : 'https://app.midtrans.com/snap/v1/transactions';
    const auth = Buffer.from(`${env.MIDTRANS_SERVER_KEY}:`).toString('base64');

    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transaction_details: {
          order_id: input.invoiceNo,
          gross_amount: input.amount,
        },
        customer_details: {
          first_name: input.customerName,
          phone: input.customerPhone,
        },
      }),
    });

    const json = (await res.json()) as { token?: string; redirect_url?: string; error_messages?: string[] };
    if (!res.ok || !json.redirect_url) {
      throw new Error(`Midtrans error: ${json.error_messages?.join(', ') || res.statusText}`);
    }

    return {
      provider: 'midtrans',
      reference: `MID-${input.invoiceNo}-${Date.now()}`,
      channel: input.channel,
      paymentMethod: mapChannelToMethod(input.channel),
      checkoutUrl: json.redirect_url,
      amount: input.amount,
      expiredAt,
    };
  }

  if (provider === 'xendit' && env.XENDIT_SECRET_KEY) {
    const auth = Buffer.from(`${env.XENDIT_SECRET_KEY}:`).toString('base64');
    const res = await fetch('https://api.xendit.co/v2/invoices', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        external_id: input.invoiceNo,
        amount: input.amount,
        description: `Tagihan Internet ${input.invoiceNo} - ${input.customerName}`,
        success_redirect_url: input.returnUrl,
      }),
    });

    const json = (await res.json()) as { id?: string; invoice_url?: string; message?: string };
    if (!res.ok || !json.invoice_url) {
      throw new Error(`Xendit error: ${json.message || res.statusText}`);
    }

    return {
      provider: 'xendit',
      reference: json.id || `XND-${input.invoiceNo}`,
      channel: input.channel,
      paymentMethod: mapChannelToMethod(input.channel),
      checkoutUrl: json.invoice_url,
      amount: input.amount,
      expiredAt,
    };
  }

  // Default: Simulator lokal untuk pengujian end-to-end tanpa akun PG berbayar
  const randomDigits = Math.floor(10000000 + Math.random() * 89999999);
  const reference = `SIM-${input.channel}-${Date.now()}`;
  const payCode =
    input.channel === 'QRIS'
      ? undefined
      : `${input.channel === 'BRIVA' ? '88810' : input.channel === 'BCAVA' ? '39010' : '89020'}${randomDigits}`;

  return {
    provider: 'simulator',
    reference,
    channel: input.channel,
    paymentMethod: mapChannelToMethod(input.channel),
    checkoutUrl: input.returnUrl,
    payCode,
    qrString:
      input.channel === 'QRIS'
        ? `00020101021226580014ID.CO.QRIS.WWW0215ID${randomDigits}5204481453033605406${input.amount}5802ID5918${env.ISP_NAME.slice(0, 18).toUpperCase()}6304SIMU`
        : undefined,
    amount: input.amount,
    expiredAt,
  };
}

export function verifyWebhookRequest(
  provider: string,
  headers: Record<string, string | string[] | undefined>,
  rawBody: string,
  parsedBody: Record<string, unknown>,
): VerifiedWebhookPayload {
  const normalized = provider.toLowerCase();

  if (normalized === 'tripay') {
    const signature = String(headers['x-callback-signature'] || '');
    if (env.TRIPAY_PRIVATE_KEY) {
      const expected = crypto
        .createHmac('sha256', env.TRIPAY_PRIVATE_KEY)
        .update(rawBody)
        .digest('hex');
      if (signature !== expected) {
        throw new Error('Signature webhook Tripay tidak valid');
      }
    }
    const statusRaw = String(parsedBody.status || '').toUpperCase();
    return {
      gatewayRef: String(parsedBody.reference || `TRP-${Date.now()}`),
      invoiceNo: String(parsedBody.merchant_ref || ''),
      amount: Number(parsedBody.total_amount ?? parsedBody.amount_received ?? 0),
      status: statusRaw === 'PAID' ? 'PAID' : statusRaw === 'EXPIRED' ? 'EXPIRED' : 'FAILED',
      paymentMethod: mapChannelToMethod(String(parsedBody.payment_method || 'VA')),
      raw: parsedBody,
    };
  }

  if (normalized === 'midtrans') {
    const orderId = String(parsedBody.order_id || '');
    const statusCode = String(parsedBody.status_code || '');
    const grossAmount = String(parsedBody.gross_amount || '');
    const signatureKey = String(parsedBody.signature_key || '');

    if (env.MIDTRANS_SERVER_KEY) {
      const expected = crypto
        .createHash('sha512')
        .update(`${orderId}${statusCode}${grossAmount}${env.MIDTRANS_SERVER_KEY}`)
        .digest('hex');
      if (signatureKey !== expected) {
        throw new Error('Signature webhook Midtrans tidak valid');
      }
    }
    const txStatus = String(parsedBody.transaction_status || '').toLowerCase();
    return {
      gatewayRef: String(parsedBody.transaction_id || `MID-${Date.now()}`),
      invoiceNo: orderId,
      amount: Number(grossAmount),
      status: txStatus === 'settlement' || txStatus === 'capture' ? 'PAID' : txStatus === 'expire' ? 'EXPIRED' : 'FAILED',
      paymentMethod: mapChannelToMethod(String(parsedBody.payment_type || 'QRIS')),
      raw: parsedBody,
    };
  }

  if (normalized === 'xendit') {
    const callbackToken = String(headers['x-callback-token'] || '');
    if (env.XENDIT_CALLBACK_TOKEN && callbackToken !== env.XENDIT_CALLBACK_TOKEN) {
      throw new Error('Callback token Xendit tidak valid');
    }
    const statusRaw = String(parsedBody.status || '').toUpperCase();
    return {
      gatewayRef: String(parsedBody.id || `XND-${Date.now()}`),
      invoiceNo: String(parsedBody.external_id || ''),
      amount: Number(parsedBody.paid_amount ?? parsedBody.amount ?? 0),
      status: statusRaw === 'PAID' || statusRaw === 'SETTLED' ? 'PAID' : statusRaw === 'EXPIRED' ? 'EXPIRED' : 'FAILED',
      paymentMethod: mapChannelToMethod(String(parsedBody.payment_channel || 'VA')),
      raw: parsedBody,
    };
  }

  // Simulator webhook
  return {
    gatewayRef: String(parsedBody.reference || `SIM-${Date.now()}`),
    invoiceNo: String(parsedBody.invoiceNo || parsedBody.merchant_ref || ''),
    amount: Number(parsedBody.amount || 0),
    status: String(parsedBody.status || 'PAID').toUpperCase() === 'PAID' ? 'PAID' : 'FAILED',
    paymentMethod: mapChannelToMethod(String(parsedBody.channel || 'QRIS')),
    raw: parsedBody,
  };
}
