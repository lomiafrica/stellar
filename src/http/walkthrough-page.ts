import { shell } from "./page-chrome.js";

/** Payment from the 18 Oct 2026 Tranche 1 recording. Public on testnet. */
const TRANCHE1_TX =
  "d407b564fcf113f22711bbaa2738e4077e78b443aa9204e4566ab85f76d9eb0a";

/** Payout roundtrip proofs from the Tranche 2 machine tests. Public on testnet. */
const TRANCHE2_PAYOUT_TX =
  "2fcb2a2610cfbd040e0fa886d38ebf61424bb02c302379f244bc1f3c99d86035";
const TRANCHE2_EARLIER_TX =
  "49e2a131c61d7b3e41e0b53b6a22cb98fe98fbf0fdeadfa2b1e4342ccf328ffe";

/**
 * Home page of the lab. Every completed tranche is listed under its own
 * heading, newest last, so a reviewer can walk the whole grant from one screen.
 */
export function renderWalkthroughPage(): string {
  return shell(
    "Stellar lab",
    `
    <p class="kicker">Testnet lab</p>
    <h1>Stellar lab</h1>
    <p class="lede">lomi. collects CFA francs (XOF) on Wave and MTN. This lab is the test dollar in the middle of a payout. lomi. holds the USDC. The merchant still receives XOF. Each tranche below is one milestone of work, and all of them run on this host.</p>

    <p class="kicker">Tranche 1 · custodial USDC hop</p>
    <ul class="rows card">
      <li>
        <a href="/deposit">Deposit with Freighter</a>
        <span class="step-copy">The anchor has to be running. Freighter signs the login, then this page saves a Wave sandbox credit of 1,000 XOF. That credit is not a Stellar payment.</span>
      </li>
      <li>
        <a href="/anchor/sep24/flow">How the money moves</a>
        <span class="step-copy">The same credit, read as cash in and cash out, without opening a wallet.</span>
      </li>
      <li>
        <a href="https://stellar.expert/explorer/testnet/tx/${TRANCHE1_TX}">One testnet USDC payment</a>
        <span class="step-copy">One payout id, sent twice, one payment. Creating another payment from this site asks for a lab key, so a visit cannot pay twice.</span>
      </li>
    </ul>

    <p class="kicker">Tranche 2 · anchor, quotes, and Bridge</p>
    <ul class="rows card">
      <li>
        <a href="/anchor">SEP map on this host</a>
        <span class="step-copy">The SEP-1 file plus the SEP-6, SEP-12, SEP-24, SEP-31, and SEP-38 endpoints and the last-mile rails, as one JSON map.</span>
      </li>
      <li>
        <a href="/anchor/sep38/price">Indicative XOF / USDC price</a>
        <span class="step-copy">The peg and spread the firm quotes use: 1 EUR = 655.957 XOF. A firm quote carries an id and an expiry, and an expired quote id is refused.</span>
      </li>
      <li>
        <a href="https://github.com/lomiafrica/stellar/blob/main/docs/SEP-6-38.md">Quotes and programmatic transfer</a>
        <span class="step-copy">Firm XOF/USDC quotes and deposit/withdraw by quote id, step by step. A reviewer can replay it against this host with <code>pnpm sep6:replay</code>.</span>
      </li>
      <li>
        <a href="https://github.com/lomiafrica/stellar/blob/main/docs/BRIDGE.md">Bridge sandbox cycle</a>
        <span class="step-copy">One payout id runs an XOF sandbox collect, a USD ledger credit, a Bridge transfer id, a 1 USDC testnet payment, an XOF payout instruction, and a three-way reconcile (<code>pnpm t2:cycle</code>).</span>
      </li>
      <li>
        <a href="/ops/reconcile">Three-way reconcile</a>
        <span class="step-copy">The daily check of the lab ledger, Stellar, and Bridge. Breaks stay in the review queue until someone closes them.</span>
      </li>
      <li>
        <a href="/demo/payouts">Payouts already recorded</a>
        <span class="step-copy">Each row is one payout id and, when it settled, one transaction. The two machine proofs are on testnet: <a href="https://stellar.expert/explorer/testnet/tx/${TRANCHE2_PAYOUT_TX}">2fcb2a26</a> and <a href="https://stellar.expert/explorer/testnet/tx/${TRANCHE2_EARLIER_TX}">49e2a131</a>.</span>
      </li>
    </ul>

    <p class="kicker">Also on this lab</p>
    <ul class="rows card">
      <li>
        <a href="/.well-known/stellar.toml">Stellar file</a>
        <span class="step-copy">XOF and testnet USDC. Wallets read this before the login.</span>
      </li>
      <li>
        <a href="https://github.com/lomiafrica/stellar/tree/main/docs">The repo docs</a>
        <span class="step-copy">Architecture, the anchor, ops, the threat model, and the lomi. integration contract.</span>
      </li>
    </ul>

    <p class="kicker">Not on this host</p>
    <div class="card">
      <p class="note" style="margin:0;">The <code>rail: stellar</code> payout on the hosted lomi. API stays behind an organization allowlist, test first. Mainnet keys and the guarded mainnet scripts are operator work and are not in this lab. There is no Soroban, no lomi. token, no merchant-held keys, and USDC is not a merchant wallet currency.</p>
    </div>
    `,
  );
}
