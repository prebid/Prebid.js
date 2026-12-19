let autoplayEnabled = null;
let detection = 0;

/**
 * Note: this function returns true if detection is not done yet. This is by design: if autoplay is not allowed,
 * the call to video.play() will fail immediately, otherwise it may not terminate.
 * @returns true if autoplay is not forbidden
 */
export const isAutoplayEnabled = () => autoplayEnabled !== false;

// generated with:
// ask ChatGPT for a 160x90 black PNG image (1/8th the size of 720p)
//
// encode with:
// ffmpeg -i black_image_160x90.png -r 1 -c:v libx264 -bsf:v 'filter_units=remove_types=6' -pix_fmt yuv420p autoplay.mp4
// this creates a 1 second long, 1 fps YUV 4:2:0 video encoded with H.264 without encoder details.
//
// followed by:
// echo "data:video/mp4;base64,$(base64 -i autoplay.mp4)"

const autoplayVideoUrl =
  'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAADxtZGF0AAAAMGWIhAAV//73ye/Apuvb3rW/k89I/Cy3PsIqP39atohOSV14BYa1heKCYgALQC5K4QAAAwZtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACMHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAoAAAAFoAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAahtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAFTbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABE3N0YmwAAACvc3RzZAAAAAAAAAABAAAAn2F2YzEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAoABaAEgAAABIAAAAAAAAAAEVTGF2YzYwLjMxLjEwMiBsaWJ4MjY0AAAAAAAAAAAAAAAY//8AAAA1YXZjQwFkAAr/4QAYZ2QACqzZQo35IQAAAwABAAADAAIPEiWWAQAGaOvjyyLA/fj4AAAAABRidHJ0AAAAAAAAAaAAAAGgAAAAGHN0dHMAAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAADQAAAABAAAAFHN0Y28AAAAAAAAAAQAAADAAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMA==';

/**
 * Detects whether autoplay is allowed, by playing a one frame muted video. Runs when this library is loaded;
 * calling it again starts over (tests use this in place of reloading the module).
 */
export function startDetection() {
  autoplayEnabled = null;
  // a restart must not be overwritten by an earlier detection's play() settling late
  const current = ++detection;
  const version = navigator.userAgent.match(/iPhone OS (\d+)_(\d+)/);
  if (version !== null && parseInt(version[1]) < 17 && !navigator.userAgent.includes('Safari')) {
    // skip autodetection on iOS 16 WebView
    return;
  }

  // we create an HTMLVideoElement muted and not displayed in which we try to play a one frame video
  const videoElement = document.createElement('video');
  videoElement.src = autoplayVideoUrl;
  videoElement.setAttribute('playsinline', 'true');
  videoElement.muted = true;

  const videoPlay = videoElement.play();
  if (!videoPlay) {
    autoplayEnabled = false;
    return;
  }

  videoPlay
    .then(() => {
      if (current === detection) autoplayEnabled = true;
      // if the video is played on a WebView with playsinline = false, this stops the video, to prevent it from being displayed fullscreen
      // (Firefox resolves an empty src to the document's base URL and requests it, so the attribute must be removed instead)
      videoElement.removeAttribute('src');
      videoElement.load();
    })
    .catch((error) => {
      // only NotAllowedError means that the browser refuses autoplay. Other errors say nothing about the autoplay policy:
      // NotSupportedError is caused by a Content Security Policy that disables data: scheme for media URLs,
      // AbortError is raised when the browser pauses the video to save power, e.g. on a page loaded in a background tab
      if (current === detection && error instanceof DOMException && error.name === 'NotAllowedError') {
        autoplayEnabled = false;
      }
    });
}

// starts detection as soon as this library is loaded
startDetection();
