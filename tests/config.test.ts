import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('configuration safety interlocks', () => {
  it('defaults to testnet dry-run', () => {
    const config = loadConfig({});
    expect(config.environment).toBe('testnet');
    expect(config.dryRun).toBe(true);
    expect(config.signingMode).toBe('agent');
  });

  it('requires both explicit confirmations for mainnet live trading', () => {
    expect(() =>
      loadConfig({
        PACIFICA_ENV: 'mainnet',
        DRY_RUN: 'false',
        PACIFICA_ACCOUNT: 'account',
        PACIFICA_AGENT_PRIVATE_KEY: 'private-key',
        ALLOW_MAINNET: 'true',
      }),
    ).toThrow(/LIVE_TRADING_CONFIRM/);
  });

  it('accepts an explicitly confirmed mainnet live configuration', () => {
    const config = loadConfig({
      PACIFICA_ENV: 'mainnet',
      DRY_RUN: 'false',
      PACIFICA_ACCOUNT: 'account',
      PACIFICA_AGENT_PRIVATE_KEY: 'private-key',
      ALLOW_MAINNET: 'true',
      LIVE_TRADING_CONFIRM: 'I_UNDERSTAND',
    });
    expect(config.dryRun).toBe(false);
  });

  it('requires a separate confirmation for direct wallet signing', () => {
    expect(() =>
      loadConfig({
        DRY_RUN: 'false',
        PACIFICA_ACCOUNT: 'account',
        PACIFICA_SIGNING_MODE: 'direct',
        PACIFICA_ACCOUNT_PRIVATE_KEY: 'private-key',
      }),
    ).toThrow(/ALLOW_DIRECT_WALLET_SIGNING/);
  });

  it('accepts an explicitly confirmed direct signing configuration', () => {
    const config = loadConfig({
      DRY_RUN: 'false',
      PACIFICA_ACCOUNT: 'account',
      PACIFICA_SIGNING_MODE: 'direct',
      PACIFICA_ACCOUNT_PRIVATE_KEY: 'private-key',
      ALLOW_DIRECT_WALLET_SIGNING: 'true',
    });

    expect(config.signingMode).toBe('direct');
    expect(config.accountPrivateKey).toBe('private-key');
  });
});
