# Friends and Listen Along tickets

## LB-1 — Community rankings · Implemented

Compact ranked songs, artists and listeners. Retain the period picker, recent global listens, and detail routes.

## LB-2 — Mutuals and live activity · Implemented

Replace Radio with Friends. Intersect paginated public Bluesky follows and followers by DID, read active teal.fm status records, and subscribe to changes. Include localized loading, error and empty states.

## LB-3 — Follow playback · Implemented, device verification pending

Join at the estimated track position using enabled music sources and follow changes outside the Friends tab. Handle missing tracks, expiry, cancellation and scrobbling preferences.

## LB-4 — iOS Live Activity and background updates · Implemented, device verification pending

Generate the native extension with Expo prebuild, subscribe to the selected friend's status natively, and add Lock Screen and Dynamic Island presentations with Stop. Build and verify both IPA configurations.

## LB-5 — Integration · Static checks passed

Lint, TypeScript, translation compilation, iOS prebuild and module autolinking passed. Both public Bluesky graph endpoints responded without authentication. A signed development build on an iPhone is required to verify locked-screen track changes, source switching, extension signing and Stop. iOS may suspend the app during extended silence.
