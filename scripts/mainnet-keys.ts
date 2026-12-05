import { Keypair } from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertMainnetAllowed, getStellarNetwork } from "../src/config.js";
import { getKeysDir } from "../src/paths.js";

/**
 * New mainnet G… keys. Never reuse testnet secrets.
 * Writes gitignored files under keys/mainnet/. Prints public keys only.
 */
function main(): void {
  process.env.STELLAR_NETWORK = process.env.STELLAR_NETWORK ?? "public";
  getStellarNetwork();
  assertMainnetAllowed();

  const dir = join(getKeysDir(), "mainnet");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const omnibus = Keypair.random();
  const alize = Keypair.random();
  const sep10 = Keypair.random();
  const writeKey = (name: string, keypair: Keypair): void => {
    writeFileSync(
      join(dir, `${name}.json`),
      `${JSON.stringify({ publicKey: keypair.publicKey(), secret: keypair.secret() }, null, 2)}\n`,
      { mode: 0o600 },
    );
  };
  writeKey("omnibus", omnibus);
  writeKey("alize", alize);
  writeKey("sep10", sep10);

  process.stdout.write(
    `omnibus ${omnibus.publicKey()}\nalize ${alize.publicKey()}\nsep10 ${sep10.publicKey()}\nWrote secrets under keys/mainnet/ (gitignored).\n`,
  );
}

main();
