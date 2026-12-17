/* eslint-disable no-console */
import { afterEach, beforeEach, describe, it } from 'mocha';
import { expect } from 'chai';
import path from 'node:path';
import { createRequire } from 'node:module';
import { transformSync } from '@babel/core';
import callerContext from '../../plugins/callerContext.js';

const { countGvlids } = callerContext;
const require = createRequire(import.meta.url);
const utilsPath = require.resolve('../../plugins/utils.js');
const pluginPath = require.resolve('../../plugins/callerContext.js');

describe('callerContext warnings', () => {
  const COMPONENTS = {
    single: [{ componentType: 'bidder', componentName: 'a', gvlid: 1 }],
    multiple: [{ componentType: 'bidder', componentName: 'a', gvlid: 1 }, { componentType: 'bidder', componentName: 'b', gvlid: 2 }]
  };
  const utils = require(utilsPath);
  const { getMetadata } = utils;
  const originalWarn = console.warn;
  let plugin, warnings;

  beforeEach(() => {
    warnings = [];
    console.warn = (msg) => warnings.push(msg);
    utils.getMetadata = (name) => COMPONENTS[name] ? { components: COMPONENTS[name] } : null;
    delete require.cache[pluginPath];
    plugin = require(pluginPath);
  });

  afterEach(() => {
    console.warn = originalWarn;
    utils.getMetadata = getMetadata;
    delete require.cache[pluginPath];
  });

  function transform(moduleName, imports) {
    return transformSync(`import ${imports} from '../src/ajax.js';`, {
      filename: path.join(utils.PREBID_ROOT, 'modules', `${moduleName}.js`),
      configFile: false,
      babelrc: false,
      plugins: [plugin]
    }).code;
  }

  ['ajax', 'ajaxBuilder', 'fetch', 'fetcherFactory', 'sendBeacon', 'noCredsAjax', 'noCredsFetch'].forEach(name => {
    it(`are not shown for ${name} when the caller is known`, () => {
      expect(transform('single', `{ ${name} }`)).to.include('withCallers([["bidder", "a"]])');
      expect(warnings).to.eql([]);
    });
  });

  ['ajax', 'ajaxBuilder', 'fetch', 'fetcherFactory'].forEach(name => {
    it(`mention credentials and Referer for ${name} when the caller is not known`, () => {
      transform('unknown', `{ ${name} }`);
      expect(warnings.length).to.equal(1);
      expect(warnings[0]).to.include(`'${name}' will not include credentials or the Referer header`);
      expect(warnings[0]).to.not.include('noCreds');
    });
    it(`mention credentials for ${name} when there are multiple GVL IDs`, () => {
      transform('multiple', `{ ${name} }`);
      expect(warnings.length).to.equal(1);
      expect(warnings[0]).to.include('Credentials may be unexpectedly denied');
      expect(warnings[0]).to.not.include('Referer');
    });
  });

  ['sendBeacon', 'noCredsAjax', 'noCredsFetch'].forEach(name => {
    it(`mention only Referer for ${name} when the caller is not known`, () => {
      transform('unknown', `{ ${name} }`);
      expect(warnings.length).to.equal(1);
      expect(warnings[0]).to.include(`'${name}' will not include the Referer header`);
    });
    it(`are not shown for ${name} when there are multiple GVL IDs`, () => {
      transform('multiple', `{ ${name} }`);
      expect(warnings).to.eql([]);
    });
  });

  it('cover each imported name', () => {
    transform('unknown', '{ noCredsAjax, ajax }');
    expect(warnings.length).to.equal(2);
  });

  it('are shown for namespace imports', () => {
    transform('single', '* as ajaxLib');
    expect(warnings.length).to.equal(1);
    expect(warnings[0]).to.include('will not include credentials or the Referer header');
  });
});

describe('callerContext countGvlids', () => {
  Object.entries({
    'a single component': [[{ gvlid: 1 }], 1],
    'components with the same GVL ID': [[{ gvlid: 1 }, { gvlid: 1 }], 1],
    'components with different GVL IDs': [[{ gvlid: 1 }, { gvlid: 2 }], 2],
    'a component without a GVL ID next to one with it': [[{ gvlid: 1 }, { gvlid: null }], 2],
    'components without GVL IDs': [[{ gvlid: null }, {}], 1],
    'components with the same list of GVL IDs': [[{ gvlid: [1, 2] }, { gvlid: [1, 2] }], 1],
    'components with the same GVL IDs in a different order': [[{ gvlid: [2, 1] }, { gvlid: [1, 2] }], 1],
    'components with different lists of GVL IDs': [[{ gvlid: [1, 2] }, { gvlid: [1, 3] }], 2],
    'a list next to a single GVL ID': [[{ gvlid: [1, 2] }, { gvlid: 1 }], 2],
  }).forEach(([t, [components, expected]]) => {
    it(`counts ${expected} for ${t}`, () => {
      expect(countGvlids(components)).to.equal(expected);
    });
  });
});
