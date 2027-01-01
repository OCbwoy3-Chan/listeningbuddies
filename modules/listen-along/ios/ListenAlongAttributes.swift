import ActivityKit
import Foundation

struct ListenAlongAttributes: ActivityAttributes {
  enum Status: String, Codable, Hashable {
    case listening, retrying, switchingSource, unavailable, idle
  }

  struct ContentState: Codable, Hashable {
    var avatar: String?
    var status: Status
  }

  var did: String
  var name: String
  var sessionID: String
  var epoch: String
  var nonce: String

  static let actionNotification = Notification.Name("ListeningBuddies.ListenAlongAction")
}
