import { createInvisibleIframe, insertElement, isFn, logWarn, runBackgroundTask, waitForElementToLoad } from '../utils.js';

/*
 * Implementation of the pixel helpers. These do not run any activity check: use the qualified versions in
 * src/pixels.ts instead, unless the referrer policy depends on more than one component.
 */

interface PixelOptions {
  /** Called once the image loads or fails, or after `timeout`. */
  done?: () => void;
  /** Maximum time in milliseconds to wait before calling `done`. */
  timeout?: number;
  /** If omitted, the page's applies. */
  referrerPolicy?: ReferrerPolicy;
}

interface PolitePixelOptions {
  credentials?: RequestCredentials;
  immediate?: boolean;
  /** If omitted, the page's applies. */
  referrerPolicy?: ReferrerPolicy;
}

export function sendPixel(url: string, { done, timeout, referrerPolicy }: PixelOptions = {}) {
  const img = new Image();
  if (referrerPolicy) {
    img.referrerPolicy = referrerPolicy;
  }
  if (done && isFn(done)) {
    waitForElementToLoad(img, timeout).then(done);
  }
  img.src = url;
}

export function sendPolitePixel(url: string, { credentials = 'include', immediate = false, referrerPolicy }: PolitePixelOptions = {}) {
  const sendImage = () => {
    // images cannot omit cookies
    if (credentials !== 'omit') sendPixel(url, { referrerPolicy });
  };
  const send = () => {
    // eslint-disable-next-line no-restricted-properties
    if (window.fetch && window.Request) {
      try {
        const request = new Request(url, {
          method: 'GET',
          mode: 'no-cors',
          credentials,
          keepalive: true,
          ...(referrerPolicy ? { referrerPolicy } : {})
        });
        // eslint-disable-next-line no-restricted-properties
        window.fetch(request).catch(sendImage);
        return;
      } catch (e) {}
    }
    sendImage();
  };

  if (immediate) {
    send();
  } else {
    runBackgroundTask(send);
  }
}

export function writeHtmlIntoIframe(html: string, referrerPolicy?: ReferrerPolicy) {
  if (!html) {
    return;
  }
  const iframe = createInvisibleIframe();
  if (!('sandbox' in iframe) || !('srcdoc' in iframe)) {
    return;
  }
  // Tracker scripts need their own opaque origin, even when the creative was rendered elsewhere.
  iframe.setAttribute('sandbox', 'allow-scripts');
  if (referrerPolicy) {
    iframe.referrerPolicy = referrerPolicy;
    // The frame's policy alone does not cover requests made by the markup.
    html = `<meta name="referrer" content="${referrerPolicy}">` + html;
  }
  try {
    iframe.srcdoc = html;
  } catch {
    // A Trusted Types policy can reject srcdoc. Skip the tracker without interrupting billing or events.
    logWarn('Could not set tracker iframe srcdoc');
    return;
  }
  insertElement(iframe, document, 'body');
}
