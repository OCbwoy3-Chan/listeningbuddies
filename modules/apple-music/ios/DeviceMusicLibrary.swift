import Foundation
import MediaPlayer
import UIKit

// MediaPlayer's authorized device library remains available without catalog tokens.
enum DeviceMusicLibrary {
  typealias Resource = [String: Any]

  private static func identifier(_ id: MPMediaEntityPersistentID) -> String {
    "media:" + String(id)
  }

  private static func persistentID(_ id: String?) -> MPMediaEntityPersistentID? {
    guard let id, id.hasPrefix("media:") else { return nil }
    return UInt64(id.dropFirst(6))
  }

  static func item(id: String) -> MPMediaItem? {
    guard let value = persistentID(id) else { return nil }
    let query = MPMediaQuery.songs()
    query.addFilterPredicate(MPMediaPropertyPredicate(value: NSNumber(value: value), forProperty: MPMediaItemPropertyPersistentID))
    return query.items?.first
  }

  static func artwork(id: String, size: Int) throws -> String? {
    guard MPMediaLibrary.authorizationStatus() == .authorized, let value = persistentID(id) else { return nil }
    let pixels = min(800, max(100, size))
    let directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("apple-artwork-v1", isDirectory: true)
    let file = directory.appendingPathComponent("\(value)-\(pixels).jpg")
    if FileManager.default.fileExists(atPath: file.path) { return file.absoluteString }
    guard let image = item(id: id)?.artwork?.image(at: CGSize(width: CGFloat(pixels), height: CGFloat(pixels))),
          let data = image.jpegData(compressionQuality: 0.9) else { return nil }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
    return file.absoluteString
  }

  static func query(kind: String, id: String?, relation: String?, term: String?, offset: Int, limit: Int) -> [Resource] {
    guard MPMediaLibrary.authorizationStatus() == .authorized else { return [] }
    let selected = persistentID(id)
    if id != nil && selected == nil { return [] }
    let values: [Resource]
    switch kind {
    case "songs":
      values = (MPMediaQuery.songs().items ?? [])
        .filter { selected == nil || $0.persistentID == selected }
        .map(song)
    case "albums":
      let albums = (MPMediaQuery.albums().collections ?? [])
        .filter { selected == nil || $0.representativeItem?.albumPersistentID == selected }
      if relation == "tracks" {
        return albums.flatMap { $0.items.map(song) }
      }
      values = albums.compactMap(album)
    case "artists":
      let artists = (MPMediaQuery.artists().collections ?? [])
        .filter { selected == nil || $0.representativeItem?.artistPersistentID == selected }
      if relation == "albums", let selected {
        let query = MPMediaQuery.albums()
        query.addFilterPredicate(MPMediaPropertyPredicate(value: NSNumber(value: selected), forProperty: MPMediaItemPropertyArtistPersistentID))
        return (query.collections ?? []).compactMap(album)
      }
      values = artists.compactMap { collection in
        guard let item = collection.representativeItem else { return nil }
        return artist(item)
      }
    case "playlists":
      let playlists = (MPMediaQuery.playlists().collections ?? [])
        .compactMap { $0 as? MPMediaPlaylist }
        .filter { selected == nil || $0.persistentID == selected }
      if relation == "tracks" { return playlists.flatMap { $0.items.map(song) } }
      values = playlists.map { resource($0.persistentID, "playlists", ["name": $0.name ?? ""]) }
    default:
      return []
    }
    let filtered = values.filter { resource in
      guard let term, !term.isEmpty else { return true }
      let attributes = resource["attributes"] as? Resource ?? [:]
      return ["name", "artistName", "albumName"].contains {
        (attributes[$0] as? String)?.localizedCaseInsensitiveContains(term) == true
      }
    }
    return Array(filtered.dropFirst(max(0, offset)).prefix(max(1, min(100, limit))))
  }

  private static func resource(_ id: MPMediaEntityPersistentID, _ kind: String, _ attributes: Resource, relationships: Resource = [:]) -> Resource {
    ["id": "local:" + identifier(id), "type": "library-" + kind, "attributes": attributes, "relationships": relationships]
  }

  private static func song(_ item: MPMediaItem) -> Resource {
    var attributes: Resource = [
      "name": item.title ?? "", "artistName": item.artist ?? "", "albumName": item.albumTitle ?? "",
      "durationInMillis": item.playbackDuration * 1000, "trackNumber": item.albumTrackNumber,
      "discNumber": item.discNumber, "genreNames": item.genre.map { [$0] } ?? []
    ]
    attributes["contentRating"] = item.isExplicitItem ? "explicit" : "clean"
    attributes["artwork"] = ["url": "media-art:" + identifier(item.persistentID)]
    if !item.playbackStoreID.isEmpty && item.playbackStoreID != "0" {
      attributes["playParams"] = ["catalogId": item.playbackStoreID]
    }
    var relationships: Resource = [:]
    if item.artistPersistentID != 0 { relationships["artists"] = ["data": [artist(item)]] }
    if item.albumPersistentID != 0 {
      relationships["albums"] = ["data": [resource(item.albumPersistentID, "albums", ["name": item.albumTitle ?? ""])]]
    }
    return resource(item.persistentID, "songs", attributes, relationships: relationships)
  }

  private static func album(_ collection: MPMediaItemCollection) -> Resource? {
    guard let item = collection.representativeItem else { return nil }
    return resource(item.albumPersistentID, "albums", [
      "name": item.albumTitle ?? "", "artistName": item.albumArtist ?? item.artist ?? "",
      "trackCount": collection.items.count, "genreNames": item.genre.map { [$0] } ?? [],
      "artwork": ["url": "media-art:" + identifier(item.persistentID)]
    ], relationships: ["artists": ["data": [artist(item)]]])
  }

  private static func artist(_ item: MPMediaItem) -> Resource {
    resource(item.artistPersistentID, "artists", ["name": item.artist ?? ""])
  }
}
