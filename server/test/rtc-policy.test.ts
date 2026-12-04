import assert from "node:assert/strict";
import test from "node:test";

import { resolveIceTransportPolicy } from "../../app/src/rtc.ts";

test("forced relay is ignored when no TURN is configured", () => {
  assert.equal(resolveIceTransportPolicy("relay", false), undefined);
  assert.equal(resolveIceTransportPolicy(undefined, false), undefined);
});

test("forced relay is only honored with a relay config", () => {
  assert.equal(resolveIceTransportPolicy("relay", true), "relay");
  assert.equal(resolveIceTransportPolicy("all", true), undefined);
  assert.equal(resolveIceTransportPolicy(undefined, true), undefined);
});
