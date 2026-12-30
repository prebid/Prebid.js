import {
  weboramaSubmodule
  ,
  storage,
  DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY,
  DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY
} from 'modules/weboramaRtdProvider.js';
import {
  server
} from 'test/mocks/xhr.js';

import 'src/prebid.js';
import * as refererDetection from 'src/refererDetection.js';
import { config } from 'src/config.js';
import adapterManager from 'src/adapterManager.js';
import { registerActivityControl } from 'src/activities/rules.js';
import { ACTIVITY_ENRICH_UFPD, ACTIVITY_TRANSMIT_PAGE_DETAIL, ACTIVITY_TRANSMIT_UFPD } from 'src/activities/activities.js';

const responseHeader = {
  'Content-Type': 'application/json'
};

describe('weboramaRtdProvider', function() {
  describe('weboramaSubmodule', function() {
    it('successfully instantiates and call contextual api', function() {
      const moduleConfig = {
        params: {
          weboCtxConf: {
            token: 'foo',
            targetURL: 'https://prebid.org',
          }
        }
      };

      expect(weboramaSubmodule.init(moduleConfig)).to.equal(true);
    });

    it('instantiate without contextual token should fail', function() {
      const moduleConfig = {
        params: {
          weboCtxConf: {}
        }
      };
      expect(weboramaSubmodule.init(moduleConfig)).to.equal(false);
    });

    it('instantiate with empty weboUserData conf should return true', function() {
      const moduleConfig = {
        params: {
          weboUserDataConf: {}
        }
      };
      expect(weboramaSubmodule.init(moduleConfig)).to.equal(true);
    });

    it('instantiate with empty sfbxLiteData should return true', function() {
      const moduleConfig = {
        params: {
          sfbxLiteDataConf: {},
        }
      };
      expect(weboramaSubmodule.init(moduleConfig)).to.equal(true);
    });

    describe('webo user data should check gdpr consent', function() {
      it('should initialize if gdpr does not applies', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: false,
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(true);
      });
      it('should initialize if gdpr applies and consent / legitimate interests / vendor are ok', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {
                  1: true,
                  3: true,
                  4: true,
                  5: true,
                  6: true,
                },
                legitimateInterests: {
                  2: true,
                  7: true,
                  8: true,
                  9: true,
                  10: true,
                  11: true,
                },
              },
              specialFeatureOptins: {
                1: true,
              },
              vendor: {
                consents: {
                  284: true,
                },
                legitimateInterests: {
                  284: true,
                },
              }
            },
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(true);
      });
      it('should NOT initialize if gdpr applies and consent is nok: miss legitimate interests vendor id', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {
                  1: true,
                  3: true,
                  4: true,
                  5: true,
                  6: true,
                },
                legitimateInterests: {
                  2: true,
                  7: true,
                  8: true,
                  9: true,
                  10: true,
                  11: true,
                },
              },
              specialFeatureOptins: {
                1: true,
              },
              vendor: {
                consents: {
                  284: true,
                },
                legitimateInterests: {
                  284: false,
                },
              }
            },
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(false);
      });
      it('should NOT initialize if gdpr applies and consent is nok: miss legitimate interest purpose id', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {
                  1: true,
                  3: true,
                  4: true,
                  5: true,
                  6: true,
                },
                legitimateInterests: {
                  2: true,
                  7: true,
                  8: true,
                  9: false,
                  10: true,
                  11: true,
                },
              },
              specialFeatureOptins: {
                1: true,
              },
              vendor: {
                consents: {
                  284: true,
                },
                legitimateInterests: {
                  284: true,
                },
              }
            },
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(false);
      });
      it('should NOT initialize if gdpr applies and consent is nok: miss consent vendor id', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {
                  1: true,
                  3: true,
                  4: true,
                },
              },
              specialFeatureOptins: {},
              vendor: {
                consents: {
                  284: false,
                },
              }
            },
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(false);
      });
      it('should NOT initialize if gdpr applies and consent is nok: miss one purpose id', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {}
          }
        };
        const userConsent = {
          gdpr: {
            gdprApplies: true,
            vendorData: {
              purpose: {
                consents: {
                  1: false,
                  3: true,
                  4: true,
                },
              },
              specialFeatureOptins: {},
              vendor: {
                consents: {
                  284: true,
                },
              }
            },
          },
        };
        expect(weboramaSubmodule.init(moduleConfig, userConsent)).to.equal(false);
      });
    });
  });

  describe('Handle Set Targeting and Bid Request', function() {
    let sandbox;
    let onDataResponse;

    beforeEach(function() {
      sandbox = sinon.createSandbox();
      onDataResponse = undefined;

      storage.removeDataFromLocalStorage(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY);

      storage.removeDataFromLocalStorage(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY);
    });

    afterEach(function() {
      sandbox.restore();
    });

    describe('Add site-centric data (contextual)', function() {
      it('should set gam targeting and send to bidders by default', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: false,
          },
        });
      });

      it('should use asset id when available and set gam targeting and send to bidders by default', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              assetID: 'datasource:docId',
              targetURL: 'https://prebid.org',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_vctx: ['foo', 'bar'],
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/document-profile?token=foo&assetId=datasource%3AdocId&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: false,
          },
        });
      });

      it('should use asset id as callback when available and set gam targeting and send to bidders by default', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              assetID: () => 'datasource:docId',
              targetURL: 'https://prebid.org',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_vctx: ['foo', 'bar'],
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/document-profile?token=foo&assetId=datasource%3AdocId&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: false,
          },
        });
      });

      it('should handle exception from asset id callback', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              assetID: () => {
                throw new Error('ops');
              },
              targetURL: 'https://prebid.org',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(server.requests.length).to.equal(0);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({});
      });

      it('should handle case when callback return falsy value', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              assetID: () => '',
              targetURL: 'https://prebid.org',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(server.requests.length).to.equal(0);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({});
      });

      describe('should set gam targeting and send to one specific bidder and multiple adunits', function() {
        const testcases = {
          'single string': 'appnexus',
          'array with one entry': ['appnexus'],
          'map with one entry': {
            'appnexus': true
          },
          'map complete': {
            'smartadserver': false,
            'pubmatic': false,
            'appnexus': true,
            'rubicon': false,
            'other': false,
          },
          'callback': (bid) => {
            return bid.bidder === 'appnexus';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboCtxConf: {
                  token: 'foo',
                  targetURL: 'https://prebid.org',
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              webo_ctx: ['foo', 'bar'],
              webo_ds: ['baz'],
            };
            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';

            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };

            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            const request = server.requests[0];

            expect(request.method).to.equal('GET');
            expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
            expect(request.withCredentials).to.be.false;

            request.respond(200, responseHeader, JSON.stringify(data));

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[2].params.keywords).to.deep.equal(data);
              expect(adUnit.bids[3].params).to.be.undefined;
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              if (v === 'appnexus') {
                expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
                  site: {
                    ext: {
                      data: data
                    },
                  }
                });

                return;
              }

              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: false,
                source: 'contextual',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting and send to one specific bidder and one adunit', function() {
        const testcases = {
          'map with one entry': {
            'appnexus': ['adunit1']
          },
          'callback': (bid, adUnitCode) => {
            return bid.bidder === 'appnexus' && adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboCtxConf: {
                  token: 'foo',
                  targetURL: 'https://prebid.org',
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              webo_ctx: ['foo', 'bar'],
              webo_ds: ['baz'],
            };
            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';

            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };

            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            const request = server.requests[0];

            expect(request.method).to.equal('GET');
            expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
            expect(request.withCredentials).to.be.false;

            request.respond(200, responseHeader, JSON.stringify(data));

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[3].params).to.be.undefined;
              expect(adUnit.bids[4].ortb2).to.be.undefined;
            });

            expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
            expect(reqBidsConfigObj.adUnits[1].bids[2].params).to.be.undefined;

            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: false,
                source: 'contextual',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting for multiple adunits but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'boolean': true,
          'array with both units': ['adunit1', 'adunit2'],
          'callback': () => {
            return true;
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboCtxConf: {
                  token: 'foo',
                  targetURL: 'https://prebid.org',
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false,
                }
              }
            };
            const data = {
              webo_ctx: ['foo', 'bar'],
              webo_ds: ['baz'],
            };
            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar',
                    },
                    visitor: {
                      baz: 'bam',
                    }
                  }
                }, {
                  bidder: 'other',
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar',
                    },
                    visitor: {
                      baz: 'bam',
                    }
                  }
                }, {
                  bidder: 'other',
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            const request = server.requests[0];

            expect(request.method).to.equal('GET');
            expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
            expect(request.withCredentials).to.be.false;

            request.respond(200, responseHeader, JSON.stringify(data));

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar',
                },
                visitor: {
                  baz: 'bam',
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      describe('should set gam targeting for one adunit but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'array with one unit': ['adunit1'],
          'callback': (adUnitCode) => {
            return adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboCtxConf: {
                  token: 'foo',
                  targetURL: 'https://prebid.org',
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false,
                }
              }
            };
            const data = {
              webo_ctx: ['foo', 'bar'],
              webo_ds: ['baz'],
            };
            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar',
                    },
                    visitor: {
                      baz: 'bam',
                    }
                  }
                }, {
                  bidder: 'other',
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar',
                    },
                    visitor: {
                      baz: 'bam',
                    }
                  }
                }, {
                  bidder: 'other',
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            const request = server.requests[0];

            expect(request.method).to.equal('GET');
            expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
            expect(request.withCredentials).to.be.false;

            request.respond(200, responseHeader, JSON.stringify(data));

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': {},
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar',
                },
                visitor: {
                  baz: 'bam',
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      it('should set gam targeting but not send to bidders with (submodule override) setPrebidTargeting=true/(global) sendToBidders=false', function() {
        const moduleConfig = {
          params: {
            setPrebidTargeting: false,
            sendToBidders: false,
            onData: (data, meta) => {
              onDataResponse = { data, meta };
            },
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
              setPrebidTargeting: true, // submodule parameter will override module parameter
            }
          }
        };
        const data = {
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(1);

        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: false,
          },
        });
      });

      it('should not set gam targeting with setPrebidTargeting=false but send to bidders', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
              setPrebidTargeting: false,
            }
          }
        };
        const data = {
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
        };
        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }, {
              bidder: 'pubmatic',
              params: {
                dctr: 'foo=bar'
              }
            }, {
              bidder: 'appnexus',
              params: {
                keywords: {
                  foo: ['bar']
                }
              }
            }, {
              bidder: 'rubicon',
              params: {
                inventory: {
                  foo: 'bar',
                },
                visitor: {
                  baz: 'bam',
                }
              }
            }, {
              bidder: 'other',
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {},
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params.target).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[1].params.dctr).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal({
          foo: ['bar'],
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
        });
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.deep.equal({
          inventory: {
            foo: 'bar',
          },
          visitor: {
            baz: 'bam',
          }
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
      });

      it('should use default profile in case of api error', function() {
        const defaultProfile = {
          webo_ctx: ['baz'],
        };
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(500, responseHeader);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: defaultProfile,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: true,
          },
        });
      });

      it('should be possible update profile from callbacks for a given bidder/adUnitCode', function() {
        const moduleConfig = {
          params: {
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
              setPrebidTargeting: (adUnitCode, data, meta) => {
                if (adUnitCode === 'adunit1') {
                  data['webo_foo'] = ['bar'];
                }
                return true;
              },
              sendToBidders: (bid, adUnitCode, data, meta) => {
                if (bid.bidder === 'appnexus' && adUnitCode === 'adunit1') {
                  data['webo_bar'] = ['baz'];
                }
                return true;
              },
              baseURLProfileAPI: 'ctx.test.weborama.com',
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
        };
        const adUnitCode1 = 'adunit1';
        const adUnitCode2 = 'adunit2';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode1,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }, {
            code: adUnitCode2,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        const request = server.requests[0];

        expect(request.method).to.equal('GET');
        expect(request.url).to.equal('https://ctx.test.weborama.com/api/profile?token=foo&url=https%3A%2F%2Fprebid.org&');
        expect(request.withCredentials).to.be.false;

        request.respond(200, responseHeader, JSON.stringify(data));

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {
            webo_ctx: ['foo', 'bar'],
            webo_ds: ['baz'],
            webo_foo: ['bar'],
          },
          'adunit2': data,
        });

        reqBidsConfigObj.adUnits.forEach(adUnit => {
          expect(adUnit.bids.length).to.equal(5);
          expect(adUnit.bids[0].params).to.be.undefined;
          expect(adUnit.bids[1].params).to.be.undefined;
          expect(adUnit.bids[3].params).to.be.undefined;
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          if (v === 'appnexus') {
            expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
              site: {
                ext: {
                  data: {
                    webo_ctx: ['foo', 'bar'],
                    webo_ds: ['baz'],
                    webo_bar: ['baz'],
                  }
                },
              }
            });

            return;
          }

          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal({
          webo_ctx: ['foo', 'bar'],
          webo_ds: ['baz'],
          webo_bar: ['baz'],
        });
        expect(reqBidsConfigObj.adUnits[1].bids[2].params.keywords).to.deep.equal(data);

        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'contextual',
            isDefault: false,
          },
        });
      });
    });

    describe('Add user-centric data (wam)', function() {
      it('should set gam targeting from local storage and send to bidders by default', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_cs: [12, 345],
          webo_audiences: ['baz'],
        };

        const entry = {
          targeting: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: true,
            source: 'wam',
            isDefault: false,
          },
        });
      });

      describe('should set gam targeting from local storage and send to one specific bidder and multiple adunits', function() {
        const testcases = {
          'single string': 'appnexus',
          'array with one entry': ['appnexus'],
          'map with one entry': {
            'appnexus': true
          },
          'map complete': {
            'smartadserver': false,
            'pubmatic': false,
            'appnexus': true,
            'rubicon': false,
            'other': false,
          },
          'callback': (bid) => {
            return bid.bidder === 'appnexus';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboUserDataConf: {
                  accountId: 12345,
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              webo_cs: ['foo', 'bar'],
              webo_audiences: [12345],
            };

            const entry = {
              targeting: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[2].params.keywords).to.deep.equal(data);
              expect(adUnit.bids[3].params).to.be.undefined;
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              if (v === 'appnexus') {
                expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
                  user: {
                    ext: {
                      data: data
                    },
                  }
                });

                return;
              }

              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: true,
                source: 'wam',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting from local storage and send to one specific bidder and one adunit', function() {
        const testcases = {
          'map with one entry': {
            'appnexus': ['adunit1']
          },
          'callback': (bid, adUnitCode) => {
            return bid.bidder === 'appnexus' && adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboUserDataConf: {
                  accountId: 12345,
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              webo_cs: ['foo', 'bar'],
              webo_audiences: [12345],
            };

            const entry = {
              targeting: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[3].params).to.be.undefined;
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              if (v === 'appnexus') {
                expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
                  user: {
                    ext: {
                      data: data
                    },
                  }
                });

                return;
              }

              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });

            expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
            expect(reqBidsConfigObj.adUnits[1].bids[2].params).to.be.undefined;

            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: true,
                source: 'wam',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting for multiple adunits but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'boolean': true,
          'array with both units': ['adunit1', 'adunit2'],
          'callback': () => {
            return true;
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboUserDataConf: {
                  accoundId: 12345,
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false
                }
              }
            };
            const data = {
              webo_cs: ['foo', 'bar'],
              webo_audiences: [12345],
            };

            const entry = {
              targeting: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar'
                },
                visitor: {
                  baz: 'bam'
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      describe('should set gam targeting for one adunit but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'array with one unit': ['adunit1'],
          'callback': (adUnitCode) => {
            return adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                weboUserDataConf: {
                  accoundId: 12345,
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false
                }
              }
            };
            const data = {
              webo_cs: ['foo', 'bar'],
              webo_audiences: [12345],
            };

            const entry = {
              targeting: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': {},
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar'
                },
                visitor: {
                  baz: 'bam'
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      it('should set gam targeting but not send to bidders with (submodule override) setPrebidTargeting=true/(global) sendToBidders=false', function() {
        const moduleConfig = {
          params: {
            setPrebidTargeting: false,
            sendToBidders: false,
            onData: (data, meta) => {
              onDataResponse = { data, meta };
            },
            weboUserDataConf: {
              accoundId: 12345,
              setPrebidTargeting: true, // submodule parameter will override module parameter
            }
          }
        };
        const data = {
          webo_cs: ['foo', 'bar'],
          webo_audiences: [12345],
        };

        const entry = {
          targeting: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(1);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params.target).to.equal('foo=bar');
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: true,
            source: 'wam',
            isDefault: false,
          },
        });
      });

      it('should not set gam targeting with setPrebidTargeting=false but send to bidders', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              setPrebidTargeting: false,
            }
          }
        };
        const data = {
          webo_cs: ['foo', 'bar'],
          webo_audiences: [12345],
        };

        const entry = {
          targeting: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }, {
              bidder: 'pubmatic',
              params: {
                dctr: 'foo=bar'
              }
            }, {
              bidder: 'appnexus',
              params: {
                keywords: {
                  foo: ['bar']
                }
              }
            }, {
              bidder: 'rubicon',
              params: {
                inventory: {
                  foo: 'bar',
                },
                visitor: {
                  baz: 'bam',
                }
              }
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {},
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params.target).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[1].params.dctr).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal({
          foo: ['bar'],
          webo_cs: ['foo', 'bar'],
          webo_audiences: [12345],
        });
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.deep.equal({
          inventory: {
            foo: 'bar',
          },
          visitor: {
            baz: 'bam',
          }
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: data
              },
            }
          });
        });
      });

      it('should use default profile in case of nothing on local storage', function() {
        const defaultProfile = {
          webo_audiences: [12345]
        };
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
            }
          }
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
      });

      it('should use default profile in case of something malformed on local storage', function() {
        const defaultProfile = {
          webo_audiences: [12345]
        };
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
            }
          }
        };

        const malformed = {
          targeting: {
            webo_audiences: 'must be an array, not a string',
          },
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
          .returns(JSON.stringify(malformed));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
      });

      it('should use default profile if cant read from local storage', function() {
        const defaultProfile = {
          webo_audiences: [12345]
        };
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(false);

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {}
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: defaultProfile,
          meta: {
            user: true,
            source: 'wam',
            isDefault: true,
          },
        });
      });

      it('should be possible update profile from callbacks for a given bidder/adUnitCode', function() {
        const moduleConfig = {
          params: {
            weboUserDataConf: {
              accoundId: 12345,
              targetURL: 'https://prebid.org',
              setPrebidTargeting: (adUnitCode, data, meta) => {
                if (adUnitCode === 'adunit1') {
                  data['webo_foo'] = ['bar'];
                }
                return true;
              },
              sendToBidders: (bid, adUnitCode, data, meta) => {
                if (bid.bidder === 'appnexus' && adUnitCode === 'adunit1') {
                  data['webo_bar'] = ['baz'];
                }
                return true;
              },
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          webo_cs: ['foo', 'bar'],
          webo_audiences: [12345],
        };

        const entry = {
          targeting: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode1 = 'adunit1';
        const adUnitCode2 = 'adunit2';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode1,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }, {
            code: adUnitCode2,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {
            webo_cs: ['foo', 'bar'],
            webo_audiences: [12345],
            webo_foo: ['bar'],
          },
          'adunit2': data,
        });

        reqBidsConfigObj.adUnits.forEach(adUnit => {
          expect(adUnit.bids.length).to.equal(5);
          expect(adUnit.bids[0].params).to.be.undefined;
          expect(adUnit.bids[1].params).to.be.undefined;
          expect(adUnit.bids[3].params).to.be.undefined;
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          if (v === 'appnexus') {
            expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
              user: {
                ext: {
                  data: {
                    webo_cs: ['foo', 'bar'],
                    webo_audiences: [12345],
                    webo_bar: ['baz'],
                  }
                },
              }
            });

            return;
          }

          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            user: {
              ext: {
                data: data
              },
            }
          });
        });

        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: true,
            source: 'wam',
            isDefault: false,
          },
        });
      });
    });

    describe('Add support to sfbx lite', function() {
      it('should set gam targeting from local storage and send to bidders by default', function() {
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
        };

        const entry = {
          webo: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'lite',
            isDefault: false,
          },
        });
      });

      describe('should set gam targeting from local storage and send to one specific bidder and multiple adunits', function() {
        const testcases = {
          'single string': 'appnexus',
          'array with one entry': ['appnexus'],
          'map with one entry': {
            'appnexus': true
          },
          'map complete': {
            'smartadserver': false,
            'pubmatic': false,
            'appnexus': true,
            'rubicon': false,
            'other': false,
          },
          'callback': (bid) => {
            return bid.bidder === 'appnexus';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                sfbxLiteDataConf: {
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              lite_occupation: ['gérant', 'bénévole'],
              lite_hobbies: ['sport', 'cinéma'],
            };

            const entry = {
              webo: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[2].params.keywords).to.deep.equal(data);
              expect(adUnit.bids[3].params).to.be.undefined;
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              if (v === 'appnexus') {
                expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
                  site: {
                    ext: {
                      data: data
                    },
                  }
                });

                return;
              }

              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });

            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: false,
                source: 'lite',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting from local storage and send to one specific bidder and one adunit', function() {
        const testcases = {
          'map with one entry': {
            'appnexus': ['adunit1']
          },
          'callback': (bid, adUnitCode) => {
            return bid.bidder === 'appnexus' && adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const sendToBidders = testcases[label];
          it(`check sendToBidders as ${label}`, function() {
            const moduleConfig = {
              params: {
                sfbxLiteDataConf: {
                  sendToBidders: sendToBidders,
                  onData: (data, meta) => {
                    onDataResponse = { data, meta };
                  },
                }
              }
            };
            const data = {
              lite_occupation: ['gérant', 'bénévole'],
              lite_hobbies: ['sport', 'cinéma'],
            };

            const entry = {
              webo: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver'
                }, {
                  bidder: 'pubmatic'
                }, {
                  bidder: 'appnexus'
                }, {
                  bidder: 'rubicon'
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params).to.be.undefined;
              expect(adUnit.bids[1].params).to.be.undefined;
              expect(adUnit.bids[3].params).to.be.undefined;
            });

            expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(data);
            expect(reqBidsConfigObj.adUnits[1].bids[2].params).to.be.undefined;

            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              if (v === 'appnexus') {
                expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
                  site: {
                    ext: {
                      data: data
                    },
                  }
                });

                return;
              }

              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });

            expect(onDataResponse).to.deep.equal({
              data: data,
              meta: {
                user: false,
                source: 'lite',
                isDefault: false,
              },
            });
          });
        });
      });

      describe('should set gam targeting for multiple adunits but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'boolean': true,
          'array with both units': ['adunit1', 'adunit2'],
          'callback': () => {
            return true;
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                sfbxLiteDataConf: {
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false
                }
              }
            };
            const data = {
              lite_occupation: ['gérant', 'bénévole'],
              lite_hobbies: ['sport', 'cinéma'],
            };

            const entry = {
              webo: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': data,
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar'
                },
                visitor: {
                  baz: 'bam'
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      describe('should set gam targeting for one adunit but not send to bidders with setPrebidTargeting=<true>/sendToBidders=false', function() {
        const testcases = {
          'array with one unit': ['adunit1'],
          'callback': (adUnitCode) => {
            return adUnitCode === 'adunit1';
          },
        };

        Object.keys(testcases).forEach(label => {
          const setPrebidTargeting = testcases[label];
          it(`check setPrebidTargeting as ${label}`, function() {
            const moduleConfig = {
              params: {
                sfbxLiteDataConf: {
                  setPrebidTargeting: setPrebidTargeting,
                  sendToBidders: false
                }
              }
            };
            const data = {
              lite_occupation: ['gérant', 'bénévole'],
              lite_hobbies: ['sport', 'cinéma'],
            };

            const entry = {
              webo: data,
            };

            sandbox.stub(storage, 'hasLocalStorage').returns(true);
            sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
            sandbox.stub(storage, 'getDataFromLocalStorage')
              .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
              .returns(JSON.stringify(entry));

            const adUnitCode1 = 'adunit1';
            const adUnitCode2 = 'adunit2';
            const reqBidsConfigObj = {
              ortb2Fragments: {
                global: {},
                bidder: {},
              },
              adUnits: [{
                code: adUnitCode1,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }, {
                code: adUnitCode2,
                bids: [{
                  bidder: 'smartadserver',
                  params: {
                    target: 'foo=bar'
                  }
                }, {
                  bidder: 'pubmatic',
                  params: {
                    dctr: 'foo=bar'
                  }
                }, {
                  bidder: 'appnexus',
                  params: {
                    keywords: {
                      foo: ['bar']
                    }
                  }
                }, {
                  bidder: 'rubicon',
                  params: {
                    inventory: {
                      foo: 'bar'
                    },
                    visitor: {
                      baz: 'bam'
                    }
                  }
                }, {
                  bidder: 'other'
                }]
              }]
            };
            const onDoneSpy = sinon.spy();

            expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
            weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

            expect(onDoneSpy.calledOnce).to.be.true;

            const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

            expect(targeting).to.deep.equal({
              'adunit1': data,
              'adunit2': {},
            });

            reqBidsConfigObj.adUnits.forEach(adUnit => {
              expect(adUnit.bids.length).to.equal(5);
              expect(adUnit.bids[0].params.target).to.equal('foo=bar');
              expect(adUnit.bids[1].params.dctr).to.equal('foo=bar');
              expect(adUnit.bids[2].params.keywords).to.deep.equal({
                foo: ['bar']
              });
              expect(adUnit.bids[3].params).to.deep.equal({
                inventory: {
                  foo: 'bar'
                },
                visitor: {
                  baz: 'bam'
                }
              });
            });
            ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
              expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.be.undefined;
            });
          });
        });
      });

      it('should set gam targeting but not send to bidders with (submodule override) setPrebidTargeting=true/(global) sendToBidders=false', function() {
        const moduleConfig = {
          params: {
            setPrebidTargeting: false,
            sendToBidders: false,
            onData: (data, meta) => {
              onDataResponse = { data, meta };
            },
            sfbxLiteDataConf: {
              setPrebidTargeting: true, // submodule parameter will override module parameter
            }
          }
        };
        const data = {
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
        };

        const entry = {
          webo: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': data,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(1);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params.target).to.equal('foo=bar');
        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'lite',
            isDefault: false,
          },
        });
      });

      it('should not set gam targeting with setPrebidTargeting=false but send to bidders', function() {
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              setPrebidTargeting: false,
            }
          }
        };
        const data = {
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
        };

        const entry = {
          webo: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver',
              params: {
                target: 'foo=bar'
              }
            }, {
              bidder: 'pubmatic',
              params: {
                dctr: 'foo=bar'
              }
            }, {
              bidder: 'appnexus',
              params: {
                keywords: {
                  foo: ['bar']
                }
              }
            }, {
              bidder: 'rubicon',
              params: {
                inventory: {
                  foo: 'bar',
                },
                visitor: {
                  baz: 'bam',
                }
              }
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {},
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params.target).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[1].params.dctr).to.equal('foo=bar');
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal({
          foo: ['bar'],
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
        });
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.deep.equal({
          inventory: {
            foo: 'bar',
          },
          visitor: {
            baz: 'bam',
          }
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data
              },
            }
          });
        });
      });

      it('should use default profile in case of nothing on local storage', function() {
        const defaultProfile = {
          lite_hobbies: ['sport', 'cinéma'],
        };
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
            }
          }
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
      });

      it('should use default profile if cant read from local storage', function() {
        const defaultProfile = {
          lite_hobbies: ['sport', 'cinéma'],
        };
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(false);

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        expect(reqBidsConfigObj.ortb2Fragments.bidder.other).to.deep.equal({
          site: {
            ext: {
              data: defaultProfile,
            },
          },
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: defaultProfile,
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: defaultProfile,
          meta: {
            user: false,
            source: 'lite',
            isDefault: true,
          },
        });
      });

      it('should use default profile if has no local storage', function() {
        const defaultProfile = {
          lite_hobbies: ['sport', 'cinéma'],
        };
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              setPrebidTargeting: true,
              defaultProfile: defaultProfile,
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(false);

        const adUnitCode = 'adunit1';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };
        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': defaultProfile,
        });

        expect(reqBidsConfigObj.adUnits[0].bids.length).to.equal(5);
        expect(reqBidsConfigObj.adUnits[0].bids[0].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[1].params).to.be.undefined;
        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal(defaultProfile);
        expect(reqBidsConfigObj.adUnits[0].bids[3].params).to.be.undefined;
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: defaultProfile
              },
            }
          });
        });
        expect(onDataResponse).to.deep.equal({
          data: defaultProfile,
          meta: {
            user: false,
            source: 'lite',
            isDefault: true,
          },
        });
      });
      it('should be possible update profile from callbacks for a given bidder/adUnitCode', function() {
        const moduleConfig = {
          params: {
            sfbxLiteDataConf: {
              targetURL: 'https://prebid.org',
              setPrebidTargeting: (adUnitCode, data, meta) => {
                if (adUnitCode === 'adunit1') {
                  data['lito_foo'] = ['bar'];
                }
                return true;
              },
              sendToBidders: (bid, adUnitCode, data, meta) => {
                if (bid.bidder === 'appnexus' && adUnitCode === 'adunit1') {
                  data['lito_bar'] = ['baz'];
                }
                return true;
              },
              onData: (data, meta) => {
                onDataResponse = { data, meta };
              },
            }
          }
        };
        const data = {
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
        };

        const entry = {
          webo: data,
        };

        sandbox.stub(storage, 'hasLocalStorage').returns(true);
        sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
        sandbox.stub(storage, 'getDataFromLocalStorage')
          .withArgs(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY)
          .returns(JSON.stringify(entry));

        const adUnitCode1 = 'adunit1';
        const adUnitCode2 = 'adunit2';
        const reqBidsConfigObj = {
          ortb2Fragments: {
            global: {},
            bidder: {},
          },
          adUnits: [{
            code: adUnitCode1,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }, {
            code: adUnitCode2,
            bids: [{
              bidder: 'smartadserver'
            }, {
              bidder: 'pubmatic'
            }, {
              bidder: 'appnexus'
            }, {
              bidder: 'rubicon'
            }, {
              bidder: 'other'
            }]
          }]
        };

        const onDoneSpy = sinon.spy();

        expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
        weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

        expect(onDoneSpy.calledOnce).to.be.true;

        const targeting = weboramaSubmodule.getTargetingData([adUnitCode1, adUnitCode2], moduleConfig);

        expect(targeting).to.deep.equal({
          'adunit1': {
            lite_occupation: ['gérant', 'bénévole'],
            lite_hobbies: ['sport', 'cinéma'],
            lito_foo: ['bar'],
          },
          'adunit2': data,
        });

        reqBidsConfigObj.adUnits.forEach(adUnit => {
          expect(adUnit.bids.length).to.equal(5);
          expect(adUnit.bids[0].params).to.be.undefined;
          expect(adUnit.bids[1].params).to.be.undefined;
          expect(adUnit.bids[3].params).to.be.undefined;
        });
        ['smartadserver', 'pubmatic', 'appnexus', 'rubicon', 'other'].forEach((v) => {
          if (v === 'appnexus') {
            expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
              site: {
                ext: {
                  data: {
                    lite_occupation: ['gérant', 'bénévole'],
                    lite_hobbies: ['sport', 'cinéma'],
                    lito_bar: ['baz'],
                  },
                },
              }
            });

            return;
          }

          expect(reqBidsConfigObj.ortb2Fragments.bidder[v]).to.deep.equal({
            site: {
              ext: {
                data: data,
              },
            }
          });
        });

        expect(reqBidsConfigObj.adUnits[0].bids[2].params.keywords).to.deep.equal({
          lite_occupation: ['gérant', 'bénévole'],
          lite_hobbies: ['sport', 'cinéma'],
          lito_bar: ['baz'],
        });
        expect(reqBidsConfigObj.adUnits[1].bids[2].params.keywords).to.deep.equal(data);

        expect(onDataResponse).to.deep.equal({
          data: data,
          meta: {
            user: false,
            source: 'lite',
            isDefault: false,
          },
        });
      });
    });
  });
});

