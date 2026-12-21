/* eslint-disable no-console */
'use strict';

var _ = require('lodash');
var argv = require('./gulpHelpers.js').argv;
var gulp = require('gulp');
var PluginError = require('plugin-error');
// gulplog available transitively via gulp-cli
var log = require('gulplog');
var connect = require('gulp-connect');
var webpack = require('webpack');
var webpackStream = require('webpack-stream');
var gulpClean = require('gulp-clean');
var webpackConfig = require('./webpack.conf.js');
const standaloneConfig = require('./webpack.standalone.js');
const {bundler: makeBundlerConfig, manifest: makeManifestConfig} = require('./web-bundler/webpack.bundler.js');
var helpers = require('./gulpHelpers.js');
const execaTask = helpers.execaTask;
var concat = require('gulp-concat');
var replace = require('gulp-replace');
const execaCmd = require('execa');
const { Transform, PassThrough } = require('node:stream');
var fs = require('fs');
var jsEscape = require('gulp-js-escape');
const path = require('path');
const {minify} = require('terser');
const Vinyl = require('vinyl');
const { disclosureSummary } = require('./gulp.disclosureSummary.js');
const rename = require('gulp-rename');
const merge = require('merge-stream');
const { resolveDependencies } = require('./web-bundler/dependencies.mjs');
const { getChecksum, getManifest, splitMetadataManifest } = require('./web-bundler/manifest.mjs');
const { injector } = require('./web-bundler/buildOptionsInjector.mjs');

var prebid = require('./package.json');
var port = 9999;
const INTEG_SERVER_HOST = argv.host ? argv.host : 'localhost';
const INTEG_SERVER_PORT = 4444;
const { spawn } = require('child_process');
const TerserPlugin = require('terser-webpack-plugin');

const {precompile, precompiledState} = require('./gulp.precompilation.js');
const {tsConsumer, TS_MIN, TS_CURRENT} = require('./gulp.consumerTypes.js');
const {buildSchemas} = require('./gulp.schema.js');
const {checkSchemaTask, reuseSchemasTask} = require('./gulp.schemaCompat.js');

// these modules must be explicitly listed in --modules to be included in the build, won't be part of "all" modules
var explicitModules = [
  'pre1api'
];

// all the following functions are task functions
function bundleToStdout() {
  nodeBundle().then(file => console.log(file));
}
bundleToStdout.displayName = 'bundle-to-stdout';

function clean() {
  return gulp.src(['build', 'dist'], {
    read: false,
    allowEmpty: true
  })
    .pipe(gulpClean());
}

/**
 * Clear the build caches under `.cache`. Nothing in a normal workflow needs this - they are keyed
 * on file contents and on build configuration, so ordinary edits invalidate them on their own,
 * and `clean` deliberately leaves them alone.
 *
 * It is for changes to the build system itself: the babel plugins under `plugins/`,
 * `babelConfig.js`, a `@babel/*` bump. Those change the output without changing anything the
 * caches can see. See the header of gulp.precompilation.js for what forgetting looks like.
 *
 * It also removes the record that lets the next precompile keep `dist/src` and rewrite only what
 * changed, so that the next precompile transpiles every file again.
 *
 * `build-release` and `prepare-release` run it first, so a published build never depends on the
 * cache key being complete.
 */
function cleanCache() {
  return gulp.src(['.cache', precompiledState()], {
    read: false,
    allowEmpty: true
  })
    .pipe(gulpClean());
}
cleanCache.displayName = 'clean-cache';

function requireNodeVersion(version) {
  return (done) => {
    const [major] = process.versions.node.split('.');

    if (major < version) {
      throw new Error(`This task requires Node v${version}`)
    }

    done();
  }
}

// Dependant task for building postbid. It escapes postbid-config file.
function escapePostbidConfig() {
  gulp.src('./integrationExamples/postbid/oas/postbid-config.js')
    .pipe(jsEscape())
    .pipe(gulp.dest('build/postbid/'));
};
escapePostbidConfig.displayName = 'escape-postbid-config';

