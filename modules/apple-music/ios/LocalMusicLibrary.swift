import Foundation
import MusicKit

// Library requests read the authorized copy on the device, including synced items.
enum LocalMusicLibrary {
  typealias Resource = [String: Any]

  static func query(kind: String, id: String?, relation: String?, term: String?, offset: Int, limit: Int) async throws -> [Resource] {
    let count = max(1, min(100, limit))
    let start = max(0, offset)
    switch kind {
    case "songs":
      var request = MusicLibraryRequest<Song>()
      request.limit = count
      request.offset = start
      if let id { request.filter(matching: \.id, equalTo: MusicItemID(id)) }
      if let term, !term.isEmpty { request.filter(text: term) }
      request.sort(by: \.title, ascending: true)
      let response = try await request.response()
      if id != nil, let song = response.items.first {
        let detail = (try? await song.with([.albums, .artists], preferredSource: .library)) ?? song
        return [songResource(detail)]
      }
      return response.items.map(songResource)
    case "albums":
      var request = MusicLibraryRequest<Album>()
      request.limit = count
      request.offset = relation == nil ? start : 0
      if let id { request.filter(matching: \.id, equalTo: MusicItemID(id)) }
      if let term, !term.isEmpty { request.filter(text: term) }
      request.sort(by: \.title, ascending: true)
      let response = try await request.response()
      if relation == "tracks", let album = response.items.first {
        let detail = try await album.with([.tracks], preferredSource: .library)
        return try await complete(detail.tracks).compactMap(trackResource)
      }
      return response.items.map(albumResource)
    case "artists":
      var request = MusicLibraryRequest<Artist>()
      request.limit = count
      request.offset = relation == nil ? start : 0
      if let id { request.filter(matching: \.id, equalTo: MusicItemID(id)) }
      if let term, !term.isEmpty { request.filter(text: term) }
      request.sort(by: \.name, ascending: true)
      let response = try await request.response()
      if relation == "albums", let artist = response.items.first {
        let detail = try await artist.with([.albums], preferredSource: .library)
        return try await complete(detail.albums).map(albumResource)
      }
      return response.items.map(artistResource)
    case "playlists":
      var request = MusicLibraryRequest<Playlist>()
      request.limit = count
      request.offset = relation == nil ? start : 0
      if let id { request.filter(matching: \.id, equalTo: MusicItemID(id)) }
      if let term, !term.isEmpty { request.filter(text: term) }
      request.sort(by: \.name, ascending: true)
      let response = try await request.response()
      if relation == "tracks", let playlist = response.items.first {
        let detail = try await playlist.with([.tracks], preferredSource: .library)
        return try await complete(detail.tracks).compactMap(trackResource)
      }
      return response.items.map(playlistResource)
    default:
      return []
    }
  }

  private static func complete<T: MusicItem & Decodable>(_ items: MusicItemCollection<T>?) async throws -> [T] {
    guard var batch = items else { return [] }
    var result = Array(batch)
    while batch.hasNextBatch, let next = try await batch.nextBatch(limit: 100), !next.isEmpty {
      result.append(contentsOf: next)
      batch = next
    }
    return result
  }

  private static func resource(id: MusicItemID, kind: String, attributes: Resource, artwork: Artwork? = nil, relationships: Resource = [:]) -> Resource {
    var values = attributes
    if let url = artwork?.url(width: 600, height: 600)?.absoluteString {
      values["artwork"] = ["url": url]
    }
    return ["id": "local:" + id.rawValue, "type": "library-" + kind, "attributes": values, "relationships": relationships]
  }

  private static func songResource(_ song: Song) -> Resource {
    var attributes: Resource = ["name": song.title, "artistName": song.artistName, "genreNames": song.genreNames]
    attributes["albumName"] = song.albumTitle
    attributes["durationInMillis"] = song.duration.map { $0 * 1000 }
    attributes["trackNumber"] = song.trackNumber
    attributes["discNumber"] = song.discNumber
    attributes["isrc"] = song.isrc
    if let rating = song.contentRating { attributes["contentRating"] = rating == .explicit ? "explicit" : "clean" }
    attributes["releaseDate"] = song.releaseDate.map { ISO8601DateFormatter().string(from: $0) }
    var relationships: Resource = [:]
    if let albums = song.albums { relationships["albums"] = ["data": albums.map(albumResource)] }
    if let artists = song.artists { relationships["artists"] = ["data": artists.map(artistResource)] }
    return resource(id: song.id, kind: "songs", attributes: attributes, artwork: song.artwork, relationships: relationships)
  }

  private static func trackResource(_ track: Track) -> Resource? {
    guard case .song(let song) = track else { return nil }
    return songResource(song)
  }

  private static func albumResource(_ album: Album) -> Resource {
    var attributes: Resource = ["name": album.title, "artistName": album.artistName, "trackCount": album.trackCount, "genreNames": album.genreNames]
    attributes["releaseDate"] = album.releaseDate.map { ISO8601DateFormatter().string(from: $0) }
    return resource(id: album.id, kind: "albums", attributes: attributes, artwork: album.artwork)
  }

  private static func artistResource(_ artist: Artist) -> Resource {
    resource(id: artist.id, kind: "artists", attributes: ["name": artist.name], artwork: artist.artwork)
  }

  private static func playlistResource(_ playlist: Playlist) -> Resource {
    resource(id: playlist.id, kind: "playlists", attributes: ["name": playlist.name], artwork: playlist.artwork)
  }
}
