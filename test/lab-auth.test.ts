import { isValidClientDomain, resetSep10RateLimitForTests, sep10RateLimitOk } from "../src/http/security.js";
import assert from "node:assert/strict";
import test from "node:test";
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  assertLabMutatingAuth,
  isPublicDeploy,
  secretsEqual,
} from "../src/http/lab-auth.js";

function isServiceUnavailable(error: Error): boolean {
  return error instanceof ServiceUnavailableException;
}

function isUnauthorized(error: Error): boolean {
  return error instanceof UnauthorizedException;
}

test("isPublicDeploy is false for localhost", () => {
  assert.equal(isPublicDeploy("http://localhost:3456", "development"), false);
  assert.equal(isPublicDeploy("http://127.0.0.1:3456", "production"), false);
});

test("isPublicDeploy is true for a public host", () => {
  assert.equal(
    isPublicDeploy("https://lab-production-5fac.up.railway.app", "production"),
    true,
  );
});

test("secretsEqual rejects different lengths without throwing", () => {
  assert.equal(secretsEqual("ab", "abc"), false);
  assert.equal(secretsEqual("abc", "abc"), true);
});

test("assertLabMutatingAuth is 503 when the public lab has no key", () => {
  const previousUrl = process.env.PUBLIC_BASE_URL;
  const previousKey = process.env.LAB_API_KEY;
  const previousEnv = process.env.NODE_ENV;
  process.env.PUBLIC_BASE_URL = "https://lab.example.test";
  process.env.NODE_ENV = "production";
  delete process.env.LAB_API_KEY;
  try {
    assert.throws(() => assertLabMutatingAuth(), isServiceUnavailable);
  } finally {
    if (previousUrl === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.LAB_API_KEY;
    else process.env.LAB_API_KEY = previousKey;
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});

test("assertLabMutatingAuth is 401 on a bad key", () => {
  const previousKey = process.env.LAB_API_KEY;
  process.env.LAB_API_KEY = "expected-lab-key";
  try {
    assert.throws(() => assertLabMutatingAuth("wrong"), isUnauthorized);
    assert.doesNotThrow(() => assertLabMutatingAuth("expected-lab-key"));
  } finally {
    if (previousKey === undefined) delete process.env.LAB_API_KEY;
    else process.env.LAB_API_KEY = previousKey;
  }
});

test("isValidClientDomain accepts bare hostnames and rejects paths, fragments, and IPs", () => {
  assert.equal(isValidClientDomain("lomi.africa"), true);
  assert.equal(isValidClientDomain("wallet.example.com"), true);
  assert.equal(isValidClientDomain("dpaste.com/2AWNMTWZU.txt#"), false);
  assert.equal(isValidClientDomain("example.com/path"), false);
  assert.equal(isValidClientDomain("example.com#frag"), false);
  assert.equal(isValidClientDomain("127.0.0.1"), false);
  assert.equal(isValidClientDomain("169.254.169.254"), false);
  assert.equal(isValidClientDomain("localhost"), false);
  assert.equal(isValidClientDomain("example.com:8080"), false);
  assert.equal(isValidClientDomain(""), false);
});

test("sep10RateLimitOk caps challenges per account per minute", () => {
  resetSep10RateLimitForTests();
  const acct = "GDSCUMCLGJNE7EKI6GFDLRIEQKBGR236RFCVYRKZ25YDDGAPZRJUOSQW";
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 10; i += 1) {
    assert.equal(sep10RateLimitOk(acct, t0 + i * 100), true);
  }
  assert.equal(sep10RateLimitOk(acct, t0 + 1_500), false);
  assert.equal(sep10RateLimitOk(acct, t0 + 61_000), true);
});