describe('weboramaRtdProvider default targetURL', function() {
  let getRefererInfoStub;

  afterEach(function() {
    if (getRefererInfoStub) {
      getRefererInfoStub.restore();
      getRefererInfoStub = undefined;
    }
    config.resetConfig();
  });

  function requestedTargetURL() {
    const moduleConfig = {
      params: {
        weboCtxConf: {
          token: 'foo',
        }
      }
    };
    const reqBidsConfigObj = {
      ortb2Fragments: {
        global: {},
        bidder: {}
      },
      adUnits: [{
        code: 'adunit1',
        bids: [{ bidder: 'appnexus' }]
      }]
    };

    expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
    weboramaSubmodule.getBidRequestData(reqBidsConfigObj, sinon.spy(), moduleConfig);

    const request = server.requests[server.requests.length - 1];
    return new URL(request.url).searchParams.get('url');
  }

  it('profiles refererInfo.frameLocation when no targetURL is set', function() {
    getRefererInfoStub = sinon.stub(refererDetection, 'getRefererInfo').returns({ frameLocation: 'https://example.com/article?x=1' });

    expect(requestedTargetURL()).to.equal('https://example.com/article?x=1');
  });

  it('profiles only the origin when transmitPageDetail is denied', function() {
    config.setConfig({ pageDetail: { reduce: true } });

    expect(requestedTargetURL()).to.equal(window.location.origin + '/');
  });
});

