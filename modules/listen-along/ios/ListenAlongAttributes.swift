import ActivityKit
import Foundation

struct ListenAlongAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var track: String
    var artist: String
    var artwork: String?
    var avatar: String?
    var startedAt: Date
    var duration: Double?
    var waiting: Bool
  }

  var did: String
  var name: String
  var sessionID: String

  static let stopNotification = Notification.Name("ListeningBuddies.ListenAlongStop")
  static let stoppedSession = "ListeningBuddies.StoppedListenAlongSession"
}
