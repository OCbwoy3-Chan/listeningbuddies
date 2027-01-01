import Foundation
import MusicKit
import MediaPlayer
import CryptoKit

@MainActor final class FollowResolver {
  private let config: [String: Any]
  init(_ config: [String: Any]) { self.config = config }
  func matches(_ other: FollowResolver) -> Bool { NSDictionary(dictionary: config).isEqual(to: other.config) }
  private func normalize(_ value: Any?) -> String {
    (value as? String ?? "").precomposedStringWithCompatibilityMapping.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
  }
  private func codes(_ value: Any?) -> Set<String> {
    let strings = (value as? [String]) ?? (value as? String).map { [$0] } ?? []
    return Set(strings.map { $0.uppercased().replacingOccurrences(of: "[-\\s]", with: "", options: .regularExpression) }
      .filter { $0.range(of: "^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$", options: .regularExpression) != nil })
  }
  private func recording(_ value: Any?) -> String? {
    let id = normalize(value).replacingOccurrences(of: "^mbid:", with: "", options: .regularExpression)
    return UUID(uuidString: id)?.uuidString.lowercased()
  }
  private func versions(_ value: String) -> [String] {
    let pattern = #"\b(live|remix|acoustic|instrumental|remaster(?:ed)?|radio edit|demo|karaoke|clean|explicit|sped up|slowed)\b"#
    let regex = try! NSRegularExpression(pattern: pattern)
    return regex.matches(in: value, range: NSRange(value.startIndex..., in: value)).compactMap { match in
      Range(match.range, in: value).map { String(value[$0]) }
    }.sorted()
  }
  private func confidence(_ item: [String: Any], _ track: [String: Any]) -> Int? {
    let aDuration = item["duration"] as? Double
    let bDuration = track["duration"] as? Double
    if let aDuration, let bDuration, aDuration > 0, bDuration > 0, abs(aDuration - bDuration) > 3 { return nil }
    let a = recording(item["recordingMbId"])
    let b = recording(track["recordingMbId"] ?? track["musicBrainzId"])
    if let a, let b, a != b { return nil }
    let title = normalize(item["trackName"]), album = normalize(item["releaseName"])
    let trackTitle = normalize(track["title"]), trackAlbum = normalize(track["album"])
    if !album.isEmpty && !trackAlbum.isEmpty {
      guard versions(title + " " + album) == versions(trackTitle + " " + trackAlbum) else { return nil }
    } else {
      guard versions(title) == versions(trackTitle) else { return nil }
    }
    let x = codes(item["isrc"]), y = codes(track["isrc"])
    if !x.isEmpty && !y.isEmpty { return x.isDisjoint(with: y) ? nil : 100 }
    if let a, a == b { return 100 }
    let artist = (item["artists"] as? [[String: Any]] ?? []).compactMap { $0["artistName"] as? String }.joined(separator: ", ")
    let credits = (track["artists"] as? [[String: Any]] ?? []).compactMap { $0["name"] as? String }.joined(separator: ", ")
    guard !title.isEmpty, title == trackTitle, !artist.isEmpty,
          normalize(artist) == normalize(track["artist"]) || normalize(artist) == normalize(credits),
          album.isEmpty || album == trackAlbum else { return nil }
    if let aDuration, aDuration > 0 {
      guard let bDuration, bDuration > 0, abs(aDuration - bDuration) <= 2 else { return nil }
    }
    return !album.isEmpty && (aDuration ?? 0) > 0 ? 70 : 60
  }
  private func url(_ server: [String: Any], _ endpoint: String, _ parameters: [String: String]) -> URL? {
    guard let base = server["server"] as? String, var url = URLComponents(string: base + "/rest/" + endpoint + ".view") else { return nil }
    var query = ["u": server["username"] as? String ?? "", "t": server["token"] as? String ?? "", "s": server["salt"] as? String ?? "", "v": "1.16.1", "c": "Listening Buddies", "f": "json"]
    query.merge(parameters) { first, _ in first }
    url.queryItems = query.sorted { $0.key < $1.key }.map { .init(name: $0.key, value: $0.value) }
    return url.url
  }
  private func download(_ server: [String: Any], _ id: String) -> URL? {
    guard let directory = server["directory"] as? String, directory.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
          let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
    let hash = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
    let base = root.appendingPathComponent("offline-music-v1").appendingPathComponent(directory).appendingPathComponent(hash)
    guard let data = try? Data(contentsOf: base.appendingPathExtension("json")), let record = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let song = record["song"] as? [String: Any], song["id"] as? String == id, song["title"] is String,
          let ext = record["extension"] as? String, ext.range(of: "^[a-z0-9]{1,8}$", options: .regularExpression) != nil,
          let expected = record["size"] as? Int, expected > 0 else { return nil }
    let audio = base.appendingPathExtension("audio." + ext)
    guard (try? audio.resourceValues(forKeys: [.fileSizeKey]).fileSize) == expected, FileManager.default.isReadableFile(atPath: audio.path) else { return nil }
    return audio
  }

