import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isJsonObject, parseJson, readString } from "../json.js";

/** Platform accounts. They sponsor merchant addresses. Secrets stay on disk. */
export const MOTHER_ROLES = ["omnibus", "alize"] as const;
export type MotherRole = (typeof MOTHER_ROLES)[number];

export type MotherAccount = {
  role: MotherRole;
  publicKey: string;
  secret: string;
};

function motherPath(keysDir: string, role: MotherRole): string {
  return join(keysDir, "mainnet", `${role}.json`);
}

export function readMother(
  keysDir: string,
  role: MotherRole,
): MotherAccount | null {
  const path = motherPath(keysDir, role);
  if (!existsSync(path)) return null;
  const parsed = parseJson(readFileSync(path, "utf8"));
  if (!isJsonObject(parsed)) return null;
  const publicKey = readString(parsed, "publicKey");
  const secret = readString(parsed, "secret");
  if (!publicKey || !secret) return null;
  return { role, publicKey, secret };
}

/** Public keys only. A missing file is null, not an error. */
export function motherPublicKeys(
  keysDir: string,
): Record<MotherRole, string | null> {
  return {
    omnibus: readMother(keysDir, "omnibus")?.publicKey ?? null,
    alize: readMother(keysDir, "alize")?.publicKey ?? null,
  };
}
