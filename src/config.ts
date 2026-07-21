import { resolve } from 'node:path';
import { z } from 'zod';
import type { PacificaEnvironment, SigningMode } from './types.js';

const ENDPOINTS: Record<
  PacificaEnvironment,
  { restUrl: string; wsUrl: string }
> = {
  mainnet: {
    restUrl: 'https://api.pacifica.fi',
    wsUrl: 'wss://ws.pacifica.fi/ws',
  },
  testnet: {
    restUrl: 'https://test-api.pacifica.fi',
    wsUrl: 'wss://test-ws.pacifica.fi/ws',
  },
  staging: {
    restUrl: 'https://staging-api.pacifica.fi',
    wsUrl: 'wss://staging-ws.pacifica.fi/ws',
  },
  localnet: {
    restUrl: 'http://localhost:8080',
    wsUrl: 'ws://localhost:8081/ws',
  },
};

const booleanValue = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((value, context) => {
      if (value === undefined || value === '') return defaultValue;
      if (value.toLowerCase() === 'true') return true;
      if (value.toLowerCase() === 'false') return false;
      context.addIssue({
        code: 'custom',
        message: 'Expected true or false',
      });
      return z.NEVER;
    });

const numberValue = (defaultValue: number) =>
  z.coerce.number().positive().default(defaultValue);

const schema = z.object({
  PACIFICA_ENV: z
    .enum(['mainnet', 'testnet', 'staging', 'localnet'])
    .default('testnet'),
  PACIFICA_REST_URL: z.url().optional(),
  PACIFICA_WS_URL: z.url().optional(),
  PACIFICA_ACCOUNT: z.string().trim().optional(),
  PACIFICA_SIGNING_MODE: z.enum(['agent', 'direct']).default('agent'),
  PACIFICA_AGENT_PRIVATE_KEY: z.string().trim().optional(),
  PACIFICA_ACCOUNT_PRIVATE_KEY: z.string().trim().optional(),
  PACIFICA_API_CONFIG_KEY: z.string().trim().optional(),
  DRY_RUN: booleanValue(true),
  ALLOW_DIRECT_WALLET_SIGNING: booleanValue(false),
  ALLOW_MAINNET: booleanValue(false),
  LIVE_TRADING_CONFIRM: z.string().optional(),
  SYMBOL: z.string().trim().min(1).default('BTC'),
  ORDER_NOTIONAL_USD: numberValue(25),
  QUOTE_LEVELS: z.coerce.number().int().min(1).max(5).default(2),
  BASE_HALF_SPREAD_BPS: numberValue(8),
  LEVEL_SPACING_BPS: numberValue(6),
  VOLATILITY_SPREAD_MULTIPLIER: z.coerce.number().nonnegative().default(1.5),
  VOLATILITY_HALF_LIFE_MS: numberValue(30_000),
  INVENTORY_SKEW_BPS_AT_LIMIT: numberValue(25),
  ORACLE_WEIGHT: z.coerce.number().min(0).max(1).default(0.15),
  FUNDING_HORIZON_HOURS: numberValue(4),
  FUNDING_SKEW_MULTIPLIER: z.coerce.number().nonnegative().default(0.75),
  MAX_FUNDING_SKEW_BPS: numberValue(20),
  BOOK_IMBALANCE_LEVELS: z.coerce.number().int().min(1).max(10).default(5),
  BOOK_IMBALANCE_SKEW_BPS: z.coerce.number().nonnegative().default(4),
  MAX_POSITION_NOTIONAL_USD: numberValue(250),
  MAX_OPEN_ORDER_NOTIONAL_USD: numberValue(250),
  MAX_DAILY_LOSS_USD: numberValue(50),
  MIN_ACCOUNT_EQUITY_USD: z.coerce.number().nonnegative().default(100),
  MIN_MARGIN_BUFFER_RATIO: numberValue(1.5),
  MAX_ORACLE_DEVIATION_BPS: numberValue(75),
  MAX_CONSECUTIVE_ERRORS: z.coerce.number().int().min(1).default(5),
  QUOTE_INTERVAL_MS: z.coerce.number().int().min(250).default(1_000),
  REPRICE_THRESHOLD_BPS: numberValue(2),
  REST_SYNC_INTERVAL_MS: z.coerce.number().int().min(1_000).default(5_000),
  MARKET_DATA_STALE_MS: z.coerce.number().int().min(500).default(3_000),
  SIGNATURE_EXPIRY_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(300_000)
    .default(5_000),
  ORDER_ACK_GRACE_MS: z.coerce.number().int().min(1_000).default(15_000),
  CANCEL_ORDERS_ON_EXIT: booleanValue(true),
  STATE_FILE: z.string().default('.state/orders.json'),
  RISK_STATE_FILE: z.string().default('.state/risk.json'),
  HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).default(9_090),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
});

