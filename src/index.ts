import 'dotenv/config';
import pino from 'pino';
import { MarketMakerBot } from './bot.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const logger = pino({
  level: config.logLevel,
  redact: {
    paths: [
      'agentPrivateKey',
      'accountPrivateKey',
      'apiConfigKey',
      '*.signature',
      '*.agentPrivateKey',
      '*.accountPrivateKey',
      '*.apiConfigKey',
    ],
    censor: '[REDACTED]',
  },
});
const bot = new MarketMakerBot(config, logger);
const once = process.argv.includes('--once');
const cancelOnly = process.argv.includes('--cancel-only');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'Shutdown requested');
    bot.requestStop();
  });
}

try {
  if (cancelOnly) {
    await bot.cancelOnly();
  } else {
    await bot.run({ once });
  }
} catch (error) {
  logger.fatal({ err: error }, 'Pacifica market maker terminated');
  process.exitCode = 1;
}
