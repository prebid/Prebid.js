import * as utils from 'src/utils.js';

// The real window.top is the page Vitest reuses for every spec file it runs there; state put on it would leak
// into the next file. Specs that need an iframe stub inIframe() or getWindowTop().
const { getWindowTop, getParentWindow, getFrameElement } = utils;

// Vite scans this before replacing the namespace with its writable test facade.
// Authored by Codex, an AI bot.
// eslint-disable-next-line no-import-assign
Object.assign(utils, {
  getWindowTop(win = window) {
    const top = getWindowTop(win);
    return top === getWindowTop(window) ? window.self : top;
  },
  // Keep frame walks inside the spec even when it stubs getWindowTop().
  getParentWindow: (win) => win === window.self ? win : getParentWindow(win),
  getFrameElement: (win) => win === window.self ? null : getFrameElement(win),
});
