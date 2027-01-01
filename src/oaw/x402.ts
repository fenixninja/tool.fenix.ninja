import type { ExecutionTier } from './tiers';

export type X402Mode = 'off' | 'tier-b' | 'all-remote';

export const DEFAULT_X402_ASSET = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const DEFAULT_X402_NETWORK = 'eip155:8453';
export const DEFAULT_X402_AMOUNT = '1000';
export const DEFAULT_X402_FACILITATOR_URL = 'https://x402.org/facilitator';
const FACILITATOR_TIMEOUT_MS = 5000;

export type X402PaymentRequirements = {
  scheme: 'exact';
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: 60;
};

export type X402PaymentRequiredPayload = {
  x402Version: 2;
  resource: {
    url: string;
    description: string;
    mimeType: string;
  };
  accepts: [X402PaymentRequirements];
  error?: string;
};

export type X402SettlementResult = {
  settled: boolean;
  headerName: 'PAYMENT-RESPONSE';
  headerValue?: string;
  receipt?: unknown;
  error?: string;
};

export type VerifyX402Options = {
  publicUrl: string;
  tier?: ExecutionTier;
  description?: string;
  mimeType?: string;
  mode?: X402Mode;
  env?: Record<string, string | undefined>;
  facilitatorUrl?: string;
  fetchImpl?: typeof fetch;
};

export type VerifyX402Result =
  | {
      ok: true;
      required: false;
      mode: X402Mode;
    }
  | {
      ok: true;
      required: true;
      mode: X402Mode;
      paymentRequirements: X402PaymentRequirements;
      paymentPayload: unknown;
      settle: () => Promise<X402SettlementResult>;
    }
  | {
      ok: false;
      status: 402;
      error: string;
      headers: Record<string, string>;
      body: X402PaymentRequiredPayload;
    }
  | {
      ok: false;
      status: 503;
      error: 'x402_not_configured';
      detail: string;
    };

export function getX402Mode(env: Record<string, string | undefined> = process.env): X402Mode {
  const raw = env.OAW_X402_MODE?.trim().toLowerCase();
  if (raw === 'tier-b' || raw === 'all-remote' || raw === 'off') return raw;
  return 'off';
}

export function isX402RequiredForTier(mode: X402Mode, tier?: ExecutionTier): boolean {
  if (mode === 'off') return false;
  if (tier === 'browser-only') return false;
  if (mode === 'tier-b') return tier === undefined || tier === 'worker-wasm';
  return true;
}

function encodeBase64Json(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

function decodePaymentSignatureHeader(rawHeader: string): unknown | null {
  const trimmed = rawHeader.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return null;
    }
  }

  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    if (!decoded.trim().startsWith('{')) return null;
    return JSON.parse(decoded) as unknown;
  } catch {
    return null;
  }
}

function buildPaymentRequiredPayload(opts: {
  publicUrl: string;
  description: string;
  mimeType: string;
  requirements: X402PaymentRequirements;
  error?: string;
}): X402PaymentRequiredPayload {
  return {
    x402Version: 2,
    resource: {
      url: opts.publicUrl,
      description: opts.description,
      mimeType: opts.mimeType,
    },
    accepts: [opts.requirements],
    ...(opts.error ? { error: opts.error } : {}),
  };
}

