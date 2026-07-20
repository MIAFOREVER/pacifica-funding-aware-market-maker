import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { describe, expect, it } from 'vitest';
import {
  canonicalSigningMessage,
  PacificaSigner,
} from '../src/pacifica/signer.js';

describe('PacificaSigner', () => {
  it('serializes signing messages with recursively sorted keys', () => {
    expect(
      canonicalSigningMessage('create_order', 123, 5_000, {
        symbol: 'BTC',
        amount: '0.001',
        nested: { z: 1, a: 2 },
      }),
    ).toBe(
      '{"data":{"amount":"0.001","nested":{"a":2,"z":1},"symbol":"BTC"},"expiry_window":5000,"timestamp":123,"type":"create_order"}',
    );
  });

  it('creates a verifiable Ed25519 Agent Wallet signature', () => {
    const seed = new Uint8Array(32).fill(7);
    const keyPair = nacl.sign.keyPair.fromSeed(seed);
    const signer = new PacificaSigner(
      'main-account',
      5_000,
      bs58.encode(keyPair.secretKey),
    );
    const timestamp = 1_750_000_000_000;
    const payload = {
      symbol: 'BTC',
      price: '100000',
      reduce_only: false,
      amount: '0.001',
      side: 'bid' as const,
      tif: 'ALO' as const,
      client_order_id: '79f948fd-7556-4066-a128-083f3ea49322',
    };
    const signed = signer.signCreate(payload, timestamp);
    const message = canonicalSigningMessage(
      'create_order',
      timestamp,
      5_000,
      payload,
    );

    expect(signed.agent_wallet).toBe(bs58.encode(keyPair.publicKey));
    expect(
      nacl.sign.detached.verify(
        new TextEncoder().encode(message),
        bs58.decode(signed.signature),
        keyPair.publicKey,
      ),
    ).toBe(true);
  });

  it('creates a direct signature without an Agent Wallet header', () => {
    const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(9));
    const account = bs58.encode(keyPair.publicKey);
    const signer = new PacificaSigner(
      account,
      5_000,
      bs58.encode(keyPair.secretKey),
      'direct',
    );
    const timestamp = 1_750_000_000_000;
    const payload = {
      symbol: 'BTC',
      price: '100000',
      reduce_only: false,
      amount: '0.001',
      side: 'bid' as const,
      tif: 'ALO' as const,
      client_order_id: '54a88aca-1db7-4354-85d6-66797f86c881',
    };
    const signed = signer.signCreate(payload, timestamp);
    const message = canonicalSigningMessage(
      'create_order',
      timestamp,
      5_000,
      payload,
    );

    expect(signed.agent_wallet).toBeNull();
    expect(
      nacl.sign.detached.verify(
        new TextEncoder().encode(message),
        bs58.decode(signed.signature),
        keyPair.publicKey,
      ),
    ).toBe(true);
  });

  it('rejects a direct signing key that does not match the account', () => {
    const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(11));

    expect(
      () =>
        new PacificaSigner(
          'different-account',
          5_000,
          bs58.encode(keyPair.secretKey),
          'direct',
        ),
    ).toThrow(/does not match PACIFICA_ACCOUNT/);
  });
});
