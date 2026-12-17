Pod::Spec.new do |s|
  s.name           = 'ObservatoryMedia'
  s.version        = '0.1.0'
  s.summary        = 'Photos and videos dropped on a thread, and HEIC made JPEG.'
  s.author         = 'Observatory'
  s.homepage       = 'https://github.com/yobazy/observatory'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
