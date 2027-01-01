import { STELLAR_USDC_ISSUER } from "../config.js";
import {
  isJsonObject,
  parseJson,
  readString,
  type JsonObject,
  type JsonValue,
} from "../json.js";
import { log } from "../ops/log.js";
import { stellarMemoFromPayoutId } from "../stellar/memo.js";
import { listHorizonUsdcPayments } from "../wallet/horizon.js";
import type { WalletPayment } from "../wallet/payments.js";
import {
  patchPlatformTransaction,
  platformApiHeaders,
} from "./platform-patch.js";
import { buildSep38Rate } from "./rate.js";
import { assertQuoteUsable } from "./sep38.js";
import { platformRpc } from "./sep6-platform.js";

export interface Sep31Transaction {
  id: string;
  status: string;
  amountIn?: string;
  amountInAsset?: string;
  amountOut?: string;
  amountOutAsset?: string;
  amountExpected?: string;
  quoteId?: string;
  toAccount?: string;
  stellarMemo?: string;
  stellarMemoType?: string;
  stellarTransactionId?: string;
  transferReceivedAt?: string;
  startedAt?: string;
  userActionRequiredBy?: string;
}

export interface Sep31PlanContext {
  receivingAccount: string;
  nowMs?: number;
  paymentWindowMs?: number;
  unfundedExpiryMs?: number;
  inboundPayments?: readonly WalletPayment[];
  confirmedPayoutRef?: string;
}

export type Sep31Action =
  | {
      method: "request_onchain_funds";
      destinationAccount: string;
      memo: string;
      memoType: "text";
      amountIn: string;
      amountInAsset: string;
      amountOut: string;
      amountOutAsset: string;
      feeAsset: string;
      userActionRequiredBy: string;
    }
  | {
      method: "notify_onchain_funds_received";
      stellarTransactionId: string;
    }
  | {
      method: "notify_offchain_funds_sent";
      externalTransactionId: string;
    }
  | {
      method: "ready_for_payout";
      stellarTransactionId: string;
    }
  | {
      method: "expire";
      reason: string;
    }
  | {
      method: "wait";
      reason: string;
    };

const DEFAULT_PAYMENT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_UNFUNDED_EXPIRY_MS = 2 * 60 * 60 * 1000;
const TERMINAL_STATUSES = new Set([
  "completed",
  "expired",
  "refunded",
  "error",
  "no_market",
  "too_small",
  "too_large",
]);

function readAmountField(
  row: JsonObject,
  key: string,
): { amount?: string; asset?: string } {
  const raw = row[key];
  if (typeof raw === "string") return { amount: raw };
  if (isJsonObject(raw)) {
    return {
      amount: readString(raw, "amount"),
      asset: readString(raw, "asset"),
    };
  }
  return {};
}

export function parseSep31Transaction(
  row: JsonObject,
): Sep31Transaction | undefined {
  const id = readString(row, "id") ?? "";
  if (!id) return undefined;
  const amountIn = readAmountField(row, "amount_in");
  const amountOut = readAmountField(row, "amount_out");
  const amountExpected = readAmountField(row, "amount_expected");
  return {
    id,
    status: readString(row, "status") ?? "pending_receiver",
    amountIn: amountIn.amount ?? amountExpected.amount,
    amountInAsset:
      readString(row, "amount_in_asset") ??
      amountIn.asset ??
      amountExpected.asset,
    amountOut: amountOut.amount,
    amountOutAsset: readString(row, "amount_out_asset") ?? amountOut.asset,
    amountExpected: amountExpected.amount,
    quoteId: readString(row, "quote_id"),
    toAccount:
      readString(row, "destination_account") ?? readString(row, "to_account"),
    stellarMemo: readString(row, "memo") ?? readString(row, "stellar_memo"),
    stellarMemoType:
      readString(row, "memo_type") ?? readString(row, "stellar_memo_type"),
    stellarTransactionId: readString(row, "stellar_transaction_id"),
    transferReceivedAt: readString(row, "transfer_received_at"),
    startedAt: readString(row, "started_at"),
    userActionRequiredBy: readString(row, "user_action_required_by"),
  };
}

function readRecords(body: JsonValue): JsonObject[] {
  if (Array.isArray(body)) return body.filter(isJsonObject);
  if (!isJsonObject(body)) return [];
  const records = body.records ?? body.transactions;
  if (!Array.isArray(records)) return [];
  return records.filter(isJsonObject);
}