function lint(done) {
  if (argv.nolint) {
    return done();
  }
  const args = ['eslint', '--cache', '--cache-strategy', 'content'];
  if (!argv.nolintfix) {
    args.push('--fix');
  }
  if (!(typeof argv.lintWarnings === 'boolean' ? argv.lintWarnings : true)) {
    args.push('--quiet')
  }
  // Lint a subset: `gulp lint --files src/utils.js,modules/xBidAdapter.js`. Comma separated, the
  // same shape as `--modules`.
  //
  // Calling eslint directly is fine, but do it with `--cache --cache-strategy content` as this
  // task does: eslint *deletes* .eslintcache when run without `--cache`, and rebuilding it costs a
  // full pass over the repo. Going through here is the difference between a second and a minute.
  // (CI deliberately runs bare `npx eslint` instead - it has no cache to lose, and it keeps this
  // task from becoming the place lint configuration accumulates instead of eslint.config.js.)
  // String() because a bare `--files` with no value arrives as `true`
  const files = String(argv.files ?? '').split(',').map(f => f.trim()).filter(f => f && f !== 'true');
  args.push(...files.map(f => JSON.stringify(f)));
  return execaTask(args.join(' '))().then(() => {
    done();
  }, (err) => {
    done(err);
  });
};

function makeVerbose(config = webpackConfig) {
  return _.merge({}, config, {
    optimization: {
      minimizer: [
        new TerserPlugin({
          parallel: true,
          terserOptions: {
            mangle: false,
            format: {
              comments: 'all'
            }
          },
          extractComments: false,
        }),
      ],
    }
  });
}

function prebidSource(webpackCfg) {
  var externalModules = helpers.getArgModules();

  const analyticsSources = helpers.getAnalyticsSources();
  const moduleSources = helpers.getModulePaths(externalModules);

  return gulp.src([].concat(moduleSources, analyticsSources, helpers.getPrecompiledPath('src/prebid.js')))
    .pipe(helpers.nameModules(externalModules))
    .pipe(webpackStream(webpackCfg, webpack));
}

function makeDevpackPkg(config = webpackConfig) {
  return function() {
    var cloned = _.cloneDeep(config);
    Object.assign(cloned, {
      devtool: 'source-map',
      mode: 'development'
    })

    return prebidSource(cloned)
      .pipe(gulp.dest('build/dev'))
      .pipe(connect.reload());
  }
}

function makeWebpackPkg(config = webpackConfig) {
  var cloned = _.cloneDeep(config)
  if (!argv.sourceMaps) {
    delete cloned.devtool;
  }

  return function buildBundle() {
    return prebidSource(cloned)
      .pipe(gulp.dest('build/dist'));
  }
}

function updateCreativeExample(cb) {
  const CREATIVE_EXAMPLE = 'integrationExamples/gpt/x-domain/creative.html';
  const root = require('node-html-parser').parse(fs.readFileSync(CREATIVE_EXAMPLE));
  root.querySelectorAll('script')[0].textContent = fs.readFileSync('build/creative/creative.js')
  fs.writeFileSync(CREATIVE_EXAMPLE, root.toString())
  cb();
}

function getModulesListToAddInBanner(modules) {
  if (!modules || modules.length === helpers.getModuleNames().length) {
    return 'All available modules for this version.'
  } else {
    return modules.join(', ')
  }
}

function gulpBundle(dev) {
  return bundle(dev)
    .pipe(gulp.dest('build/' + (dev ? 'dev' : 'dist'), {
      sourcemaps: dev || argv.sourceMaps ? '.' : false
    }));
}

function nodeBundle(modules, dev = false) {
  return new Promise((resolve, reject) => {
    bundle(dev, modules)
      .on('error', (err) => {
        reject(err);
      })
      .pipe(new Transform({
        objectMode: true,
        transform(file, enc, done) {
          if (file.path.endsWith('.js')) {
            resolve(file.contents.toString(enc));
          }
          done();
        }
      }));
  });
}

function memoryVinyl(name, contents, sourcemaps = false) {
  const file = new Vinyl({
    cwd: '',
    base: 'generated',
    path: name,
    contents: Buffer.from(contents, 'utf-8')
  });
  if (sourcemaps) {
    file.sourceMap = {
      version: 3,
      names: [],
      mappings: '',
      sources: [name],
      sourcesContent: [contents]
    };
  }
  return file;
}

