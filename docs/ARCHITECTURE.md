# Technical architecture: USDC settlement (lomi.)

**Repo:** [github.com/lomiafrica/stellar](https://github.com/lomiafrica/stellar)  
**Company:** LOMI. INC (Delaware). Ivorian subsidiary: LOMI.AFRICA S.A.R.L. (Abidjan)  
**Network:** Stellar Testnet

lomi. processes merchant payments in UEMOA (XOF). This repo is a standalone lab for a custodial Circle USDC hop on Stellar: same public payout model (`POST /payouts`), merchants never hold keys.

Anchor Platform config is in `anchor/` with SEP-6 and SEP-38 enabled. Bridge is a sandbox client when `BRIDGE_API_KEY` is set, and a mock adapter otherwise. See [BRIDGE.md](./BRIDGE.md), [OPS.md](./OPS.md), and [THREAT-MODEL.md](./THREAT-MODEL.md).

How that hop shows up on the lomi. phone, next to cards, mobile money, and bank payouts: [PRODUCT-ROADMAP.md](./PRODUCT-ROADMAP.md).

## Public repositories

Open-core integrator surface on GitHub. Merchant API reference: [docs.lomi.africa](https://docs.lomi.africa).

| Repo                                                                                                                  | What                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [lomiafrica/lomi.](https://github.com/lomiafrica/lomi.)                                                               | Umbrella: docs, CLI, MCP, TypeScript SDK, Go SDK                                                                 |
| [lomiafrica/lomi-python-sdk](https://github.com/lomiafrica/lomi-python-sdk)                                           | Python SDK (`lomi-sdk`)                                                                                          |
| [lomiafrica/lomi-php-sdk](https://github.com/lomiafrica/lomi-php-sdk)                                                 | PHP SDK                                                                                                          |
| [lomiafrica/plugins](https://github.com/lomiafrica/plugins)                                                           | Plugin collection                                                                                                |
| [lomiafrica/woo](https://github.com/lomiafrica/woo)                                                                   | WooCommerce plugin                                                                                               |
| [lomiafrica/magento](https://github.com/lomiafrica/magento)                                                           | Magento extension                                                                                                |
| [lomiafrica/prestashop](https://github.com/lomiafrica/prestashop)                                                     | PrestaShop module                                                                                                |
| [lomiafrica/bubble](https://github.com/lomiafrica/bubble)                                                             | Bubble.io plugin                                                                                                 |
| [lomiafrica/agent-plugin](https://github.com/lomiafrica/agent-plugin)                                                 | Agent marketplace plugin                                                                                         |
| [lomiafrica/pi-spi-sdk](https://github.com/lomiafrica/pi-spi-sdk)                                                     | π-SPI QR SDK                                                                                                     |
| [lomiafrica/lomi. `apps/plugins/references`](https://github.com/lomiafrica/lomi./tree/master/apps/plugins/references) | Hosted checkout (`payment-integration-sdk-reference`) and direct charges (`direct-charge-integration-reference`) |
| [lomiafrica/commerce](https://github.com/lomiafrica/commerce)                                                         | E-commerce boilerplate                                                                                           |
| [lomiafrica/events](https://github.com/lomiafrica/events)                                                             | Events boilerplate                                                                                               |
| [lomiafrica/wallet](https://github.com/lomiafrica/wallet)                                                             | Wallet sandbox                                                                                                   |
| [lomiafrica/crm](https://github.com/lomiafrica/crm)                                                                   | CRM                                                                                                              |
| [lomiafrica/stellar](https://github.com/lomiafrica/stellar)                                                           | This testnet lab                                                                                                 |
| [lomiafrica/arc](https://github.com/lomiafrica/arc)                                                                   | Circle Arc USDC lab                                                                                              |
| [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop)                                                           | Oxlint plugin (upstream)                                                                                         |
| [lomiafrica/payterm](https://github.com/lomiafrica/payterm)                                                           | ESP32 PromptPay terminal                                                                                         |
| [lomiafrica/gsc-mcp](https://github.com/lomiafrica/gsc-mcp)                                                           | Search Console MCP                                                                                               |

Published SDKs: npm `@lomi./sdk`, PyPI `lomi-sdk`. The Go SDK lives in the umbrella repo.

## 1. Goal

Replace the correspondent-banking XOF to USD leg with Circle USDC on Stellar, while:

- merchants keep Wave / MTN / SPI / card UX
- merchant balances stay XOF | USD | EUR (USDC is treasury, not a wallet currency)
- every on-chain `Payment` is reconcilable via `memo = payout_id`
- the HTTP surface matches `POST /payouts` so `rail: "stellar"` does not invent a second API

Clone and run this repo on its own.

## 2. System overview

```
Merchant products (docs, CLI, MCP, plugins, hosted checkout)
  Wave, MTN, SPI, cards
                 |
                 v
Public payouts API
  POST /payouts   rail = wave | mtn | spi | bank | stellar

This lab (testnet)
  POST /demo/payouts  rail = stellar
        |                              |
        v                              v
   mock Bridge                    Stellar classic
   USD <-> USDC                   Omnibus custodial USDC
   (stub)                         Payment + memo = payout_id
                                  SEP-1 toml in-repo
```

If `rail: "stellar"` is enabled on the hosted API later: allowlisted organizations, test first, real Bridge, Anchor Platform for XOF SEPs. Field map: [LOMI-INTEGRATION-CONTRACT.md](./LOMI-INTEGRATION-CONTRACT.md).

| Building block           | Role                                     | In this repo                                     |
| ------------------------ | ---------------------------------------- | ------------------------------------------------ |
| Circle USDC              | Settlement asset (consume, do not issue) | Testnet trustlines                               |
| Stellar classic payments | Omnibus to merchant, memo = payout id    | Implemented                                      |
| Bridge                   | USD <-> USDC treasury                    | Sandbox client, or mock if no API key            |
| Stellar Anchor Platform  | XOF on/off-ramp SEP stack                | Official image in `anchor/`, SEP-6 and SEP-38 on |

## 3. What runs today

Standalone app. No other lomi. repo is required to install or run it.

| Capability                                    | Status                                   |
| --------------------------------------------- | ---------------------------------------- |
| Friendbot XLM + Circle USDC trustlines        | On testnet                               |
| Memo-keyed USDC Payment (omnibus to merchant) | `pnpm settle:10`                         |
| Local `stellar_settlements.json` ledger       | Lab-only JSON                            |
| `POST /demo/payouts` (`rail: stellar`)        | Same body as public `POST /payouts`      |
| Bridge sandbox client, mock if no API key     | `pnpm bridge:bootstrap`, `pnpm t2:cycle` |
| Daily three-way reconcile on a volume         | `GET /ops/reconcile/latest`              |
| SEP-1 `stellar.toml`                          | Hosted at `/.well-known/stellar.toml`    |
| SEP-12 / SEP-24 sandbox                       | Merchant verify callback + last-mile     |

**Testnet accounts**

- Omnibus: https://stellar.expert/explorer/testnet/account/GD6PH2FAK5DQFFFALZVAT337R7NDGSPWT4R6UBGA5GYLL7N5U4C4GI7I
- Merchant: https://stellar.expert/explorer/testnet/account/GAOHXCYCLGQDETU33F4AB5DZUSEPRHHEROJ3FCZ6I4S6MDV7FZQVVW2Y
- Create merchant: https://stellar.expert/explorer/testnet/tx/e96251153bdc95d2adc790438251bf2fbcffde2e1c900b3dea888b9c2c1ba4bd
- Trustline (omnibus): https://stellar.expert/explorer/testnet/tx/373a81110a922f41648f79fd512973a536958111e525d5987081f9a3c2df8c2a
- Trustline (merchant): https://stellar.expert/explorer/testnet/tx/f88d3263680ef113753a18aa756c07d806d8a2e08938b5d110a11de3b72f2605

Public keys and tx ids: [`data/testnet-proof.json`](../data/testnet-proof.json). Reproduce: `pnpm bootstrap` then `pnpm settle:10` then `pnpm proof`.

## 4. Settlement flow

1. Merchant earns XOF via Wave / MTN / PI-SPI.
2. Payout with `rail: "stellar"` (allowlisted). In this lab: `POST /demo/payouts`.
3. Treasury holds Circle USDC on Stellar (Bridge mocked here).
4. Omnibus signs USDC `Payment` to the destination custodial account. Memo is the first 28 chars of `payout_id`.
5. Last mile stays Wave / MTN / SPI / bank (mocked here).
6. Webhooks may carry `stellar_transaction_id` and `bridge_transfer_id`.
7. Reconcile: lab JSON ledger <-> RPC/Horizon.

Merchants never see wallets or keys.

## 5. SEP map

| SEP    | Lab                                     | Later                                      |
| ------ | --------------------------------------- | ------------------------------------------ |
| SEP-1  | `stellar.toml` + XOF metadata           | Hosted toml with XOF fiat metadata         |
| SEP-10 | Official platform `/auth`               | Wallet / anchor auth                       |
| SEP-12 | Lab callback + sandbox PUT              | KYC/KYB via existing merchant verification |
| SEP-24 | Interactive sandbox last mile           | Interactive deposit/withdraw to Wave/MTN   |
| SEP-6  | Platform `/sep6` plus lab rate callback | Programmatic deposit and withdraw          |
| SEP-38 | Platform `/sep38`, firm quotes with TTL | XOF/USDC, XOF pegged to EUR                |
| SEP-31 | Lab inbound stub                        | UEMOA receiving corridor                   |

No Soroban. Classic payments, then Anchor Platform if we take the rail live.

## 6. Stellar RPC

Prefer Stellar RPC (Horizon is in maintenance for new features):

- `sendTransaction` / `getTransaction` (poll ~2s, timeout ~30s)
- `getLedgerEntries` for balances / trustlines
- `getLatestLedger`, `getFeeStats`
- No `simulateTransaction` (no Soroban)

Testnet USDC issuer: `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`  
Mainnet USDC issuer: `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`

## 7. Lab ledger

Lab file `data/stellar_settlements.json` (this repo only):

```
id, organization_id, environment,
payout_id, destination, last_mile_rail,
amount, currency_code, amount_usdc,
stellar_tx_hash, bridge_transfer_id, memo,
status (pending|processing|completed|failed),
created_at, updated_at
```

Merchant currencies stay XOF | USD | EUR. USDC is the treasury hop.

Idempotency: same `payout_id` means at most one on-chain Payment.

## 8. Custody

- Omnibus / custodial. Merchants never hold secrets.
- A live rail would use HSM/KMS signing, Stellar multisig on treasury, velocity limits, dual-control above threshold.
- Lab: local gitignored testnet keys. A sealed seed (`EnvelopeSigner`) is used only when the ciphertext, the public key, and a separate key-encryption key are all set. Amounts above `LAB_DUAL_CONTROL_USDC` (default 100) need a second approval.

## 9. Dependencies

| Dependency            | Role             | Here vs later                                                                                                                             |
| --------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Circle USDC           | Settlement asset | Testnet; consume only, never issue                                                                                                        |
| Bridge                | USD <-> USDC     | Sandbox client when `BRIDGE_API_KEY` is set. RSA webhook receiver is `POST /bridge/webhook`. Sandbox does not deliver on Stellar testnet. |
| Anchor Platform (SDF) | SEP stack        | `anchor/docker-compose.yml`                                                                                                               |
| Wave / MTN / SPI      | Last mile        | Live on lomi.; mocked here                                                                                                                |
| BCEAO                 | Regulatory       | PI licence application in progress; MoR under partner banks                                                                               |

## 10. If we take this live

See [BUILD-PHASES.md](./BUILD-PHASES.md). Short version:

1. Keep this repo public: memo-keyed payments, ledger, reconcile, SEP-1.
2. XOF Anchor on testnet: official Anchor Platform (SEP-1/10/12/24), last mile adapters here.
3. `rail: "stellar"` on public `POST /payouts`: same JSON body, org allowlist, test first.
4. Bridge adapter + RSA webhook verification + signing interface + three-way reconcile (this lab has the seams).
5. Mainnet, merchant pilot, optional SEP-31 receiving corridor. Still custodial. Still no merchant wallets.

## 11. Regulatory

- We do not issue a fiat-backed token. We consume Circle USDC and would anchor XOF as a deposit claim.
- BCEAO payment institution licence application in progress. We operate as Merchant-of-Record under partner banking arrangements.
