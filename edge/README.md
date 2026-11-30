# stellar.lomi.africa edge worker

Cloudflare Worker that serves `stellar.lomi.africa` on the `lomi.africa` zone and proxies to the standalone Railway lab (`lab-production-5fac.up.railway.app`, Railway project `Stellar`, service `lab`).

Deploy from this folder:

```bash
pnpm dlx wrangler deploy --config edge/wrangler.jsonc
```

The worker only rewrites the host headers (`x-forwarded-host`, `x-forwarded-proto`) and Railway redirects that point back at the origin host. The lab itself reads `PUBLIC_BASE_URL=https://stellar.lomi.africa` from Railway variables, so every link it renders (toml, SEP endpoints, receipts) uses the public hostname. Sleeping is enabled on the Railway service, so the first request after an idle window takes a few seconds while the container wakes.
