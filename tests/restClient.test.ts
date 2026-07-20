import { afterEach, describe, expect, it, vi } from 'vitest';
import { PacificaRestClient } from '../src/pacifica/restClient.js';
import type { BatchAction } from '../src/pacifica/types.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PacificaRestClient retries', () => {
  it('retries a transient GET network failure', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('temporary network failure'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: true, data: [], error: null, code: null }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const client = new PacificaRestClient('https://test-api.pacifica.fi');
    await expect(client.getMarketInfo()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not automatically retry an order POST', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error('connection lost after send'));
    vi.stubGlobal('fetch', fetchMock);
    const action: BatchAction = {
      type: 'Create',
      data: {
        account: 'account',
        agent_wallet: null,
        signature: 'signature',
        timestamp: 1,
        expiry_window: 5_000,
        symbol: 'BTC',
        price: '100000',
        reduce_only: false,
        amount: '0.001',
        side: 'bid',
        tif: 'ALO',
        client_order_id: '7dff9117-201a-4cb7-a9df-5bce4383e8d1',
      },
    };

    const client = new PacificaRestClient('https://test-api.pacifica.fi');
    await expect(client.batchOrders([action])).rejects.toThrow(
      'connection lost after send',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
