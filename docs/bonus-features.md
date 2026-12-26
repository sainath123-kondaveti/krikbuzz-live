# Bonus features

## Wicket notifications

Generate a VAPID key pair from the repository root.

```bash
pnpm --filter @krikbuzz/api exec web-push generate-vapid-keys
```

Set the following in `apps/api/.env` or the API hosting environment. Keep the private key secret and use the same pair across API instances and restarts.

```env
VAPID_PUBLIC_KEY=<generated public key>
VAPID_PRIVATE_KEY=<generated private key>
VAPID_SUBJECT=mailto:your-contact@example.com
```

Apply migrations and restart the API and web app.

```bash
pnpm --filter @krikbuzz/api db:migrate
```

Use HTTPS in production. Browsers also allow localhost for development. Sign in, open a match, and select **Enable wicket alerts** to grant permission. On iOS, use a supported Home Screen web app. Browser and operating system support varies. Without VAPID settings the alert control is hidden.

The API queues a notification for each subscribed fan when a wicket is committed. Background workers send encrypted Web Push messages, retry transient failures, and remove expired subscriptions. A large number of subscriptions increases the number of rows written per wicket. At very large scale, move subscriber expansion to a separate fan-out worker and partition the queue. Delivery depends on the browser push service and cannot be guaranteed while a device is offline.

## Offline scorecards

Visit the match centre while online. The service worker saves public scorecards locally and refreshes them approximately every 20 seconds while the match is open. If navigation fails offline, the app displays the last saved scorecards with their save time. A first visit requires a network connection. Authentication, chat, predictions and Ask remain online features. Browser storage may be cleared by the browser or user.

The web app includes a manifest and installable icons. The service worker requires a secure context.

## Voice Ask

On browsers with speech recognition support, use **Use voice input** in Ask the Match. Review the recognized text and submit it normally. Microphone permission is required. Some browsers send audio to their speech recognition service. Unsupported browsers retain the text input.

## Verification

The API tests cover endpoint validation, encrypted push request construction, service worker handlers, and an opt-in PostgreSQL integration test with a mocked push transport. Set `PUSH_TEST_DATABASE_URL` to a migrated test database and run the following from `apps/api`.

```bash
node --import tsx --test test/push.integration.test.ts test/push.test.ts test/pwa.test.ts
```

For a real-device check, configure VAPID, enable alerts in a supported browser, and wait for a simulated wicket. Then visit a scorecard online, switch the browser offline, and reload. Test voice input with microphone permission on a supported browser.
