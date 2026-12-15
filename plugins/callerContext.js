const {relPath, isInDirectory, TEST_DIR, getFreeName, getModuleName, getMetadata, PREBID_ROOT } = require('./utils.js');
const t = require('@babel/core').types;
const osPath = require('path');

const NAMES = {
  'src/ajax.js': {
    // these can include credentials, if the caller is allowed them
    credentials: ['ajax', 'ajaxBuilder', 'fetch', 'fetcherFactory'],
    // these use the caller only to decide whether to send the Referer header
    referrerOnly: ['sendBeacon', 'noCredsAjax', 'noCredsFetch'],
  }
}

/**
 * Count the distinct GVL ID declarations among `components`. A declaration may be a list of IDs;
 * lists with the same IDs count as one.
 */
function countGvlids(components) {
  return new Set(
    components.map(({gvlid}) => JSON.stringify(Array.isArray(gvlid) ? [...gvlid].sort((a, b) => a - b) : gvlid ?? null))
  ).size;
}

const warn = (() => {
  const shown = new Set();
  return function (message) {
    if (!shown.has(message)) {
      shown.add(message);
      console.warn(`WARNING: ${message}`);
    }
  }
})();

const getCallers = (() => {
  const cache = {};
  return function (filename) {
    if (!cache.hasOwnProperty(filename)) {
      const moduleName = getModuleName(osPath.resolve(PREBID_ROOT, filename));
      const components = getMetadata(moduleName)?.components;
      if (components != null && !components.length) {
        throw new Error(`Unexpected empty component list from metadata for '${moduleName}'`);
      }
      cache[filename] = {
        callers: (components ?? []).map(({componentName, componentType}) => [componentType, componentName]),
        multipleGvlids: countGvlids(components ?? []) > 1
      };
    }
    return cache[filename];
  }
})();

module.exports = function (api, options) {
  return {
    visitor: {
      ImportDeclaration(path, state) {
        /**
         * This replaces imports like:
         *
         * import {ajax} from 'src/ajax.js';
         *
         * With:
         *
         * import {ajax as __ajax0} from 'src/ajax.js';
         * const ajax = __ajax0.withCallers([['bidder', 'example']]);
         *
         * Using the importer's filename and the 'metadata' folder to decide the argument passed to `withCallers`.
         */

        if (isInDirectory(state.filename, TEST_DIR)) return;
        const relFilename = osPath.relative(PREBID_ROOT, state.filename);
        if (path.node.source?.value?.endsWith('.ts')) {
          throw new Error('callerContext must run after pbjsGlobals');
        }
        if (path.node.source?.value) {
          Object.entries(NAMES).forEach(([file, {credentials, referrerOnly}]) => {
            if (path.node.source.value === relPath(state.filename, file)) {
              path.node.specifiers.forEach((specifier) => {
                if (t.isImportNamespaceSpecifier(specifier)) {
                  warn(`File '${relFilename}' imports * from '${file}', so its requests cannot be associated with a module: they will not include credentials or the Referer header. Import names individually, or use one of the "qualified" variants of ajax / fetch / sendBeacon, instead.`);
                  return;
                }
                if (t.isImportSpecifier(specifier) && [...credentials, ...referrerOnly].includes(specifier.imported.name)) {
                  const name = specifier.imported.name;
                  const usesCredentials = credentials.includes(name);
                  const {callers, multipleGvlids} = getCallers(relFilename);
                  if (!callers.length) {
                    warn(`cannot determine moduleType/moduleName to associate with '${relFilename}'. If this is a new adapter it may need metadata to be updated. Requests made with '${name}' will not include ${usesCredentials ? 'credentials or ' : ''}the Referer header. Consider using one of the "qualified" variants of ajax / fetch / sendBeacon instead.`);
                  } else if (multipleGvlids && usesCredentials) {
                    warn(`more than one GVL ID is associated with '${relFilename}'. Credentials may be unexpectedly denied to requests made with '${name}'. Consider using one of the "qualified" or "noCreds" variants of ajax / fetch instead.`);
                  }
                  const repl = getFreeName(path, `__${name}`);
                  const node = api.parseSync(`const ${specifier.local.name} = ${repl}.withCallers(${JSON.stringify(callers)})`).program.body[0];
                  path.insertAfter(node);
                  specifier.local.name = repl;
                }
              })
            }
          })
        }
      }
    }
  };
};

module.exports.countGvlids = countGvlids;