function wrapWithHeaderAndFooter(dev, modules, sourcemaps = false) {
  // NOTE: gulp-header, gulp-footer & gulp-wrap do not play nice with source maps.
  // gulp-concat does; for that reason we are prepending and appending the source stream with "fake" header & footer files.
  return function wrap(stream) {
    const wrapped = new PassThrough({ objectMode: true });
    const placeholder = '$$PREBID_SOURCE$$';
    const tpl = _.template(fs.readFileSync('./bundle-template.txt'))({
      prebid,
      modules: getModulesListToAddInBanner(modules),
      enable: !argv.manualEnable
    });
    (dev ? Promise.resolve(tpl) : minify(tpl, {format: {comments: true}}).then((res) => res.code))
      .then((tpl) => {
        // wrap source placeholder in an IIFE to make it an expression (so that it works with minify output)
        const parts = tpl.replace(placeholder, `(function(){$$${placeholder}$$})()`).split(placeholder);
        if (parts.length !== 2) {
          throw new Error(`Cannot parse bundle template; it must contain exactly one instance of '${placeholder}'`);
        }
        const [header, footer] = parts;
        wrapped.push(memoryVinyl('prebid-header.js', header, sourcemaps));
        stream.pipe(wrapped, {end: false});
        stream.on('end', () => {
          wrapped.push(memoryVinyl('prebid-footer.js', footer, sourcemaps));
          wrapped.push(null);
        });
      })
      .catch((err) => {
        wrapped.destroy(err);
      });
    return wrapped;
  }
}

function getFilesToBundle(dev, moduleArr) {
  var modules = moduleArr || helpers.getArgModules();
  var allModules = helpers.getModuleNames(modules);

  if (modules.length === 0) {
    modules = allModules.filter(module => explicitModules.indexOf(module) === -1);
  } else {
    var diff = _.difference(modules, allModules);
    if (diff.length !== 0) {
      throw new PluginError('bundle', 'invalid modules: ' + diff.join(', ') + '. Check your modules list.');
    }
  }
  const chunks = resolveDependencies(modules, require(helpers.getBuiltPath(dev, 'dependencies.json')), (module) => helpers.getMetadataEntry(module) != null);
  return {
    modules,
    files: chunks.map((file) => helpers.getBuiltPath(dev, file))
  }
}

function bundle(dev, moduleArr) {
  const sm = dev || argv.sourceMaps;
  const {files: entries, modules} = getFilesToBundle(dev, moduleArr);
  var outputFileName = argv.bundleName ? argv.bundleName : 'prebid.js';

  // change output filename if argument --tag given
  if (argv.tag && argv.tag.length) {
    outputFileName = outputFileName.replace(/\.js$/, `.${argv.tag}.js`);
  }
  const disclosureFile = path.parse(outputFileName).name + '_disclosures.json';

  log.info('Concatenating files:\n', entries);
  log.info('Appending ' + prebid.globalVarName + '.processQueue();');
  log.info('Generating bundle:', outputFileName);
  log.info('Generating storage use disclosure summary:', disclosureFile);

  const wrap = wrapWithHeaderAndFooter(dev, modules, sm);
  const source = wrap(gulp.src(entries, {sourcemaps: sm}))
    .pipe(concat(outputFileName));
  const disclosure = disclosureSummary(['prebid-core'].concat(modules), disclosureFile);
  return merge(source, disclosure);
}

function setupDist() {
  function matches(names) {
    const hits = names.flatMap(name => [name, `${name}.map`]);
    return function(path) {
      return path.dirname === '.' && hits.includes(path.basename + path.extname);
    }
  }
  const isNotForProd = matches(['prebid.js', 'prebid.web.js']);
  const isWebBundler = matches(['bundle.js']);
  return gulp.src(['build/dist/**/*'])
    .pipe(rename(function (path) {
      if (isNotForProd(path)) {
        path.dirname = '../not-for-prod';
      } else if (isWebBundler(path)) {
        path.dirname = '..';
      }
    }))
    .pipe(gulp.dest('dist/chunks'))
}

// Run the unit tests, under Vitest Browser Mode (test/vitest/README.md).
//
// By default, this runs every spec in headless Chromium.
//
// If --watch is given, the task will re-run unit tests whenever the source code changes (Vitest's watch mode;
//   with `gulp serve-and-test`, sources are re-precompiled as they change).
// If --file "<path-to-test-file>" is given, the task will only run tests in the specified file(s), comma separated.
// If --browsers is given, browsers can be chosen explicitly. e.g. --browsers=chrome,firefox,safari,edge,webkit
// If --browserstack is given, it will run once on each browsers.json entry that has `browserstack`, or with --browsers
//   on the entries named, e.g. --browserstack --browsers=iphone_14,chrome; an entry with `vitest.specsMatching` runs
//   only the spec files matching it, unless --file is given
// If --debug is given, it runs in watch mode, and opening the debug.html page it prints runs the tests again in that browser.
// If --notest is given, it will immediately skip the test task (useful for developing changes with `gulp serve --notest`)

