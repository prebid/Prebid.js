import { renderer } from '../../../creative/crossDomain.js';
import {
  ERROR_EXCEPTION,
  EVENT_AD_RENDER_FAILED, EVENT_AD_RENDER_SUCCEEDED,
  MESSAGE_EVENT,
  MESSAGE_REQUEST,
  MESSAGE_RESPONSE
} from '../../../creative/constants.js';

describe('cross-domain creative', () => {
  const ORIGIN = 'https://example.com';
  let win, top, renderAd, messages, channelMessages, mkIframe, consoleErrorStub, appendedFrames;

  function appendToBody(el) {
    if (el.tagName === 'IFRAME') {
      appendedFrames.push(el);
    }
    return document.body.appendChild(el);
  }

  beforeEach(() => {
    consoleErrorStub = sinon.stub(console, 'error');
    appendedFrames = [];
    messages = [];
    channelMessages = [];
    mkIframe = sinon.stub();
    top = {
      frames: {}
    };
    top.top = top;
    win = {
      top,
      frames: {},
      document: {
        body: {
          appendChild: sinon.stub(),
        },
        createElement: sinon.stub().callsFake(tagname => {
          switch (tagname.toLowerCase()) {
            case 'a':
              return document.createElement('a');
            case 'iframe': {
              return mkIframe();
            }
          }
        })
      },
      parent: {
        parent: top,
        frames: { '__pb_locator__': {} },
        postMessage: sinon.stub().callsFake((payload, targetOrigin, transfer) => {
          messages.push({ payload: JSON.parse(payload), targetOrigin, transfer });
          if (messages.length === 1) {
            transfer[0].onmessage = sinon.stub().callsFake((ev) => {
              channelMessages.push({ payload: JSON.parse(ev.data), transfer: ev.ports });
            });
          }
        })
      }
    };
    renderAd = (...args) => renderer(win)(...args);
  });

  afterEach(() => {
    consoleErrorStub.restore();
    appendedFrames.forEach(frame => frame.remove());
  });

  function waitFor(predicate, timeout = 1000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const to = setTimeout(() => {
        if (!settled) {
          settle(reject, new Error('timeout'));
        }
      }, timeout);
      function settle(fn, arg) {
        settled = true;
        clearTimeout(to);
        fn(arg);
      }
      function check() {
        setTimeout(() => {
          if (settled) return;
          let done;
          try {
            done = predicate();
          } catch (e) {
            settle(reject, e);
            return;
          }
          if (done) {
            settle(resolve);
          } else {
            check();
          }
        }, 50);
      }
      check();
    });
  }

  it('derives postMessage target origin from pubUrl ', () => {
    renderAd({ pubUrl: 'https://domain.com:123/path' });
    expect(messages[0].targetOrigin).to.eql('https://domain.com:123');
  });

  [null, undefined, 'about:blank'].forEach(pubUrl => {
    it(`uses * if allowNullOrigin and pubUrl is ${pubUrl}`, () => {
      renderAd({ pubUrl, allowNullOrigin: true });
      expect(messages[0].targetOrigin).to.eql('*');
    });
  });

  Object.entries({
    relative: '/path',
    missing: undefined
  }).forEach(([t, pubUrl]) => {
    it(`resolves ${t} pubUrl against the creative's location`, () => {
      renderAd({ pubUrl });
      expect(messages[0].targetOrigin).to.eql(window.location.origin);
    });
  });

  it('echoes back token, if provided', () => {
    renderAd({ pubUrl: 'https://domain.com:123/path', token: 'foo' });
    expect(messages[0].payload.token).to.eql('foo');
  });

  describe('when there are multiple ancestors', () => {
    let target;
    beforeEach(() => {
      target = win.parent;
      win.parent = {
        top,
        frames: {},
        parent: {
          ...target,
          parent: {
            top,
            frames: { '__pb_locator__': {} },
            parent: {
              top,
              frames: {}
            },
          }
        }
      };
    });
    Object.entries({
      'throws': () => { throw new DOMException(); },
      'does not throw': () => ({})
    }).forEach(([t, getFrames]) => {
      describe(`when an ancestor ${t}`, () => {
        beforeEach(() => {
          Object.defineProperty(win.parent.parent.parent.parent, 'frames', { get: getFrames });
        });
        it('posts message to the first ancestor with __pb_locator__ child', () => {
          renderAd({ pubUrl: 'https://www.example.com' });
          expect(messages.length).to.eql(1);
        });

        it('posts message to the given parent, if provided', () => {
          delete win.parent.parent.frames['__pb_locator__'];
          renderAd({ pubUrl: 'https://www.example.com', parent: 2 });
          expect(messages.length).to.eql(1);
        });
      });
    });
    it('posts to the immediate parent when no ancestor has __pb_locator__', () => {
      win.parent.parent.frames = {};
      delete win.parent.parent.parent.frames['__pb_locator__'];
      win.parent.parent.parent.parent.parent = top;
      const parentMessages = [];
      win.parent.postMessage = (payload) => parentMessages.push(payload);
      renderAd({ pubUrl: 'https://www.example.com' });
      expect(parentMessages.length).to.eql(1);
    });
    describe('__pb_locator__ cannot be found', () => {
      beforeEach(() => {
        Object.defineProperty(win.parent.parent, 'frames', {
          get() {
            throw new DOMException();
          }
        });
      });
      it('posts to first restricted parent', () => {
        renderAd({ pubUrl: 'https://www.example.com' });
        expect(messages.length).to.eql(1);
      });
      it('posts to given target, if provided', () => {
        renderAd({ pubUrl: 'https://www.example.com', parent: 2 });
        expect(messages.length).to.eql(1);
      });
    });

    describe('when parent is given', () => {
      let received;

      // cross-origin windows throw on lookups of names that are not child frames
      function crossOrigin(frames) {
        return new Proxy(frames, {
          get(target, prop) {
            if (!Object.prototype.hasOwnProperty.call(target, prop)) {
              throw new DOMException('Blocked a frame from accessing a cross-origin frame', 'SecurityError');
            }
            return target[prop];
          }
        });
      }

      Object.entries({
        'same-origin': (frames) => frames,
        'cross-origin': crossOrigin
      }).forEach(([t, wrapFrames]) => {
        describe(`and ancestors are ${t}`, () => {
          beforeEach(() => {
            received = [];
            let depth = 0;
            for (let w = win.parent; w != null; w = w.parent) {
              const d = ++depth;
              w.frames = wrapFrames(w.frames);
              w.postMessage = () => received.push(d);
            }
          });

          [1, 2, 3].forEach(parent => {
            it(`posts to ancestor #${parent}`, () => {
              renderAd({ pubUrl: ORIGIN, parent });
              expect(received).to.eql([parent]);
            });
          });
        });
      });
    });
  });

  it('passes any extra arguments as options', () => {
    renderAd({ adId: '123', clickUrl: 'https://click-url.com', viewUrl: 'https://view-url.com', pubUrl: ORIGIN, extra: 'arg' });
    expect(messages[0].payload).to.eql({
      message: MESSAGE_REQUEST,
      adId: '123',
      options: {
        clickUrl: 'https://click-url.com',
        viewUrl: 'https://view-url.com',
        extra: 'arg'
      }
    });
  });

  it('runs scripts inserted through iframe srcdoc', (done) => {
    const iframe = document.createElement('iframe');
    appendedFrames.push(iframe);
    iframe.setAttribute('srcdoc', '<script>window.ran = true;</script>');
    iframe.onload = function () {
      expect(iframe.contentWindow.ran).to.be.true;
      iframe.remove();
      done();
    };
    document.body.appendChild(iframe);
  });

  [
    {
      desc: 'a token',
      token: 'test',
      getMessage(index) {
        return index === 0 ? messages[0] : channelMessages[index - 1];
      },
      reply(msg) {
        messages[0].transfer[0].postMessage(JSON.stringify(msg));
      }
    },
    {
      desc: 'no token',
      getMessage(index) {
        return messages[index];
      },
      reply(msg, index = 0) {
        messages[index].transfer[0].postMessage(JSON.stringify(msg));
      }
    }
  ].forEach(({ desc, getMessage, reply, token }) => {
    describe(`when ${desc} is provided`, () => {
      function render(args) {
        return renderAd(Object.assign({ token }, args));
      }
      describe('listens and', () => {
        [
          { desc: 'without a message type', data: { adId: '123' } },
          { desc: 'with another message type', data: { message: 'other', adId: '123' } },
          { desc: 'for another ad', data: { message: MESSAGE_RESPONSE, adId: 'other' } }
        ].forEach(({ desc, data }) => {
          it(`ignores a response ${desc}`, () => {
            const channel = { port1: {}, port2: {} };
            const messageChannel = sinon.stub(window, 'MessageChannel').returns(channel);
            try {
              render({ adId: '123', pubUrl: ORIGIN });
              // Invoke the registered handler so the negative assertion follows message processing.
              channel.port1.onmessage({ data: JSON.stringify({ ...data, ad: 'markup' }) });
              sinon.assert.notCalled(mkIframe);
              sinon.assert.notCalled(consoleErrorStub);
              expect(messages).to.have.lengthOf(1);
              expect(channelMessages).to.have.lengthOf(0);
            } finally {
              messageChannel.restore();
            }
          });
        });

        it('signals AD_RENDER_FAILED on exceptions', () => {
          mkIframe.callsFake(() => { throw new Error('error message'); });
          render({ adId: '123', pubUrl: ORIGIN });
          reply({ message: MESSAGE_RESPONSE, adId: '123', ad: 'markup' });
          return waitFor(() => getMessage(1)?.payload).then(() => {
            expect(getMessage(1).payload).to.eql({
              message: MESSAGE_EVENT,
              adId: '123',
              event: EVENT_AD_RENDER_FAILED,
              info: {
                reason: ERROR_EXCEPTION,
                message: 'error message'
              }
            });
          });
        });

        it('waits for DOMContentLoaded before setting up the renderer while the document is loading', () => {
          win.document.readyState = 'loading';
          win.document.addEventListener = sinon.stub();
          mkIframe.callsFake(() => document.createElement('iframe'));
          render({ adId: '123', pubUrl: ORIGIN });
          reply({ message: MESSAGE_RESPONSE, adId: '123', renderer: '' });
          return waitFor(() => win.document.addEventListener.called).then(() => {
            sinon.assert.calledWith(win.document.addEventListener, 'DOMContentLoaded', sinon.match.func);
            sinon.assert.notCalled(mkIframe);
            win.document.addEventListener.args[0][1]();
            sinon.assert.calledOnce(mkIframe);
            sinon.assert.calledOnce(win.document.body.appendChild);
          });
        });

        describe('messages received during startup', () => {
          let channel, frame, listener, resolveRender;

          beforeEach(() => {
            channel = new MessageChannel();
            listener = sinon.spy();
            const rendered = new Promise(resolve => { resolveRender = resolve; });
            frame = {
              setAttribute: sinon.stub(),
              contentWindow: {
                document: {
                  createElement: sinon.stub().returns({}),
                  body: { appendChild: sinon.stub() }
                },
                Promise,
                render: sinon.stub().callsFake((data, { onMessage }) => {
                  onMessage(listener);
                  return rendered;
                })
              }
            };
            mkIframe.returns(frame);
          });

          afterEach(() => {
            channel.port1.close();
            channel.port2.close();
          });

          ['loading', 'complete'].forEach(readyState => {
            it(`delivers queued messages in order before render resolves when the document is ${readyState}`, () => {
              win.document.readyState = readyState;
              win.document.addEventListener = sinon.stub();
              // Capture the receiving port so delivery and both startup stages can be controlled independently.
              const channelStub = sinon.stub(window, 'MessageChannel').returns(channel);
              try {
                render({ adId: '123', pubUrl: ORIGIN });
              } finally {
                channelStub.restore();
              }
              const receive = data => channel.port1.onmessage({ data: JSON.stringify(data) });
              const response = { message: MESSAGE_RESPONSE, adId: '123', renderer: '' };
              const first = { message: 'first' };
              const second = { message: 'second' };
              const third = { message: 'third' };

              receive(response);
              receive(first);
              if (readyState === 'loading') {
                sinon.assert.notCalled(mkIframe);
                win.document.addEventListener.getCall(0).args[1]();
              }
              receive(second);
              receive(response);
              sinon.assert.notCalled(listener);
              sinon.assert.notCalled(frame.contentWindow.render);
              sinon.assert.calledOnce(mkIframe);

              frame.onload();
              expect(listener.args).to.eql([[first], [second], [response]]);
              receive(third);
              expect(listener.args).to.eql([[first], [second], [response], [third]]);
              sinon.assert.calledOnce(frame.contentWindow.render);
              expect(getMessage(1)).to.not.exist;

              resolveRender();
              return waitFor(() => getMessage(1)?.payload).then(() => {
                expect(getMessage(1).payload.event).to.equal(EVENT_AD_RENDER_SUCCEEDED);
              });
            });
          });
        });

        describe('renderer', () => {
          beforeEach(() => {
            win.document.createElement.callsFake(document.createElement.bind(document));
            win.document.body.appendChild.callsFake(appendToBody);
          });

          function replyWithInvalidMessages() {
            messages[0].transfer[0].postMessage('{');
            [null, true, false, 0, 123, 'response', [], [MESSAGE_RESPONSE]].forEach(data => reply(data));
          }

          it('ignores malformed and non-object messages before accepting a valid response', () => {
            const renderSpy = window._render = sinon.spy();
            render({ adId: '123', pubUrl: ORIGIN });
            replyWithInvalidMessages();
            reply({ message: MESSAGE_RESPONSE, adId: 'other', renderer: '' });
            reply({ adId: '123' });
            reply({
              message: MESSAGE_RESPONSE,
              adId: '123',
              renderer: 'window.render = window.parent._render'
            });
            return waitFor(() => renderSpy.called && getMessage(1)?.payload).then(() => {
              sinon.assert.calledOnce(renderSpy);
              sinon.assert.calledOnce(win.document.body.appendChild);
              expect(getMessage(1).payload.event).to.equal(EVENT_AD_RENDER_SUCCEEDED);
              expect(getMessage(2)).to.not.exist;
            }).finally(() => {
              delete window._render;
            });
          });

          it('ignores malformed and non-object follow-up messages', () => {
            const listener = window._listener = sinon.spy();
            const followUp = { message: 'valid', value: 123 };
            render({ adId: '123', pubUrl: ORIGIN });
            reply({
              message: MESSAGE_RESPONSE,
              adId: '123',
              renderer: 'window.render = function(_, {onMessage}) { onMessage(window.parent._listener) }'
            });
            return waitFor(() => getMessage(1)?.payload).then(() => {
              replyWithInvalidMessages();
              reply(followUp);
              return waitFor(() => listener.called);
            }).then(() => {
              expect(listener.args).to.eql([[followUp]]);
              expect(getMessage(2)).to.not.exist;
            }).finally(() => {
              delete window._listener;
            });
          });

          ['</script>', '</ScRiPt >', '</script><script>window.unexpected = true</script>'].forEach(text => {
            it(`preserves literal ${JSON.stringify(text)} in renderer JavaScript`, () => {
              const renderSpy = window._render = sinon.spy();
              render({ adId: '123', pubUrl: ORIGIN });
              reply({
                message: MESSAGE_RESPONSE,
                adId: '123',
                renderer: `window.render = function() { window.parent._render(${JSON.stringify(text)}) }`
              });
              return waitFor(() => getMessage(1)?.payload).then(() => {
                sinon.assert.calledOnceWithExactly(renderSpy, text);
                expect(getMessage(1).payload.event).to.equal(EVENT_AD_RENDER_SUCCEEDED);
                const rendererWindow = appendedFrames[0].contentWindow;
                expect(rendererWindow.unexpected).to.be.undefined;
                expect(rendererWindow.document.scripts).to.have.length(1);
              }).finally(() => {
                delete window._render;
              });
            });
          });

          it('marks the renderer frame so the native renderer keeps it when replacing markup', () => {
            window._render = sinon.stub();
            render({ adId: '123', pubUrl: ORIGIN });
            reply({
              message: MESSAGE_RESPONSE,
              adId: '123',
              renderer: 'window.render = window.parent._render'
            });
            return waitFor(() => window._render.called).then(() => {
              // creative/renderers/native/renderer.js finds its own frame with this selector
              expect(appendedFrames[0].matches('iframe[srcdoc*="render"]')).to.be.true;
            }).finally(() => {
              delete window._render;
            });
          });

          it('sets up and runs renderer', () => {
            window._render = sinon.stub();
            const data = {
              message: MESSAGE_RESPONSE,
              adId: '123',
              renderer: 'window.render = window.parent._render'
            };
            render({ adId: '123', pubUrl: ORIGIN });
            reply(data);
            return waitFor(() => window._render.args.length).then(() => {
              sinon.assert.calledWith(window._render, data, sinon.match.any, win);
            }).finally(() => {
              delete window._render;
            });
          });

          Object.entries({
            'throws (w/error)': ['window.render = function() { throw new Error("msg") }'],
            'throws (w/reason)': ['window.render = function() { throw {reason: "other", message: "msg"}}', 'other'],
            'is missing': [null, ERROR_EXCEPTION, null],
            'rejects (w/error)': ['window.render = function() { return Promise.reject(new Error("msg")) }'],
            'rejects (w/reason)': ['window.render = function() { return Promise.reject({reason: "other", message: "msg"}) }', 'other'],
          }).forEach(([t, [renderer, reason = ERROR_EXCEPTION, message = 'msg']]) => {
            it(`signals AD_RENDER_FAILED on renderer that ${t}`, () => {
              render({ adId: '123', pubUrl: ORIGIN });
              reply({
                message: MESSAGE_RESPONSE,
                adId: '123',
                renderer
              });
              return waitFor(() => getMessage(1)?.payload).then(() => {
                sinon.assert.match(getMessage(1).payload, {
                  adId: '123',
                  message: MESSAGE_EVENT,
                  event: EVENT_AD_RENDER_FAILED,
                  info: {
                    reason,
                    message: sinon.match(val => message == null || message === val)
                  }
                });
              });
            });
          });

          it('signals AD_RENDER_SUCCEEDED when renderer resolves', () => {
            render({ adId: '123', pubUrl: ORIGIN });
            reply({
              message: MESSAGE_RESPONSE,
              adId: '123',
              renderer: 'window.render = function() { return new Promise((resolve) => { window.parent._resolve = resolve })}'
            });
            return waitFor(() => window._resolve).then(() => {
              expect(getMessage(1)).to.not.exist;
              window._resolve();
              return waitFor(() => getMessage(1)?.payload);
            }).then(() => {
              sinon.assert.match(getMessage(1).payload, {
                adId: '123',
                message: MESSAGE_EVENT,
                event: EVENT_AD_RENDER_SUCCEEDED
              });
            }).finally(() => {
              delete window._resolve;
            });
          });

          it('is provided a sendMessage', () => {
            render({ adId: '123', pubUrl: ORIGIN });
            reply({
              adId: '123',
              message: MESSAGE_RESPONSE,
              renderer: 'window.render = function(_, {sendMessage}) { sendMessage("test", {"foo": "bar"}) }'
            });
            return waitFor(() => getMessage(1)?.payload).then(() => {
              sinon.assert.match(getMessage(1).payload, {
                adId: '123',
                message: 'test',
                foo: 'bar'
              });
            });
          });

          it('does not render again on a second response', () => {
            const response = {
              adId: '123',
              message: MESSAGE_RESPONSE,
              renderer: 'window.render = function() {}'
            };
            render({ adId: '123', pubUrl: ORIGIN });
            reply(response);
            return waitFor(() => getMessage(1)?.payload).then(() => {
              reply(response);
              return new Promise((resolve) => setTimeout(resolve, 200));
            }).then(() => {
              sinon.assert.calledOnce(win.document.body.appendChild);
              expect(getMessage(2)).to.not.exist;
            });
          });

          it('signals AD_RENDER_FAILED when an onMessage listener throws', () => {
            render({ adId: '123', pubUrl: ORIGIN });
            reply({
              adId: '123',
              message: MESSAGE_RESPONSE,
              renderer: 'window.render = function(_, {onMessage}) { onMessage(function() { throw new Error("listener error") }) }'
            });
            return waitFor(() => getMessage(1)?.payload).then(() => {
              reply({ message: 'other' });
              return waitFor(() => getMessage(2)?.payload);
            }).then(() => {
              expect(getMessage(2).payload).to.eql({
                message: MESSAGE_EVENT,
                adId: '123',
                event: EVENT_AD_RENDER_FAILED,
                info: {
                  reason: ERROR_EXCEPTION,
                  message: 'listener error'
                }
              });
            });
          });

          it('is provided an onMessage that receives every message following the response', () => {
            const listener = window._listener = sinon.stub();
            const response = {
              adId: '123',
              message: MESSAGE_RESPONSE,
              renderer: 'window.render = function(_, {onMessage}) { onMessage(function(data) { window.parent._listener(data) }) }'
            };
            render({ adId: '123', pubUrl: ORIGIN });
            reply(response);
            return waitFor(() => getMessage(1)?.payload).then(() => {
              reply({ message: 'other', foo: 'bar' });
              reply(response);
              return waitFor(() => listener.callCount === 2);
            }).then(() => {
              expect(listener.args.map(([data]) => data)).to.eql([
                { message: 'other', foo: 'bar' },
                response
              ]);
              sinon.assert.calledOnce(win.document.body.appendChild);
            }).finally(() => {
              delete window._listener;
            });
          });
        });
      });
    });
  });

  describe('message routing', () => {
    beforeEach(() => {
      win.document.createElement.callsFake(document.createElement.bind(document));
      win.document.body.appendChild.callsFake(appendToBody);
    });

    function renderAndSend(token) {
      renderAd({ adId: '123', pubUrl: ORIGIN, token });
      messages[0].transfer[0].postMessage(JSON.stringify({
        adId: '123',
        message: MESSAGE_RESPONSE,
        renderer: 'window.render = function(_, {sendMessage}) { sendMessage("test", {foo: "bar"}) }'
      }));
    }

    it('sends follow-up messages over the request channel, without the token, when a token is provided', () => {
      renderAndSend('test');
      return waitFor(() => channelMessages.length === 2).then(() => {
        expect(messages.length).to.equal(1);
        expect(messages[0].payload.token).to.equal('test');
        channelMessages.forEach(({ payload }) => expect(payload).to.not.have.property('token'));
      });
    });

    it('accepts replies through the sendMessage callback when no token is provided', () => {
      const replyListener = window._reply = sinon.stub();
      renderAd({ adId: '123', pubUrl: ORIGIN });
      messages[0].transfer[0].postMessage(JSON.stringify({
        adId: '123',
        message: MESSAGE_RESPONSE,
        renderer: 'window.render = function(_, {sendMessage}) { sendMessage("test", {}, function(ev) { window.parent._reply(ev.data) }) }'
      }));
      return waitFor(() => messages[1]?.payload).then(() => {
        messages[1].transfer[0].postMessage(JSON.stringify('response'));
        return waitFor(() => replyListener.called);
      }).then(() => {
        sinon.assert.calledWith(replyListener, JSON.stringify('response'));
      }).finally(() => {
        delete window._reply;
      });
    });

    it('signals AD_RENDER_FAILED when a sendMessage callback throws, when no token is provided', () => {
      renderAd({ adId: '123', pubUrl: ORIGIN });
      messages[0].transfer[0].postMessage(JSON.stringify({
        adId: '123',
        message: MESSAGE_RESPONSE,
        renderer: 'window.render = function(_, {sendMessage}) { sendMessage("test", {}, function() { throw new Error("reply error") }) }'
      }));
      return waitFor(() => messages.length === 3).then(() => {
        messages[1].transfer[0].postMessage(JSON.stringify('response'));
        return waitFor(() => messages.length === 4);
      }).then(() => {
        expect(messages[3].payload).to.eql({
          message: MESSAGE_EVENT,
          adId: '123',
          event: EVENT_AD_RENDER_FAILED,
          info: {
            reason: ERROR_EXCEPTION,
            message: 'reply error'
          }
        });
      });
    });

    it('ignores replies to messages sent without a callback, when no token is provided', () => {
      renderAd({ adId: '123', pubUrl: ORIGIN });
      messages[0].transfer[0].postMessage(JSON.stringify({
        adId: '123',
        message: MESSAGE_RESPONSE,
        renderer: 'window.render = function(_, {sendMessage}) { sendMessage("test", {}) }'
      }));
      return waitFor(() => messages.length === 3).then(() => {
        messages[1].transfer[0].postMessage(JSON.stringify('response'));
        return new Promise((resolve) => setTimeout(resolve, 200));
      }).then(() => {
        expect(messages.length).to.equal(3);
      });
    });

    it('sends each message on its own channel when no token is provided', () => {
      renderAndSend();
      return waitFor(() => messages.length === 3).then(() => {
        expect(channelMessages).to.eql([]);
        const ports = messages.map(({ transfer }) => transfer[0]);
        expect(new Set(ports).size).to.equal(3);
        messages.forEach(({ payload }) => expect(payload).to.not.have.property('token'));
      });
    });

    [undefined, 'test'].forEach(token => {
      describe(`sendMessage callbacks ${token == null ? 'without' : 'with'} a token`, () => {
        let render;

        beforeEach(() => {
          render = sinon.stub();
          const frame = {
            setAttribute: sinon.stub(),
            contentWindow: {
              // the renderer source is injected as a script element into the frame's document
              document: {
                createElement: sinon.stub().returns({}),
                body: { appendChild: sinon.stub() }
              },
              Promise,
              render
            }
          };
          win.document.createElement.callsFake(() => frame);
          win.document.body.appendChild.callsFake(() => frame.onload());
        });

        async function initialize() {
          renderAd({ adId: '123', pubUrl: ORIGIN, token });
          messages[0].transfer[0].postMessage(JSON.stringify({ message: MESSAGE_RESPONSE, adId: '123' }));
          await waitFor(() => render.called);
          return render.firstCall.args[1];
        }

        function requests() {
          return (token == null ? messages : channelMessages).filter(({ payload }) => payload.message === 'test');
        }

        it('routes concurrent replies to their own callbacks, even out of order', async () => {
          const { sendMessage } = await initialize();
          const first = sinon.stub();
          const second = sinon.stub();
          const payload = Object.freeze({ foo: 'bar' });
          sendMessage('test', payload, first);
          sendMessage('test', payload, second);
          await waitFor(() => requests().length === 2);
          const [one, two] = requests();
          expect(one.payload).to.eql({ message: 'test', adId: '123', foo: 'bar' });
          expect(two.payload).to.eql(one.payload);
          two.transfer[0].postMessage(JSON.stringify({ response: 'second' }));
          await waitFor(() => second.called);
          sinon.assert.notCalled(first);
          one.transfer[0].postMessage('first response');
          await waitFor(() => first.called);
          sinon.assert.calledOnce(first);
          sinon.assert.calledOnce(second);
          expect(first.firstCall.args[0].data).to.equal('first response');
          expect(second.firstCall.args[0].data).to.equal(JSON.stringify({ response: 'second' }));
        });

        it('delivers every reply on a callback port', async () => {
          const { sendMessage } = await initialize();
          const callback = sinon.stub();
          sendMessage('test', {}, callback);
          await waitFor(() => requests().length === 1);
          requests()[0].transfer[0].postMessage('one');
          requests()[0].transfer[0].postMessage('two');
          await waitFor(() => callback.callCount === 2);
          expect(callback.args.map(([event]) => event.data)).to.eql(['one', 'two']);
        });

        it('keeps callback replies separate from unsolicited messages', async () => {
          const { sendMessage, onMessage } = await initialize();
          const callback = sinon.stub();
          const listener = sinon.stub();
          onMessage(listener);
          sendMessage('test', {}, callback);
          await waitFor(() => requests().length === 1);
          requests()[0].transfer[0].postMessage('response');
          await waitFor(() => callback.called);
          sinon.assert.notCalled(listener);
          messages[0].transfer[0].postMessage(JSON.stringify({ message: 'push' }));
          await waitFor(() => listener.called);
          sinon.assert.calledOnceWithExactly(listener, { message: 'push' });
        });

        it('signals AD_RENDER_FAILED when a callback throws', async () => {
          const { sendMessage } = await initialize();
          sendMessage('test', {}, () => { throw new Error('reply error'); });
          await waitFor(() => requests().length === 1);
          requests()[0].transfer[0].postMessage('response');
          const failure = () => (token == null ? messages : channelMessages)
            .find(({ payload }) => payload.event === EVENT_AD_RENDER_FAILED);
          await waitFor(failure);
          expect(failure().payload).to.eql({
            message: MESSAGE_EVENT,
            adId: '123',
            event: EVENT_AD_RENDER_FAILED,
            info: { reason: ERROR_EXCEPTION, message: 'reply error' }
          });
        });
      });
    });
  });
});
