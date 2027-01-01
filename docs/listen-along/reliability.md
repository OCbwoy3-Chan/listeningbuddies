# Listen Along reliability and replay

[Phased plan](../../LISTEN_ALONG_PLAN.md) · [Swift engine architecture](./architecture.md) · [Activity design](./design.md)

A late success can be worse than an error. If a friend changes songs during a retry, an old callback must never start the old song, silence the new one or publish an alert about a problem that has already passed. This design applies that rule to audio, status reads, controls and notifications.

## Default-on client setting

The Enhanced switch selects a policy within a single native Swift engine. Default to Enhanced if the preference is absent. An explicit off choice selects Standard and survives restart and upgrade. Re-enabling Enhanced must never replay old commands or grant permission for new sources, notifications, or scrobbling. Enhanced resumes local tracing from that point onward.

**Proposed placement.** Add a localized switch beside Music Sources in [Account](../../src/app/account/index.tsx). Store it as a device preference in a dedicated MMKV key outside the [sign-in session](../../src/auth/session-storage.ts). Read the setting before joining a session. Distinguish an unavailable store from a missing preference so a read error cannot silently override an opt-out.

| Capability | Standard · Off | Enhanced · On by default |
| --- | --- | --- |
| Background sync, status reconciliation and Stop | Swift | Same Swift coordinator |
| Retry, alternate sources, alerts and manual recovery | Available | Available |
| Eligible copies of the same song | Configured order, one at a time | Adaptive scoring and source cooldowns within preference constraints |
| Preparing a backup | After the current source fails its retry | May prepare one silent backup in advance |
| Drift correction | Seek after a sustained large error | Also allow bounded rate correction where supported |
| Diagnostics | Keep only live state in memory. Allow deletion of earlier traces. | Persist redacted events locally. Offer timings, export and deletion. |

Both modes enforce recording identity, exclusive audio ownership, stale-event rejection and session-scoped controls. The switch cannot roll back a defect in this shared code. No JavaScript playback fallback is required.

## Switching during a session

**Apply the change immediately in either direction.** Keep the same player, session, play, source, position and subscriptions. A toggle must never pause, seek, reload, revive a stopped session or override an interruption.

| What is happening | Enhanced turns off | Enhanced turns on |
| --- | --- | --- |
| A song is playing | Restore normal rate if a correction is active. Stop extended tracing and optional probes. | Start observing new samples. Leave the playing source in place. |
| A source is loading or retrying | Keep the active attempt and remaining retry budget. Use configured order for untried copies. | Keep that attempt. Apply scoring to future source choices. |
| A silent backup is preparing | Cancel speculative work. Ignore late results. Preserve any source already promoted to active playback. | Allow fresh preparation if eligible. Never reuse a cancelled result. |
| The session is waiting | Keep waiting with Retry and Stop available. | Keep waiting. Do not retry or alert just because the setting changed. |

**Proposed implementation.** Record each effective change as a mode event. Tag optional effects with a monotonic mode revision and recheck it before applying results. An off–on sequence must invalidate work from the first Enhanced period even though the final setting is also on. Preserve the session and attempt identifiers for essential playback work.

Ignore duplicate or older preference updates. Keep the retry count, prior alerts, listening history and scrobble accounting intact. Stop always takes priority. A subsequent setting change may update the saved preference but cannot restart audio.

## One transition specification

Describe each state, incoming event, guard, next state and ordered effects in a versioned transition table. Generate the Swift state and event types from it. Check the TLA+ model against the same transitions. Keep the model small enough to explore races across two plays, two attempts, two sources and a session replacement.

A Swift actor serializes accepted inputs. The pure reducer consumes one input and returns new state and a list of effects. A separate executor performs I/O and feeds results back as inputs. Record time samples, timer firings, jitter choices, resolver order and effect outcomes explicitly. Replay cannot read a clock, contact a server, seek, play, alert or publish a scrobble.

**Bounded history.** Give every observed input a monotonically increasing local sequence. Capture a normalized event for each relevant Jetstream frame, HTTP attempt and result, candidate, seek, player callback, command and intent. Store rejection reasons separately from effective changes. A full ring cannot replay its discarded prefix, so advance an immutable checkpoint through the evicted events before dropping them.

The snapshot at sequence N is the checkpoint folded with its contiguous retained suffix through N. A cached fold is valid if it produces the same result. Record schema version and checkpoint sequence. On a gap or incompatible schema, request fresh state. Do not infer missing effects. Raw frames, credentials and playable URLs stay outside replay data.

## Ordering and cancellation

Carry `(epoch, sessionID, playID, attemptID, sourceRevision)` on work plus the relevant collection revision or lease. The epoch distinguishes engine lifetimes. Advance the active generation before cancelling tasks. Recheck ownership after each asynchronous boundary and immediately before each external effect.

