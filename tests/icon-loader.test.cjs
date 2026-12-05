const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../src/icon-loader.js');
const png = 'data:image/png;base64,aGVsbG8=';
const tick = () => new Promise(resolve => setImmediate(resolve));

test('fully transparent artwork is rejected even when RGB is populated', () => {
  assert.equal(hasVisibleIconPixels(new Uint8ClampedArray([255, 20, 10, 0])), false);
  assert.equal(hasVisibleIconPixels(new Uint8ClampedArray([0, 0, 0, 1])), true);
});

function fakeDocument({ pixels = [1, 2, 3, 255], broken = false } = {}) {
  return { createElement(tag) {
    if (tag === 'canvas') return { getContext: () => ({
      drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(pixels) })
    }) };
    return { naturalWidth: 32, naturalHeight: 32,
      set src(value) { queueMicrotask(() => broken ? this.onerror?.() : this.onload?.()); }
    };
  } };
}
test('broken and transparent PNGs do not replace a launcher placeholder', async () => {
  assert.equal(await decodeLauncherImage(png, fakeDocument({ broken: true })), null);
  assert.equal(await decodeLauncherImage(png, fakeDocument({ pixels: [20, 30, 40, 0] })), null);
});
test('decoded visible artwork is ready before it is returned for display', async () => {
  const image = await decodeLauncherImage(png, fakeDocument());
  assert.equal(image.className, 'launcher-image');
  assert.equal(image.naturalWidth, 32);
});
test('re-renders share one pending request and reuse successful images', async () => {
  let calls = 0, release;
  const load = createIconLoader(() => { calls++; return new Promise(r => release = r); });
  const a = load('Claude'), b = load('Claude');
  assert.equal(a, b); await tick(); assert.equal(calls, 1);
  release(png); assert.equal(await a, png); assert.equal(await load('Claude'), png); assert.equal(calls, 1);
});
test('a large launcher never exceeds two concurrent requests', async () => {
  let active = 0, peak = 0;
  const load = createIconLoader(async () => { active++; peak = Math.max(peak,active); await tick(); active--; return png; });
  await Promise.all(Array.from({length:100}, (_,i) => load('app'+i)));
  assert.equal(peak,2); assert.equal(active,0);
});
test('a Shell failure expires, allowing a subsequent successful retry', async () => {
  let clock=0, calls=0;
  const load=createIconLoader(async()=>{if(++calls===1)throw Error('busy');return png;},{now:()=>clock});
  assert.equal(await load('Store'),null); assert.equal(await load('Store'),null); assert.equal(calls,1);
  clock=15001; assert.equal(await load('Store'),png); assert.equal(calls,2);
});
test('pending requests cannot grow beyond the queue budget', async () => {
  let release;
  const load=createIconLoader(()=>new Promise(r=>release=r),{concurrency:1,maxEntries:2});
  const a=load('a'),b=load('b'); assert.equal(await load('c'),null); await tick();
  release(png);await a;await tick();release(png);await b;
});
test('invalid responses and blank targets are not treated as images', async () => {
  const load=createIconLoader(async()=>({}));
  assert.equal(await load(''),null);assert.equal(await load('app'),null);
});
test('successful cache entries expire instead of permanently hiding app updates', async () => {
  let now=0,calls=0;const load=createIconLoader(async()=>{calls++;return png;},{now:()=>now});
  await load('app');now=300001;await load('app');assert.equal(calls,2);
});
