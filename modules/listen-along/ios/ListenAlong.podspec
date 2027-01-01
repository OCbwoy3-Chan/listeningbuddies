Pod::Spec.new do |s|
  s.name           = 'ListenAlong'
  s.version        = '1.0.0'
  s.summary        = 'Listening Buddies Live Activities and live status subscription'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'Listening Buddies'
  s.homepage       = 'https://expo.dev'
  s.platform       = :ios, '16.4'
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'ActivityKit', 'UIKit', 'UserNotifications', 'MediaPlayer', 'MusicKit', 'AVFoundation', 'ImageIO', 'UniformTypeIdentifiers', 'Security'
  s.libraries = 'sqlite3'
  s.source_files = '**/*.{h,m,swift}'
end