function testTaskMaker(options = {}) {
  ['watch', 'file', 'browserstack', 'debug', 'notest'].forEach(opt => {
    options[opt] = options.hasOwnProperty(opt) ? options[opt] : argv[opt];
  })

  return function test(done) {
    if (options.notest) {
      done();
    } else {
      runVitest(options).then(() => done(), done);
    }
  }
}

// --browsers names to Vitest's browser settings (vitest.config.mjs). The Karma-era launcher names
// (chromeheadless, firefoxheadless, safarinative, edgeheadless, ...) are still accepted for compatibility.
const VITEST_BROWSERS = {
  chrome: {VITEST_BROWSER: 'chromium'},
  chromium: {VITEST_BROWSER: 'chromium'},
  chromeheadless: {VITEST_BROWSER: 'chromium'},
  firefox: {VITEST_BROWSER: 'firefox'},
  firefoxheadless: {VITEST_BROWSER: 'firefox'},
  safari: {VITEST_BROWSER: 'safari'},
  safarinative: {VITEST_BROWSER: 'safari'},
  webkit: {VITEST_BROWSER: 'webkit'},
  edge: {VITEST_CHANNEL: 'msedge'},
  edgeheadless: {VITEST_CHANNEL: 'msedge'},
};

function npmRun(script, env, args = []) {
  return execaCmd('npm', ['run', script, ...(args.length ? ['--', ...args] : [])], {
    stdio: 'inherit',
    env: Object.assign({FORCE_COLOR: '1'}, process.env, env),
  });
}

function localBrowsers(names) {
  return names.length ? names.map(name => {
    const browser = VITEST_BROWSERS[name.toLowerCase()];
    if (!browser) throw new Error(`Unknown browser "${name}"; one of ${Object.keys(VITEST_BROWSERS).join(', ')}`);
    return browser;
  }) : [{}];
}

async function runVitest(options) {
  // a task's own `browsers` choose local browsers; on BrowserStack only --browsers selects
  const variants = options.browserstack
    ? helpers.browserstackTargets(helpers.parseBrowserArgs(argv)).flatMap(({key, env, shards, files}) => {
      if (files && !options.file) {
        if (!files.length) console.warn(`No spec files match ${key}'s vitest.specsMatching; skipping it`);
        return files.length ? [{env, files}] : [];
      }
      // a BrowserStack session can only take so many spec files (see browsers.json), so one session per shard
      return options.file || options.watch || shards === 1
        ? [{env}]
        : Array.from({length: shards}, (_, i) => ({env, shard: `--shard=${i + 1}/${shards}`}));
    })
    : localBrowsers(options.browsers ?? helpers.parseBrowserArgs(argv)).map(env => ({env}));
  for (const {env: browserEnv, shard, files: entryFiles} of variants) {
    // TEST_CHUNKS, TEST_CHUNK and TEST_PAT from the caller's environment pass through (specs.js), except with files;
    // set to undefined rather than left out, as execa merges process.env back in
    const env = Object.assign({}, options.env, browserEnv,
      options.coverage ? {VITEST_COVERAGE: '1'} : {},
      options.browserstack ? {VITEST_BROWSERSTACK: '1'} : {},
      options.debug ? {VITEST_DEBUG: '1'} : {},
      options.file || entryFiles ? {TEST_CHUNKS: undefined, TEST_CHUNK: undefined, TEST_PAT: undefined} : {});
    // --file, or the entry's specsMatching, narrows the run to those specs (as Vitest file filters); else every spec runs
    const files = options.file ? options.file.split(',') : entryFiles ?? [];
    // in watch mode Vite serves dist/src, so a re-precompiled file re-runs the specs that import it
    // the debug page runs specs on request, which needs the server to stay up
    await npmRun(options.watch || options.debug ? 'test:vitest:watch' : 'test:vitest', env, shard ? [...files, shard] : files);
  }
}

const test = testTaskMaker();

