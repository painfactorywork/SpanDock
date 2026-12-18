'use strict';

const video = (title, homes, domains, extraHosts = []) => ({
  title, homes, domains, extraHosts, width: 1000, height: 680,
});
const services = new Map([
  ['apple-music', video('Apple Music',['/','/jp'],['music.apple.com'],['appleid.apple.com','account.apple.com','idmsa.apple.com'])],
  ['amazon-music', video('Amazon Music',['/'],['music.amazon.co.jp'],['www.amazon.co.jp','www.amazon.com','music.amazon.com'])],
  ["youtube-music", video("YouTube Music", ["/"], ["music.youtube.com"], ["accounts.google.com","accounts.google.co.jp","accounts.youtube.com","consent.youtube.com","www.youtube.com","consent.google.com"])],
  ['netflix', video('Netflix', ['/', '/jp/'], ['netflix.com'])],
  ['prime-video', video('Prime Video', ['/'], ['primevideo.com'], ['www.amazon.co.jp', 'www.amazon.com'])],
  ['disney-plus', video('Disney+', ['/', '/ja-jp'], ['disneyplus.com'], ['my.disney.com', 'mydisney.disney.com'])],
  ['hulu', video('Hulu', ['/'], ['hulu.jp'])],
  ['u-next', video('U-NEXT', ['/'], ['unext.jp'])],
  ['apple-tv', video('Apple TV', ['/', '/jp'], ['tv.apple.com'], ['appleid.apple.com', 'account.apple.com', 'idmsa.apple.com'])],
  ['spotify', {
    title: 'Spotify', homes: ['/'], domains: ['spotify.com'], extraHosts: [],
    width: 960, height: 700,
  }],
]);

function allowedAddress(address, service) {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const host = url.hostname;
    return service.extraHosts.includes(host) ||
      service.domains.some(domain => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function isHome(address, service) {
  const url = new URL(address);
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  return !url.search && !url.hash &&
    service.homes.some(home => (home.replace(/\/$/, '') || '/') === pathname);
}

function playerAddress(name, address) {
  const url = new URL(address);
  if (process.platform === 'darwin' && name === 'apple-tv' && url.hostname === 'tv.apple.com' && url.pathname === '/') {
    url.pathname = '/jp';
  }
  if (name === 'u-next' && (url.hostname === 'www.unext.jp' || url.hostname === 'unext.jp')
      && url.pathname === '/') {
    url.hostname = 'video.unext.jp';
  }
  return url.href;
}

module.exports = { services, allowedAddress, isHome, playerAddress };