describe('weboramaRtdProvider site.keywords', function() {
  const ctxData = {
    webo_ctx: ['foo', 'bar'],
    webo_ds: ['baz'],
  };
  const wamData = {
    webo_cs: [12, 345],
    webo_audiences: ['qux'],
  };

  let sandbox;
  let unregisterRules;

  beforeEach(function() {
    sandbox = sinon.createSandbox();
    unregisterRules = [];
    adapterManager.aliasRegistry.equativAlias = 'equativ';

    storage.removeDataFromLocalStorage(DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY);
    storage.removeDataFromLocalStorage(DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY);
  });

  afterEach(function() {
    sandbox.restore();
    unregisterRules.forEach((unregister) => unregister());
    delete adapterManager.aliasRegistry.equativAlias;
    config.resetConfig();
  });

  function stubLocalStorage(entries) {
    sandbox.stub(storage, 'hasLocalStorage').returns(true);
    sandbox.stub(storage, 'localStorageIsEnabled').returns(true);
    const getData = sandbox.stub(storage, 'getDataFromLocalStorage');
    Object.entries(entries).forEach(([key, entry]) => {
      getData.withArgs(key).returns(JSON.stringify(entry));
    });
  }

  function buildReqBidsConfigObj(ortb2Fragments, bidders = ['equativ', 'equativAlias', 'smartadserver', 'appnexus']) {
    return {
      ortb2Fragments: ortb2Fragments || { global: {}, bidder: {} },
      adUnits: ['adunit1', 'adunit2'].map((code) => ({
        code: code,
        bids: bidders.map((bidder) => ({ bidder })),
      })),
    };
  }

  function runAuction(moduleConfig, reqBidsConfigObj) {
    const onDoneSpy = sinon.spy();

    expect(weboramaSubmodule.init(moduleConfig)).to.be.true;
    weboramaSubmodule.getBidRequestData(reqBidsConfigObj, onDoneSpy, moduleConfig);

    if (moduleConfig.params.weboCtxConf) {
      const request = server.requests[server.requests.length - 1];
      request.respond(200, responseHeader, JSON.stringify(ctxData));
    }

    expect(onDoneSpy.calledOnce).to.be.true;
  }

  it('should not set site.keywords by default', function() {
    const moduleConfig = {
      params: {
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj();

    runAuction(moduleConfig, reqBidsConfigObj);

    ['equativ', 'equativAlias', 'smartadserver', 'appnexus'].forEach((bidder) => {
      expect(reqBidsConfigObj.ortb2Fragments.bidder[bidder]).to.deep.equal({
        site: {
          ext: {
            data: ctxData,
          },
        },
      });
    });
  });

  it('should send contextual and wam profiles as site.keywords to equativ bidders after the page keywords', function() {
    stubLocalStorage({
      [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: wamData },
    });
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
        },
        weboUserDataConf: {
          accountId: 12345,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj({
      global: { site: { keywords: 'news,sport' } },
      bidder: {},
    });

    runAuction(moduleConfig, reqBidsConfigObj);

    const expectedKeywords = 'news,sport;webo_ctx=foo;webo_ctx=bar;webo_ds=baz;' +
      'webo_cs=12;webo_cs=345;webo_audiences=qux';

    ['equativ', 'equativAlias'].forEach((bidder) => {
      expect(reqBidsConfigObj.ortb2Fragments.bidder[bidder]).to.deep.equal({
        site: {
          keywords: expectedKeywords,
          ext: {
            data: ctxData,
          },
        },
        user: {
          ext: {
            data: wamData,
          },
        },
      });
    });
    ['smartadserver', 'appnexus'].forEach((bidder) => {
      expect(reqBidsConfigObj.ortb2Fragments.bidder[bidder].site.keywords).to.be.undefined;
    });
    expect(reqBidsConfigObj.ortb2Fragments.global.site.keywords).to.equal('news,sport');
  });

  it('should send site.keywords to the configured bidders only', function() {
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        siteKeywordsBidders: ['smartadserver', 'equativAlias'],
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj();

    runAuction(moduleConfig, reqBidsConfigObj);

    ['smartadserver', 'equativAlias'].forEach((bidder) => {
      expect(reqBidsConfigObj.ortb2Fragments.bidder[bidder].site.keywords).to.equal(
        'webo_ctx=foo;webo_ctx=bar;webo_ds=baz'
      );
    });
    ['equativ', 'appnexus'].forEach((bidder) => {
      expect(reqBidsConfigObj.ortb2Fragments.bidder[bidder].site.keywords).to.be.undefined;
    });
  });

  it('should not initialize with an invalid siteKeywordsBidders', function() {
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        siteKeywordsBidders: 'equativ',
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
        },
      },
    };

    expect(weboramaSubmodule.init(moduleConfig)).to.be.false;
  });

  it('should keep every bidder-specific keyword and not repeat pairs already present', function() {
    const moduleConfig = {
      params: {
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
          useSiteKeywords: true,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj({
      global: { site: { keywords: 'news,sport' } },
      bidder: {
        equativ: { site: { keywords: 'iid=8984466;webo_ctx=manual;webo_ctx=bar;other=1' } },
      },
    }, ['equativ']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ.site.keywords).to.equal(
      'iid=8984466;webo_ctx=manual;webo_ctx=bar;other=1;webo_ctx=foo;webo_ds=baz'
    );
  });

  it('should not set site.keywords if transmitPageDetail is denied for the module', function() {
    unregisterRules.push(registerActivityControl(ACTIVITY_TRANSMIT_PAGE_DETAIL, 'weborama test', (params) => {
      return params.componentName === 'weborama' ? { allow: false } : undefined;
    }));
    const moduleConfig = {
      params: {
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
          useSiteKeywords: true,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj({
      global: { site: { keywords: 'news,sport' } },
      bidder: {},
    }, ['equativ']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ?.site?.keywords).to.be.undefined;
    expect(reqBidsConfigObj.ortb2Fragments.global.site.keywords).to.equal('news,sport');
  });

  it('should allow a section to override the module option', function() {
    stubLocalStorage({
      [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: wamData },
    });
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
          useSiteKeywords: false,
        },
        weboUserDataConf: {
          accountId: 12345,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ.site.keywords).to.equal(
      'webo_cs=12;webo_cs=345;webo_audiences=qux'
    );
  });

  it('should respect sendToBidders', function() {
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
          sendToBidders: ['equativAlias'],
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ', 'equativAlias']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ).to.be.undefined;
    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativAlias.site.keywords).to.equal(
      'webo_ctx=foo;webo_ctx=bar;webo_ds=baz'
    );
  });

  it('should not send wam profile as site.keywords if transmitUfpd is denied for the bidder', function() {
    stubLocalStorage({
      [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: wamData },
    });
    unregisterRules.push(registerActivityControl(ACTIVITY_TRANSMIT_UFPD, 'weborama test', (params) => {
      return params.componentName === 'equativ' ? { allow: false } : undefined;
    }));
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        weboCtxConf: {
          token: 'foo',
          targetURL: 'https://prebid.org',
        },
        weboUserDataConf: {
          accountId: 12345,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ', 'equativAlias']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ.site.keywords).to.equal(
      'webo_ctx=foo;webo_ctx=bar;webo_ds=baz'
    );
    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativAlias.site.keywords).to.equal(
      'webo_ctx=foo;webo_ctx=bar;webo_ds=baz;webo_cs=12;webo_cs=345;webo_audiences=qux'
    );
  });

  describe('should not send wam profile as site.keywords if ufpd activities are denied', function() {
    const testcases = {
      'enrichUfpd for the module': () => registerActivityControl(ACTIVITY_ENRICH_UFPD, 'weborama test', (params) => {
        return params.componentName === 'weborama' ? { allow: false } : undefined;
      }),
      'transmitUfpd for a prebid server routing the bidder': () => {
        config.setConfig({
          s2sConfig: [{ enabled: true, bidders: ['equativ'] }, { enabled: false, bidders: ['equativAlias'] }],
        });
        return registerActivityControl(ACTIVITY_TRANSMIT_UFPD, 'weborama test', (params) => {
          return params.componentType === 'prebid' ? { allow: false } : undefined;
        });
      },
    };

    Object.entries(testcases).forEach(([label, denyRule]) => {
      it(`check ${label}`, function() {
        stubLocalStorage({
          [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: wamData },
        });
        unregisterRules.push(denyRule());
        const moduleConfig = {
          params: {
            useSiteKeywords: true,
            weboCtxConf: {
              token: 'foo',
              targetURL: 'https://prebid.org',
            },
            weboUserDataConf: {
              accountId: 12345,
            },
          },
        };
        const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ']);

        runAuction(moduleConfig, reqBidsConfigObj);

        expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ.site.keywords).to.equal(
          'webo_ctx=foo;webo_ctx=bar;webo_ds=baz'
        );
      });
    });

    it('check transmitUfpd only for prebid servers routing the bidder', function() {
      stubLocalStorage({
        [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: wamData },
      });
      unregisterRules.push(testcases['transmitUfpd for a prebid server routing the bidder']());
      const moduleConfig = {
        params: {
          useSiteKeywords: true,
          weboUserDataConf: {
            accountId: 12345,
          },
        },
      };
      const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativAlias']);

      runAuction(moduleConfig, reqBidsConfigObj);

      expect(reqBidsConfigObj.ortb2Fragments.bidder.equativAlias.site.keywords).to.equal(
        'webo_cs=12;webo_cs=345;webo_audiences=qux'
      );
    });
  });

  it('should not send sfbx lite profile as site.keywords', function() {
    const liteData = {
      lite_occupation: ['gérant', 'bénévole'],
    };
    stubLocalStorage({
      [DEFAULT_LOCAL_STORAGE_LITE_PROFILE_KEY]: { webo: liteData },
    });
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        sfbxLiteDataConf: {
          useSiteKeywords: true,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ).to.deep.equal({
      site: {
        ext: {
          data: liteData,
        },
      },
    });
  });

  it('should skip values containing the separator', function() {
    stubLocalStorage({
      [DEFAULT_LOCAL_STORAGE_USER_PROFILE_KEY]: { targeting: { webo_cs: ['a;b', 'c'] } },
    });
    const moduleConfig = {
      params: {
        useSiteKeywords: true,
        weboUserDataConf: {
          accountId: 12345,
        },
      },
    };
    const reqBidsConfigObj = buildReqBidsConfigObj(undefined, ['equativ']);

    runAuction(moduleConfig, reqBidsConfigObj);

    expect(reqBidsConfigObj.ortb2Fragments.bidder.equativ.site.keywords).to.equal('webo_cs=c');
  });
});