function e2eTestTaskMaker() {
  return function test(done) {
    const integ = startIntegServer();
    startLocalServer();
    runWebdriver({})
      .then(() => {
        // kill fake server
        integ.kill('SIGINT');
        done();
        process.exit(0);
      })
      .catch(err => {
        // kill fake server
        integ.kill('SIGINT');
        done(new Error(`Tests failed with error: ${err}`));
        process.exit(1);
      });
  }
}

function runWebdriver({file}) {
  process.env.TEST_SERVER_HOST = argv.host || 'localhost';

  let local = argv.local || false;

  let wdioConfFile = local === true ? 'wdio.local.conf.js' : 'wdio.conf.js';
  let wdioCmd = path.join(__dirname, 'node_modules/.bin/wdio');
  let wdioConf = path.join(__dirname, wdioConfFile);
  let wdioOpts;

  if (file) {
    wdioOpts = [
      wdioConf,
      `--spec`,
      `${file}`
    ]
  } else {
    wdioOpts = [
      wdioConf
    ];
  }
  return execaCmd(wdioCmd, wdioOpts, {
    stdio: 'inherit',
    env: Object.assign({}, process.env, {FORCE_COLOR: '1'})
  });
}

// If --file "<path-to-test-file>" is given, the task will only run tests in the specified file.
// Writes lcov to build/coverage/chunks/ (see test/vitest/README.md, "Coverage").
function testCoverage(done) {
  runVitest({
    coverage: true,
    browserstack: false,
    watch: false,
    file: argv.file,
    env: {NODE_OPTIONS: '--max-old-space-size=8096'}
  }).then(() => done(), done);
}

// This task creates postbid.js. Postbid setup is different from prebid.js
// More info can be found here http://prebid.org/overview/what-is-post-bid.html

function buildPostbid() {
  var fileContent = fs.readFileSync('./build/postbid/postbid-config.js', 'utf8');

  return gulp.src('./integrationExamples/postbid/oas/postbid.js')
    .pipe(replace('\[%%postbid%%\]', fileContent))
    .pipe(gulp.dest('build/postbid/'));
}

function startIntegServer(dev = false) {
  const args = ['./test/fake-server/index.js', `--port=${INTEG_SERVER_PORT}`, `--host=${INTEG_SERVER_HOST}`];
  if (dev) {
    args.push('--dev=true')
  }
  const srv = spawn('node', args);
  srv.stdout.on('data', (data) => {
    console.log(`stdout: ${data}`);
  });
  srv.stderr.on('data', (data) => {
    console.log(`stderr: ${data}`);
  });
  return srv;
}

function startLocalServer(options = {}) {
  return connect.server({
    https: argv.https,
    port: port,
    host: INTEG_SERVER_HOST,
    root: './',
    livereload: options.livereload,
    middleware: function () {
      return [
        function (req, res, next) {
          res.setHeader('Ad-Auction-Allowed', 'True');
          res.setHeader('Access-Control-Allow-Origin', '*');
          next();
        }
      ];
    }
  });
}

// Watch Task with Live Reload
function watchTaskMaker(options = {}) {
  if (options.livereload == null) {
    options.livereload = true;
  }
  return function watch(done) {
    gulp.watch(helpers.getSourcePatterns(), {delay: 200}, precompile(options));

    gulp.watch([
      helpers.getPrecompiledPath('**/*.js'),
      `!${helpers.getPrecompiledPath('test/**/*')}`,
    ], {delay: 2000}, options.task());

    startLocalServer(options);

    done();
  }
}

const watch = watchTaskMaker({task: () => gulp.series(clean, gulp.parallel(lint, 'build-bundle-dev-no-precomp', test))});
const watchFast = watchTaskMaker({dev: true, livereload: false, task: () => gulp.series('build-bundle-dev-no-precomp')});


function buildManifest(dev) {

  function writeJSON(name, json) {
    return fs.promises.writeFile(helpers.getBuiltPath(dev, name), JSON.stringify(json, null, 2));
  }

  return function(done) {
    getManifest(require(helpers.getBuiltPath(dev, 'dependencies.json')), getFilesToBundle(dev).files)
      .then(manifest => {
        // the metadata chunks' checksums go in a manifest of their own, loaded only when needed
        const split = splitMetadataManifest(manifest);
        return Promise.all([
          writeJSON('checksums.json', manifest.checksums),
          writeJSON('manifest.json', split.manifest),
          writeJSON('manifest.metadata.json', split.metadata),
        ])
      }).then(() => done(), done);
  }
}