  private func serverCandidates(_ server: [String: Any], item: [String: Any], title: String, priority: Int) async -> [EngineCandidate] {
    let source = server["id"] as? String ?? ""
    let prefix = "lb:" + source + ":"
    func scoped(_ value: String) -> String { source.isEmpty || value.hasPrefix(prefix) ? value : prefix + value }
    func original(_ value: String) -> String { value.hasPrefix(prefix) ? String(value.dropFirst(prefix.count)) : value }
    var tracks = (config["downloads"] as? [[String: Any]] ?? []).filter {
      guard let id = $0["id"] as? String else { return false }
      return source.isEmpty ? !id.hasPrefix("lb:") : id.hasPrefix(prefix)
    }
    if let endpoint = url(server, "search3", ["query": title, "songCount": "50", "albumCount": "0", "artistCount": "0"]) {
      do {
        let (data, _) = try await URLSession.shared.data(for: URLRequest(url: endpoint, timeoutInterval: 8))
        if let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
           let subsonic = body["subsonic-response"] as? [String: Any], let search = subsonic["searchResult3"] as? [String: Any] {
          tracks += search["song"] as? [[String: Any]] ?? []
        }
      } catch { }
    }
    guard !Task.isCancelled else { return [] }
    var candidates = [EngineCandidate]()
    var seen = Set<String>()
    for var track in tracks {
      guard let score = confidence(item, track), let identifier = track["id"] as? String else { continue }
      let id = original(identifier)
      guard seen.insert(id).inserted else { continue }
      track["id"] = scoped(id)
      for key in ["coverArt", "albumId", "artistId"] {
        if let value = track[key] as? String { track[key] = scoped(value) }
      }
      if let file = download(server,id) {
        candidates.append(EngineCandidate(source: source, priority: priority, media: .file(file), track: track,
                                          confidence: score, duration: track["duration"] as? Double))
      }
      var params = ["id": id]
      if ["mp3","m4a","aac","alac","flac","wav","aiff","aif","caf","mp4"].contains((track["suffix"] as? String ?? "").lowercased()) { params["format"] = "raw" }
      if let stream = url(server,"stream",params) {
        candidates.append(EngineCandidate(source: source, priority: priority + 1, media: .stream(stream), track: track,
                                          confidence: score, duration: track["duration"] as? Double))
      }
    }
    // Distinct exact tag matches without identifier evidence are ambiguous.
    let identifiers = Set(candidates.compactMap { $0.track["id"] as? String })
    if candidates.contains(where: { $0.confidence == 100 }) { return candidates.filter { $0.confidence == 100 } }
    return identifiers.count > 1 ? [] : candidates
  }

