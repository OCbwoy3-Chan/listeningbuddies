# Native Swift Listen Along engine

A single Swift session follows one friend and controls one playback source at a time. React Native displays the session and sends commands. Leaving the Friends screen, locking the phone or recreating a React view must not transfer ownership or start another player.

[Phased plan](../../LISTEN_ALONG_PLAN.md) · [Reliability and replay](./reliability.md) · [Dynamic Island and Lock Screen](./design.md)

## Engine selection and replay

Enhanced is on by default. Turning it off selects Standard immediately. Switching either way keeps the same Swift coordinator, session, audio lease, subscriptions, playback position and controls. The [mode comparison](./reliability.md#default-on-client-setting) lists optional features. See [switching during a session](./reliability.md#switching-during-a-session) for cancellation rules.

The coordinator serializes events. A pure state machine derives decisions from a checkpoint and a bounded log. Only the live executor may perform effects. The [reliability specification](./reliability.md) defines sequence checks, collection revisions, source scoring, exclusive audio leases, drift control, intent validation and trace export. Its stricter rules apply to the high-level contract below.

## A recovery from start to finish

A friend starts a song at 12:00:00. The listener joins at 12:00:35. The preferred source fails. A retry also fails. An enabled alternate source has the same recording and becomes ready at 12:00:48. Swift seeks to about 48 seconds, confirms audio is advancing and reports playback. No failure alert is needed.

If the friend started another song at 12:00:45, the late result for the first song is discarded. Only the new song can start. If every source fails before a change, Swift issues a single alert, keeps following and offers Retry. Retry checks the current status before attempting playback.

## Why the current implementation can stall

Source review at `9fa1e4a` identified these failure paths. Reproduce them on an iPhone before attributing every symptom to one cause.

- [PlayerProvider](../../src/music/player-provider.tsx) saves the incoming song key before matching or playback succeeds. Its early return ignores a repeat of that key even after failure. The run helper also catches errors internally, so returning from it cannot prove that audio started.
- [ListenAlongModule](../../modules/listen-along/ios/ListenAlongModule.swift) already receives Jetstream updates and publishes them to JavaScript. The provider makes the follow decisions, including refresh, matching, seeking and starting. A live socket alone cannot recover playback when that code is suspended.
- [MixedPlaylist](../../src/music/mixed-playlist.ts) already tries other copies and watches for stalls. Running that logic alongside a new Swift retry loop would allow two competing attempts.
- The [current activity state](../../modules/listen-along/ios/ListenAlongAttributes.swift) has only a waiting flag. It cannot explain the difference between a quiet friend and a playback failure. The native module also ends existing activities on creation. Reconcile them against the active session before removing any.

## Proposed ownership

Swift owns both modes. Names, storage details and timing values below are implementation proposals.

| Component | Responsibility |
| --- | --- |
| Session coordinator | Serialize commands and state changes in a Swift actor. Own the account, selected friend, current song, attempt number, cancellation and session lifetime. |
| Status client | Maintain the native Jetstream subscription and fetch current records on join, reconnect, foreground return and Retry. Resolve source conflicts and expiry. |
| Recording resolver | Find enabled copies of the same recording. Apply source preferences and use authorized native access to local files, Navidrome and Apple Music. |
| Playback adapters | Prepare, seek, play, observe progress and stop a single source. Wrap the existing Apple Music capability and use native file or stream playback for the other sources. Keep APIs requiring the main actor there. |
| Activity and alert publisher | Render the latest session state, cache the avatar, dispatch one failure alert and route intents back to the coordinator. |
| Diagnostic store | Persist a bounded, redacted trace in Enhanced on a separate writer. Report storage use and handle export and deletion without blocking audio. |
| Expo bridge | Accept user commands, supply configuration changes and expose current state and ordered updates to React Native. A missed event can always be recovered by reading state. |

The widget reads a compact presentation and sends intents. It owns neither playback nor network subscriptions. Keep the engine alive independently of a mounted screen or an event listener. The regular player and the engine must never both own audio, remote commands or Now Playing metadata.

## Session contract

| Direction | Proposed operation | Behavior |
| --- | --- | --- |
| App to Swift | `start(accountID, friend, sourceRevision)` | Validate the account, transfer ownership, create a unique session and refresh status. The friend includes DID, handle, display name and optional avatar. |
| App to Swift | `updateSources(revision, enabledSources)` | Replace source preferences, revoke disabled sources and reconsider the current match. Reject updates for another account. |
| App to Swift | `setMode(mode, revision)` | Apply the latest preference immediately. Invalidate only obsolete optional work. With no active session, remember the preference without starting playback. |
| App or intent to Swift | `retry(sessionID)` | Check the active session, refresh the friend and begin one fresh attempt. Coalesce repeated taps. |
| App, intent or media control to Swift | `stop(sessionID, reason)` | Invalidate outstanding work first. Stop audio, release ownership and end the activity. Repeating Stop is harmless. |
| Swift to app | `snapshot()` and `onSessionChanged` | Return or publish the current revision, active mode and mode revision, session ID, friend, song identity, phase, confirmed position and time, duration, source, failure reason and available actions. |

Subscribe before reading the initial snapshot. Apply only the latest revision for the active session. When the bridge reconnects, read state again. A snapshot of an ended session clears the screen. Do not trigger playback as a side effect of rendering a snapshot.

## Status and timing

1. Mirror [the existing friend status parser](../../src/teal/friends.ts). Track the selected DID and the `self` record in both `fm.teal.actor.status` and `fm.teal.alpha.actor.status`. Validate timestamps and track metadata. Retain the current expiry rules. A network failure is different from an authoritative deletion.
2. Keep the latest accepted state per collection. A delete affects only that collection. Select the newest unexpired record. Prevent an older HTTP response from replacing a newer stream event. Refresh after reconnect to cover missed events.
3. Identify a play by friend, start time and recording identity. Use normalized song and artist metadata when identifiers are missing. A repeat with a new start time is a new play. Changes to artwork or expiry alone must not restart it.
4. Track **observed**, **attempting** and **confirmed playing** separately. Duplicates should neither reload healthy audio nor block recovery of failed audio. Carry the epoch, session, play, attempt and source revision on asynchronous work. Recheck the relevant fields after each wait and before touching the player, alert or activity.
5. Calculate the estimated position in seconds from the current time minus the friend's reported start, clamped at zero. Recompute just before seeking, after a load or source change and on return from interruption. Skip a recording already past its known duration. Do not infer completion solely from a missing duration.
6. Confirm the player actually advances before showing Playing. Compare progress with the current estimate after recovery and while running. Both modes can seek after a sustained large error. Only Enhanced may adjust playback rate on supported sources. Measure tolerances on device. The public status provides a start time, so synchronization remains an estimate.

## Recovery and transitions

| Event | Decision | Next state |
| --- | --- | --- |
| Join or new play | Cancel the older attempt and stop obsolete audio. Resolve the current recording. | Resolving |
| A matching source is ready | Load, seek to the current estimate and confirm progress. | Starting, then Playing |
| A source fails or playback stalls | Retry that source within a bounded time. Skip pointless repeats of a known missing or unauthorized copy. | Retrying |
| The retry fails | Try the remaining eligible copies of that recording in preference order. Seek again when each becomes ready. | Switching source |
| No valid match or all eligible sources fail | Alert once for this play. Keep the subscription, X and manual Retry available. | Waiting for playable music |
| Status expires, friend stops or the track ends normally | Clear stale progress. Wait for a new valid status without a failure alert. | Waiting for friend |
| Connectivity returns, permission changes or Retry is pressed | Refresh first. Retry the current song only if still valid. | Resolving or waiting |
| A newer song arrives during any attempt | Invalidate the previous play immediately. Ignore its late completion, errors and artwork. | Resolving |
| Mode change | Preserve the current source, position and any active recovery. Change only the optional work permitted by the new mode. | Same phase |
| System interruption | Keep session intent. Respect audio session and route restrictions before resuming. Refresh and catch up when allowed. | Interrupted, then resolving |
| Intentional Pause, X, Stop, logout or replacement | Cancel all pending playback and alerts for this session. Release the player before another session starts. | Ended |

**Proposed retry budget.** Begin with one short delayed retry on a transient failure. Bound preparation and progress checks for each candidate and cancel at expiry or track change. Tune using device observations, including the existing 15-second stall timer. After exhaustion, wait for a meaningful change or manual Retry. Avoid an indefinite retry loop and repeated notifications.

**Matching.** Preserve [recording identity checks](../../src/music/recordings.ts), [enabled source order](../../src/music/sources.ts) and valid downloads. Use recording IDs, ISRC, version and duration checks, then conservative metadata matching. Multiple sources for one recording are alternatives. Ambiguous recordings, a remix and a live performance are not interchangeable. Never enable an unselected provider to satisfy a retry.

## Playback handoff and background limits

- Before starting, quiesce the regular queue and cancel pending loads. Preserve repeat and autoplay preferences. Coordinate the [Apple Music module](../../modules/apple-music/ios/AppleMusicModule.swift) and the [Expo Audio Stop patch](../../patches/expo-audio@58.0.12.patch) so a late Stop cannot silence a new session or unrelated playback.
- Route deliberate headset and Lock Screen pause commands to Stop while following. A player reporting silence by itself is insufficient evidence of user intent. Keep interruptions, buffering and route loss separate. Do not unexpectedly play through speakers after headphones disconnect.
- Drive listening status and scrobbling from confirmed playback intervals, respecting account settings. Preserve the existing reporting rules across a seek or source switch. Keep a deduplicated record of pending events if the JavaScript consumer is asleep. Discard events for a signed-out account.
- Keep the audio background mode already configured in [app.json](../../app.json). Continue processing legitimate audio and related events while iOS permits it. During extended silence the process can be suspended. On the next opportunity, reconcile Stop first, then refresh current status. Never rely on a timer or silent audio to keep the app awake.
- Do not confuse an expired Live Activity with a stopped listening session. A terminated process is also different from suspension. The proposed safe default after termination is to require a fresh user action before audible playback. Never resurrect an ended session from stale widget data.
- On exit, release the active adapter, cancel network requests and timers, clear remote controls and stale alerts, then restore normal player settings without starting unrelated music.

## Activity, alerts and privacy

Follow the [layout and motion specification](./design.md). Use session identity, handle, a local avatar reference and an explicit display phase. Do not put credentials, stream URLs, OAuth tokens or server configuration in the widget, logs or alert payload. Keep credentials in protected app storage. Ensure locked-device access failures are recoverable.

Use the existing App Group and [widget config plugin](../../plugins/with-listen-along-widget.js) to share only what the widget needs. Extend the [Stop intent](../../plugins/listen-along-widget/StopListenAlongIntent.swift) pattern with Retry. Validate the epoch, session ID, action and nonce before acting, including on a cold intent launch. An old action must have no effect on a new friend.

For a failed play, prefer an [ActivityKit alert update](https://developer.apple.com/documentation/activitykit/activity/update(_:alertconfiguration:)) on an active Live Activity. If no eligible activity exists, use a [local notification with permission](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications). Ask in context in the foreground. With neither channel, show an in-app explanation. Deduplicate by session and play, including manual retries. Do not send a second alert merely because delivery was quiet.

## Local diagnostics

Keep playback state independent of [saved diagnostics](./reliability.md#local-storage-and-deletion). In Enhanced, send only sanitized events to a bounded writer. A failed write, a blocked checkpoint or an export in progress cannot delay a playback decision. A recovered trace is for inspection only.

Expose disk usage and Delete Traces to the interface even when Enhanced is off. Deletion invalidates pending writes and historical replay data. Preserve current playback and its minimum live state. Future events may start a fresh trace only while Enhanced is active.

## Evidence needed before rollout

In Enhanced, trace the selected source, attempt, phase, estimated position, actual position and reason for each transition with redacted diagnostics. Record whether the app was active, backgrounded or resuming. Verify both success and cancellation against the [phase exit checks](../../LISTEN_ALONG_PLAN.md). Pay particular attention to locked-device file access, Apple Music control, the transition to silence and native Stop while React Native is inactive.
