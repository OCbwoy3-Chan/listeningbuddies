import ActivityKit
import AppIntents
import SwiftUI
import UIKit
import WidgetKit

@main
struct ListenAlongWidgetBundle: WidgetBundle {
  var body: some Widget { ListenAlongWidget() }
}

struct ListenAlongWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: ListenAlongAttributes.self) { context in
      HStack(spacing: 12) {
        StopButton(attributes: context.attributes)
        VStack(alignment: .leading, spacing: 2) {
          Text(context.state.status.lockScreenLabel)
            .font(.subheadline)
            .foregroundStyle(.secondary)
          Text(handle(context.attributes.name))
            .font(.headline)
            .lineLimit(1)
            .truncationMode(.tail)
        }
        .accessibilityElement(children: .combine)
        Spacer(minLength: 0)
        if context.state.status == .unavailable {
          RetryButton(attributes: context.attributes)
        }
      }
      .padding(16)
      .activityBackgroundTint(.black.opacity(0.82))
      .activitySystemActionForegroundColor(.white)
      .foregroundStyle(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          StopButton(attributes: context.attributes)
        }
        DynamicIslandExpandedRegion(.center) {
          if context.state.status == .unavailable {
            VStack(spacing: 0) {
              Text("Song unavailable").font(.caption2).foregroundStyle(.secondary)
                .lineLimit(1)
              RetryButton(attributes: context.attributes)
            }
          } else {
            Text(context.state.status.islandLabel)
              .font(.subheadline.weight(.semibold))
              .multilineTextAlignment(.center)
              .lineLimit(2)
              .frame(minHeight: 44)
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          FriendPhoto(file: context.state.avatar, name: context.attributes.name, size: 36)
            .frame(width: 44, height: 44)
        }
      } compactLeading: {
        FriendPhoto(file: context.state.avatar, name: context.attributes.name, size: 20)
      } compactTrailing: {
        Headphones()
      } minimal: {
        Headphones()
      }
    }
  }

  private func handle(_ name: String) -> String {
    "@" + String(name.drop(while: { $0 == "@" }))
  }
}

private extension ListenAlongAttributes.Status {
  var islandLabel: LocalizedStringKey {
    switch self {
    case .listening: return "Listening along"
    case .retrying: return "Retrying…"
    case .switchingSource: return "Trying another source…"
    case .unavailable: return "Song unavailable"
    case .idle: return "Waiting for music"
    }
  }

  var lockScreenLabel: LocalizedStringKey {
    self == .listening ? "Listening along with" : islandLabel
  }
}

private struct Headphones: View {
  var body: some View {
    Image(systemName: "headphones")
      .font(.system(size: 15, weight: .semibold))
      .foregroundStyle(.white)
      .accessibilityLabel("Listening along")
  }
}

private struct StopButton: View {
  var attributes: ListenAlongAttributes
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: StopListenAlongIntent(attributes: attributes)) {
        Image(systemName: "xmark")
          .font(.system(size: 13, weight: .semibold))
          .foregroundStyle(.white)
          .frame(width: 28, height: 28)
          .background(.white.opacity(0.15), in: Circle())
          .frame(width: 44, height: 44)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Stop listening along")
    } else {
      Link(destination: URL(string: "place.wisp.listeningbuddies://player")!) {
        Image(systemName: "xmark.circle")
          .font(.system(size: 22))
          .frame(width: 44, height: 44)
      }
      .accessibilityLabel("Open player to stop listening along")
    }
  }
}

private struct RetryButton: View {
  var attributes: ListenAlongAttributes
  var body: some View {
    if #available(iOS 17.0, *) {
      Button(intent: RetryListenAlongIntent(attributes: attributes)) {
        Text("Retry")
          .font(.subheadline.weight(.semibold))
          .padding(.horizontal, 12)
          .frame(minHeight: 44)
          .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Retry listening along")
    } else {
      Link(destination: URL(string: "place.wisp.listeningbuddies://player")!) {
        Text("Retry").font(.subheadline.weight(.semibold))
          .frame(minHeight: 44)
      }
      .accessibilityLabel("Open player to retry listening along")
    }
  }
}

private struct FriendPhoto: View {
  var file: String?
  var name: String
  var size: CGFloat
  var body: some View {
    Group {
      if let image = image() {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        Image(systemName: "person.crop.circle.fill")
          .resizable().scaledToFit()
          .foregroundStyle(.white)
      }
    }
    .frame(width: size, height: size)
    .clipShape(Circle())
    .accessibilityLabel(Text(name))
  }

  private func image() -> UIImage? {
    guard let file, file.hasPrefix("listen-along-"), file.hasSuffix(".jpg"), !file.contains("/"), !file.contains("\\"),
          let group = Bundle.main.object(forInfoDictionaryKey: "ListenAlongAppGroup") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return UIImage(contentsOfFile: container.appendingPathComponent(file).path)
  }
}
