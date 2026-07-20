import type {
  AccountInfo,
  BookLevel,
  OpenOrder,
  OrderSide,
  Position,
} from '../types.js';

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error: string | null;
  code: number | null;
}

export interface RestBook {
  s: string;
  l: [BookLevel[], BookLevel[]];
  t: number;
  li?: number;
}

export interface SignedHeader {
  account: string;
  agent_wallet: string | null;
  signature: string;
  timestamp: number;
  expiry_window: number;
}

export interface CreateOrderPayload {
  symbol: string;
  price: string;
  reduce_only: boolean;
  amount: string;
  side: OrderSide;
  tif: 'ALO';
  client_order_id: string;
}

export interface CancelOrderPayload {
  symbol: string;
  order_id: number;
}

export type SignedCreateOrder = SignedHeader & CreateOrderPayload;
export type SignedCancelOrder = SignedHeader & CancelOrderPayload;

export type BatchAction =
  | { type: 'Create'; data: SignedCreateOrder }
  | { type: 'Cancel'; data: SignedCancelOrder };

export interface BatchResult {
  success: boolean;
  order_id?: number;
  error?: string;
}

export interface AccountSnapshot {
  account: AccountInfo;
  positions: Position[];
  openOrders: OpenOrder[];
}

export interface WsBookData {
  s: string;
  l: [BookLevel[], BookLevel[]];
  t: number;
  li?: number;
}

export interface WsPosition {
  u: string;
  s: string;
  d: OrderSide;
  a: string;
  p: string;
  m: string;
  lt: number;
  at: number;
  f: string;
  i: boolean;
  t: number;
}

export interface WsAccountInfo {
  b: string;
  f: number;
  ae: string;
  as: string;
  aw: string;
  pb: string;
  mu: string;
  cm: string;
  pc: number;
  oc: number;
  sc: number;
  t: number;
}

export interface WsOrderUpdate {
  i: number;
  s: string;
  d: OrderSide;
  e: string;
  os: string;
  I?: string | null;
}