export function parseSep31List(body: JsonValue): Sep31Transaction[] {
  const out: Sep31Transaction[] = [];
  for (const row of readRecords(body)) {
    const tx = parseSep31Transaction(row);
    if (tx) out.push(tx);
  }
  return out;
}

function parseIsoMs(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const normalized =
    value.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(value)
      ? value
      : value + "Z";
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function isUnfundedExpired(
  tx: Sep31Transaction,
  nowMs: number,
  unfundedExpiryMs: number,
): boolean {
  const deadline = parseIsoMs(tx.userActionRequiredBy);
  if (deadline !== undefined && nowMs >= deadline) return true;
  const started = parseIsoMs(tx.startedAt);
  if (started !== undefined && nowMs - started >= unfundedExpiryMs) return true;
  return false;
}

function findMatchingInboundPayment(
  tx: Sep31Transaction,
  receivingAccount: string,
  payments: readonly WalletPayment[],
): WalletPayment | undefined {
  const expectedMemo = tx.stellarMemo || stellarMemoFromPayoutId(tx.id);
  const expectedAmount = Number(tx.amountIn ?? tx.amountExpected ?? "0");
  if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) return undefined;
  return payments.find((payment) => {
    if (payment.direction !== "in") return false;
    if (payment.to !== receivingAccount) return false;
    if (payment.assetCode !== "USDC") return false;
    if (payment.memo !== expectedMemo) return false;
    const paid = Number(payment.amount);
    return Number.isFinite(paid) && paid + 1e-7 >= expectedAmount;
  });
}

function resolveAmounts(tx: Sep31Transaction): {
  amountIn: string;
  amountInAsset: string;
  amountOut: string;
  amountOutAsset: string;
} {
  const amountIn = tx.amountIn ?? tx.amountExpected ?? "0";
  const amountInAsset =
    tx.amountInAsset ?? ("stellar:USDC:" + STELLAR_USDC_ISSUER);
  const amountOutAsset = tx.amountOutAsset ?? "iso4217:XOF";
  if (tx.amountOut && Number(tx.amountOut) > 0) {
    return { amountIn, amountInAsset, amountOut: tx.amountOut, amountOutAsset };
  }
  if (tx.quoteId) {
    try {
      const quote = assertQuoteUsable(tx.quoteId);
      return {
        amountIn,
        amountInAsset,
        amountOut: quote.buyAmount,
        amountOutAsset,
      };
    } catch {
      // Fall back to indicative rate if quote is not in local memory.
    }
  }
  const { rate } = buildSep38Rate({
    type: "indicative",
    sellAsset: amountInAsset,
    buyAsset: amountOutAsset,
    sellAmount: amountIn,
  });
  return {
    amountIn,
    amountInAsset,
    amountOut: rate.buy_amount,
    amountOutAsset,
  };
}

/**
 * Pure state-machine step for one Anchor Platform SEP-31 receive transaction:
 * 1. Fresh pending_receiver (no destination/memo, no on-chain tx) -> request_onchain_funds (-> pending_sender).
 * 2. pending_sender with matching Horizon USDC payment -> notify_onchain_funds_received (-> pending_receiver).
 * 3. Unfunded pending_receiver / pending_sender past deadline -> expire.
 * 4. Funded pending_receiver -> notify_offchain_funds_sent only when a real payout ref exists,
 *    otherwise ready_for_payout (never fabricates a mainnet payout).
 */
