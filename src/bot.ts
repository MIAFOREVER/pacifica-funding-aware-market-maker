import type { Logger } from 'pino';
import type { BotConfig } from './config.js';
import { OrderManager } from './execution/orderManager.js';
import { OrderRegistry } from './execution/orderRegistry.js';
import { MonitoringServer } from './ops/monitoring.js';
import { PacificaRestClient } from './pacifica/restClient.js';
import { PacificaSigner } from './pacifica/signer.js';
import { PacificaWsClient } from './pacifica/wsClient.js';
import { RiskEngine } from './risk/riskEngine.js';
import { QuoteEngine } from './strategy/quoteEngine.js';
import type {
  AccountInfo,
  BookState,
  MarketInfo,
  OpenOrder,
  Position,
  PriceInfo,
} from './types.js';

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class MarketMakerBot {
  private readonly rest: PacificaRestClient;
  private readonly ws: PacificaWsClient;
  private readonly registry: OrderRegistry;
  private readonly orderManager: OrderManager;
  private readonly quoteEngine: QuoteEngine;
  private readonly riskEngine: RiskEngine;
  private readonly monitoring: MonitoringServer;
  private market: MarketInfo | undefined;
  private book: BookState | undefined;
  private priceInfo: PriceInfo | undefined;
  private position: Position | undefined;
  private accountInfo: AccountInfo | undefined;
  private openOrders: OpenOrder[] = [];
  private connected = false;
  private stopRequested = false;
  private shutdownComplete = false;
  private nextRestSyncAt = 0;
  private consecutiveErrors = 0;
  private riskCancellationAttempted = false;
  private lastRiskSignature = '';

  constructor(
    private readonly config: BotConfig,
    private readonly logger: Logger,
  ) {
    this.rest = new PacificaRestClient(config.restUrl, config.apiConfigKey);
    const signingPrivateKey =
      config.signingMode === 'agent'
        ? config.agentPrivateKey
        : config.accountPrivateKey;
    const signer =
      !config.dryRun && config.account && signingPrivateKey
        ? new PacificaSigner(
            config.account,
            config.signatureExpiryWindowMs,
            signingPrivateKey,
            config.signingMode,
          )
        : undefined;
    this.registry = new OrderRegistry(config.stateFile);
    this.orderManager = new OrderManager(
      config,
      this.rest,
      this.registry,
      logger,
      signer,
    );
    this.quoteEngine = new QuoteEngine(config);
    this.riskEngine = new RiskEngine(config, config.riskStateFile);
    this.monitoring = new MonitoringServer(
      config.healthPort,
      config.marketDataStaleMs,
      logger,
    );
    this.ws = new PacificaWsClient(
      config.wsUrl,
      config.symbol,
      logger,
      config.account,
      config.apiConfigKey,
    );
    this.registerWebSocketHandlers();
  }

  requestStop(): void {
    this.stopRequested = true;
  }

  async cancelOnly(): Promise<void> {
    if (this.config.dryRun) {
      throw new Error('--cancel-only requires DRY_RUN=false');
    }
    await this.registry.load();
    await this.syncAccountSnapshot();
    const result = await this.orderManager.cancelTracked(this.openOrders);
    this.logger.info(result, 'Tracked Pacifica orders cancelled');
  }

  async run(options: { once?: boolean } = {}): Promise<void> {
    let fatalError: unknown;
    try {
      await this.initialize();
      this.monitoring.start();
      const websocketBookCutoff = Date.now();
      await this.ws.connect();
      await this.waitForFreshWebSocketBook(websocketBookCutoff);

      do {
        try {
          await this.tick();
          this.consecutiveErrors = 0;
        } catch (error) {
          this.consecutiveErrors += 1;
          this.monitoring.increment('pacifica_bot_errors_total');
          this.logger.error(
            { err: error, consecutiveErrors: this.consecutiveErrors },
            'Quote cycle failed',
          );
          if (this.consecutiveErrors >= this.config.maxConsecutiveErrors) {
            await this.emergencyCancel();
            fatalError = error;
            this.stopRequested = true;
          }
        }

        if (!options.once && !this.stopRequested) {
          await delay(this.config.quoteIntervalMs);
        }
      } while (!options.once && !this.stopRequested);
    } finally {
      await this.shutdown();
    }
    if (fatalError instanceof Error) throw fatalError;
    if (fatalError) {
      throw new Error('Market maker stopped after a fatal non-Error failure', {
        cause: fatalError,
      });
    }
  }

  private async initialize(): Promise<void> {
    await this.registry.load();
    const markets = await this.rest.getMarketInfo();
    this.market = markets.find(
      (market) => market.symbol.toUpperCase() === this.config.symbol,
    );
    if (!this.market) {
      throw new Error(`Pacifica market ${this.config.symbol} was not found`);
    }
    if (this.market.instrument_type === 'spot') {
      throw new Error('This bot currently supports perpetual markets only');
    }

    this.book = await this.rest.getBook(this.config.symbol);
    this.monitoring.setLastBookAt(this.book.receivedAt);
    if (this.config.account) await this.syncAccountSnapshot();

    this.logger.info(
      {
        environment: this.config.environment,
        dryRun: this.config.dryRun,
        signingMode: this.config.signingMode,
        symbol: this.config.symbol,
        restUrl: this.config.restUrl,
        wsUrl: this.config.wsUrl,
        tickSize: this.market.tick_size,
        lotSize: this.market.lot_size,
        quoteLevels: this.config.quoteLevels,
        orderNotionalUsd: this.config.orderNotionalUsd,
      },
      'Pacifica market maker initialized',
    );
  }

  private async waitForFreshWebSocketBook(
    receivedAfter: number,
  ): Promise<void> {
    const timeoutMs = Math.max(this.config.marketDataStaleMs * 2, 5_000);
    const deadline = Date.now() + timeoutMs;

    while (!this.stopRequested && Date.now() < deadline) {
      if (this.book && this.book.receivedAt >= receivedAfter) return;
      await delay(50);
    }

    throw new Error(
      `No fresh ${this.config.symbol} WebSocket book received within ${timeoutMs}ms`,
    );
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    if (this.config.account && now >= this.nextRestSyncAt) {
      await this.syncAccountSnapshot();
    }

    const risk = await this.riskEngine.evaluate({
      now,
      connected: this.connected,
      consecutiveErrors: this.consecutiveErrors,
      ...(this.book ? { book: this.book } : {}),
      ...(this.priceInfo ? { priceInfo: this.priceInfo } : {}),
      ...(this.position ? { position: this.position } : {}),
      ...(this.accountInfo ? { account: this.accountInfo } : {}),
      openOrders: this.openOrders,
    });
    this.monitoring.increment('pacifica_quote_cycles_total');
    this.monitoring.setRiskReasons(risk.reasons);
    this.monitoring.gauge(
      'pacifica_position_notional_usd',
      risk.metrics.positionNotionalUsd,
    );
    this.monitoring.gauge(
      'pacifica_open_order_notional_usd',
      risk.metrics.openOrderNotionalUsd,
    );
    this.monitoring.gauge(
      'pacifica_account_equity_usd',
      risk.metrics.equityUsd,
    );

    if (!risk.ok) {
      const signature = risk.reasons.join(',');
      if (signature !== this.lastRiskSignature) {
        this.logger.warn(
          { reasons: risk.reasons, metrics: risk.metrics },
          'Risk engine suspended quoting',
        );
        this.lastRiskSignature = signature;
      }
      if (!this.riskCancellationAttempted) {
        this.riskCancellationAttempted = await this.emergencyCancel();
      }
      return;
    }

    this.lastRiskSignature = '';
    this.riskCancellationAttempted = false;
    if (!this.market || !this.book) return;

    const decision = this.quoteEngine.generate({
      book: this.book,
      market: this.market,
      ...(this.position ? { position: this.position } : {}),
      ...(this.priceInfo ? { priceInfo: this.priceInfo } : {}),
      makerFeeRate: Number(this.accountInfo?.maker_fee ?? 0),
    });
    const quotes = this.limitQuoteNotional(decision.quotes);
    this.monitoring.gauge('pacifica_fair_price', decision.fairPrice);
    this.monitoring.gauge(
      'pacifica_volatility_basis_points',
      decision.volatilityBps,
    );
    this.monitoring.gauge(
      'pacifica_funding_skew_basis_points',
      decision.fundingSkewBps,
    );
    this.monitoring.gauge('pacifica_book_imbalance', decision.bookImbalance);
    const execution = await this.orderManager.reconcile(
      quotes,
      this.openOrders,
      now,
    );
    this.monitoring.increment(
      'pacifica_orders_created_total',
      execution.created,
    );
    this.monitoring.increment(
      'pacifica_orders_cancelled_total',
      execution.cancelled,
    );
    this.monitoring.increment(
      'pacifica_order_failures_total',
      execution.failed,
    );
    if (execution.created > 0 || execution.cancelled > 0) {
      this.nextRestSyncAt = 0;
      this.logger.info(
        {
          ...execution,
          fairPrice: decision.fairPrice,
          halfSpreadBps: decision.halfSpreadBps,
          inventoryNotionalUsd: decision.inventoryNotionalUsd,
          fundingSkewBps: decision.fundingSkewBps,
          bookImbalance: decision.bookImbalance,
        },
        'Quote reconciliation completed',
      );
    }
  }

  private limitQuoteNotional(
    quotes: ReturnType<QuoteEngine['generate']>['quotes'],
  ) {
    let total = 0;
    return quotes.filter((quote) => {
      if (total + quote.notionalUsd > this.config.maxOpenOrderNotionalUsd) {
        return false;
      }
      total += quote.notionalUsd;
      return true;
    });
  }

  private async syncAccountSnapshot(): Promise<void> {
    const account = this.config.account;
    if (!account) return;
    const [accountInfo, positions, openOrders] = await Promise.all([
      this.rest.getAccount(account),
      this.rest.getPositions(account),
      this.rest.getOpenOrders(account),
    ]);
    this.accountInfo = accountInfo;
    this.position = positions.find(
      (position) => position.symbol === this.config.symbol,
    );
    this.openOrders = openOrders.filter(
      (order) => order.symbol === this.config.symbol,
    );
    await this.registry.reconcile(
      this.openOrders,
      Date.now(),
      this.config.orderAckGraceMs,
    );
    this.nextRestSyncAt = Date.now() + this.config.restSyncIntervalMs;
  }

  private registerWebSocketHandlers(): void {
    this.ws.onStatus((connected) => {
      this.connected = connected;
      this.monitoring.setConnected(connected);
    });
    this.ws.onBook((book) => {
      if (book.s !== this.config.symbol) return;
      this.book = {
        symbol: book.s,
        bids: book.l[0],
        asks: book.l[1],
        exchangeTimestamp: book.t,
        receivedAt: Date.now(),
        ...(book.li === undefined ? {} : { nonce: book.li }),
      };
      this.monitoring.setLastBookAt(this.book.receivedAt);
    });
    this.ws.onPrices((prices) => {
      this.priceInfo = prices.find(
        (price) => price.symbol === this.config.symbol,
      );
    });
    this.ws.onPositions((positions) => {
      const position = positions.find(
        (candidate) => candidate.s === this.config.symbol,
      );
      this.position = position
        ? {
            symbol: position.s,
            side: position.d,
            amount: position.a,
            entry_price: position.p,
            margin: position.m,
            liq_tick: position.lt,
            adl_tick: position.at,
            funding: position.f,
            isolated: position.i,
            updated_at: position.t,
          }
        : undefined;
    });
    this.ws.onAccount((account) => {
      this.accountInfo = {
        account_equity: account.ae,
        available_to_spend: account.as,
        available_to_withdraw: account.aw,
        balance: account.b,
        fee_level: account.f,
        maker_fee: this.accountInfo?.maker_fee ?? '0',
        taker_fee: this.accountInfo?.taker_fee ?? '0',
        orders_count: account.oc,
        pending_balance: account.pb,
        positions_count: account.pc,
        stop_orders_count: account.sc,
        total_margin_used: account.mu,
        cross_mmr: account.cm,
        updated_at: account.t,
      };
    });
    this.ws.onOrders(() => {
      this.nextRestSyncAt = 0;
    });
  }

  private async emergencyCancel(): Promise<boolean> {
    if (this.config.dryRun || this.openOrders.length === 0) return true;
    try {
      const result = await this.orderManager.cancelTracked(this.openOrders);
      this.monitoring.increment(
        'pacifica_orders_cancelled_total',
        result.cancelled,
      );
      this.monitoring.increment('pacifica_order_failures_total', result.failed);
      this.nextRestSyncAt = 0;
      return result.failed === 0;
    } catch (error) {
      this.logger.error({ err: error }, 'Emergency cancellation failed');
      return false;
    }
  }

  private async shutdown(): Promise<void> {
    if (this.shutdownComplete) return;
    this.shutdownComplete = true;
    if (this.config.cancelOrdersOnExit) {
      if (this.config.account && !this.config.dryRun) {
        try {
          await this.syncAccountSnapshot();
        } catch (error) {
          this.logger.warn(
            { err: error },
            'Could not refresh orders during shutdown',
          );
        }
      }
      await this.emergencyCancel();
    }
    this.ws.stop();
    await this.monitoring.stop();
    this.logger.info('Pacifica market maker stopped');
  }
}
