const fs = require('fs');
const path = require('path');
const {parseArgs} = require('node:util');
const MANIFEST = 'package.json';
const { Transform } = require('node:stream');
const _ = require('lodash');
const PluginError = require('plugin-error');
const execaCmd = require('execa');
const submodules = require('./modules/.submodules.json').parentModules;
const {specsMatching} = require('./.github/workflows/scripts/browserMatrices.js');

const BOOLEAN_OPTIONS = [
  'nolint',
  'nolintfix',
  'lintWarnings',
  'sourceMaps',
  'manualEnable',
  'coverage',
  'https',
  'local',
  'fetch',
  'watch',
  'browserstack',
  'notest',
  'analytics',
  'ES5',
  'analyze',
  'polyfills',
];

const {values: argv, tokens} = parseArgs({
  strict: false,
  allowPositionals: true,
  tokens: true,
  options: {
    // boolean flags
    ...Object.fromEntries(BOOLEAN_OPTIONS.map((option) => [option, {type: 'boolean'}])),
    // string options
    host: {type: 'string'},
    file: {type: 'string'},
    files: {type: 'string'},
    modules: {type: 'string'},
    browsers: {type: 'string'},
    disable: {type: 'string'},
    enable: {type: 'string'},
    distUrlBase: {type: 'string'},
    bundleName: {type: 'string'},
    tag: {type: 'string'},
    out: {type: 'string'},
    against: {type: 'string'},
    report: {type: 'string'},
  },
});

// yargs mapped `--no-foo` to `foo: false` and camelized `--foo-bar` to
// `fooBar`; parseArgs does neither and keeps the literal keys. Replay the
// boolean option tokens to restore that: each boolean option is recognized
// under its declared name and its kebab-case form, negated or not, and the
// occurrence appearing last on the command line wins. Other flags are left
// exactly as parseArgs parsed them.
const booleanSpellings = new Map(BOOLEAN_OPTIONS.flatMap((option) => {
  const kebab = option.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  return [...new Set([option, kebab])].flatMap((name) => [
    [name, {option, negated: false}],
    [`no-${name}`, {option, negated: true}],
  ]);
}));
tokens.forEach((token) => {
  if (token.kind !== 'option') {
    return;
  }
  // Newer Node versions may normalize token.name for --no-* flags, so
  // match their original spelling. Reject malformed extra-dash prefixes.
  const rawOption = typeof token.rawName === 'string' && /^--[^-]/.test(token.rawName)
    ? token.rawName.slice(2)
    : undefined;
  const match = booleanSpellings.get(rawOption);
  if (!match || (match.negated && token.value !== undefined)) {
    return;
  }

  argv[match.option] = match.negated ? false : (token.value ?? true);
  if (token.name !== match.option) {
    delete argv[token.name];
  }
});

const PRECOMPILED_PATH = './dist/src';
const MODULE_PATH = './modules';
const BUILD_PATH = './build/dist';
const DEV_PATH = './build/dev';
const ANALYTICS_PATH = '../analytics';
const SOURCE_FOLDERS = [
  'src',
  'creative',
  'libraries',
  'modules',
  'test',
  'public'
];

// get only subdirectories that contain package.json with 'main' property
function isModuleDirectory(filePath) {
  try {
    const manifestPath = path.join(filePath, MANIFEST);
    if (fs.statSync(manifestPath).isFile()) {
      const module = require(manifestPath);
      return module && module.main;
    }
  } catch (error) {}
}

function getParentModule(module) {
  return Object.entries(submodules).find(([, children])=> children.includes(module))?.[0];
};

