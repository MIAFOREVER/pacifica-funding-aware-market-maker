export type PacificaEnvironment =
  'mainnet' | 'testnet' | 'staging' | 'localnet';

export type SigningMode = 'agent' | 'direct';

export type OrderSide = 'bid' | 'ask';

export interface MarketInfo {
  symbol: string;
  tick_size: string;
  min_tick: string;
  max_tick: string;
  lot_size: string;
  max_leverage: number;
  isolated_only: boolean;
  min_order_size: string;
  max_order_size: string;
  funding_rate: string;
  next_funding_rate: string;
  created_at: number | string;
  instrument_type?: 'perpetual' | 'spot';
  base_asset?: string;
}

export interface BookLevel {
  p: string;
  a: string;
  n: number | string;
}

export interface BookState {
  symbol: string;
  bids: BookLevel[];
  asks: BookLevel[];
  exchangeTimestamp: number;
  receivedAt: number;
  nonce?: number;
}

export interface PriceInfo {
  symbol: string;
  funding: string;
  next_funding: string;
  oracle: string;
  mark: string;
  open_interest: string;
  volume_24h: string;
  yesterday_price: string;
}

export interface Position {
  symbol: string;
  side: OrderSide;
  amount: string;
  entry_price: string;
  margin: string;
  liq_tick: number;
  adl_tick: number;
  funding: string;
  isolated: boolean;
  created_at?: string | number;
  updated_at?: string | number;
  user?: string;
}

export interface OpenOrder {
  order_id: number;
  symbol: string;
  side: OrderSide;
  price: string | number;
  initial_amount: string;
  filled_amount: string;
  cancelled_amount: string;
  reduce_only: boolean;
  client_order_id?: string | null;
  created_at: string | number;
  updated_at: string | number;
  order_type: string;
}

export interface AccountInfo {
  account_equity: string;
  available_to_spend: string;
  available_to_withdraw: string;
  balance: string;
  fee_level: number;
  maker_fee: string;
  taker_fee: string;
  orders_count: number;
  pending_balance: string;
  positions_count: number;
  stop_orders_count: number;
  total_margin_used: string;
  cross_mmr: string;
  updated_at: number;
}

export interface DesiredQuote {
  key: string;
  level: number;
  side: OrderSide;
  price: string;
  amount: string;
  notionalUsd: number;
}

export interface TrackedOrder {
  clientOrderId: string;
  orderId: number;
  symbol: string;
  side: OrderSide;
  level: number;
  price: string;
  amount: string;
  createdAt: number;
}

export interface QuoteContext {
  book: BookState;
  market: MarketInfo;
  position?: Position;
  priceInfo?: PriceInfo;
  makerFeeRate: number;
}
