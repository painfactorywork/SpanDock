'use strict';

const margin = 12;
const minimum = { width: 480, height: 320 };

function savedSize(bounds) {
  return Number.isInteger(bounds?.width) && Number.isInteger(bounds?.height)
    && bounds.width > 0 && bounds.height > 0 && bounds.width <= 16384 && bounds.height <= 16384;
}

function fitWindow(workArea, remembered, defaults, restorePosition) {
  const size = savedSize(remembered) ? remembered : defaults;
  const availableWidth = Math.max(1, workArea.width - 2 * margin);
  const availableHeight = Math.max(1, workArea.height - 2 * margin);
  const minWidth = Math.min(minimum.width, availableWidth);
  const minHeight = Math.min(minimum.height, availableHeight);
  const limit = (value, low, high) => Math.min(high, Math.max(low, value));
  const width = limit(size.width, minWidth, availableWidth);
  const height = limit(size.height, minHeight, availableHeight);
  const left = workArea.x + margin;
  const top = workArea.y + margin;
  const x = restorePosition && Number.isInteger(remembered?.x)
    ? remembered.x : workArea.x + Math.round((workArea.width - width) / 2);
  const y = restorePosition && Number.isInteger(remembered?.y)
    ? remembered.y : workArea.y + Math.round((workArea.height - height) / 2);
  return {
    x: limit(x, left, left + availableWidth - width),
    y: limit(y, top, top + availableHeight - height),
    width, height, minWidth, minHeight,
  };
}

module.exports = { fitWindow, savedSize };
