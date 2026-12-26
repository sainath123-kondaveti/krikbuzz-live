# Day 4 verification

## Automated checks

The following checks passed in the workspace on 2026-12-25.

| Check | Result |
| --- | --- |
| API TypeScript and build | Passed |
| API automated tests | 15 passed |
| Web TypeScript and ESLint | Passed |
| Next.js Webpack production build | Passed |
| Git whitespace check | Passed |

The tests cover mocked AI responses and timeouts, chat validation and authentication rejection, cursor validation, event routing, commentary retry rules, Ask formatting, and the in-memory Ask rate limiter. They do not exercise a real PostgreSQL transaction or provider request.

## Local browser and API observations

The user reported a successful migration and demo seed against `127.0.0.1/krikbuzz_dev`. The migration emitted notices about existing Drizzle objects and then reported success.

| Check | Evidence |
| --- | --- |
| Live scoring | The score endpoint returned runs, wickets, legal balls, overs, and run rate. The UI showed a connected feed. |
| Commentary | Recent ball history contained saved commentary for sequences 7315–7318. The newest ball was still null when sampled. The UI displayed commentary beside deliveries. |
| Ask | Screenshots showed answers for score, top scorer, legal balls, last completed over, and last dismissal. An unsupported future-winner question returned supported topics. |
| Chat | Two signed-in browser sessions displayed the same messages. |
| Moderation | A rejected message showed a warning and remained in the draft. A subsequent allowed message appeared in chat. |
| Rate limiting | Six concurrent submissions returned five 201 responses and one 429. |
| Reconnect | The browser showed Offline and later Connected. Missed messages appeared once in the visible chat. |
| Predictions | A new pick for innings 60, over 2 was saved and locked. An earlier scored pick and 10-point leaderboard entry were visible. The new pick's final result was not shown. |

The workspace execution environment could not connect to the local PostgreSQL port due to an OS permission restriction. The live observations above came from the user's Mac terminal and browser, not from a database connection made by the workspace runner.

## Remaining checks

- Confirm the new prediction scores after its over finishes and persists after refresh.
- Exercise provider outage and retry exhaustion, worker crash/lease recovery, and slow provider responses under controlled conditions.
- Verify chat pagination at scale and concurrent submissions against a dedicated test database.
- Compare Ask totals with independent database sums, including ties, extras, and an innings ending on the tenth wicket.
- Exercise multiple matches, slow WebSocket clients, and a sustained 50-client fan-out.
- Check keyboard navigation, narrow layouts, dark mode, and reduced motion in a browser.
- Run deployment-specific checks after configuring public origins, hosting, and credentials.

No deployed checks have been performed.
