// Counting what a page holds on to, so that a test can go round the game several times and check that
// nothing piles up: listeners on the long-lived targets (window, document, body, the canvas), running
// intervals, pending animation frames, workers and audio contexts.
//
//   await withPage(browser, url, options, body, { initScript: watchResources });
//   const before = await readResources(page);  … play …  assertNoGrowth(before, await readResources(page));

'use strict';

const assert = require('node:assert/strict');

/** Runs inside the page, before the game's code: wraps the browser functions that hand out resources. */
function watchResources() {
  const listeners = new Map(); // target → Map<"type|capture", Set<listener>>
  const watched = (target) =>
    target === window ||
    target === document ||
    target === document.body ||
    (target instanceof Element && target.id === 'game');
  const slot = (type, options) =>
    `${type}|${typeof options === 'boolean' ? options : !!(options && options.capture)}`;

  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    const once = typeof options === 'object' && options !== null && options.once;
    if (listener && !once && watched(this)) {
      if (!listeners.has(this)) listeners.set(this, new Map());
      const byType = listeners.get(this);
      const key = slot(type, options);
      if (!byType.has(key)) byType.set(key, new Set());
      byType.get(key).add(listener);
    }
    return add.call(this, type, listener, options);
  };
  EventTarget.prototype.removeEventListener = function (type, listener, options) {
    const byType = listeners.get(this);
    if (byType && byType.has(slot(type, options))) byType.get(slot(type, options)).delete(listener);
    return remove.call(this, type, listener, options);
  };

  const intervals = new Set();
  const setInterval = window.setInterval;
  const clearInterval = window.clearInterval;
  window.setInterval = function (...args) {
    const id = setInterval.apply(window, args);
    intervals.add(id);
    return id;
  };
  window.clearInterval = function (id) {
    intervals.delete(id);
    return clearInterval.call(window, id);
  };

  const frames = new Set();
  const request = window.requestAnimationFrame;
  const cancel = window.cancelAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    const id = request.call(window, (time) => {
      frames.delete(id);
      callback(time);
    });
    frames.add(id);
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    frames.delete(id);
    return cancel.call(window, id);
  };

  let workers = 0;
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args);
      workers += 1;
    }
    terminate() {
      workers -= 1;
      return super.terminate();
    }
  };

  let audioContexts = 0;
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const Native = window[name];
    if (!Native) continue;
    window[name] = class extends Native {
      constructor(...args) {
        super(...args);
        audioContexts += 1;
      }
    };
  }

  window.__resources = () => {
    const byType = {};
    let total = 0;
    for (const [, types] of listeners) {
      for (const [key, set] of types) {
        if (set.size === 0) continue;
        const type = key.split('|')[0];
        byType[type] = (byType[type] || 0) + set.size;
        total += set.size;
      }
    }
    return {
      listeners: total,
      listenerTypes: byType,
      intervals: intervals.size,
      // Sampled from outside a frame there is one pending request per running loop.
      animationFrames: frames.size,
      workers,
      audioContexts,
      canvases: document.querySelectorAll('canvas').length,
      elements: document.querySelectorAll('*').length,
    };
  };
}

/** What the page holds right now (see watchResources). */
function readResources(page) {
  return page.evaluate(() => window.__resources());
}

/**
 * Fails if the page holds more of anything than it did at `before`. Both readings must be taken on the
 * same screen. `elementSlack` allows for a few DOM nodes that come and go (a toast, a tooltip).
 */
function assertNoGrowth(before, after, what, elementSlack = 12) {
  for (const key of ['listeners', 'intervals', 'animationFrames', 'workers', 'audioContexts', 'canvases']) {
    assert.ok(
      after[key] <= before[key],
      `${what}: ${key} grew from ${before[key]} to ${after[key]}` +
        (key === 'listeners'
          ? ` (${JSON.stringify(before.listenerTypes)} → ${JSON.stringify(after.listenerTypes)})`
          : ''),
    );
  }
  assert.ok(
    after.elements <= before.elements + elementSlack,
    `${what}: the page grew from ${before.elements} to ${after.elements} elements`,
  );
}

module.exports = { watchResources, readResources, assertNoGrowth };