function buildManifestChecksums(dev) {
  return function (done) {
    Promise.all(
      ['manifest.js', 'manifest.json', 'manifest.metadata.js']
        .map(file =>
          getChecksum(helpers.getBuiltPath(dev, file))
            .then(digest => fs.promises.writeFile(helpers.getBuiltPath(dev, `${file}.checksum`), digest))
        )
    ).then(() => done(), done);
  };
}

function buildOptionsInjector(dev) {
  return function (done) {
    fs.promises.readFile(helpers.getBuiltPath(dev, 'buildOptions.js'))
      .then((contents) => injector(contents.toString()))
      .then((tpl) => fs.promises.writeFile(helpers.getBuiltPath(dev, 'injectBuildOptions.mjs'), tpl))
      .then(() => done(), done);
  }
}


// support tasks
gulp.task(lint);
gulp.task(watch);

gulp.task(clean);

gulp.task(cleanCache);

gulp.task(escapePostbidConfig);


gulp.task('build-web-bundler-prod', gulp.series(buildManifest(false), makeWebpackPkg(makeManifestConfig(false)), gulp.parallel(buildManifestChecksums(false), buildOptionsInjector(false)), makeWebpackPkg(makeBundlerConfig(false))));
gulp.task('build-web-bundler-dev', gulp.series(buildManifest(true), makeDevpackPkg(makeManifestConfig(true)), gulp.parallel(buildManifestChecksums(true), buildOptionsInjector(true)), makeDevpackPkg(makeBundlerConfig(true))));
gulp.task('build-bundle-dev-no-precomp', gulp.series(makeDevpackPkg(standaloneConfig), makeDevpackPkg(), gulp.parallel('build-web-bundler-dev', gulpBundle.bind(null, true))));
gulp.task('build-bundle-dev', gulp.series(precompile({dev: true}), 'build-bundle-dev-no-precomp'));
gulp.task('build-bundle-prod', gulp.series(precompile(), makeWebpackPkg(standaloneConfig), makeWebpackPkg(), gulp.parallel('build-web-bundler-prod', gulpBundle.bind(null, false))));
// build-bundle-verbose - prod bundle except names and comments are preserved. Use this to see the effects
// of dead code elimination.
gulp.task('build-bundle-verbose', gulp.series(precompile(), makeWebpackPkg(makeVerbose(standaloneConfig)), makeWebpackPkg(makeVerbose()), gulpBundle.bind(null, false)));

// public tasks (dependencies are needed for each task since they can be ran on their own)
gulp.task('update-browserslist', execaTask('npx update-browserslist-db@latest'));
// match spec files only: a bare directory arg makes mocha filter by --extension and stay
// non-recursive, but a glob is taken "as is without extensions" (see mocha's lookup-files),
// so `**/*` would load test/build-logic/fixtures/**.ts as if they were specs.
gulp.task('test-build-logic', execaTask('npx mocha \"./test/build-logic/**/*_spec.@(js|mjs)\"'));
gulp.task('test-only-nobuild', gulp.series(testTaskMaker({coverage: argv.coverage ?? true})));
// the build logic suite and the type checks have nothing to do with the spec selected by --file;
// leave them out so that they neither slow down iterating on that spec nor stop it when they fail.
// Without --file, test-only runs both.
gulp.task('test-only', gulp.series(
  ...(argv.file ? [precompile({}, {typeCheck: false})] : ['test-build-logic', 'precompile']),
  test
));

// tests whatever variant is in dist/src, which test-all-features-disabled precompiles first
gulp.task('test-all-features-disabled-nobuild', testTaskMaker({browsers: ['chrome'], watch: false}));
gulp.task('test-all-features-disabled', gulp.series('precompile-all-features-disabled', 'test-all-features-disabled-nobuild'));

gulp.task('test', gulp.series(clean, lint, 'test-all-features-disabled', 'test-only'));

gulp.task('test-coverage', gulp.series(clean, precompile(), testCoverage));

gulp.task('update-codeql', function (done) {
  import('./fingerprintApis.mjs').then(({updateQueries}) => {
    updateQueries().then(() => done(), done);
  });
});