module.exports = {
  getSourceFolders() {
    return SOURCE_FOLDERS
  },
  /** The files that decide how sources are turned into `dist/src`, as absolute paths. */
  getBuildScripts() {
    const list = (dir, pattern) => fs.readdirSync(path.join(__dirname, dir))
      .filter(name => pattern.test(name))
      .sort()
      .map(name => path.join(__dirname, dir, name));
    return [
      ...list('.', /^(gulp.*\.js|babelConfig\.js|\.babelrc\.js|features\.json|tsconfig.*\.json)$/),
      ...list('plugins', /\.js$/)
    ];
  },
  getSourcePatterns() {
    return SOURCE_FOLDERS.flatMap(dir => [`./${dir}/**/*.js`, `./${dir}/**/*.mjs`, `./${dir}/**/*.ts`, `!./${dir}/**/*.d.ts`])
  },
  parseBrowserArgs: function (argv) {
    return (argv.browsers) ? argv.browsers.split(',') : [];
  },

  /**
   * The Vitest environment for each browsers.json entry that has `browserstack`, or for the ones named in `keys`, and
   * the spec files to run for an entry with `vitest.specsMatching`.
   */
  browserstackTargets(keys = [], browsers = require('./browsers.json')) {
    const available = Object.keys(browsers).filter(key => browsers[key].browserstack);
    const unknown = keys.filter(key => !available.includes(key));
    if (unknown.length) {
      throw new Error(`No BrowserStack settings for ${unknown.join(', ')}; browsers.json has them for ${available.join(', ')}`);
    }
    return (keys.length ? keys : available).map(key => {
      const bs = browsers[key].browserstack;
      return {
        key,
        shards: bs.vitest?.shards ?? 1,
        ...(bs.vitest?.specsMatching ? {files: specsMatching(bs.vitest.specsMatching, __dirname)} : {}),
        // undefined rather than left out, so that the caller's environment can't mix a device with a desktop OS
        env: bs.deviceName
          ? {VITEST_DEVICE: bs.deviceName, VITEST_OS: undefined, VITEST_OS_VERSION: bs.osVersion, VITEST_BROWSER: bs.browserName, VITEST_BROWSER_VERSION: undefined}
          : {VITEST_DEVICE: undefined, VITEST_OS: bs.os, VITEST_OS_VERSION: bs.osVersion, VITEST_BROWSER: bs.browserName, VITEST_BROWSER_VERSION: bs.browserVersion},
      };
    });
  },

  getArgModules() {
    var modules = (argv.modules || '')
      .split(',')
      .filter(module => !!module);

    try {
      if (modules.length === 1 && path.extname(modules[0]).toLowerCase() === '.json') {
        var moduleFile = modules[0];

        modules = JSON.parse(
          fs.readFileSync(moduleFile, 'utf8')
        );
      }
    } catch (e) {
      throw new PluginError('modules', 'failed reading: ' + argv.modules + '. Ensure the file exists and contains valid JSON.');
    }

    // we need to forcefuly include the parentModule if the subModule is present in modules list and parentModule is not present in modules list
    new Set(
      modules.map(getParentModule).filter(module => module != null && !modules.includes(module))
    ).forEach((module => modules.unshift(module)));
    return modules;
  },
  getParentModule,
  getModules: _.memoize(function(externalModules) {
    externalModules = externalModules || [];
    var internalModules;
    try {
      var absoluteModulePath = path.join(__dirname, MODULE_PATH);
      internalModules = fs.readdirSync(absoluteModulePath)
        .filter(file => (/^[^\.]+(\.js|\.tsx?)?$/).test(file))
        .reduce((memo, file) => {
          let moduleName = file.split(new RegExp('[.\\' + path.sep + ']'))[0];
          var modulePath = path.join(absoluteModulePath, file);
          let candidates;
          if (fs.lstatSync(modulePath).isDirectory()) {
            candidates = [
              path.join(modulePath, 'index.js'),
              path.join(modulePath, 'index.ts')
            ]
          } else {
            candidates = [modulePath]
          }
          const target = candidates.find(name => fs.existsSync(name));
          if (target) {
            modulePath = this.getPrecompiledPath(path.relative(__dirname, path.format({
              ...path.parse(target),
              base: null,
              ext: '.js'
            })));
            memo[modulePath] = moduleName;
          }
          return memo;
        }, {});
    } catch (err) {
      internalModules = {};
    }
    return Object.assign(externalModules.reduce((memo, module) => {
      try {
        // prefer internal project modules before looking at project dependencies
        var modulePath = require.resolve(module, {paths: ['./modules']});
        if (modulePath === '') modulePath = require.resolve(module);

        memo[modulePath] = module;
      } catch (err) {
        // do something
      }
      return memo;
    }, internalModules));
  }),
  getMetadataEntry(moduleName) {
    if (fs.existsSync(`./metadata/modules/${moduleName}.json`)) {
      return `${moduleName}.metadata`;
    } else {
      return null;
    }
  },
  getBuiltPath(dev, assetPath) {
    return path.join(__dirname, dev ? DEV_PATH : BUILD_PATH, assetPath)
  },

  getPrecompiledPath(filePath) {
    return path.resolve(filePath ? path.join(PRECOMPILED_PATH, filePath) : PRECOMPILED_PATH)
  },

  getCreativeRendererPath(renderer) {
    let path = 'creative-renderers';
    if (renderer != null) {
      path = `${path}/${renderer}.js`;
    }
    return this.getPrecompiledPath(path);
  },

  getBuiltModules: function(dev, externalModules) {
    var modules = this.getModuleNames(externalModules);
    if (Array.isArray(externalModules)) {
      modules = _.intersection(modules, externalModules);
    }
    return modules.map(name => this.getBuiltPath(dev, name + '.js'));
  },

  getBuiltPrebidCoreFile: function(dev) {
    return this.getBuiltPath(dev, 'prebid-core.js')
  },

  getModulePaths: function(externalModules) {
    var modules = this.getModules(externalModules);
    return Object.keys(modules);
  },

  getModuleNames: function(externalModules) {
    return _.values(this.getModules(externalModules));
  },

  nameModules: function(externalModules) {
    var modules = this.getModules(externalModules);
    return new Transform({
      objectMode: true,
      transform(file, enc, done) {
        file.named = modules[file.path] ? modules[file.path] : 'prebid';
        this.push(file);
        done();
      }
    })
  },

  /*
   * Get source files for analytics subdirectories in top-level `analytics`
   * directory adjacent to Prebid.js.
   * Invoke with gulp <task> --analytics
   * Returns an array of source files for inclusion in build process
   */
  getAnalyticsSources: function() {
    if (!argv.analytics) { return []; } // empty arrays won't affect a standard build

    const directoryContents = fs.readdirSync(ANALYTICS_PATH);
    return directoryContents
      .filter(file => isModuleDirectory(path.join(ANALYTICS_PATH, file)))
      .map(moduleDirectory => {
        const module = require(path.join(ANALYTICS_PATH, moduleDirectory, MANIFEST));
        return path.join(ANALYTICS_PATH, moduleDirectory, module.main);
      });
  },

  /*
   * Returns the babel options object necessary for allowing analytics packages
   * to have their own configs. Gets added to prebid's webpack config with the
   * flag --analytics
   */
  getAnalyticsOptions: function() {
    let options;

    if (argv.analytics) {
      // https://babeljs.io/docs/en/options#babelrcroots
      options = {
        babelrcRoots: ['.', ANALYTICS_PATH],
      }
    }

    return options;
  },
  getDisabledFeatures() {
    function parseFlags(input) {
      return input
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s);
    }
    const disabled = parseFlags(argv.disable || '');
    const enabled = parseFlags(argv.enable || '');
    if (!argv.disable) {
      disabled.push('GREEDY');
    }
    return disabled.filter(feature => !enabled.includes(feature));
  },
  getTestDisableFeatures() {
    // test with all features disabled with exceptions for logging, as tests often assert logs
    return require('./features.json').filter(f => f !== 'LOG_ERROR' && f !== 'LOG_NON_ERROR')
  },
  execaTask(cmd) {
    return () => execaCmd.shell(cmd, {stdio: 'inherit'});
  },
  argv,
  BOOLEAN_OPTIONS
};
