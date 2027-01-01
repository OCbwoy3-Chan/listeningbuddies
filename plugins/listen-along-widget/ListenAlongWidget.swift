import ActivityKit
import AppIntents
import SwiftUI
import UIKit
import WidgetKit

@main
struct ListenAlongWidgetBundle: WidgetBundle {
  var body: some Widget { ListenAlongWidget() }
}

private let accent = Color(red: 0.68, green: 0.52, blue: 1)

struct ListenAlongWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ListenAlongAttributes.self) { context in
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 8) {
          Thumbnail(file: context.state.avatar, symbol: "person.crop.circle.fill", size: 28)
            .clipShape(Circle())
          VStack(alignment: .leading, spacing: 2) {
            Text("Listening with").font(.caption).foregroundStyle(.secondary)
            Text(context.attributes.name).font(.subheadline.weight(.semibold)).lineLimit(1)
          }
          Spacer()
          StopButton(sessionID: context.attributes.sessionID)
        }
        HStack(spacing: 12) {
          Thumbnail(file: context.state.artwork, symbol: "music.note", size: 52)
          VStack(alignment: .leading, spacing: 4) {
            TrackText(state: context.state)
            TrackProgress(state: context.state)
          }
        }
      }
      .padding(16)
      .activityBackgroundTint(.black.opacity(0.82))
      .activitySystemActionForegroundColor(.white)
      .foregroundStyle(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            Thumbnail(file: context.state.avatar, symbol: "person.crop.circle.fill", size: 24).clipShape(Circle())
            VStack(alignment: .leading, spacing: 2) {
              Text("Listening with").font(.caption2).foregroundStyle(.secondary)
              Text(context.attributes.name).font(.caption.weight(.semibold)).lineLimit(1)
            }
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          StopButton(sessionID: context.attributes.sessionID)
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack(spacing: 10) {
            Thumbnail(file: context.state.artwork, symbol: "music.note", size: 40)
            VStack(alignment: .leading, spacing: 4) {
              TrackText(state: context.state)
              TrackProgress(state: context.state)
            }
          }
        }
      } compactLeading: {
        Thumbnail(file: context.state.artwork, symbol: "music.note", size: 20)
      } compactTrailing: {
        ListeningIndicator(waiting: context.state.waiting)
      } minimal: {
        ListeningIndicator(waiting: context.state.waiting)
      }
      .keylineTint(accent)
    }
  }
}

private struct ListeningIndicator: View {
  var waiting: Bool
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var body: some View {
    if #available(iOS 17.0, *), !waiting, !reduceMotion {
      Image(systemName: "waveform").foregroundStyle(accent)
        .symbolEffect(.variableColor.iterative, options: .repeating)
        .accessibilityLabel("Listening along")
    } else {
      Image(systemName: "waveform").foregroundStyle(accent)
        .accessibilityLabel("Listening along")
    }
  }
}

private struct TrackText: View {
  var state: ListenAlongAttributes.ContentState
  var body: some View {
    if state.waiting {
      Text("Waiting for next track").font(.subheadline.weight(.semibold)).lineLimit(2)
    } else {
      Text(state.track).font(.subheadline.weight(.semibold)).lineLimit(1)
      Text(state.artist).font(.caption).foregroundStyle(.secondary).lineLimit(1)
    }
  }
}

private struct TrackProgress: View {
  var state: ListenAlongAttributes.ContentState
  var body: some View {
    if !state.waiting, let duration = state.duration, duration > 0 {
      ProgressView(timerInterval: state.startedAt...state.startedAt.addingTimeInterval(duration), countsDown: false) {
        EmptyView()
      } currentValueLabel: { EmptyView() }
      .tint(accent)
    }
  }
}

private struct StopButton: View {
  var sessionID: String
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: StopListenAlongIntent(sessionID: sessionID)) {
        Image(systemName: "stop.fill").font(.system(size: 14, weight: .semibold))
          .frame(width: 44, height: 44)
          .foregroundStyle(.white)
          .background(.white.opacity(0.15), in: Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Stop listening along")
    }
  }
}

private struct Thumbnail: View {
  var file: String?
  var symbol: String
  var size: CGFloat
  var body: some View {
    Group {
      if let image = image() {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Image(systemName: symbol).resizable().scaledToFit().padding(size / 4)
          .foregroundStyle(accent).background(accent.opacity(0.15))
      }
    }
    .frame(width: size, height: size)
    .clipShape(RoundedRectangle(cornerRadius: size / 6))
    .accessibilityHidden(true)
  }

  private func image() -> UIImage? {
    guard let file, let group = Bundle.main.object(forInfoDictionaryKey: "ListenAlongAppGroup") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return UIImage(contentsOfFile: container.appendingPathComponent(file).path)
  }
}
