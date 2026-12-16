import { expect } from 'chai';
import sinon from 'sinon';
import * as autoplay from '../../../libraries/autoplayDetection/autoplay.js';

// runs the detection again, as loading the library does, with whatever document.createElement now returns
function loadAutoplay() {
  autoplay.startDetection();
  return autoplay;
}

describe('autoplay detection', () => {
  let createElementStub;
  afterEach(() => {
    if (createElementStub) {
      createElementStub?.restore();
    }
  });

  it('does not throw when play() does not return a promise', () => {
    const video = {
      play: sinon.stub().returns(undefined),
      setAttribute: sinon.stub(),
      muted: false,
      src: ''
    };
    createElementStub = sinon.stub(document, 'createElement');
    createElementStub.withArgs('video').returns(video);

    let mod;
    expect(() => { mod = loadAutoplay(); }).to.not.throw();
    expect(mod.isAutoplayEnabled()).to.equal(false);
  });

  function loadAutoplayWithPlay(play) {
    const video = {
      play: sinon.stub().callsFake(play),
      setAttribute: sinon.stub(),
      removeAttribute: sinon.stub(),
      load: sinon.stub(),
      muted: false,
      src: ''
    };
    createElementStub = sinon.stub(document, 'createElement');
    createElementStub.withArgs('video').returns(video);
    return loadAutoplay();
  }

  const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('returns true while the detection is pending', () => {
    const mod = loadAutoplayWithPlay(() => new Promise(() => {}));
    expect(mod.isAutoplayEnabled()).to.equal(true);
  });

  it('returns true when play() resolves', async () => {
    const mod = loadAutoplayWithPlay(() => Promise.resolve());
    await flushPromises();
    expect(mod.isAutoplayEnabled()).to.equal(true);
  });

  it('unloads the video without leaving an empty src when play() resolves', async () => {
    const video = document.createElement('video');
    sinon.stub(video, 'play').resolves();
    const srcAtLoad = [];
    sinon.stub(video, 'load').callsFake(() => srcAtLoad.push(video.getAttribute('src')));
    createElementStub = sinon.stub(document, 'createElement');
    createElementStub.withArgs('video').returns(video);
    loadAutoplay();
    expect(video.getAttribute('src')).to.match(/^data:video/);
    await flushPromises();
    expect(srcAtLoad).to.eql([null]);
    expect(video.hasAttribute('src')).to.equal(false);
  });

  it('returns false when play() is rejected with a NotAllowedError', async () => {
    const mod = loadAutoplayWithPlay(() => Promise.reject(new DOMException('play() is not allowed', 'NotAllowedError')));
    await flushPromises();
    expect(mod.isAutoplayEnabled()).to.equal(false);
  });

  it('ignores an earlier detection that settles after a restart', async () => {
    let resolveEarlier;
    loadAutoplayWithPlay(() => new Promise((resolve) => { resolveEarlier = resolve; }));
    createElementStub.restore();
    const mod = loadAutoplayWithPlay(() => Promise.reject(new DOMException('play() is not allowed', 'NotAllowedError')));
    await flushPromises();
    resolveEarlier();
    await flushPromises();
    expect(mod.isAutoplayEnabled()).to.equal(false);
  });

  ['AbortError', 'NotSupportedError'].forEach((name) => {
    it(`returns true when play() is rejected with a ${name}`, async () => {
      const mod = loadAutoplayWithPlay(() => Promise.reject(new DOMException('play() failed', name)));
      await flushPromises();
      expect(mod.isAutoplayEnabled()).to.equal(true);
    });
  });
});