// npm will by default use .gitignore, so create an .npmignore that is a copy of it except it includes "dist"
gulp.task('setup-npmignore', execaTask("sed 's/^\\/\\?dist\\/\\?$/\\/dist\\/src\\/test/g;w .npmignore' .gitignore", {quiet: true}));
gulp.task('ts-consumer-packed', gulp.series('setup-npmignore', tsConsumer('pack', [TS_MIN, TS_CURRENT])));
gulp.task('build-schema', gulp.series('ts', buildSchemas('dist/schema')));
gulp.task('generate-schemas', buildSchemas(argv.out ?? 'dist/schema'));
// exits successfully only if the schemas are compatible with those in --against (a directory or npm version; defaults to the previous release)
gulp.task('check-schema', checkSchemaTask({against: argv.against, report: argv.report, version: prebid.version}));
gulp.task('build', gulp.series(clean, 'build-bundle-prod', setupDist, 'build-schema'));
// build for release - in addition to 'build', run tasks that update the codebase to be included in a release commit
// `clean-cache` first, as belt and braces rather than to fix a known gap: the key covers file
// contents, the build configuration, `package.json` and `metadata/modules/*.json`, but not the
// build system itself - `babelConfig.js`, the plugins under `plugins/`, a `@babel/*` bump - and
// not whatever a future change starts reading. A release is the build where a stale artifact is
// least acceptable and where starting cold costs the least, so it does not rely on the key being
// complete.
gulp.task('build-release', gulp.series('clean-cache', 'update-codeql', 'build', updateCreativeExample, 'update-browserslist'));
// prepare NPM release - 'build' to generate files in dist/; 'setup-npmignore' to make sure 'dist' is published in NPM
gulp.task('prepare-release', gulp.series('clean-cache', 'build', reuseSchemasTask({outDir: 'dist/schema', version: prebid.version}), 'setup-npmignore'));
gulp.task('build-postbid', gulp.series(escapePostbidConfig, buildPostbid));

gulp.task('serve', gulp.series(clean, lint, precompile(), gulp.parallel('build-bundle-dev-no-precomp', watch, test)));
gulp.task('serve-fast', gulp.series(clean, precompile({dev: true}), gulp.parallel('build-bundle-dev-no-precomp', watchFast)));
gulp.task('serve-prod', gulp.series(clean, gulp.parallel('build-bundle-prod', startLocalServer)));
gulp.task('serve-and-test', gulp.series(clean, precompile({dev: true}), gulp.parallel('build-bundle-dev-no-precomp', watchFast, testTaskMaker({watch: true}))));
gulp.task('serve-e2e', gulp.series(clean, 'build-bundle-prod', gulp.parallel(() => startIntegServer(), startLocalServer)));
gulp.task('serve-e2e-dev', gulp.series(clean, 'build-bundle-dev', gulp.parallel(() => startIntegServer(true), startLocalServer)));

gulp.task('default', gulp.series('build'));

gulp.task('e2e-test-only', gulp.series(requireNodeVersion(16), () => runWebdriver({file: argv.file})));
gulp.task('e2e-test', gulp.series(requireNodeVersion(16), clean, 'build-bundle-prod', e2eTestTaskMaker()));
gulp.task('e2e-test-nobuild', gulp.series(requireNodeVersion(16), e2eTestTaskMaker()));

// other tasks
gulp.task(bundleToStdout);
gulp.task('bundle', gulpBundle.bind(null, false)); // used for just concatenating pre-built files with no build step


gulp.task('extract-metadata', function (done) {
  /**
   * Run the complete bundle in a headless browser to extract metadata (such as aliases & GVL IDs) from all modules,
   * with help from `modules/_moduleMetadata.js`
   */
  const server = startLocalServer();
  import('./metadata/extractMetadata.mjs').then(({default: extract}) => {
    extract().then(metadata => {
      fs.writeFileSync('./metadata/modules.json', JSON.stringify(metadata, null, 2));
    }).finally(() => {
      server.close();
    }).then(() => done(), done);
  });
});
gulp.task('compile-metadata', function (done) {
  import('./metadata/compileMetadata.mjs').then(({default: compile}) => {
    compile(argv.fetch ?? true).then(() => done(), done);
  });
});
gulp.task('update-metadata', gulp.series('build', 'extract-metadata', 'compile-metadata'));
module.exports = nodeBundle;

gulp.task('validate-names', function (done) {
  import('./metadata/validateNaming.mjs').then(({ validateNaming }) => {
    validateNaming().then(done, done);
  });
});
