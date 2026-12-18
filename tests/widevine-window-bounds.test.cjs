'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fitWindow } = require('../bridge/widevine-player/window-bounds.cjs');

const defaults = { width: 960, height: 700 };
const main = { x: 0, y: 24, width: 1440, height: 876 };
const secondary = { x: -1280, y: 0, width: 1280, height: 720 };

test('restores normal bounds on a connected display', () => {
  const saved = { x: -1180, y: 44, width: 840, height: 570 };
  assert.deepEqual(fitWindow(secondary, saved, defaults, true), {
    ...saved, minWidth: 480, minHeight: 320,
  });
});

test('recenters remembered dimensions when a display is disconnected', () => {
  const saved = { x: -1180, y: 44, width: 840, height: 570 };
  const bounds = fitWindow(main, saved, defaults, false);
  assert.equal(bounds.x, 300);
  assert.equal(bounds.y, 177);
  assert.equal(bounds.width, 840);
  assert.equal(bounds.height, 570);
});

test('fits larger windows entirely inside a smaller display work area', () => {
  const workArea = { x: 1500, y: 20, width: 750, height: 500 };
  const result = fitWindow(workArea, { x: 900, y: 0, width: 1000, height: 900 }, defaults, true);
  assert.deepEqual(result, {
    x: 1512, y: 32, width: 726, height: 476, minWidth: 480, minHeight: 320,
  });
});

test('migrates prior sizes and ignores invalid saved values', () => {
  assert.equal(fitWindow(main, { width: 777, height: 600 }, defaults, false).width, 777);
  assert.equal(fitWindow(main, { width: -1, height: 600 }, defaults, false).width, 960);
});
