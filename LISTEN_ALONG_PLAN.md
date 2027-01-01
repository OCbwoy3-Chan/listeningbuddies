# Listen Along playback and Live Activity improvements

One unavailable song must never end a listening session. A listener should be able to lock their iPhone, follow a friend across song changes, and catch up automatically after a failure. The app, Live Activity and Dynamic Island should agree about who is playing and what the listener can do.

[Swift engine architecture](./docs/listen-along/architecture.md) · [Reliability and replay](./docs/listen-along/reliability.md) · [Layout and motion specification](./docs/listen-along/design.md) · [Original sketch](./docs/listen-along/sketch.png)

## Agreed scope

- **iOS only.** Listening Buddies will support iOS exclusively. Update the project's [AGENTS.md](./AGENTS.md) to remove contradictory Android, web and cross-platform requirements. Keep Expo and React Native for the app interface.
- **Client switch.** Enhanced is on by default. Turning it off selects Standard Swift. Apply changes in either direction immediately, without a pause, seek, restart or rejoin. Remember the choice across launches and upgrades.
- **Native ownership.** In both modes, Swift handles the friend's status, recording matching, playback, synchronization, retries, source switching, Live Activity and notification fallback in foreground and background. Returning to the app reads the current session.
- **Failure recovery.** Retry the same source first. If that fails, try enabled alternatives for the same recording. On success, seek to the friend's current position. If all fail, alert the listener and stay connected for the next song. A newer song always takes priority.
- **Keep control.** Offer manual Retry while waiting, including on the Lock Screen and expanded Island. It refreshes the friend's current song. An intentional Pause or Stop ends the session. A temporary playback failure or system interruption does not.
- **Alert once.** Use a Live Activity alert when available. Otherwise send a permitted local notification. Keep an in-app explanation if neither channel is available.
- **Friend first.** Compact shows the friend's photo on the left and headphones on the right. When expanded, the left photo becomes an X, and the right headphones become the photo. The middle reads “Listening along”. The Lock Screen shows an X and the friend's handle. Omit the lower player panel.

## Reliability requirements

