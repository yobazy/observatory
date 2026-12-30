Pod::Spec.new do |s|
  s.name           = 'ObservatoryPhone'
  s.version        = '0.1.0'
  s.summary        = 'What iOS says and gives: light or dark, time to finish, a screen that stays on.'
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
