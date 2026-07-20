import bs58 from 'bs58';
import nacl from 'tweetnacl';
import type { SigningMode } from '../types.js';
import type {
  CancelOrderPayload,
  CreateOrderPayload,
  SignedCancelOrder,
  SignedCreateOrder,
  SignedHeader,
} from './types.js';

export function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonKeys(item));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((sorted, key) => {
      const nested = (value as Record<string, unknown>)[key];
      if (nested !== undefined) sorted[key] = sortJsonKeys(nested);
      return sorted;
    }, {});
}

export function canonicalSigningMessage(
  type: string,
  timestamp: number,
  expiryWindow: number,
  payload: object,
): string {
  return JSON.stringify(
    sortJsonKeys({
      timestamp,
      expiry_window: expiryWindow,
      type,
      data: payload,
    }),
  );
}

export class PacificaSigner {
  readonly publicKey: string;
  private readonly secretKey: Uint8Array;

  constructor(
    private readonly account: string,
    private readonly expiryWindowMs: number,
    privateKeyBase58: string,
    private readonly mode: SigningMode = 'agent',
  ) {
    const decoded = bs58.decode(privateKeyBase58);
    if (decoded.length !== nacl.sign.secretKeyLength) {
      throw new Error(
        `Signing private key must decode to ${nacl.sign.secretKeyLength} bytes`,
      );
    }
    const keyPair = nacl.sign.keyPair.fromSecretKey(decoded);
    this.secretKey = keyPair.secretKey;
    this.publicKey = bs58.encode(keyPair.publicKey);

    if (this.mode === 'direct' && this.publicKey !== this.account) {
      throw new Error(
        'Direct signing private key does not match PACIFICA_ACCOUNT',
      );
    }
  }

  signCreate(
    payload: CreateOrderPayload,
    timestamp = Date.now(),
  ): SignedCreateOrder {
    return {
      ...this.signHeader('create_order', payload, timestamp),
      ...payload,
    };
  }

  signCancel(
    payload: CancelOrderPayload,
    timestamp = Date.now(),
  ): SignedCancelOrder {
    return {
      ...this.signHeader('cancel_order', payload, timestamp),
      ...payload,
    };
  }

  private signHeader(
    type: string,
    payload: object,
    timestamp: number,
  ): SignedHeader {
    const message = canonicalSigningMessage(
      type,
      timestamp,
      this.expiryWindowMs,
      payload,
    );
    const signature = nacl.sign.detached(
      new TextEncoder().encode(message),
      this.secretKey,
    );

    return {
      account: this.account,
      agent_wallet: this.mode === 'agent' ? this.publicKey : null,
      signature: bs58.encode(signature),
      timestamp,
      expiry_window: this.expiryWindowMs,
    };
  }
}
