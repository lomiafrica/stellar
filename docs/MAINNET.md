# Mainnet path

Mainnet infrastructure is isolated from the testnet lab:

- **Testnet lab (unchanged):** `https://stellar.lomi.africa/.well-known/stellar.toml` serves `public/stellar.toml` against the testnet Anchor Platform (`anchor/Dockerfile` keeps `STELLAR_ANCHOR_CONFIG=/config/anchor-config.yaml` as the safe default).
- **Mainnet Anchor Platform (live):** `https://anchor.lomi.africa` runs an isolated Anchor Platform deployment with `STELLAR_ANCHOR_CONFIG=/config/anchor-config.mainnet.yaml` (`assets.mainnet.yaml`), a dedicated Postgres database, and a dedicated mainnet SEP-10 signing key (`GCM3D2HW5JFFL5EUFPHNAJRZJH5QJQMQP3RZK4EKYOZRPH36MWWV5OBY`).
- **Mainnet SEP-1 discovery:** `https://lomi.africa/.well-known/stellar.toml` mirrors `public/stellar.mainnet.toml` and advertises the live mainnet endpoints (`sep6`, `sep10` `/auth`, `sep12`, `sep24`, `sep31`, `sep38`), Circle mainnet USDC (`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`), and the mainnet omnibus (`GCK53O55RLLES3CICGN6KHPMGTMLWDISTWSUHJD7QOXHLI4TWXLYKOSK`).
- **Automated readiness check:** `pnpm mainnet:check` verifies each automatic gate actively (keys, sealed envelope, limits, toml, anchor assets, Bridge URL, on-chain trustline and multisig, allowlist) and exits nonzero while any gate is not ready.

## Rollout status

1. **Mainnet omnibus & Circle USDC trustline (done):** Dedicated mainnet omnibus `GCK53O55RLLES3CICGN6KHPMGTMLWDISTWSUHJD7QOXHLI4TWXLYKOSK` funded on Stellar Public with Circle mainnet USDC trustline (`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`), completely separate from testnet omnibus `GD6PH2FAK5DQFFFALZVAT337R7NDGSPWT4R6UBGA5GYLL7N5U4C4GI7I`.
2. **Isolated KMS signer & multisig (in progress):** Isolated KMS signer deployed with per-payout and 24h USDC caps and 3 on-chain signers (`GCK53O55...` weight 2, two cosigners weight 1). Raising `high_threshold` from `2` to `3` requires a founder-signed `setOptions` transaction.
3. **Mainnet Anchor Platform & SEP-1 (done):** `https://anchor.lomi.africa` deployed on Stellar Public with dedicated Postgres and SEP-10 key (`GCM3D2HW5JFFL5EUFPHNAJRZJH5QJQMQP3RZK4EKYOZRPH36MWWV5OBY`), serving `/sep6/info`, `/sep24/info`, `/sep31/info`, `/sep38/info`, and `/auth`; `public/stellar.mainnet.toml` and `https://lomi.africa/.well-known/stellar.toml` updated to live mainnet.
4. **Bridge production USD/USDC leg (pending):** Waiting for Bridge production credentials and omnibus allowlist. Until active, the lab keeps the mock adapter when `BRIDGE_API_KEY` is unset.
5. **Pilot allowlist & live payout enablement (pending):** Populate `STELLAR_RAIL_ORGANIZATION_IDS` with pilot merchant orgs, run the first internal treasury hop, and only then flip `STELLAR_RAIL_ALLOW_LIVE` for controlled mainnet settlement.

`pnpm mainnet:keys` continues to refuse execution unless both `STELLAR_NETWORK=public` and `STELLAR_MAINNET_CONFIRM=YES` are set.
