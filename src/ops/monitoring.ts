import { createServer, type Server } from 'node:http';
import type { Logger } from 'pino';

interface HealthState {
  running: boolean;
  connected: boolean;
  lastBookAt: number;
  riskReasons: string[];
}

export class MonitoringServer {
  private server?: Server;
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();
  private readonly health: HealthState = {
    running: false,
    connected: false,
    lastBookAt: 0,
    riskReasons: [],
  };

  constructor(
    private readonly port: number,
    private readonly staleThresholdMs: number,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.health.running = true;
    if (this.port === 0) return;

    this.server = createServer((request, response) => {
      if (request.url === '/metrics') {
        response.writeHead(200, {
          'Content-Type': 'text/plain; version=0.0.4',
        });
        response.end(this.prometheus());
        return;
      }
      if (request.url === '/health') {
        const snapshot = this.healthSnapshot();
        response.writeHead(snapshot.healthy ? 200 : 503, {
          'Content-Type': 'application/json',
        });
        response.end(JSON.stringify(snapshot));
        return;
      }
      response.writeHead(404);
      response.end('Not found');
    });
    this.server.listen(this.port, '0.0.0.0', () => {
      this.logger.info({ port: this.port }, 'Monitoring server listening');
    });
  }

  async stop(): Promise<void> {
    this.health.running = false;
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => {
      this.server?.close((error) => (error ? reject(error) : resolve()));
    });
  }

  setConnected(connected: boolean): void {
    this.health.connected = connected;
    this.gauge('pacifica_ws_connected', connected ? 1 : 0);
  }

  setLastBookAt(timestamp: number): void {
    this.health.lastBookAt = timestamp;
    this.gauge('pacifica_book_age_milliseconds', Date.now() - timestamp);
  }

  setRiskReasons(reasons: string[]): void {
    this.health.riskReasons = reasons;
    this.gauge('pacifica_risk_halted', reasons.length > 0 ? 1 : 0);
  }

  increment(name: string, amount = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + amount);
  }

  gauge(name: string, value: number): void {
    this.gauges.set(name, Number.isFinite(value) ? value : 0);
  }

  private healthSnapshot() {
    const bookAgeMs =
      this.health.lastBookAt > 0
        ? Date.now() - this.health.lastBookAt
        : Number.POSITIVE_INFINITY;
    const healthy =
      this.health.running &&
      this.health.connected &&
      bookAgeMs <= this.staleThresholdMs &&
      this.health.riskReasons.length === 0;
    return {
      healthy,
      running: this.health.running,
      connected: this.health.connected,
      bookAgeMs: Number.isFinite(bookAgeMs) ? bookAgeMs : null,
      riskReasons: this.health.riskReasons,
    };
  }

  private prometheus(): string {
    const lines: string[] = [];
    for (const [name, value] of this.counters) {
      lines.push(`# TYPE ${name} counter`, `${name} ${value}`);
    }
    for (const [name, value] of this.gauges) {
      lines.push(`# TYPE ${name} gauge`, `${name} ${value}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
