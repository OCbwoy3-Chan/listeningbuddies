# Listen Along on the Dynamic Island and Lock Screen

Show **who the listener is following**. The compact Island pairs the friend's profile photo with headphones. Expanding it reveals a single row with an X on the left and the same friend's photo on the right. The Lock Screen pairs the X with the friend's handle.

![Original sketch showing the compact Island, its one-row expansion, and the Lock Screen Live Activity](./sketch.png)

The [original sketch](./sketch.png) supersedes the earlier player mockups. The crossed-out lower panel means **omit that panel**. The small circled X is the only Stop control.

## Layout during playback

| Surface | Left | Center or text | Right |
| --- | --- | --- | --- |
| Compact Dynamic Island | Circular profile photo of the friend | Leave the camera area clear | Headphones symbol |
| Expanded Dynamic Island | Circular X button | “Listening along” on one line where space allows | The same circular profile photo |
| Lock Screen Live Activity | Circular X button, vertically centered | “Listening along with” above the friend's handle, such as “@mia.example” | No additional control |

Use the system's black Island surface and rounded Live Activity container. Use the system typeface, high contrast, balanced insets and consistent circular frames. Give the handle more weight than the introductory line. Use the friend's actual handle with a single @ prefix. Keep the start of long handles visible and expose the full handle to VoiceOver.

Keep the expanded Island as short as iOS allows. Respect the sensor cutout and the space iOS allocates to each region. Leave out album artwork, song details, progress bars, waveforms, extra badges and transport controls. The normal music player remains the place for track information.

## Expansion and collapse

| Position | On expansion | On collapse |
| --- | --- | --- |
| Left | The profile photo transforms into the circular X. | The X transforms back into the photo. |
| Right | The headphones transform into the profile photo. | The photo transforms back into headphones. |
| Middle | The label appears as room opens up. | The label recedes as the Island contracts. |

Treat each side as a persistent position. Both changes happen together. Never slide the photo across the camera area. Keep the photo crop stable so the person is recognizable in both sizes. Only the expanded X is actionable on the Island. The compact photo is not a hidden Stop button.

**Native constraint.** iOS controls the transition between [Live Activity presentations](https://developer.apple.com/documentation/activitykit/displaying-live-data-with-live-activities). Supply matching leading and trailing regions. Use the system transition and a restrained dissolve where supported. Verify the effect on hardware before promising a continuous morph. With Reduce Motion, prioritize clear end states and minimal movement.

## Controls and exceptional states

- **Stop.** Use a visible X inside a circle, with the accessible name “Stop listening along” and a 44-point target where available. It ends the session and cancels recovery. Dismissing an alert is separate from Stop.
- **Missing photo.** Use a circular person symbol at the same size until the correct image arrives. Never show the previous friend's photo.
- **Minimal Island.** The sketch covers compact and expanded sizes. For the single available slot, the proposed fallback is the headphones symbol.
- **Retrying or switching sources.** Temporarily replace the status label with “Retrying…” or “Trying another source…”. Keep both outer positions stable. Avoid repeated alert sounds.
- **Waiting after a failed song.** Keep the X. The proposed exception to the normal label is an inline “Retry” action in the expanded center with a short unavailable status where it fits. On the Lock Screen keep the handle, replace the introductory line with “Song unavailable” and show Retry at the trailing edge. Never add a lower player panel. Return to the normal layout when playback resumes.
- **Friend idle.** “Waiting for music” is a quiet state. An ordinary gap between songs does not trigger a failure notification.

The rightmost drawing is interpreted as the **Lock Screen Live Activity**. A fallback local notification uses the standard iOS notification layout. Suggested copy is “Couldn’t play this song. Listen Along will try the next one.” Do not imitate an interactive X inside the notification text.

Use the existing English and Latvian localization resources. Check both locales with large text, Reduce Motion, VoiceOver, missing photos and long handles. Verify that Stop and Retry still work after an unlock prompt. [Apple's interaction guidance](https://developer.apple.com/documentation/WidgetKit/Adding-interactivity-to-widgets-and-Live-Activities) covers Lock Screen and expanded Island buttons.

[Implementation phases](../../LISTEN_ALONG_PLAN.md) · [Swift engine architecture](./architecture.md)
