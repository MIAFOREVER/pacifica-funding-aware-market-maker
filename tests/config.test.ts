import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('configuration safety interlocks', () => {
  it('defaults to testnet dry-run', () => {
    const config = loadConfig({});
    expect(config.environment).toBe('testnet');
    expect(config.dryRun).toBe(true);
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
});
