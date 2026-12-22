import 'src/prebid.js';
import { expect } from 'chai';
import { PbVideo } from 'modules/videoModule/index.js';
import { JWPlayerProvider, utils as jwUtils, adStateFactory as jwAdStateFactory } from 'modules/jwplayerVideoProvider.js';
import {
  VideojsProvider,
  utils as vjsUtils,
  adStateFactory as vjsAdStateFactory,
  timeStateFactory as vjsTimeStateFactory
} from 'modules/videojsVideoProvider.js';
import { videoEvents } from 'libraries/video/constants/events.js';
import { PLAYBACK_MODE } from 'libraries/video/constants/constants.js';
import { hook } from 'src/hook.js';
import { config } from 'src/config.js';
import adapterManager from 'src/adapterManager.js';
import 'modules/prebidServerBidAdapter/index.js';
import { server } from 'test/mocks/xhr.js';

const videojs = require('video.js').default;

// The Video Module writes the player's content to `site.content` from a `requestBids` hook; the bid requests are
// built later, in the auction. These specs run the Video Module hook with the real jwplayer and videojs providers,
// then build and send the bid requests with the FPD the hook produced, to a client bidder and through the
// Prebid Server adapter.
describe('pageDetail with the Video Module', () => {
  const MEDIA_ID = 'abc123';

  function jwplayerProvider() {
    if (!document.getElementById('jw')) document.body.insertAdjacentHTML('beforeend', '<div id="jw"></div>');
    const player = {
      setup() { return this; },
      on() { return this; },
      off() { return this; },
      getState: () => 'idle',
      getConfig() {},
      getPlugin() {},
      getDuration: () => 120,
      getAudioTracks: () => [{ language: 'en' }],
      getCurrentAudioTrack: () => 0,
      getPlaylistItem: () => ({
        mediaid: MEDIA_ID,
        file: 'https://cdn.example.com/videos/abc123.mp4',
        title: 'Video title',
        tags: 'tag1,tag2',
        iabCategories: ['IAB1'],
        jwpseg: ['seg1', 'seg2'],
      }),
    };
    const factory = () => player;
    factory.version = '8.21.0';
    const timeState = { getState: () => ({ duration: 120, playbackMode: PLAYBACK_MODE.VOD }) };
    const provider = JWPlayerProvider({ divId: 'jw' }, factory, jwAdStateFactory(), timeState, {}, jwUtils, { videoEvents });
    provider.init();
    return provider;
  }

  function videojsProvider() {
    document.getElementById('vjs')?.remove();
    document.body.insertAdjacentHTML('beforeend', `
      <video preload id="vjs" width="200" height="100">
        <source src="https://cdn.example.com/videos/vjs.mp4" type="video/mp4">
      </video>`);
    const media = {
      id: 'vjs-video-1',
      title: 'Video title',
      description: 'Video description',
      album: 'Album',
      artist: 'Artist',
      src: [{ src: 'https://cdn.example.com/videos/vjs.mp4', type: 'video/mp4' }],
    };
    const provider = VideojsProvider({ divId: 'vjs' }, videojs, vjsAdStateFactory(), vjsTimeStateFactory(), {}, { ...vjsUtils, getMedia: () => media });
    provider.init();
    return provider;
  }

  let providers, requestBids, built, sentToPbs;

  beforeEach(() => {
    providers = { jw: jwplayerProvider(), vjs: videojsProvider() };
    const videoCore = {
      registerProvider() {},
      initProvider() {},
      onEvents() {},
      hasProviderFor: divId => providers[divId] != null,
      // these specs are about site.content; ad unit enrichment from getOrtbVideo is not needed
      getOrtbVideo: () => undefined,
      getOrtbContent: divId => providers[divId].getOrtbContent(),
    };
    // the core of `requestBids`: the auction builds the requests with the FPD the hooks have written, then sends them
    requestBids = hook('sync', function ({ adUnits, ortb2 }) {
      const ortb2Fragments = { global: ortb2 ?? {}, bidder: {} };
      const bidderRequests = adapterManager.makeBidRequests(adUnits, 123, 'auction', 1000, [], ortb2Fragments);
      built = Object.fromEntries(bidderRequests.map(req => [`${req.bidderCode}:${req.src}`, req]));
      adapterManager.callBids(adUnits, bidderRequests, sinon.stub(), sinon.stub(), { request: sinon.stub(), done: sinon.stub() }, 1000, sinon.stub(), ortb2Fragments);
      sentToPbs = JSON.parse(server.requests.find(req => req.url.startsWith('https://pbs.example/')).requestBody);
    }, 'pageDetailTestRequestBids');
    const pbVideo = PbVideo(
      videoCore,
      (key, cb) => cb ? cb({ video: { providers: [] } }) : undefined,
      { adUnits: [] },
      requestBids,
      { on() {}, off() {}, emit() {} },
      [],
      () => ({}),
      () => ({ trackBid() {} }),
      { registerProvider() {} },
      {}
    );
    pbVideo.init();
    config.setConfig({
      auctionOptions: { yield: false },
      s2sConfig: {
        accountId: '1',
        enabled: true,
        adapter: 'prebidServer',
        bidders: ['vpuServer'],
        endpoint: { p1Consent: 'https://pbs.example/auction', noP1Consent: 'https://pbs.example/auction' }
      }
    });
    adapterManager.bidderRegistry.vpuClient = { callBids: sinon.stub() };
    adapterManager.bidderRegistry.vpuServer = { callBids: sinon.stub() };
  });

  afterEach(() => {
    delete adapterManager.bidderRegistry.vpuClient;
    delete adapterManager.bidderRegistry.vpuServer;
    config.setConfig({ s2sConfig: { enabled: false } });
    config.resetConfig();
    const player = videojs.getPlayer('vjs');
    if (player && !player.isDisposed()) player.dispose();
    document.getElementById('jw')?.remove();
  });

  function run(divId) {
    requestBids({
      adUnits: [{
        code: 'video',
        transactionId: 'video',
        // banner too: without the VIDEO feature, PBS sends nothing for a video-only unit
        mediaTypes: { video: { context: 'instream', playerSize: [640, 480] }, banner: { sizes: [[300, 250]] } },
        video: { divId },
        bids: [{ bidder: 'vpuClient', params: {} }, { bidder: 'vpuServer', params: {} }]
      }]
    });
    return [built['vpuClient:client'].ortb2.site.content, sentToPbs.site.content];
  }

  describe('jwplayer', () => {
    it('sends the content ids, url, title and keywords when pageDetail is not set', () => {
      run('jw').forEach(content => {
        expect(content).to.include({ id: `jw_${MEDIA_ID}`, url: 'https://cdn.example.com/videos/abc123.mp4', title: 'Video title', keywords: 'tag1,tag2' });
        expect(content.data[0].cids).to.eql([MEDIA_ID]);
        expect(content.data[0].ext.cids).to.eql([MEDIA_ID]);
      });
    });

    it('removes the content ids, url, title and keywords, and keeps the other attributes, when pageDetail.reduce is true', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      run('jw').forEach(content => {
        expect(content).to.eql({
          cat: ['IAB1'],
          len: 120,
          livestream: 0,
          embeddable: 1,
          language: 'en',
          data: [{
            name: 'jwplayer.com',
            segment: [{ id: 'seg1' }, { id: 'seg2' }],
            ext: { segtax: 502 }
          }]
        });
      });
    });
  });

  describe('videojs', () => {
    it('sends the content id, title and description when pageDetail is not set', () => {
      run('vjs').forEach(content => {
        expect(content).to.include({ id: 'vjs-video-1', title: 'Video title', description: 'Video description', album: 'Album', artist: 'Artist' });
        expect(content.url).to.exist;
      });
    });

    it('removes the content id, url, title, description, album and artist when pageDetail.reduce is true', () => {
      config.setConfig({ pageDetail: { reduce: true } });
      run('vjs').forEach(content => {
        ['id', 'url', 'title', 'description', 'album', 'artist'].forEach(field => {
          expect(content).to.not.have.property(field);
        });
      });
    });
  });
});
