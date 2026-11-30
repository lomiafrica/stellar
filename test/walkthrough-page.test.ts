import assert from "node:assert/strict";
import test from "node:test";
import { renderWalkthroughPage } from "../src/http/walkthrough-page.js";

test("the lab home lists every tranche in order and keeps later work apart", () => {
  const html = renderWalkthroughPage();
  const tranche1 = html.indexOf("Tranche 1");
  const tranche2 = html.indexOf("Tranche 2");
  const later = html.indexOf("Also on this lab");
  const notHere = html.indexOf("Not on this host");
  assert.ok(tranche1 >= 0 && tranche2 > tranche1);
  assert.ok(later > tranche2);
  assert.ok(notHere > later);

  // Tranche 1 links.
  assert.match(html, /href="\/deposit"/);
  assert.match(html, /href="\/anchor\/sep24\/flow"/);
  assert.match(
    html,
    /stellar\.expert\/explorer\/testnet\/tx\/d407b564fcf113f22711bbaa2738e4077e78b443aa9204e4566ab85f76d9eb0a/,
  );
  assert.match(html, /sandbox credit/);

  // Tranche 2 links.
  assert.match(html, /href="\/anchor"/);
  assert.match(html, /href="\/anchor\/sep38\/price"/);
  assert.match(html, /Quotes and programmatic transfer/);
  assert.match(html, /Bridge sandbox cycle/);
  assert.match(html, /href="\/ops\/reconcile"/);
  assert.match(html, /href="\/demo\/payouts"/);
  assert.match(
    html,
    /stellar\.expert\/explorer\/testnet\/tx\/2fcb2a2610cfbd040e0fa886d38ebf61424bb02c302379f244bc1f3c99d86035/,
  );

  assert.doesNotMatch(html, /Airwallex|BCEAO|\$19,000/);
});