export function planSep31Action(
  tx: Sep31Transaction,
  ctx: Sep31PlanContext,
): Sep31Action {
  const nowMs = ctx.nowMs ?? Date.now();
  const paymentWindowMs = ctx.paymentWindowMs ?? DEFAULT_PAYMENT_WINDOW_MS;
  const unfundedExpiryMs = ctx.unfundedExpiryMs ?? DEFAULT_UNFUNDED_EXPIRY_MS;
  const hasOnchainFunds = Boolean(
    tx.stellarTransactionId || tx.transferReceivedAt,
  );

  if (TERMINAL_STATUSES.has(tx.status)) {
    return { method: "wait", reason: tx.status };
  }

  if (tx.status === "pending_receiver" && !hasOnchainFunds) {
    if (isUnfundedExpired(tx, nowMs, unfundedExpiryMs)) {
      return {
        method: "expire",
        reason: "Unfunded SEP-31 payment expired before deposit instructions",
      };
    }
    if (!tx.toAccount || !tx.stellarMemo) {
      const amounts = resolveAmounts(tx);
      return {
        method: "request_onchain_funds",
        destinationAccount: ctx.receivingAccount,
        memo: stellarMemoFromPayoutId(tx.id),
        memoType: "text",
        amountIn: amounts.amountIn,
        amountInAsset: amounts.amountInAsset,
        amountOut: amounts.amountOut,
        amountOutAsset: amounts.amountOutAsset,
        feeAsset: amounts.amountInAsset,
        userActionRequiredBy: new Date(nowMs + paymentWindowMs).toISOString(),
      };
    }
    return { method: "wait", reason: "awaiting platform transition" };
  }

  if (tx.status === "pending_sender") {
    const match = findMatchingInboundPayment(
      tx,
      ctx.receivingAccount,
      ctx.inboundPayments ?? [],
    );
    if (match) {
      return {
        method: "notify_onchain_funds_received",
        stellarTransactionId: match.hash,
      };
    }
    if (isUnfundedExpired(tx, nowMs, unfundedExpiryMs)) {
      return {
        method: "expire",
        reason: "No on-chain Stellar payment received before deadline",
      };
    }
    return { method: "wait", reason: "waiting for inbound Stellar payment" };
  }

  if (tx.status === "pending_receiver" && hasOnchainFunds) {
    if (ctx.confirmedPayoutRef) {
      return {
        method: "notify_offchain_funds_sent",
        externalTransactionId: ctx.confirmedPayoutRef,
      };
    }
    return {
      method: "ready_for_payout",
      stellarTransactionId: tx.stellarTransactionId ?? "confirmed",
    };
  }

  return { method: "wait", reason: tx.status };
}

export interface Sep31DriveDeps {
  receivingAccount: string;
  list: () => Promise<Sep31Transaction[]>;
  listInboundPayments: (account: string) => Promise<WalletPayment[]>;
  rpc: (
    method: string,
    params: JsonObject,
  ) => Promise<{ ok: boolean; detail: string }>;
  expire: (
    transactionId: string,
    reason: string,
  ) => Promise<{ ok: boolean; detail: string }>;
  lookupConfirmedPayoutRef?: (
    tx: Sep31Transaction,
  ) => Promise<string | undefined>;
  nowMs?: number;
  paymentWindowMs?: number;
  unfundedExpiryMs?: number;
}

