import assert from "node:assert/strict";
import test from "node:test";
import {
  driveSep31Once,
  planSep31Action,
  type Sep31Transaction,
} from "../src/anchor/sep31-platform.js";
import { stellarMemoFromPayoutId } from "../src/stellar/memo.js";

const RECEIVING = "GCK53O55RLLES3CICGN6KHPMGTMLWDISTWSUHJD7QOXHLI4TWXLYKOSK";
const NOW = Date.parse("2027-01-01T10:00:00Z");

test("fresh SEP-31 pending_receiver requests on-chain funds with memo and destination", () => {
  const tx: Sep31Transaction = {
    id: "d78f88d1-3491-411f-8bf6-5c8d5ab19878",
    status: "pending_receiver",
    amountIn: "10",
    amountInAsset: "stellar:USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    amountOut: "6104",
    amountOutAsset: "iso4217:XOF",
    startedAt: "2027-01-01T09:50:00Z",
  };
  const action = planSep31Action(tx, {
    receivingAccount: RECEIVING,
    nowMs: NOW,
  });
  assert.equal(action.method, "request_onchain_funds");
  if (action.method === "request_onchain_funds") {
    assert.equal(action.destinationAccount, RECEIVING);
    assert.equal(action.memo, stellarMemoFromPayoutId(tx.id));
    assert.equal(action.memoType, "text");
    assert.equal(action.amountIn, "10");
    assert.equal(action.amountOut, "6104");
  }
});

test("SEP-31 pending_sender moves to pending_receiver when matching Horizon USDC arrives", () => {
  const id = "4ea7903c-2f0a-418f-8852-6655b6fb6574";
  const tx: Sep31Transaction = {
    id,
    status: "pending_sender",
    amountIn: "10",
    toAccount: RECEIVING,
    stellarMemo: stellarMemoFromPayoutId(id),
    startedAt: "2027-01-01T09:50:00Z",
  };
  const action = planSep31Action(tx, {
    receivingAccount: RECEIVING,
    nowMs: NOW,
    inboundPayments: [
      {
        hash: "abc123stellarhash",
        amount: "10.0000000",
        from: "GSENDERACCOUNT",
        to: RECEIVING,
        memo: stellarMemoFromPayoutId(id),
        assetCode: "USDC",
        direction: "in",
      },
    ],
  });
  assert.deepEqual(action, {
    method: "notify_onchain_funds_received",
    stellarTransactionId: "abc123stellarhash",
  });
});

test("unfunded SEP-31 past expiry window expires instead of staying stuck", () => {
  const tx: Sep31Transaction = {
    id: "dc551d9c-b550-44d3-a4ba-213ee35c27c8",
    status: "pending_sender",
    amountIn: "10",
    toAccount: RECEIVING,
    stellarMemo: stellarMemoFromPayoutId("dc551d9c-b550-44d3-a4ba-213ee35c27c8"),
    startedAt: "2027-01-01T05:35:00Z",
  };
  const action = planSep31Action(tx, {
    receivingAccount: RECEIVING,
    nowMs: NOW,
    inboundPayments: [],
  });
  assert.equal(action.method, "expire");
});

test("funded SEP-31 pending_receiver never fabricates payout without confirmed external ref", () => {
  const tx: Sep31Transaction = {
    id: "funded-tx-1",
    status: "pending_receiver",
    amountIn: "10",
    amountOut: "6104",
    stellarTransactionId: "abc123stellarhash",
    startedAt: "2027-01-01T09:50:00Z",
  };
  const withoutRef = planSep31Action(tx, {
    receivingAccount: RECEIVING,
    nowMs: NOW,
  });
  assert.deepEqual(withoutRef, {
    method: "ready_for_payout",
    stellarTransactionId: "abc123stellarhash",
  });
  const withRef = planSep31Action(tx, {
    receivingAccount: RECEIVING,
    nowMs: NOW,
    confirmedPayoutRef: "wave_payout_999",
  });
  assert.deepEqual(withRef, {
    method: "notify_offchain_funds_sent",
    externalTransactionId: "wave_payout_999",
  });
});

test("driveSep31Once orchestrates request, receipt, payout, and expiry", async () => {
  const rpcs: Array<{ method: string; id: string }> = [];
  const expiredIds: string[] = [];
  const res = await driveSep31Once({
    receivingAccount: RECEIVING,
    nowMs: NOW,
    list: async () => [
      {
        id: "tx-new-1111",
        status: "pending_receiver",
        amountIn: "10",
        amountOut: "6104",
        startedAt: "2027-01-01T09:55:00Z",
      },
      {
        id: "tx-paid-2222",
        status: "pending_sender",
        amountIn: "5",
        toAccount: RECEIVING,
        stellarMemo: stellarMemoFromPayoutId("tx-paid-2222"),
        startedAt: "2027-01-01T09:55:00Z",
      },
      {
        id: "tx-stale-3333",
        status: "pending_receiver",
        amountIn: "10",
        startedAt: "2027-01-01T05:35:00Z",
      },
      {
        id: "tx-ready-4444",
        status: "pending_receiver",
        amountIn: "10",
        amountOut: "6104",
        stellarTransactionId: "stellarhash4444",
        startedAt: "2027-01-01T09:50:00Z",
      },
    ],
    listInboundPayments: async () => [
      {
        hash: "stellarhash2222",
        amount: "5.0000000",
        from: "GSENDER",
        to: RECEIVING,
        memo: stellarMemoFromPayoutId("tx-paid-2222"),
        assetCode: "USDC",
        direction: "in",
      },
    ],
    rpc: async (method, params) => {
      rpcs.push({ method, id: String(params.transaction_id) });
      return { ok: true, detail: "200 ok" };
    },
    expire: async (id) => {
      expiredIds.push(id);
      return { ok: true, detail: "200 ok" };
    },
  });
  assert.deepEqual(res.requested, ["tx-new-1111"]);
  assert.deepEqual(res.received, ["tx-paid-2222"]);
  assert.deepEqual(res.expired, ["tx-stale-3333"]);
  assert.deepEqual(res.readyForPayout, ["tx-ready-4444"]);
  assert.deepEqual(rpcs, [
    { method: "request_onchain_funds", id: "tx-new-1111" },
    { method: "notify_onchain_funds_received", id: "tx-paid-2222" },
  ]);
  assert.deepEqual(expiredIds, ["tx-stale-3333"]);
});