- **Repeatable decisions.** Use a bounded event log, a checkpoint and a deterministic state machine. Generate Swift states from one transition specification. Check concurrent events with a TLA+ model and property tests.
- **Stale events.** Use logical sequence numbers and separate revisions for session, play, attempt, source configuration and each status collection. Reject superseded results before they can affect playback.
- **Current status.** Reconcile Jetstream with conditional HTTP reads where supported. Retain deletion markers, resume from a cursor, stagger reconciliation requests and account for clock uncertainty.
- **Source recovery.** Standard tries eligible copies in configured order. Enhanced adds health scoring, temporary cooldowns for failing sources and silent backup preparation. Both follow the same retry order and respect user preferences.
- **Audio ownership.** Both modes require exclusive output and confirmed release. Standard corrects sustained drift by seeking. Enhanced can also make small, bounded rate adjustments where supported.
- **Activity and controls.** Derive visible content from state, suppress redundant updates and bind widget actions to the active session and engine generation.
- **Local diagnostics.** Enhanced automatically saves a small, redacted trace on the iPhone so it survives a crash or restart. Offer **Export Session Trace** and show storage used. **Delete Traces** clears saved diagnostics in either mode without interrupting playback. Standard stops new diagnostic writes. No automatic uploads.
- **Storage limit.** Evict the oldest data first. The proposed budget is **5 MB total per installation**, including SQLite support files and temporary exports. If space runs out, drop diagnostic detail before affecting playback. See [storage and deletion](./docs/listen-along/reliability.md#local-storage-and-deletion).

See [Reliability and replay](./docs/listen-along/reliability.md) for the failure cases, proposed mechanisms and verification criteria.

**Background limit.** During long silence, [iOS may suspend the app](https://developer.apple.com/documentation/xcode/configuring-background-execution-modes). Keep the session eligible to resume and refresh when iOS next allows execution. A missed update must never leave the app permanently stuck. Native playback alone cannot guarantee an immediate wake during silence.

## Implementation phases

The phases below are planned work. The baseline is commit `9fa1e4a` and the earlier [Friends plan](./FRIENDS_PLAN.md). Use the existing lint and type checks plus manual verification on a signed iPhone build. The requested TLA+ model, generated Swift states and property-based interleaving tests belong to implementation.

### 1. Establish the iOS boundary and reproduce the stall

- Update project guidance to say “Listening Buddies is an iOS-only Expo and React Native app. Android and web are outside the product scope.” Reconcile the platform, fallback, accessibility and build instructions. Keep iOS version fallbacks.
- Trace a successful join, an unplayable song and the next playable song in [PlayerProvider](./src/music/player-provider.tsx), [MixedPlaylist](./src/music/mixed-playlist.ts) and the [native module](./modules/listen-along/ios/ListenAlongModule.swift). Record whether the failure occurs during matching, loading, seeking or actual playback.
- Add the Enhanced switch and explain that it takes effect immediately. Verify that an absent preference selects Enhanced and an explicit off choice selects Standard after relaunch.
- Check the current Expo SDK, the generated widget target, Apple Music access and the existing audio patch before choosing adapter boundaries.

**Exit check.** Document the observed sequence on a device with and without the screen locked. Identify which component currently owns each playback command and where the state stops advancing.

### 2. Prove native playback from join through Stop

- Establish the transition specification, generated Swift types, pure reducer, checkpoint and bounded event log. Build the TLA+ model and replay checks around the same transitions.
- Build the Swift session owner, native status refresh, event stream, read-only snapshot and React Native command bridge. Start with one known recording from an enabled source.
- Hand audio control from the regular player to Swift before starting. Confirm playback from the player's actual state. Require exclusive audio ownership and a confirmed release on exit. Use the same native owner for Standard and Enhanced. Keep JavaScript responsible for the interface.
- Connect Stop, account changes and friend replacement to cancellation. Reject late work from a previous session.

**Exit check.** Join mid-song, lock the phone and follow a change to another known recording. Returning to the app shows the same session without restarting audio. Stop during loading leaves the device silent.

### 3. Match recordings and recover in order

- Port the matching and source rules in [recordings.ts](./src/music/recordings.ts) and [sources.ts](./src/music/sources.ts). Cover valid downloads, Navidrome and authorized Apple Music sources. Respect the listener's enabled providers and preferences.
- Verify Standard recovery in configured order first. In Enhanced, score eligible copies, track source health and prepare backups without an audio lease. Verify safe recovery from a hung adapter in both modes.
- Add bounded retries, alternative source selection, fresh position calculation, manual Retry and waiting. Handle player stalls after playback has already started. Cancel any recovery when a newer song arrives.
- Preserve listening history, scrobbling preferences and local playback settings through the handoff.

**Exit check.** A temporary failure recovers on the original source. A persistent failure switches to the correct recording. If no source works, the next playable song starts without rejoining. A late successful load of the old song never interrupts it.

### 4. Reconcile background playback and interruptions

- Refresh on reconnect, reactivation and Retry. Continue following while iOS permits execution. Handle lost connectivity, expired status, calls, output route changes and deliberate headphone or Lock Screen pause commands separately.
- Reconcile stream cursors, per-collection HTTP results and deletion markers. Exercise skew estimation and drift correction under poor network conditions.
- Suppress competing JavaScript follow timers and player subscriptions while Swift owns playback. Keep the Friends screen's independent list updates.

**Exit check.** Exercise a locked phone, an extended unavailable track, loss and restoration of connectivity and a foreground return. Verify immediate catch-up on the next execution opportunity, no duplicate playback and no restart after Stop.

### 5. Apply the sketch, wire alerts and manage traces

- Implement the [layout and motion specification](./docs/listen-along/design.md) in the [widget](./plugins/listen-along-widget/ListenAlongWidget.swift). Update shared activity state, intents, English and Latvian strings and the [Expo plugin](./plugins/with-listen-along-widget.js).
- Compare typed presentation states, validate action nonces and reject intents from an older session or engine.
- Persist redacted phase timings and replay details in Enhanced. Add storage usage, Delete Traces and manual export. Enforce one shared disk budget across all sessions.
- Send a single failure alert through the chosen channel. Connect Retry and X to the same Swift commands as the app. Keep custom content out of the crossed-out area.

**Exit check.** Compare compact, expanded and Lock Screen presentations against the sketch on hardware. Check both transition directions. Verify the correct fallback with Live Activities unavailable and with notifications denied. Retry must follow the latest song.

### 6. Verify the handoff and ship readiness

- Run repository lint, TypeScript checks and localization compilation. Verify the iOS build, extension signing, App Group and intent membership in both existing IPA configurations. Make changes in modules and plugins so prebuild preserves them.
- Use a physical iPhone launched without a debugger. Repeat the failure sequence across supported source combinations and long gaps. Check that normal playback, repeat, autoplay, listening status and scrobbling still behave correctly after exit.
- Verify clean installs, upgrades, relaunch after opting out and re-enabling. Confirm one Swift owner in either mode. In Standard, confirm that no speculative load, adaptive scoring, rate correction or extended tracing runs. Retire the JavaScript follow loop once both native modes pass the device checks.
- Switch both ways during playback, a retry, backup preparation and a wait for the next track. Check for uninterrupted audio, stable progress, one retry budget and no duplicate alerts or scrobbles. Verify that Stop still wins during rapid toggles.
- Check replay after log wrap, model invariants, randomized interleavings and trace privacy. Record the seed and minimized sequence for each failure.
- Measure peak disk use with repeated failures, an open export and a relaunch. Check that committed diagnostics survive a crash. Delete traces while playing and again in Standard. After relaunch, confirm old records stay gone and playback history is intact.

**Exit check.** The listener can join once, recover from unavailable music, stop from any supported control and return to normal playback. Record any OS-controlled delay separately from app failures. A build or static check alone cannot establish background reliability.

## Review notes

The design uses the supplied sketch as the final visual reference. The placement of Retry during a failure and the minimal Island symbol are proposals for cases the sketch leaves unspecified. The engine document marks suggested defaults separately from required behavior. No app implementation, build submission or release is part of this planning handoff.
