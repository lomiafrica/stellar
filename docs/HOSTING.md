# Host the lab

This lab serves SEP-1 at `/.well-known/stellar.toml`. Anchor Platform is a second container (`stellar/anchor-platform:4.8.0`) with SEP-10, SEP-12, and SEP-24.

This lab lives on its own Railway project named **Stellar**. Mutating demo routes require `X-Lab-Key` when the lab is hosted.

## Railway (standalone project)

1. Private Railway project **Stellar**.
2. Service **lab** from `lomiafrica/stellar` (`main`), Dockerfile at repo root.
3. Health check: `/health` (SEP-1 remains `/.well-known/stellar.toml`).
4. Generate a `*.up.railway.app` domain. `stellar.lomi.africa` is live as of 30 Nov 2026: the Cloudflare Worker in `edge/` proxies that hostname to the Railway service domain, and `PUBLIC_BASE_URL` on this service is set to `https://stellar.lomi.africa` so the toml and SEP links render on the public host.
5. Lab env only (no production payment-processor secrets; leave `LOMI_MERCHANT_VERIFY_URL` empty):

```
PORT=3456
PUBLIC_BASE_URL=https://<the-public-host>
ANCHOR_PUBLIC_URL=https://<anchor-host>
PLATFORM_API_URL=http://${{anchor.RAILWAY_PRIVATE_DOMAIN}}:8085
STELLAR_NETWORK=testnet
OMNIBUS_SECRET=S…
MERCHANT_SECRET=S…
LAB_API_KEY=
LAB_MAX_USDC_PER_PAYOUT=100
LAB_MAX_USDC_PER_DAY=500
SEP10_SIGNING_SEED=S…
SEP10_SIGNING_PUBLIC_KEY=G…
SEP10_JWT_SECRET=
CALLBACK_AUTH_SECRET=
SEP24_INTERACTIVE_URL_JWT_SECRET=
SEP12_ACCEPTED_ACCOUNTS=G…
# Optional. Leave unset to keep the local testnet key. When all three are set, the seed is unsealed only to sign.
# STELLAR_KMS_CIPHERTEXT=
# STELLAR_KMS_PUBLIC_KEY=G…
# STELLAR_KMS_KEK=
# Amounts above this need header X-Lab-Approval. Default 100.
# LAB_DUAL_CONTROL_USDC=100
# LAB_APPROVAL_SECRET=
WEB_AUTH_ENDPOINT=https://<anchor-host>/auth
```

Keep secrets in environment variables. The ledger is not a secret: mount a volume at `/data` and set `STELLAR_DATA_DIR=/data` so reconcile history survives a deploy. The image starts as root only long enough to `chown` that directory to the `lab` user, then drops privileges. Bootstrap keys from env on each deploy.

6. Service **Postgres** (Railway plugin). Anchor 4.8.0 has no SQLite/H2 driver.

7. Service **anchor** from the same repo, `anchor/` as root, `FROM stellar/anchor-platform:4.8.0`. Start: `java -jar /app/anchor-platform-runner.jar --sep-server --platform-server`. `HOME_DOMAIN` = lab host (no scheme), `LAB_BASE_URL` = public lab URL, `SEP10_SIGNING_SEED` from env. Never commit the seed.

```
DATA_TYPE=postgres
DATA_SERVER=${{Postgres.PGHOST}}:${{Postgres.PGPORT}}
DATA_DATABASE=${{Postgres.PGDATABASE}}
DATA_FLYWAY_ENABLED=true
SECRET_DATA_USERNAME=${{Postgres.PGUSER}}
SECRET_DATA_PASSWORD=${{Postgres.PGPASSWORD}}
SEP10_WEB_AUTH_DOMAIN=<anchor public host, no scheme>
SECRET_CALLBACK_API_AUTH_SECRET=<same as lab CALLBACK_AUTH_SECRET>
SECRET_PLATFORM_API_AUTH_SECRET=<same as lab CALLBACK_AUTH_SECRET>
SECRET_SEP24_INTERACTIVE_URL_JWT_SECRET=<same as lab SEP24_INTERACTIVE_URL_JWT_SECRET>
SECRET_SEP24_MORE_INFO_URL_JWT_SECRET=<same as interactive JWT secret>
```

Lab `WEB_AUTH_ENDPOINT=https://<anchor-host>/auth` so SEP-1 points wallets at SEP-10. Toml `TRANSFER_SERVER_SEP0024` / `KYC_SERVER` point at the Anchor host `/sep24` and `/sep12`.

Mutating lab routes (`POST /demo/payouts`, `POST /demo/settle`, `POST /mock/bridge/fund`) require `X-Lab-Key` when `PUBLIC_BASE_URL` is not localhost. If `LAB_API_KEY` is unset on the public lab, those routes return 503.
