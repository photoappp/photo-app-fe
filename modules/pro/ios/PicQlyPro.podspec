Pod::Spec.new do |s|
  s.name = 'PicQlyPro'
  s.version = '1.0.0'
  s.summary = 'PicQly Pro non-consumable purchase'
  s.license = { :type => 'Proprietary' }
  s.author = 'Sunny Innovation Lab'
  s.homepage = 'https://sunnyinnolab.com/'
  s.platforms = { :ios => '15.1' }
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'StoreKit'
  s.swift_version = '5.9'
  s.source_files = '**/*.swift'
end
