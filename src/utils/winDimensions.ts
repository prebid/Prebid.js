import { canAccessWindowTop, getWindowSelf, getWindowTop } from '../utils.js';
import { CachedApiWrapper } from './cachedApiWrapper.ts';
import { endLayoutEpoch, onLayoutEpochEnd, startLayoutEpoch } from './layoutEpoch.js';

export type WinDimensions = {
  innerHeight: number;
  innerWidth: number;
  scrollX: number;
  scrollY: number;
  screen: {
    width: number;
    height: number;
  };
  visualViewport: {
    width: number | undefined;
    height: number | undefined;
  };
  document: {
    documentElement: {
      offsetWidth: number;
      offsetHeight: number;
      scrollWidth: number;
      scrollHeight: number;
      clientWidth: number;
      clientHeight: number;
      scrollTop: number;
      scrollLeft: number;
    };
    body: {
      offsetWidth: number;
      offsetHeight: number;
      scrollWidth: number;
      scrollHeight: number;
      clientWidth: number;
      clientHeight: number;
      scrollTop: number;
      scrollLeft: number;
    };
  };
};

const windowCaches = new WeakMap<Window, CachedApiWrapper<Window, WinDimensions>>();
const activeCaches = new Set<CachedApiWrapper<Window, WinDimensions>>();

function createDimensions(getWindow: () => Window) {
  const dimensions = new CachedApiWrapper<Window, WinDimensions>(
    () => {
      // called for every value read into the cache, including through an object obtained from
      // getWinDimensions() in an earlier epoch, so that each value is discarded when the epoch it was read in ends
      startLayoutEpoch();
      activeCaches.add(dimensions);
      return getWindow();
    },
    {
      innerHeight: true,
      innerWidth: true,
      scrollX: true,
      scrollY: true,
      screen: {
        width: true,
        height: true,
      },
      visualViewport: {
        width: true,
        height: true
      },
      document: {
        documentElement: {
          offsetWidth: true,
          offsetHeight: true,
          scrollWidth: true,
          scrollHeight: true,
          clientWidth: true,
          clientHeight: true,
          scrollTop: true,
          scrollLeft: true
        },
        body: {
          scrollTop: true,
          scrollLeft: true,
          offsetWidth: true,
          offsetHeight: true,
          scrollWidth: true,
          scrollHeight: true,
          clientWidth: true,
          clientHeight: true
        }
      }
    }
  );
  return dimensions;
}

const winDimensions = createDimensions(() => canAccessWindowTop() ? getWindowTop() : getWindowSelf());

export const internal = {
  winDimensions,
};

onLayoutEpochEnd(() => {
  internal.winDimensions.reset();
  activeCaches.forEach(cache => {
    if (cache !== internal.winDimensions) cache.reset();
  });
  activeCaches.clear();
});

/**
 * Dimensions and scroll offsets of the top window (or of this window, if the top one is not accessible).
 * Pass a window to read that specific frame instead.
 * Values are cached for the current layout epoch, together with element rects from the
 * `boundingClientRect` library, so the two can be combined; see `layoutEpoch.js`.
 */
export function getWinDimensions(win?: Window | null): WinDimensions {
  if (win == null) return internal.winDimensions.obj;
  if (!windowCaches.has(win)) {
    windowCaches.set(win, createDimensions(() => win));
  }
  return windowCaches.get(win).obj;
}

export function resetWinDimensions() {
  endLayoutEpoch();
}

export function getScreenOrientation(win?: Window | null): 'portrait' | 'landscape' | undefined {
  const fallbackWin = win ?? (canAccessWindowTop() ? getWindowTop() : getWindowSelf());
  const screenData = fallbackWin?.screen ?? getWindowSelf()?.screen ?? window?.screen;
  const width = Number(screenData?.width);
  const height = Number(screenData?.height);

  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return;
  }

  return height >= width ? 'portrait' : 'landscape';
}