export async function verifyX402Payment(
  request: Request,
  opts: VerifyX402Options,
): Promise<VerifyX402Result> {
  const env = opts.env ?? process.env;
  const mode = opts.mode ?? getX402Mode(env);

  if (!isX402RequiredForTier(mode, opts.tier)) {
    return { ok: true, required: false, mode };
  }

  const payTo = env.OAW_X402_PAY_TO?.trim() ?? '';
  if (!payTo) {
    return {
      ok: false,
      status: 503,
      error: 'x402_not_configured',
      detail: 'x402 payment enforcement is enabled but OAW_X402_PAY_TO is not configured.',
    };
  }

  const requirements: X402PaymentRequirements = {
    scheme: 'exact',
    network: env.OAW_X402_NETWORK?.trim() || DEFAULT_X402_NETWORK,
    amount: env.OAW_X402_AMOUNT?.trim() || DEFAULT_X402_AMOUNT,
    asset: env.OAW_X402_ASSET?.trim() || DEFAULT_X402_ASSET,
    payTo,
    maxTimeoutSeconds: 60,
  };

  const description =
    opts.description ??
    (opts.tier === 'worker-wasm'
      ? 'Tier B WASM/Worker remote tool execution'
      : 'Remote tool execution');
  const mimeType = opts.mimeType ?? 'application/json';

  const make402 = (errorCode: string): VerifyX402Result => {
    const body = buildPaymentRequiredPayload({
      publicUrl: opts.publicUrl,
      description,
      mimeType,
      requirements,
      error: errorCode,
    });
    return {
      ok: false,
      status: 402,
      error: errorCode,
      headers: {
        'PAYMENT-REQUIRED': encodeBase64Json(body),
      },
      body,
    };
  };

  const rawPaymentHeader =
    request.headers.get('payment-signature') ?? request.headers.get('x-payment');
  if (!rawPaymentHeader || !rawPaymentHeader.trim()) {
    return make402('payment_required');
  }

  const paymentPayload = decodePaymentSignatureHeader(rawPaymentHeader);
  if (!paymentPayload || typeof paymentPayload !== 'object') {
    return make402('invalid_payment_signature');
  }

  const facilitatorBase = (
    opts.facilitatorUrl ??
    env.OAW_X402_FACILITATOR_URL?.trim() ??
    env.X402_FACILITATOR_URL?.trim() ??
    DEFAULT_X402_FACILITATOR_URL
  ).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? fetch;

  let verifyResponse: Response;
  try {
    verifyResponse = await fetchImpl(`${facilitatorBase}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x402Version: 2,
        paymentPayload,
        paymentRequirements: requirements,
      }),
      signal: AbortSignal.timeout(FACILITATOR_TIMEOUT_MS),
    });
  } catch {
    return make402('facilitator_unreachable');
  }

  if (!verifyResponse.ok) {
    return make402('payment_verification_failed');
  }

  let verifyJson: { isValid?: unknown; valid?: unknown; invalidReason?: unknown };
  try {
    verifyJson = (await verifyResponse.json()) as typeof verifyJson;
  } catch {
    return make402('payment_verification_failed');
  }

  const isValid = verifyJson.isValid === true || verifyJson.valid === true;
  if (!isValid) {
    const reason =
      typeof verifyJson.invalidReason === 'string' && verifyJson.invalidReason
        ? verifyJson.invalidReason
        : 'payment_rejected';
    return make402(reason);
  }

  const settle = async (): Promise<X402SettlementResult> => {
    try {
      const settleResponse = await fetchImpl(`${facilitatorBase}/settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          x402Version: 2,
          paymentPayload,
          paymentRequirements: requirements,
        }),
        signal: AbortSignal.timeout(FACILITATOR_TIMEOUT_MS),
      });
      if (!settleResponse.ok) {
        return {
          settled: false,
          headerName: 'PAYMENT-RESPONSE',
          error: `Facilitator settle failed with HTTP ${settleResponse.status}`,
        };
      }
      const receipt = (await settleResponse.json()) as unknown;
      return {
        settled: true,
        headerName: 'PAYMENT-RESPONSE',
        headerValue: encodeBase64Json(receipt),
        receipt,
      };
    } catch (error) {
      return {
        settled: false,
        headerName: 'PAYMENT-RESPONSE',
        error: error instanceof Error ? error.message : 'Settlement request failed',
      };
    }
  };

  return {
    ok: true,
    required: true,
    mode,
    paymentRequirements: requirements,
    paymentPayload,
    settle,
  };
}