  private func appleCandidates(item: [String: Any], title: String, priority: Int) async -> [EngineCandidate] {
    guard MusicAuthorization.currentStatus == .authorized else { return [] }
    var candidates = [EngineCandidate]()
    var seen = Set<String>()
    func append(_ media: EngineMedia, _ track: [String: Any], key: String) {
      guard let score = confidence(item, track), seen.insert(key).inserted else { return }
      candidates.append(EngineCandidate(source: "apple", priority: priority + 1, media: media, track: track,
                                        confidence: score, duration: track["duration"] as? Double))
    }
    func appendSong(_ song: Song, library: Bool) {
      var track: [String: Any] = ["id": "lb:apple:" + (library ? "local:" : "") + song.id.rawValue,
                                 "title": song.title, "artist": song.artistName]
      track["album"] = song.albumTitle
      track["duration"] = song.duration
      track["isrc"] = song.isrc
      track["coverArt"] = song.artwork?.url(width: 600, height: 600)?.absoluteString
      track[library ? "libraryId" : "catalogId"] = song.id.rawValue
      append(.music(song), track, key: song.id.rawValue)
    }
    if config["appleLibrary"] as? Bool == true {
      var request = MusicLibraryRequest<Song>()
      request.filter(text: title)
      request.limit = 25
      if let result = try? await request.response() {
        for song in result.items { appendSong(song, library: true) }
      }
    }
    guard !Task.isCancelled else { return [] }
    if config["appleLibrary"] as? Bool == true, MPMediaLibrary.authorizationStatus() == .authorized {
      let query = MPMediaQuery.songs()
      query.addFilterPredicate(MPMediaPropertyPredicate(value: title, forProperty: MPMediaItemPropertyTitle))
      for song in query.items ?? [] {
        let id = "media:" + String(song.persistentID)
        var track: [String: Any] = ["id": "lb:apple:local:" + id, "title": song.title ?? "", "artist": song.artist ?? "", "album": song.albumTitle ?? "", "duration": song.playbackDuration, "libraryId": id]
        if !song.playbackStoreID.isEmpty && song.playbackStoreID != "0" { track["catalogId"] = song.playbackStoreID }
        append(.device(song), track, key: id)
      }
    }
    guard !Task.isCancelled else { return [] }
    let artist = (item["artists"] as? [[String: Any]] ?? []).compactMap { $0["artistName"] as? String }.joined(separator: " ")
    let term = [title, artist].filter { !$0.isEmpty }.joined(separator: " ")
    if config["appleCatalog"] as? Bool == true {
      var request = MusicCatalogSearchRequest(term: term, types: [Song.self])
      request.limit = 25
      if let result = try? await request.response() {
        for song in result.songs { appendSong(song, library: false) }
      }
      if candidates.isEmpty && term != title && !Task.isCancelled {
        request = MusicCatalogSearchRequest(term: title, types: [Song.self])
        request.limit = 25
        if let result = try? await request.response() {
          for song in result.songs { appendSong(song, library: false) }
        }
      }
    } else if MPMediaLibrary.authorizationStatus() == .authorized {
      var url = URLComponents(string: "https://itunes.apple.com/search")!
      url.queryItems = [.init(name: "term", value: term), .init(name: "entity", value: "song"), .init(name: "media", value: "music"), .init(name: "limit", value: "25"), .init(name: "country", value: Locale.current.regionCode ?? "US")]
      if let endpoint = url.url, let (data, _) = try? await URLSession.shared.data(for: URLRequest(url: endpoint, timeoutInterval: 8)),
         let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
        for result in body["results"] as? [[String: Any]] ?? [] {
          guard let id = (result["trackId"] as? NSNumber)?.stringValue, let name = result["trackName"] as? String,
                result["kind"] as? String == "song" else { continue }
          let track: [String: Any] = ["id": "lb:apple:store:" + id, "catalogId": id, "title": name,
            "artist": result["artistName"] as? String ?? "", "album": result["collectionName"] as? String ?? "",
            "duration": (result["trackTimeMillis"] as? Double ?? 0) / 1000]
          append(.store(id), track, key: "store:" + id)
        }
      }
    }
    guard !Task.isCancelled else { return [] }
    // Prefer identifier-backed matches to a tag-only result when available.
    if candidates.contains(where: { $0.confidence == 100 }) { return candidates.filter { $0.confidence == 100 } }
    return candidates
  }

  func candidates(for play: EnginePlay) async throws -> [EngineCandidate] {
    guard let item = play.metadata["item"] as? [String: Any], let title = item["trackName"] as? String else { return [] }
    let order = config["priority"] as? [String] ?? []
    let servers = config["servers"] as? [[String: Any]] ?? []
    // I/O across servers is independent. A slow source must not serially delay
    // all subsequent sources beyond the engine's resolution deadline.
    let result = await withTaskGroup(of: (Int, [EngineCandidate]).self) { group in
      for (index, server) in servers.enumerated() {
        let source = server["id"] as? String ?? ""
        guard let rank = order.firstIndex(of: source) else { continue }
        group.addTask { @MainActor in
          (index, await self.serverCandidates(server, item: item, title: title, priority: rank * 2))
        }
      }
      if let rank = order.firstIndex(of: "apple") {
        group.addTask { @MainActor in
          (servers.count, await self.appleCandidates(item: item, title: title, priority: rank * 2))
        }
      }
      var batches = [(Int, [EngineCandidate])]()
      for await batch in group { batches.append(batch) }
      return batches.sorted { $0.0 < $1.0 }.flatMap { $0.1 }
    }
    try Task.checkCancellation()
    var eligible = result
    if result.contains(where: { $0.confidence == 60 }) {
      let stronger = result.filter { $0.confidence > 60 }
      if !stronger.isEmpty {
        eligible = stronger
      } else if let first = result.first {
        // Incomplete tags must identify the same edition across all enabled sources.
        let recordingIDs = Set(result.compactMap { recording($0.track["recordingMbId"] ?? $0.track["musicBrainzId"]) })
        let isrcs = result.map { codes($0.track["isrc"]) }.filter { !$0.isEmpty }
        guard recordingIDs.count <= 1,
              isrcs.first.map({ first in !isrcs.reduce(first, { $0.intersection($1) }).isEmpty }) ?? true,
              result.allSatisfy({ candidate in
                normalize(candidate.track["album"]) == normalize(first.track["album"]) &&
                  abs((candidate.duration ?? 0) - (first.duration ?? 0)) <= 2
              }) else { return [] }
      }
    }
    return eligible.enumerated().sorted { lhs, rhs in
      if lhs.element.priority != rhs.element.priority { return lhs.element.priority < rhs.element.priority }
      return lhs.offset < rhs.offset
    }.map(\.element)
  }
}
