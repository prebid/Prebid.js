const path = require('path');

function useLocal(module) {
  return require.resolve(module, {
    paths: [
      __dirname
    ]
  })
}

module.exports = function (options = {}) {

  return {
    'presets': [
      [
        useLocal('@babel/preset-typescript'),
        {
          'onlyRemoveTypeImports': false,
        }
      ],
      [
        useLocal('@babel/preset-env'),
        {
          'modules': false,
        }
      ]
    ],
    'plugins': (() => {
      const plugins = [
        [path.resolve(__dirname, './plugins/pbjsGlobals.js'), options],
        [path.resolve(__dirname, './plugins/callerContext.js'), options],
        [path.resolve(__dirname, './plugins/gvlPurposes.js'), options],
        [useLocal('@babel/plugin-transform-runtime')],
      ];
      if (options.polyfills) {
        plugins.push([path.resolve(__dirname, './plugins/polyfills.js'), {
          ...options,
          output: path.resolve(__dirname, './build/dist/polyfills.json'),
        }])
      }
      return plugins;
    })(),
  }
}

/**
 * Whether the plugins enabled by `options` accumulate across files, and so need to be run on every
 * one of them: output cannot come from the cache, and unchanged files cannot be skipped.
 */
module.exports.needsAllFiles = (options = {}) => !!options.polyfills;
