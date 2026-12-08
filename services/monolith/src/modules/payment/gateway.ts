import { config } from '../../shared/config';

export interface GatewayResult {
  status: 'captured' | 'failed' | 'timeout';
  ref: string;
}

export interface PaymentGateway {
  name: string;
  charge(amountMinor: number, opts: { method: string; reference?: string }): Promise<GatewayResult>;
}

// Development/test gateway. The `reference` values "declined" and "timeout" simulate
// gateway outcomes so the POS error paths can be exercised without a real processor.
class MockGateway implements PaymentGateway {
  name = 'mock';
  async charge(_amount: number, opts: { method: string; reference?: string }): Promise<GatewayResult> {
    if (opts.reference === 'declined') return { status: 'failed', ref: 'err_decline_102' };
    if (opts.reference === 'timeout') return { status: 'timeout', ref: '' };
    return { status: 'captured', ref: opts.reference || `gw_mock_${Date.now()}` };
  }
}

// Used when no gateway is configured (e.g. production without an integration): card/wallet are refused.
class UnconfiguredGateway implements PaymentGateway {
  name = 'none';
  async charge(): Promise<GatewayResult> {
    throw Object.assign(new Error('No payment gateway configured.'), { code: 'GATEWAY_NOT_CONFIGURED' });
  }
}

let gateway: PaymentGateway | null = null;

export function getGateway(): PaymentGateway {
  if (gateway) return gateway;
  gateway = config.paymentGateway === 'mock' ? new MockGateway() : new UnconfiguredGateway();
  return gateway;
}

// Allows tests or a future real integration to swap the adapter.
export function setGateway(g: PaymentGateway) {
  gateway = g;
}