export interface BotConfig {
  environment: PacificaEnvironment;
  restUrl: string;
  wsUrl: string;
  account?: string;
  signingMode: SigningMode;
  agentPrivateKey?: string;
  accountPrivateKey?: string;
  apiConfigKey?: string;
  dryRun: boolean;
  symbol: string;
  orderNotionalUsd: number;
  quoteLevels: number;
  baseHalfSpreadBps: number;
  levelSpacingBps: number;
  volatilitySpreadMultiplier: number;
  volatilityHalfLifeMs: number;
  inventorySkewBpsAtLimit: number;
  oracleWeight: number;
  fundingHorizonHours: number;
  fundingSkewMultiplier: number;
  maxFundingSkewBps: number;
  bookImbalanceLevels: number;
  bookImbalanceSkewBps: number;
  maxPositionNotionalUsd: number;
  maxOpenOrderNotionalUsd: number;
  maxDailyLossUsd: number;
  minAccountEquityUsd: number;
  minMarginBufferRatio: number;
  maxOracleDeviationBps: number;
  maxConsecutiveErrors: number;
  quoteIntervalMs: number;
  repriceThresholdBps: number;
  restSyncIntervalMs: number;
  marketDataStaleMs: number;
  signatureExpiryWindowMs: number;
  orderAckGraceMs: number;
  cancelOrdersOnExit: boolean;
  stateFile: string;
  riskStateFile: string;
  healthPort: number;
  logLevel: string;
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
): BotConfig {
  const parsed = schema.parse(environment);
  const endpoints = ENDPOINTS[parsed.PACIFICA_ENV];

  if (!parsed.DRY_RUN) {
    if (!parsed.PACIFICA_ACCOUNT) {
      throw new Error('Live mode requires PACIFICA_ACCOUNT');
    }
    if (
      parsed.PACIFICA_SIGNING_MODE === 'agent' &&
      !parsed.PACIFICA_AGENT_PRIVATE_KEY
    ) {
      throw new Error('Agent signing requires PACIFICA_AGENT_PRIVATE_KEY');
    }
    if (parsed.PACIFICA_SIGNING_MODE === 'direct') {
      if (!parsed.PACIFICA_ACCOUNT_PRIVATE_KEY) {
        throw new Error('Direct signing requires PACIFICA_ACCOUNT_PRIVATE_KEY');
      }
      if (!parsed.ALLOW_DIRECT_WALLET_SIGNING) {
        throw new Error(
          'Direct signing requires ALLOW_DIRECT_WALLET_SIGNING=true',
        );
      }
    }
    if (
      parsed.PACIFICA_ENV === 'mainnet' &&
      (!parsed.ALLOW_MAINNET || parsed.LIVE_TRADING_CONFIRM !== 'I_UNDERSTAND')
    ) {
      throw new Error(
        'Mainnet live mode requires ALLOW_MAINNET=true and LIVE_TRADING_CONFIRM=I_UNDERSTAND',
      );
    }
  }

  const result: BotConfig = {
    environment: parsed.PACIFICA_ENV,
    restUrl: parsed.PACIFICA_REST_URL ?? endpoints.restUrl,
    wsUrl: parsed.PACIFICA_WS_URL ?? endpoints.wsUrl,
    dryRun: parsed.DRY_RUN,
    signingMode: parsed.PACIFICA_SIGNING_MODE,
    symbol: parsed.SYMBOL.toUpperCase(),
    orderNotionalUsd: parsed.ORDER_NOTIONAL_USD,
    quoteLevels: parsed.QUOTE_LEVELS,
    baseHalfSpreadBps: parsed.BASE_HALF_SPREAD_BPS,
    levelSpacingBps: parsed.LEVEL_SPACING_BPS,
    volatilitySpreadMultiplier: parsed.VOLATILITY_SPREAD_MULTIPLIER,
    volatilityHalfLifeMs: parsed.VOLATILITY_HALF_LIFE_MS,
    inventorySkewBpsAtLimit: parsed.INVENTORY_SKEW_BPS_AT_LIMIT,
    oracleWeight: parsed.ORACLE_WEIGHT,
    fundingHorizonHours: parsed.FUNDING_HORIZON_HOURS,
    fundingSkewMultiplier: parsed.FUNDING_SKEW_MULTIPLIER,
    maxFundingSkewBps: parsed.MAX_FUNDING_SKEW_BPS,
    bookImbalanceLevels: parsed.BOOK_IMBALANCE_LEVELS,
    bookImbalanceSkewBps: parsed.BOOK_IMBALANCE_SKEW_BPS,
    maxPositionNotionalUsd: parsed.MAX_POSITION_NOTIONAL_USD,
    maxOpenOrderNotionalUsd: parsed.MAX_OPEN_ORDER_NOTIONAL_USD,
    maxDailyLossUsd: parsed.MAX_DAILY_LOSS_USD,
    minAccountEquityUsd: parsed.MIN_ACCOUNT_EQUITY_USD,
    minMarginBufferRatio: parsed.MIN_MARGIN_BUFFER_RATIO,
    maxOracleDeviationBps: parsed.MAX_ORACLE_DEVIATION_BPS,
    maxConsecutiveErrors: parsed.MAX_CONSECUTIVE_ERRORS,
    quoteIntervalMs: parsed.QUOTE_INTERVAL_MS,
    repriceThresholdBps: parsed.REPRICE_THRESHOLD_BPS,
    restSyncIntervalMs: parsed.REST_SYNC_INTERVAL_MS,
    marketDataStaleMs: parsed.MARKET_DATA_STALE_MS,
    signatureExpiryWindowMs: parsed.SIGNATURE_EXPIRY_WINDOW_MS,
    orderAckGraceMs: parsed.ORDER_ACK_GRACE_MS,
    cancelOrdersOnExit: parsed.CANCEL_ORDERS_ON_EXIT,
    stateFile: resolve(parsed.STATE_FILE),
    riskStateFile: resolve(parsed.RISK_STATE_FILE),
    healthPort: parsed.HEALTH_PORT,
    logLevel: parsed.LOG_LEVEL,
  };

  if (parsed.PACIFICA_ACCOUNT) result.account = parsed.PACIFICA_ACCOUNT;
  if (parsed.PACIFICA_AGENT_PRIVATE_KEY) {
    result.agentPrivateKey = parsed.PACIFICA_AGENT_PRIVATE_KEY;
  }
  if (parsed.PACIFICA_ACCOUNT_PRIVATE_KEY) {
    result.accountPrivateKey = parsed.PACIFICA_ACCOUNT_PRIVATE_KEY;
  }
  if (parsed.PACIFICA_API_CONFIG_KEY) {
    result.apiConfigKey = parsed.PACIFICA_API_CONFIG_KEY;
  }
  return result;
}
