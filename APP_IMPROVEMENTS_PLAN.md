# Listening Buddies improvements

## Navigation
Keep details inside the selected native tab, including links from Friends, player and account presentations, context menus and pins. Share collection, song, profile and mix screens across tab stacks while preserving back history.

## Metadata
Make Apple Music, MusicBrainz, Cover Art Archive and iTunes independently reorderable. Fill missing reliable metadata in priority order, cache matches and retry failed artwork through subsequent sources. Show a consistent placeholder when catalog coverage is exhausted. Share enriched metadata across browsing, playback, social activity and submissions. Display 🅴 for known explicit tracks without modifying stored titles.

## Teal and Listen Along
Assume publication failures affect every playback path. Trace playback accounting, durable queue acceptance, OAuth grants and PDS responses. Preserve account-specific retries, original timestamps, duplicate prevention, user opt-in and metadata preferences. Publish and refresh status on confirmed playback and clear owned status when playback stops or sharing is disabled. Metadata failure must not block publication. Expose useful sync errors.

During confirmed Listen Along playback publish the friend's DID in the top-level `listeningAlongWith` field of `fm.teal.actor.status/self`, retaining a playable item. Resolve the friend's current status for display with avatar and profile attribution. Fall back to the embedded item when resolution fails, guard cycles and retain local playback timing for accounting. Distinguish connecting, synchronizing, waiting, unavailable and interrupted states, with accessible Retry and Stop controls. Include public friend attribution in the sharing disclosure.

## Background advancement
Keep the app alive during native-to-JavaScript track handoffs using a bounded iOS background task. Use cached playback files or stream uncached tracks while backgrounded. Release the task upon resumed playback, stop, failure or expiration. Verify locked-screen advancement across mixed sources.

## Acceptance
Run Expo lint and TypeScript checks. Verify details from every tab, incomplete metadata, broken artwork, reordered providers, explicit and clean versions, and offline behavior. On iOS verify Navidrome, Apple Music catalog/library, downloaded tracks, mixed queues, Listen Along and background playback. Check actual PDS records and Teal indexing independently, along with expiry, account changes and network interruption. Review light/dark mode, Dynamic Type and VoiceOver. No new automated tests.
