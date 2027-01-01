# Implementation status

The native implementation is in the local checkout. The six phases are represented in source, but the device-dependent exit checks remain open.

| Phase | Local work | Outstanding verification |
| --- | --- | --- |
| 1 | iOS-only guidance updated and existing failure paths examined | Reproduce the original stall on iPhone |
| 2 | Swift coordinator, generated transitions, reducer, audio adapters and Expo bridge | Compile and sign both iOS targets, verify ownership handoff |
| 3 | Native source lookup, recorded retry order, alternate sources and mode-specific recovery | Test actual downloads, Navidrome and Apple Music with authorized accounts, including source changes |
| 4 | Native Jetstream and polling, expiry, clock estimate and drift correction | Measure locked-device playback and recovery after interruption |
| 5 | Widget and app controls, scoped intents, mode setting, notification fallback and local trace storage | Observe system-managed Island transitions, test intent delivery and diagnostics storage on device |
| 6 | TypeScript, source ESLint, translation compilation, iOS prebuild, Swift syntax parsing, generated transition consistency and TLC passed | Swift compiler and property runner, signed IPA configurations, physical iPhone scenarios |

The TLA+ model explored 4,683 generated states, 628 distinct states and depth 11. The Swift property harness covers deterministic recovery and 128 seeded sequences of 600 operations each. The harness requires an installed Swift compiler. The model describes a bounded abstraction of the state machine; it cannot verify the behavior of Apple media frameworks.

Expo regenerated the ignored iOS project using prebuild on this Windows workstation with its platform check adapted for generation. A real iOS build still requires Xcode. The generated extension and containing app both include the activity intent source. No release or submission was performed.

Run the model and Swift property checks using the files in [scripts/listen-along](../../scripts/listen-along). The property runner is `node scripts/listen-along/run-properties.mjs`, and the generator check is `node scripts/listen-along/generate.mjs --check`.

The main outstanding question is device behavior. iOS can suspend execution during a long gap in playback. Slingshot freshness and conditional request behavior also need live verification. Native background recovery, reliable Apple Music playback and the 5 MB combined trace budget must be observed before declaring device verification complete.

The final source pass adds session handoff fencing, a persisted scrobble outbox, native request reconciliation, immediate mode switches, scoped intent acknowledgement and bounded diagnostic writes. Per the owner's latest instructions, no compiler or build was run during this pass. Device and Xcode results will be addressed when available.
