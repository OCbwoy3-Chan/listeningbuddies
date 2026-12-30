# teal.fm scrobbling and Community

Signed-in ATProto users can opt in to sharing listens and discover music through other listeners’ profiles and charts.

## In scope

- Offer optional teal.fm scrobbling in ATProto account settings.
- Count a play after half the song or four minutes of actual playback, whichever comes first. Pauses and skipped time do not count.
- Save qualifying listens locally with the original timestamp and account DID. Keep them across app restarts and retry automatically when online with the same account and scrobbling enabled. Prevent duplicate writes on retries.
- When users disable scrobbling or sign out, stop retries and delete their unsent listens. Never replay those listens after sign-in or re-enabling. Leave already published records unchanged.
- Require ATProto sign-in for Community and profiles. Scrobbling stays optional.
- Show Bluesky profile details alongside each listener’s top artists.
- In account settings, let users configure the Bluesky AppView via the atproto-proxy header. Route profile queries through the signed-in user’s PDS, including the existing account profile lookup in [profile.ts](src/auth/profile.ts).
- Publish scrobbles to the signed-in user’s own PDS. Never query another listener’s PDS. Limit lexicons to app.bsky, com.atproto and fm.teal.
- Read charts, listens and rankings directly from the teal.fm AppView URL set in account settings. Keep PDS credentials out of these requests. Default to [view.teal.fm](https://view.teal.fm).
- Replace New with Community. Show Top Songs, Top Artists, Top Listeners and Recent Listens in that order. Link listeners to their profiles.
- Default the three charts to weekly rankings. Offer day, week, month, year and all-time filters. Show Recent Listens newest first.
- Open a song details page from Community. Show available artwork and listening statistics. Offer Play when the song matches the user’s Navidrome library.

## API findings

[fm.teal.site.getMusicStats](https://github.com/teal-fm/teal/blob/main/apps/site/happyview/lexicons/fm.teal.site.getMusicStats.json) accepts artist and track names. It distinguishes all-time plays from plays and listener counts for a selected period.

## Proposed technical approach

- The [account provider](src/auth/account-provider.tsx) and [OAuth client metadata](public/oauth-client-metadata.json) currently request only atproto. Update both for profile access and request permission to create fm.teal.feed.play records when users opt in. Explain that published plays are public before asking for access.
- Track each playback in the [player provider](src/music/player-provider.tsx). Exclude buffering, seeks and restored positions. Treat a full repeat as a new play. Check background playback and repeat-one on a device because the player loops tracks internally.
- For a three-minute song, queue one record after 90 seconds of listening. Reuse its record key for every retry. Before uploading, verify the active account and opt-in again. Clearing the queue prevents future attempts but cannot retract a request the server already accepted.
- Use fm.teal.site.getLeaderboard for charts, getPlays for recent activity, getActorStats for artist rankings and getMusicStats for song details. Use app.bsky.actor.getProfile through the configured proxy for identity. Show a handle or DID if no Bluesky profile exists.
