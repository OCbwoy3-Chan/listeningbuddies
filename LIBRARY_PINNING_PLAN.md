# Library pinning redesign

Approved implementation plan for Listening Buddies.

## Goal

Provide artwork-first pinned shortcuts in the Library, native iOS long-press previews and menus, persistent per-pin tap settings, and reversible artwork zoom navigation. Use the supplied Apple Music screenshots as interaction and layout references while retaining Listening Buddies' identity, purple accent, theme, native tabs and mini-player.

## Current implementation

- `src/app/(tabs)/library/index.tsx` already displays three-column pins above categories. A dedicated glass pin button opens a ChoiceSheet, backed by picker-specific collection queries.
- `src/music/library-preferences.ts` stores ordered CollectionItem arrays in MMKV (store ID listeningbuddies.library) or web localStorage, keyed by JSON.stringify([server, username, 'pins']). Each hook currently holds independent state.
- `src/components/music-browse.tsx` supplies collection tiles and rows.
- `src/app/(tabs)/library/browse.tsx`, `src/components/library-songs.tsx`, and `src/app/(tabs)/library/collection.tsx` supply existing browse and detail surfaces.
- `src/components/track-menu.ios.tsx` uses SwiftUI ellipsis menus; its shared action definitions can be reused.
- `src/music/navidrome.ts` has getSong, getAlbum, getArtist, getTopSongs, getPlaylist and favourite mutations, but needs favourite-song retrieval.
- `src/music/player-provider.tsx` provides playCollection, enqueueCollection and favourite handling.
- Library uses an Expo Router native Stack in `src/app/(tabs)/library/_layout.tsx`.
- Expo ~58.1.4, Expo Router ~58.1.1, Expo UI ~58.2.0 and react-native-screens ~4.31.0 were installed during inspection. Recheck before implementation.

## 1. Pin store and migration

Introduce `src/music/library-pins.ts` and `src/music/library-pins-provider.tsx` or equivalent shared state, registered alongside account/music providers. Reuse existing storage infrastructure.

Versioned account-scoped schema contains an ordered array of pin records with kind (song, album, artist, playlist, favorites), id, name, optional coverArt and subtitle, and tapAction (open, play, shuffle). Use kind plus id as identity and a reserved singleton identifier for Favourite Songs. Persist stable artwork identifiers rather than credentials or ephemeral URLs.

**Approved limit: six pins maximum, shared across all supported types.** New pins append to the array. Reject duplicates and additional pins when full. Unpinning immediately frees a slot. Preserve ordering, support an ordering update operation, and persist individual settings. When full, disable Pin with an explanation that a slot needs to be freed.

Migrate legacy CollectionItem arrays by validating records, deduplicating by first occurrence, retaining the first six valid unique pins in original order, preserving display metadata and defaulting to open. Write the new version only after successful validation. Gate writes on hydration, use functional updates and shared state, handle storage failures, avoid cross-account writes and preserve unavailable pins until explicitly removed. Unpinning leaves music, downloads and favourite status intact.

## 2. Library layout

In index.tsx remove the pin button, ChoiceSheet, editing state, picker-only queries and empty pin prompt. Keep account controls, categories, Recently Added, scrolling, mini-player and native tabs. Render a maximum of two rows with three equal-width square artwork tiles each. Hide empty slots and omit the grid when empty.

Use existing theme, typography and artwork infrastructure; proposed starting measurements are 20pt margins, 12pt columns gaps, 18–22pt row spacing, 8–10pt artwork corner radii, 5–6pt artwork-to-title spacing, single-line centered semibold 12–13pt labels with tail truncation, and 24–32pt spacing before categories. Derive dimensions from actual safe container width and tablet constraint. Respect font scaling and accessibility.

Artwork should be actual album/song covers, artist artwork, playlist artwork or constituent artwork, with sensible existing fallbacks. All pin artwork is square. Favourite Songs uses a dedicated star treatment in Listening Buddies' visual identity. Reuse SongArtwork and existing caches.

## 3. Native context menus

Add shared pin action definitions and platform-specific context-menu components, for example under src/components/library/. Integrate pin/unpin on long press from Recently Added, album, artist, playlist and song browsers, track rows, Favourite Songs and pinned grid. Integrate with existing detail toolbar menus, preserving other actions. Shared Search surfaces may reuse the same definitions.

On pinned tiles, prefer Expo Router Link, Link.Trigger, Link.Preview, Link.Menu and Link.MenuAction. Installed APIs support custom previews, nested menus, subtitles, inline groups and selected actions. The system should dim the surrounding interface, provide native interaction/haptics and display its own material.

Preview: compact rounded horizontal card, actual artwork, title and navigation chevron. Starting size 290–320pt wide, approximately 120pt high, 88–92pt artwork and 16pt padding, adapted to platform and accessibility. Committing the preview opens the destination independently of the configured normal tap action.

Menu groups:
- Play; Shuffle (collections only).
- Play Next.
- Tap Action submenu, with current setting as subtitle and selected option.
- Unpin Song / Album / Artist / Playlist (Favourite Songs is a playlist).

Use SF Symbols and native group separators. Disable unavailable actions for empty collections/player state. Dismissing a menu must never trigger navigation or playback.

First verify native Link APIs can separate preview commitment and ordinary tap, particularly when a pin's tap action is Play or Shuffle. If needed, introduce a small local Expo native view using UIContextMenuInteraction, UIContextMenuConfiguration and UIMenu, rather than a generic modal. Use existing platform-appropriate menus on Android and accessible right-click/keyboard triggers on web.

