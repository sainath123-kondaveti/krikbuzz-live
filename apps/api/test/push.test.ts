import assert from "node:assert/strict";
import test from "node:test";
import { generateVAPIDKeys, generateRequestDetails } from "web-push";
import { getPushConfig, isAllowedPushEndpoint } from "../src/push/config.js";

test("push endpoints only allow HTTPS browser push services", () => {
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/test", "https://updates.push.services.mozilla.com/wpush/v2/test",
    "https://web.push.apple.com/test"]) assert.equal(isAllowedPushEndpoint(endpoint), true);
  for (const endpoint of ["http://fcm.googleapis.com/test", "https://127.0.0.1/test", "https://fcm.googleapis.com.evil.test/a",
    "https://user@fcm.googleapis.com/test", "https://fcm.googleapis.com:444/test"]) assert.equal(isAllowedPushEndpoint(endpoint), false);
});

test("web push creates an encrypted VAPID request", () => {
  const vapid = generateVAPIDKeys(), browser = generateVAPIDKeys();
  const request = generateRequestDetails({ endpoint: "https://fcm.googleapis.com/fcm/send/test",
    keys: { p256dh: browser.publicKey, auth: Buffer.alloc(16, 7).toString("base64url") } },
  JSON.stringify({ body: "A wicket has fallen" }), { vapidDetails: { ...vapid, subject: "mailto:test@example.com" } });
  assert.ok(Buffer.isBuffer(request.body));
  assert.ok(String(request.headers.Authorization).includes("vapid"));
  assert.equal(String(request.headers["Content-Encoding"]), "aes128gcm");
});

test("partial VAPID configuration fails clearly", () => {
  const saved = [process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY, process.env.VAPID_SUBJECT];
  try {
    process.env.VAPID_PUBLIC_KEY = "invalid"; delete process.env.VAPID_PRIVATE_KEY; delete process.env.VAPID_SUBJECT;
    assert.throws(getPushConfig, /VAPID/);
  } finally {
    for (const [i, key] of ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"].entries()) {
      if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
    }
  }
});
