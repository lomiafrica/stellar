import assert from "node:assert/strict";
import test from "node:test";
import {
  patchPlatformTransaction,
  platformApiAuthSecret,
  platformApiHeaders,
  sep24NextPlatformStatus,
  type PlatformFetch,
} from "../src/anchor/platform-patch.js";

const input = {
  transactionId: "c472c237-95bb-4ce1-a2cb-93fe8b32c655",
  status: "completed",
  message: "sandbox",
};

function withPlatformUrl(): () => void {
  process.env.PLATFORM_API_URL = "http://platform.test:8085";
  return () => {
    delete process.env.PLATFORM_API_URL;
  };
}

test("platform patch retries until the platform server is listening", async () => {
  const restore = withPlatformUrl();
  let calls = 0;
  const slept: number[] = [];
  const fetchImpl: PlatformFetch = async (url, init) => {
    calls += 1;
    assert.equal(url, "http://platform.test:8085/transactions");
    assert.equal(init.method, "PATCH");
    if (calls === 1) throw new Error("connect ECONNREFUSED");
    if (calls === 2) {
      return { ok: false, status: 502, text: async () => "Bad Gateway" };
    }
    return { ok: true, status: 200, text: async () => "{}" };
  };
  const result = await patchPlatformTransaction(input, {
    fetchImpl,
    sleep: async (ms) => {
      slept.push(ms);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(calls, 3);
  assert.deepEqual(slept, [1_000, 2_000]);
  restore();
});

test("platform patch does not retry a 4xx", async () => {
  const restore = withPlatformUrl();
  let calls = 0;
  const result = await patchPlatformTransaction(input, {
    fetchImpl: async () => {
      calls += 1;
      return { ok: false, status: 400, text: async () => "bad status" };
    },
    sleep: async () => {},
  });
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
  assert.match(result.detail, /^400 /);
  restore();
});

test("platform patch gives up after the last retry", async () => {
  const restore = withPlatformUrl();
  let calls = 0;
  const result = await patchPlatformTransaction(input, {
    fetchImpl: async () => {
      calls += 1;
      throw new Error("connect ECONNREFUSED");
    },
    sleep: async () => {},
  });
  assert.equal(result.ok, false);
  assert.equal(calls, 5);
  assert.match(result.detail, /ECONNREFUSED/);
  restore();
});

test("platform API auth prefers PLATFORM_API_AUTH_SECRET over CALLBACK_AUTH_SECRET", () => {
  const prevPlatform = process.env.PLATFORM_API_AUTH_SECRET;
  const prevSecretPlatform = process.env.SECRET_PLATFORM_API_AUTH_SECRET;
  const prevCallback = process.env.CALLBACK_AUTH_SECRET;
  try {
    process.env.CALLBACK_AUTH_SECRET = "callback-only-key";
    delete process.env.PLATFORM_API_AUTH_SECRET;
    delete process.env.SECRET_PLATFORM_API_AUTH_SECRET;
    assert.equal(platformApiAuthSecret(), "callback-only-key");
    process.env.SECRET_PLATFORM_API_AUTH_SECRET = "secret-platform-key";
    assert.equal(platformApiAuthSecret(), "secret-platform-key");
    process.env.PLATFORM_API_AUTH_SECRET = "platform-key";
    assert.equal(platformApiAuthSecret(), "platform-key");
    assert.equal(platformApiHeaders()["X-Api-Key"], "platform-key");
  } finally {
    if (prevPlatform === undefined) delete process.env.PLATFORM_API_AUTH_SECRET;
    else process.env.PLATFORM_API_AUTH_SECRET = prevPlatform;
    if (prevSecretPlatform === undefined) delete process.env.SECRET_PLATFORM_API_AUTH_SECRET;
    else process.env.SECRET_PLATFORM_API_AUTH_SECRET = prevSecretPlatform;
    if (prevCallback === undefined) delete process.env.CALLBACK_AUTH_SECRET;
    else process.env.CALLBACK_AUTH_SECRET = prevCallback;
  }
});

test("sep24NextPlatformStatus never returns completed when unconfirmed", () => {
  assert.equal(sep24NextPlatformStatus("deposit", false), "pending_user_transfer_start");
  assert.equal(sep24NextPlatformStatus("withdraw", false), "pending_user_transfer_start");
  assert.equal(sep24NextPlatformStatus("deposit", true), "completed");
  assert.equal(sep24NextPlatformStatus("withdraw", true), "completed");
});