## 4. Tap actions and playback

Defaults: songs Play; albums Go to Album; artists Go to Artist; playlists and Favourite Songs Go to Playlist. Song options include Go to Album when available. Collections support Play and Shuffle. Save each pin's setting and update menu subtitle/checkmark immediately. Navigation occurs only for Open or preview commitment. Play and Shuffle stay in Library.

Extract shared collection resolution from collection.tsx as appropriate (e.g. src/music/collection-playback.ts). Reuse React Query keys and cached data, Navidrome retrieval methods, player.playCollection and player.enqueueCollection. Preserve album disc/track order, playlist order and existing artist top-song playback behavior. Handle loading, empty, missing and error states.

## 5. Favourite Songs

Add live starred-song retrieval using OpenSubsonic getStarred2, account-scoped query keys, and invalidation on successful favourite/unfavourite operations. Add a built-in Favourite Songs entry at the beginning of the Playlists browser. Extend the existing collection route and collectionHref for favorites, reusing header, artwork, song list, player controls and toolbar. Favourite Songs remains pinnable when empty. Play, Shuffle and Play Next use the live list. Unpinning does not alter favourites.

## 6. Native artwork zoom

The installed Expo Router's ios/LinkPreview/LinkZoomTransition.swift uses UIViewController.preferredTransition = .zoom, a native source repository and destination alignment rectangles on iOS 18+. Use Link.AppleZoom around only the actual tapped artwork and Link.AppleZoomTarget around the existing detail hero artwork. Keep title outside the source. Provide cached metadata/artwork and stable destination geometry immediately, so network loading does not leave the animation blank.

Apply to album, artist, playlist, Favourite Songs and navigable song destinations. Existing artist detail artwork may be circular; verify native shape/aspect alignment. Song playback-only actions do not navigate. Reverse navigation returns to the source with native interactive cancellation and scroll position preserved. Handle disappeared source views gracefully. Honor Reduce Motion by using standard system transitions. Use native stack fallbacks on Android, web and older iOS.

UIKit controls content reveal and exact animation treatment. Verify alignment with actual source and destination artwork. If native alignment proves insufficient, investigate native adjustment before custom Reanimated animation.

References:
- https://docs.expo.dev/router/advanced/zoom-transition/
- https://developer.apple.com/videos/play/wwdc2024/10145/
- https://docs.expo.dev/versions/v58.0.0/
- https://docs.expo.dev/llms.txt
- https://opensubsonic.github.io/docs/endpoints/getstarred2/
- https://developer.apple.com/design/human-interface-guidelines/materials

## 7. Files and platform compatibility

Modify existing Library index, browse, collection and layout as needed, music-browse, library-songs, track-actions, track-menu, song-artwork, navidrome, library-preferences and provider registration. Suggested new components under src/components/library/: pinned-grid, pinned-item, pinned-artwork, pinned-item-preview.ios, pin-context-menu.ios, pin-context-menu (fallback), pin-actions. Keep reusable logic outside src/app. Reuse routes and avoid duplicate detail screens.

iOS 26+ gets system Liquid Glass context menus and native artwork zoom; iOS 18+ gets native zoom with available system menu appearance. Older supported iOS uses standard native navigation. Android/web maintain functional pinning, tap settings, artwork grid and menu fallbacks. Respect reduced motion, reduced transparency, contrast, screen readers and safe areas.

No extra dependency is expected initially. Verify that the currently installed development client contains the matching Router native APIs. If an Expo native module or native dependency change is required, use local Expo module/config plugins and an EAS development build. Never manually edit generated ios/android. Consult matching SDK version documentation and llms.txt before coding. Use bunx for project commands and expo install for packages.

## 8. Implementation order

1. Validate one album's native artwork zoom, reverse interactive navigation, preview and menu, nested tap settings, and independent playback before choosing any native module.
2. Introduce shared pin state, migrate old pins, enforce six-pin cap and verify hydration/account isolation.
3. Replace Library presentation with artwork grid and remove picker.
4. Integrate pin/unpin throughout browse and details, native menus and platform fallbacks.
5. Extract playback resolution and add Favourite Songs, cache invalidation and error handling.
6. Extend artwork transitions across all destinations, including Reduce Motion and disappeared source handling.
7. Review visual interactions, accessibility and performance; run lint and typecheck.

## 9. Acceptance and verification

- All five types can be pinned from relevant long-press menus. Six total maximum, duplicate prevention, full-state explanation and freeing a slot verified across screens.
- Existing pins migrate in order up to six; settings, ordering and account separation survive restart.
- Three-column grid above categories has square artwork, truncated titles, no empty spaces or dedicated management button. Navigation and mini-player integrate as before.
- Long press opens native preview with artwork/title/chevron, dimming, native menu and appropriate actions. Tap Action displays its current choice and persists individually. Dismissal never plays or navigates.
- Opening a collection zooms from tapped artwork to detail artwork. Reverse transition returns to the actual tile, interactive back can cancel, slow loading preserves artwork and Reduce Motion falls back appropriately.
- Favourite Songs reflects favourite edits, supports playback and can be unpinned without altering favourites.
- Verify on iOS 26, iOS 18 where available, Android and web. Review light/dark appearance, long titles, accessibility text, VoiceOver, Reduce Motion, reduced transparency, offline/slow network, empty collections and varying screen sizes.
- Run bunx expo lint and bunx tsc --noEmit before declaring implementation complete. No automated test files unless expressly requested.

The native interaction combination and exact device rendering remain implementation-time validation requirements. This plan has been approved for implementation.