- **Local order.** Use a Lamport-style logical counter for serialized input and an `appliedSeq` watermark for the contiguous prefix consumed. A replayed sequence is a no-op. A newly arrived callback can have a high local sequence and still belong to an obsolete attempt.
- **Independent work.** Maintain a vector of per-collection revisions and request generations. A poll for one collection cannot invalidate the other. Compare only the fields needed for that operation. Stop for the current session remains valid through song changes. A seek completion must also match its play, attempt and lease.
- **Output order.** Guard queued effects again at execution. A late release may clean up its own resources but must never pause the new owner. Record an explicit rejection when a stale operation arrives.

| Input in arrival order | Required result |
| --- | --- |
| Poll starts for A. Jetstream deletes A. The poll returns an old 200. | Keep the deletion marker. No resurrection or playback. |
| A is retrying. B starts. A reports ready. | Only B can seek, play or update the Activity. |
| Headphones disconnect. The listener presses Stop. A delayed resume arrives. | Stay ended and silent, including on speakers. |
| A previous widget sends Retry after a new session starts. | Ignore it before touching any player or sending a notification. |
| A ring wraps while a seek is pending. | Checkpoint plus suffix produces the same state and pending effect identities as the uninterrupted fold. |

## Reconcile Jetstream and HTTP

Maintain one entry per friend DID, collection and record key. Track both `fm.teal.actor.status` and `fm.teal.alpha.actor.status` for `self`. Keep the record, content ID if available, comparable revision, expiry, validators, request generation and deletion marker. A transport failure never means deletion.

