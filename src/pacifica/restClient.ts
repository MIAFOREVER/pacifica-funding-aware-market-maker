import type {
  AccountInfo,
  BookState,
  MarketInfo,
  OpenOrder,
  Position,
} from '../types.js';
import type {
  ApiEnvelope,
  BatchAction,
  BatchResult,
  RestBook,
} from './types.js';

interface RequestOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string | number | undefined>;
  body?: object;
}

interface BatchResponse {
  results: BatchResult[];
}

const MAX_GET_RETRIES = 2;

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function retryDelay(attempt: number): number {
  return 250 * 2 ** attempt + Math.floor(Math.random() * 100);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(body: unknown, fallback: string): string {
  if (isRecord(body) && typeof body.error === 'string') return body.error;
  if (
    isRecord(body) &&
    isRecord(body.data) &&
    typeof body.data.error === 'string'
  ) {
    return body.data.error;
  }
  return fallback;
}

export class PacificaRestClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiConfigKey?: string,
  ) {}

  async getMarketInfo(): Promise<MarketInfo[]> {
    const response =
      await this.request<ApiEnvelope<MarketInfo[]>>('/api/v1/info');
    return response.data;
  }

  async getBook(symbol: string): Promise<BookState> {
    const response = await this.request<ApiEnvelope<RestBook>>('/api/v1/book', {
      query: { symbol, agg_level: 1 },
    });
    return {
      symbol: response.data.s,
      bids: response.data.l[0],
      asks: response.data.l[1],
      exchangeTimestamp: response.data.t,
      receivedAt: Date.now(),
      ...(response.data.li === undefined ? {} : { nonce: response.data.li }),
    };
  }

  async getPositions(account: string): Promise<Position[]> {
    const response = await this.request<ApiEnvelope<Position[]>>(
      '/api/v1/positions',
      { query: { account } },
    );
    return response.data;
  }

  async getOpenOrders(account: string): Promise<OpenOrder[]> {
    const response = await this.request<ApiEnvelope<OpenOrder[]>>(
      '/api/v1/orders',
      { query: { account } },
    );
    return response.data;
  }

  async getAccount(account: string): Promise<AccountInfo> {
    const response = await this.request<ApiEnvelope<AccountInfo>>(
      '/api/v1/account',
      { query: { account } },
    );
    return response.data;
  }

  async batchOrders(actions: BatchAction[]): Promise<BatchResult[]> {
    if (actions.length === 0) return [];
    if (actions.length > 10) {
      throw new Error('Pacifica batch requests support at most 10 actions');
    }

    const response = await this.request<
      ApiEnvelope<BatchResponse> | BatchResponse
    >('/api/v1/orders/batch', {
      method: 'POST',
      body: { actions },
    });
    return 'data' in response ? response.data.results : response.results;
  }

  private async request<T>(
    path: string,
    options: RequestOptions = {},
    attempt = 0,
  ): Promise<T> {
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiConfigKey) headers['PF-API-KEY'] = this.apiConfigKey;

    const method = options.method ?? 'GET';
    const requestInit: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(10_000),
    };
    if (options.body) requestInit.body = JSON.stringify(options.body);
    let response: Response;
    try {
      response = await fetch(url, requestInit);
    } catch (error) {
      if (method === 'GET' && attempt < MAX_GET_RETRIES) {
        await delay(retryDelay(attempt));
        return this.request<T>(path, options, attempt + 1);
      }
      throw error;
    }
    const raw = await response.text();
    if (
      method === 'GET' &&
      attempt < MAX_GET_RETRIES &&
      (response.status === 429 || response.status >= 500)
    ) {
      await delay(retryDelay(attempt));
      return this.request<T>(path, options, attempt + 1);
    }
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(
        `Pacifica returned invalid JSON (${response.status}): ${raw.slice(0, 200)}`,
      );
    }

    if (!response.ok) {
      throw new Error(
        `Pacifica API ${response.status}: ${errorMessage(parsed, response.statusText)}`,
      );
    }
    if (isRecord(parsed) && parsed.success === false) {
      throw new Error(errorMessage(parsed, 'Pacifica API request failed'));
    }
    return parsed as T;
  }
}
