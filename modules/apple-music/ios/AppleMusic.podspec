Pod::Spec.new do |s|
  s.name           = 'AppleMusic'
  s.version        = '1.0.0'
  s.summary        = 'Apple Music playback and media commands for Listening Buddies'
  s.description    = s.summary
  s.license        = 'MIT'
  s.author         = 'Listening Buddies'
  s.homepage       = 'https://expo.dev'
  s.platform       = :ios, '16.4'
  s.swift_version  = '5.9'
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MusicKit', 'MediaPlayer'
  s.source_files = '**/*.{h,m,swift}'
end