1. Resume [Jetstream](https://github.com/bluesky-social/jetstream) with a small overlap from the last processed cursor. Deduplicate replayed events by record identity and revision. A cursor is a resume position. It cannot alone order simultaneous writes.
2. On join, reconnect, foreground return, manual Retry or a suspected gap, coalesce refreshes. Stagger background reconciliation with bounded jitter and backoff while execution is allowed. Reconcile collections independently so one failed request does not discard the other result.
3. Use conditional reads only when the endpoint supplies usable validators. Pair each ETag with the exact cached representation. A 304 reuses its original expiry. Refetch without validators if the body is missing. Slingshot validator support still needs verification.
4. Prefer a comparable repository revision for last-writer ordering. Use a deterministic source rank only to break genuine ties. A constant record key, a song start time and a content hash cannot prove which write came later. The [getRecord response](https://github.com/bluesky-social/atproto/blob/main/lexicons/com/atproto/repo/getRecord.json) need not include a commit revision.
5. Reject a response overtaken by a stream mutation or a newer request. Invalidate cached content on delete. Retain the tombstone through outstanding reads and cursor overlap. If a later HTTP result cannot establish freshness, require evidence of a new write or a fresh authoritative reconciliation before clearing it. Preserve a revision floor when compacting history.
6. Apply [existing expiry rules](../../src/teal/friends.ts) and select the newest valid play across the two entries. Prefer the primary collection on equal play times. A deletion in one collection does not erase the other.

## Choose a recording and protect audio output

Use recording identity, authorization, enabled sources, availability and file protection as hard eligibility checks. Preserve explicit choices and source priority. In Standard, try eligible copies in configured order. In Enhanced, rank eligible copies within those constraints by recording confidence, recent source health, access cost and battery or thermal pressure. Use stable tie-breaking. Keep each score component in the redacted trace.

In Enhanced, a source circuit breaker counts transient failures, cools down and admits one half-open probe before returning to normal. Keep missing recordings separate from server outages. Recheck protected files after unlock and credentials after authorization changes. Do not penalize unrelated accounts or permanently starve a recovered provider.

Only Enhanced may start one speculative preparation of the second candidate when resources permit. Limit it to metadata, access and readiness checks. Cancel it on a new play, Stop, changed sources, resource pressure or success. Never let it start a player, change a shared queue, activate the audio session or register remote commands. The preferred source still gets its retry first.

**Exclusive lease.** A single broker grants one revocable capability for output, Now Playing and remote commands. Isolate local file, Navidrome and Apple Music adapters behind that boundary. Each must acknowledge stopped playback, cancelled preparation and released observers before another adapter takes control. A watchdog can revoke a stale lease and clean up its resources. If it cannot establish silence, wait and expose Retry.

[MixedPlaylist.pause](../../src/music/mixed-playlist.ts) alone does not acknowledge teardown. The [existing Stop intent](../../plugins/listen-along-widget/StopListenAlongIntent.swift) and [audio patch](../../patches/expo-audio@58.0.12.patch) also need scoped dispatch before any broad pause. Watchdog cleanup must never affect unrelated audio.

## Clock and drift control

Capture monotonic request send and receive times alongside trustworthy server timestamps. Estimate offset from the midpoint and track uncertainty from round-trip time, server timestamp precision and caching. Reject stale or high-latency samples. Reset after a clock discontinuity. A server clock cannot establish the friend's device clock or actual playback position.

Use a filtered phase estimate with a deadband and hysteresis. Ignore small deviations, require repeated stable samples for correction and limit correction frequency. In Enhanced, permit a small bounded rate adjustment only on adapters where supported and audibly acceptable. Restore normal rate after convergence. For sustained large error, make a single seek and wait for confirmation. Suspend correction while buffering, interrupted, changing sources or uncertain about timing. Tune the estimator, thresholds and rate limits on hardware before treating them as release criteria.

## Presentation and diagnostic trace

- Derive a typed ActivityKit content state from session state. Compare only visible fields and the alert generation. Skip updates for diagnostic counters and identical display values. Deduplicate alerts independently of avatar and metadata changes.
- Bind each widget intent to the engine epoch, session, action and an unpredictable [system-generated nonce](https://developer.apple.com/documentation/security/secrandomcopybytes%28_%3A_%3A_%3A%29). Verify against trusted app state before any effect. Rotate on replacement or revocation and suppress duplicate dispatch. On cold launch reject an unverifiable generation. Keep secrets out of the App Group and trace.
- In Enhanced, record [signpost intervals](https://developer.apple.com/documentation/os/ossignposter) for resolve, load, seek and playback confirmation. Use local aliases and relative times. Allow only enumerated reasons, coarse source types, numeric timings and safe state fields. Exclude handles, DIDs, titles, URLs, credentials, nonces, raw errors, payloads and artwork.
- In Enhanced, **Export Session Trace** creates a local bundle with build and schema versions, a redacted checkpoint, ordered events, omitted-event counts and timings. Open the share sheet only on user action. No automatic upload. An export must reproduce decisions without access to the listener's account.

## Local storage and deletion

**Persist automatically in Enhanced.** Store a bounded, redacted checkpoint and event history in an app-private SQLite database. Keep the last complete transaction after a crash. Exclude the store from backups, protect its files and never upload traces automatically. Standard stops new diagnostic writes immediately. Earlier traces remain available for deletion in either mode.

**Proposed budget.** Use 5 MB (5,000,000 bytes) across the entire installation. Count the database, write-ahead log, shared-memory file, other temporary database files and app-owned export staging together. A copy the listener saves elsewhere is outside the app's control. Use one rolling budget across sessions and accounts. Never expose a previous account's records through another account's export.

1. Limit event size and write in small batches off the audio path. Prefer compact identifiers, relative times and numeric outcomes. Keep artwork, audio and raw network data out of the store.
2. Reserve space for each batch, checkpoint and temporary export before writing. Rotate out the oldest complete traces first. Within a long session, advance the checkpoint and retain a consistent recent suffix. Record how much history was omitted.
3. Bound the main file and keep reader transactions short. Checkpoint and reclaim unused log space between batches. [SQLite's write-ahead log](https://sqlite.org/wal.html) can grow while readers hold it open, so measure total file usage as well as row counts. If space cannot be reclaimed safely, skip diagnostic writes or shorten the export. Never stall the player.
4. Clean up app-owned export files after sharing or cancellation and on the next launch after a crash. A missing, locked or corrupt store must not prevent joining, retrying or stopping.

**Delete Traces.** Show the current size beside the action in Settings. Explain that it removes local session diagnostics and leaves music, downloads, listening history and settings untouched. Invalidate queued writes and exports from the old trace generation, close the diagnostic store safely, remove its files and clear historical in-memory trace buffers. Verify the result before reporting success. Report any cleanup failure and allow another attempt.

Preserve only the live state needed to continue the session. A new Enhanced trace starts with a fresh sanitized checkpoint. Never backfill deleted events or restore them from an old writer. Deleting traces must not restart audio or change the listener's chosen mode.

## Verification during implementation

Model exclusive ownership, Stop finality, stale-result rejection, deletion safety, at most one alert per play and progress when the OS runs the engine and a playable source becomes available. Compare generated Swift behavior with model traces. Use seeded property tests to vary delays, duplicates, cancellation, route loss, cold intents, rapid mode changes, session replacement and ring wrap. Shrink failures into reproducible event sequences.

Validate on a physical iPhone with the screen locked and debugger detached. Compare time to confirmed playback, drift, extra requests, battery impact, dropped updates and duplicate effects with the baseline. Verify exports contain no real account or track information. Preserve the device observations alongside the phase results.

Measure the peak combined size across long sessions, frequent failures, export cancellation, stalled readers and crash recovery. Exercise deletion while a write is queued, while playing and after switching to Standard. Confirm that the old trace is absent after relaunch, that no old event reaches a later export and that controls still work.
