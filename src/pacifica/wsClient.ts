import type { Logger } from 'pino';
import WebSocket, { type RawData } from 'ws';
import type { PriceInfo } from '../types.js';
import type {
  WsAccountInfo,
  WsBookData,
  WsOrderUpdate,
  WsPosition,
} from './types.js';

type StatusListener = (connected: boolean) => void;
type BookListener = (book: WsBookData) => void;
type PricesListener = (prices: PriceInfo[]) => void;
type PositionsListener = (positions: WsPosition[]) => void;
type AccountListener = (account: WsAccountInfo) => void;
type OrdersListener = (orders: WsOrderUpdate[]) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rawDataToString(raw: RawData): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString('utf8');
  return raw.toString('utf8');
}

export class PacificaWsClient {
  private socket: WebSocket | undefined;
  private stopped = true;
  private reconnectAttempt = 0;
  private reconnectTimer?: NodeJS.Timeout;
  private pingTimer?: NodeJS.Timeout;
  private lastPongAt = 0;
  private readonly statusListeners: StatusListener[] = [];
  private readonly bookListeners: BookListener[] = [];
  private readonly pricesListeners: PricesListener[] = [];
  private readonly positionsListeners: PositionsListener[] = [];
  private readonly accountListeners: AccountListener[] = [];
  private readonly ordersListeners: OrdersListener[] = [];

  constructor(
    private readonly url: string,
    private readonly symbol: string,
    private readonly logger: Logger,
    private readonly account?: string,
    private readonly apiConfigKey?: string,
  ) {}

  onStatus(listener: StatusListener): void {
    this.statusListeners.push(listener);
  }

  onBook(listener: BookListener): void {
    this.bookListeners.push(listener);
  }

  onPrices(listener: PricesListener): void {
    this.pricesListeners.push(listener);
  }

  onPositions(listener: PositionsListener): void {
    this.positionsListeners.push(listener);
  }

  onAccount(listener: AccountListener): void {
    this.accountListeners.push(listener);
  }

  onOrders(listener: OrdersListener): void {
    this.ordersListeners.push(listener);
  }

  async connect(): Promise<void> {
    this.stopped = false;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Timed out connecting to Pacifica WebSocket')),
        15_000,
      );
      this.openSocket(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.socket?.close(1000, 'bot shutdown');
    this.socket = undefined;
  }

  isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  private openSocket(onFirstOpen?: () => void): void {
    const headers: Record<string, string> = {};
    if (this.apiConfigKey) headers['PF-API-KEY'] = this.apiConfigKey;
    const socket = new WebSocket(this.url, { headers });
    this.socket = socket;

    socket.on('open', () => {
      this.reconnectAttempt = 0;
      this.lastPongAt = Date.now();
      this.logger.info({ url: this.url }, 'WebSocket connected');
      this.emitStatus(true);
      this.subscribe();
      this.startPing();
      onFirstOpen?.();
    });

    socket.on('message', (raw) => this.handleMessage(raw));
    socket.on('error', (error) => {
      this.logger.warn({ err: error }, 'WebSocket error');
    });
    socket.on('close', (code, reason) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.emitStatus(false);
      this.logger.warn(
        { code, reason: reason.toString() },
        'WebSocket disconnected',
      );
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    const ceiling = Math.min(1_000 * 2 ** this.reconnectAttempt, 30_000);
    const delay = Math.floor(Math.random() * ceiling);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
  }

  private subscribe(): void {
    this.send({
      method: 'subscribe',
      params: { source: 'book', symbol: this.symbol, agg_level: 1 },
    });
    this.send({ method: 'subscribe', params: { source: 'prices' } });
    if (!this.account) return;

    for (const source of [
      'account_positions',
      'account_info',
      'account_order_updates',
    ]) {
      this.send({
        method: 'subscribe',
        params: { source, account: this.account },
      });
    }
  }

  private startPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastPongAt > 90_000) {
        this.logger.warn('WebSocket pong timeout; reconnecting');
        this.socket?.terminate();
        return;
      }
      this.send({ method: 'ping' });
    }, 30_000);
  }

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private handleMessage(raw: RawData): void {
    let message: unknown;
    try {
      message = JSON.parse(rawDataToString(raw));
    } catch {
      this.logger.warn('Ignoring non-JSON WebSocket message');
      return;
    }
    if (!isRecord(message) || typeof message.channel !== 'string') return;
    if (message.channel === 'pong') {
      this.lastPongAt = Date.now();
      return;
    }

    switch (message.channel) {
      case 'book':
        this.bookListeners.forEach((listener) =>
          listener(message.data as WsBookData),
        );
        break;
      case 'prices':
        this.pricesListeners.forEach((listener) =>
          listener(message.data as PriceInfo[]),
        );
        break;
      case 'account_positions':
        this.positionsListeners.forEach((listener) =>
          listener(message.data as WsPosition[]),
        );
        break;
      case 'account_info':
        this.accountListeners.forEach((listener) =>
          listener(message.data as WsAccountInfo),
        );
        break;
      case 'account_order_updates':
        this.ordersListeners.forEach((listener) =>
          listener(message.data as WsOrderUpdate[]),
        );
        break;
    }
  }

  private emitStatus(connected: boolean): void {
    this.statusListeners.forEach((listener) => listener(connected));
  }
}