export async function driveSep31Once(deps: Sep31DriveDeps): Promise<{
  requested: string[];
  received: string[];
  completed: string[];
  expired: string[];
  readyForPayout: string[];
  skipped: string[];
}> {
  const requested: string[] = [];
  const received: string[] = [];
  const completed: string[] = [];
  const expired: string[] = [];
  const readyForPayout: string[] = [];
  const skipped: string[] = [];

  const rows = await deps.list();
  const needsHorizon = rows.some((tx) => tx.status === "pending_sender");
  const inboundPayments = needsHorizon
    ? await deps.listInboundPayments(deps.receivingAccount)
    : [];

  for (const tx of rows) {
    const confirmedPayoutRef =
      tx.status === "pending_receiver" &&
      (tx.stellarTransactionId || tx.transferReceivedAt) &&
      deps.lookupConfirmedPayoutRef
        ? await deps.lookupConfirmedPayoutRef(tx)
        : undefined;
    const action = planSep31Action(tx, {
      receivingAccount: deps.receivingAccount,
      nowMs: deps.nowMs,
      paymentWindowMs: deps.paymentWindowMs,
      unfundedExpiryMs: deps.unfundedExpiryMs,
      inboundPayments,
      confirmedPayoutRef,
    });

    if (action.method === "wait") {
      skipped.push(tx.id);
      continue;
    }

    if (action.method === "ready_for_payout") {
      log("sep31.payout_ready", {
        transaction_id: tx.id,
        stellar_transaction_id: action.stellarTransactionId,
        amount_out: tx.amountOut ?? "",
      });
      readyForPayout.push(tx.id);
      continue;
    }

    if (action.method === "expire") {
      const result = await deps.expire(tx.id, action.reason);
      log(result.ok ? "sep31.expired" : "sep31.expire_failed", {
        transaction_id: tx.id,
        detail: result.detail,
      });
      if (result.ok) expired.push(tx.id);
      else skipped.push(tx.id);
      continue;
    }

    if (action.method === "request_onchain_funds") {
      const params: JsonObject = {
        transaction_id: tx.id,
        message: "Send USDC with the assigned memo to complete transfer",
        destination_account: action.destinationAccount,
        memo: action.memo,
        memo_type: action.memoType,
        amount_in: {
          amount: action.amountIn,
          asset: action.amountInAsset,
        },
        amount_out: {
          amount: action.amountOut,
          asset: action.amountOutAsset,
        },
        fee_details: {
          total: "0",
          asset: action.feeAsset,
        },
        user_action_required_by: action.userActionRequiredBy,
      };
      const result = await deps.rpc("request_onchain_funds", params);
      log(result.ok ? "sep31.funds_requested" : "sep31.rpc_error", {
        transaction_id: tx.id,
        memo: action.memo,
        detail: result.detail,
      });
      if (result.ok) requested.push(tx.id);
      else skipped.push(tx.id);
      continue;
    }

    if (action.method === "notify_onchain_funds_received") {
      const result = await deps.rpc("notify_onchain_funds_received", {
        transaction_id: tx.id,
        stellar_transaction_id: action.stellarTransactionId,
        message: "On-chain USDC payment confirmed on Stellar",
      });
      log(result.ok ? "sep31.funds_received" : "sep31.rpc_error", {
        transaction_id: tx.id,
        stellar_transaction_id: action.stellarTransactionId,
        detail: result.detail,
      });
      if (result.ok) received.push(tx.id);
      else skipped.push(tx.id);
      continue;
    }

    const result = await deps.rpc("notify_offchain_funds_sent", {
      transaction_id: tx.id,
      external_transaction_id: action.externalTransactionId,
      funds_sent_at: new Date(deps.nowMs ?? Date.now()).toISOString(),
      message: "Off-chain payout confirmed",
    });
    log(result.ok ? "sep31.payout_sent" : "sep31.rpc_error", {
      transaction_id: tx.id,
      external_transaction_id: action.externalTransactionId,
      detail: result.detail,
    });
    if (result.ok) completed.push(tx.id);
    else skipped.push(tx.id);
  }

  return {
    requested,
    received,
    completed,
    expired,
    readyForPayout,
    skipped,
  };
}

function platformBase(): string {
  return (process.env.PLATFORM_API_URL ?? "").replace(/\/$/, "");
}

export function sep31ReceivingAccount(): string {
  return (
    process.env.SEP31_RECEIVING_ACCOUNT?.trim() ||
    process.env.STELLAR_OMNIBUS_PUBLIC_KEY?.trim() ||
    ""
  );
}

export async function listPlatformSep31(): Promise<Sep31Transaction[]> {
  const base = platformBase();
  if (!base) return [];
  const response = await fetch(
    base + "/transactions?sep=31&statuses=pending_receiver,pending_sender",
    { headers: platformApiHeaders() },
  );
  const text = await response.text();
  if (!response.ok) {
    log("sep31.list_error", {
      detail: response.status + " " + text.slice(0, 180),
    });
    return [];
  }
  try {
    return parseSep31List(parseJson(text));
  } catch {
    return [];
  }
}

let sep31Timer: ReturnType<typeof setInterval> | undefined;

export function startSep31Schedule(): void {
  if (sep31Timer) return;
  const receivingAccount = sep31ReceivingAccount();
  if (!platformBase() || !receivingAccount) return;
  const seconds = Number(process.env.SEP31_POLL_SECONDS ?? "60");
  const span = (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
  const expiryMinutes = Number(
    process.env.SEP31_UNFUNDED_EXPIRY_MINUTES ?? "120",
  );
  const unfundedExpiryMs =
    Number.isFinite(expiryMinutes) && expiryMinutes > 0
      ? expiryMinutes * 60 * 1000
      : DEFAULT_UNFUNDED_EXPIRY_MS;
  const tick = () => {
    void driveSep31Once({
      receivingAccount,
      list: listPlatformSep31,
      listInboundPayments: listHorizonUsdcPayments,
      rpc: platformRpc,
      expire: (transactionId, reason) =>
        patchPlatformTransaction({
          transactionId,
          status: "expired",
          message: reason,
        }),
      unfundedExpiryMs,
    }).catch((err) => {
      log("sep31.poll_error", {
        message: err instanceof Error ? err.message : "sep31 drive failed",
      });
    });
  };
  sep31Timer = setInterval(tick, span);
  sep31Timer.unref?.();
}
