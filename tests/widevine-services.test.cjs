'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { services, allowedAddress, isHome } = require('../bridge/widevine-player/services.cjs');

const entries = {
  netflix: 'https://www.netflix.com/jp/',
  'prime-video': 'https://www.primevideo.com/',
  'disney-plus': 'https://www.disneyplus.com/ja-jp/',
  hulu: 'https://www.hulu.jp/',
  'u-next': 'https://www.unext.jp/',
  'apple-tv': 'https://tv.apple.com/',
  spotify: 'https://open.spotify.com/',
};

test('allows each dock provider home and keeps a playing panel when reopened', () => {
  for (const [name, url] of Object.entries(entries)) {
    const service = services.get(name);
    assert(allowedAddress(url, service), name);
    assert(isHome(url, service), name);
    assert(!isHome(url + (url.endsWith('/') ? '' : '/') + 'watch/123', service), name);
  }
});

test('allows official sign-in and playback hosts without allowing unrelated navigation', () => {
  assert(allowedAddress('https://www.amazon.co.jp/ap/signin', services.get('prime-video')));
  assert(allowedAddress('https://video.unext.jp/login', services.get('u-next')));
  assert(allowedAddress('https://idmsa.apple.com/appleauth/auth/signin', services.get('apple-tv')));
  for (const address of ['http://www.hulu.jp/', 'https://hulu.jp.example.com/', 'https://example.com@hulu.jp/', 'https://www.hulu.jp:444/', 'https://www.netflix.com/']) {
    assert(!allowedAddress(address, services.get('hulu')), address);
  }
});
