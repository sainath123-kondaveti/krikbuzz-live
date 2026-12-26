import assert from "node:assert/strict";
import test from "node:test";
import { getServerConfig, isAllowedOrigin } from "../src/config.js";

test("server configuration defaults to local development", () => {
  assert.deepEqual(getServerConfig({}), {
    host: "127.0.0.1", port: 4000,
    webOrigins: ["http://localhost:3000", "http://localhost:3001", "http://127.0.0.1:3000", "http://127.0.0.1:3001"],
  });
});

test("production requires exact HTTPS origins and a valid port", () => {
  assert.throws(() => getServerConfig({ NODE_ENV: "production" }));
  assert.throws(() => getServerConfig({ NODE_ENV: "production", WEB_ORIGINS: "http://example.com" }));
  assert.throws(() => getServerConfig({ WEB_ORIGINS: "https://example.com/path" }));
  assert.throws(() => getServerConfig({ PORT: "65536" }));
  assert.throws(() => getServerConfig({ PORT: "invalid" }));
  const config = getServerConfig({ NODE_ENV: "production", HOST: "0.0.0.0", PORT: "8080", WEB_ORIGINS: "https://example.com" });
  assert.equal(config.port, 8080);
  assert.equal(isAllowedOrigin("https://example.com", config.webOrigins), true);
  assert.equal(isAllowedOrigin("https://evil.example", config.webOrigins), false);
  assert.equal(isAllowedOrigin(undefined, config.webOrigins), true);
  assert.equal(isAllowedOrigin("null", config.webOrigins), false);
});
