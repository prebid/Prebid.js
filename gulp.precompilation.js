/**
 * Precompilation: everything that turns the sources into `dist/src`.
 *
 * `dist/src` is emptied at most once per process, before the first precompile, and built up from
 * there. The wipe is for orphans - output whose source is gone - and only a tree left behind by an
 * earlier run can hold any: within one process no source disappears. Several steps here derive
 * from other files in `dist/src` rather than from sources, so there is no provenance rule that
 * would let orphans be pruned individually instead. What can be told is whether there could be
 * any: a tree left by a precompile that completed over the same set of input files, with the same
 * build scripts, has none, and is kept and brought up to date instead. See `cleanPrecompiled`.
 *
 * Later precompiles in the same process therefore build on what is already there, which is what
 * one invocation precompiling two configurations needs - `gulp test` does exactly that. Wiping per
 * configuration instead empties the tree after the steps carrying `since:` filters have already
 * run, so they skip and never put their output back. See `cleanPrecompiled`.
 *
 * The expensive step - babel - is cached on disk, per file and per build configuration, so that
 * rebuilding is cheap. Nothing needs to be done to keep the cache correct: it is keyed on each
 * file's contents and on `precompilationKey`, and the source glob, not the cache, decides which
 * files exist. The key also covers the files the babel plugins read without being handed -
 * `package.json` and `metadata/modules/*.json` - so a version bump or a metadata edit invalidates
 * what it should.
 *
 * What the cache does *not* notice is a change to the build system itself - `babelConfig.js`, the
 * plugins under `plugins/`, or a `@babel/*` version bump. None of those touch a source file or the
 * configuration key, so cached output survives them. This is deliberate; build work and feature
 * work rarely land together. What forgetting it looks like: source you just edited behaves as
 * expected, but code you did *not* touch behaves as it did before your build-system change - a
 * plugin's transform appears not to apply, or applies with its old semantics. It presents as a
 * bug in the plugin or in unrelated source, and no amount of reading either explains it. Run
 * `gulp clean-cache` and build again before believing it - `gulp clean` will not help, it leaves
 * the caches alone by design. CI restores these caches keyed on the build-system files listed in
 * `.github/actions/precompile-cache`; one missing from that list exposes CI to this too.
 */
const webpackStream = require('webpack-stream');
const gulp = require('gulp');
const helpers = require('./gulpHelpers.js');
const babel = require('gulp-babel');
const {glob} = require('glob');
const log = require('gulplog');
const path = require('path');
const tap = require('gulp-tap');
const _ = require('lodash');
const fs = require('fs');
const {Transform, pipeline} = require('node:stream');
const {buildOptions} = require('./plugins/buildOptions.js');
const { toModulePath }  = require('./plugins/utils.js');
const {PUBLIC_MODULE_EXTENSIONS, getPublicModule, isOverridden} = require('./gulp.publicModules.js');
const {tsConsumer, TS_MIN} = require('./gulp.consumerTypes.js');
const {createHash} = require('crypto');
const {
  cachedPipeline,
  getDefaults,
  precompilationKey,
  writePrecompilationKey
} = require('./gulp.cache.js');

let activePrecompilationKey = null;
// set when this process kept the tree an earlier process completed; see `cleanPrecompiled`
let resumedSince;

/**
 * `gulp.lastRun(task)` or, for the first run in a process that kept the tree from an earlier one,
 * when that earlier precompile started. Either way, files changed since then are the ones whose
 * output in `dist/src` may be out of date.
 */
function sinceLastRun(task) {
  return gulp.lastRun(task) ?? resumedSince;
}

const babelPrecomp = _.memoize(
  function ({distUrlBase = null, disableFeatures = null, dev = false} = {}) {
    const options = getDefaults({distUrlBase, disableFeatures, dev});
    const getBabelConfig = require('./babelConfig.js');
    const babelConfig = getBabelConfig(options);
    const needsAllFiles = getBabelConfig.needsAllFiles(options);
    const key = precompilationKey({distUrlBase, disableFeatures, dev});
    return function precompileBabel() {
      forgetPrecompiled();
      const sourceRoot = path.resolve('.');
      const relativeSourceRoot = path.relative(helpers.getPrecompiledPath(), sourceRoot);
      // All configurations share one output tree. A -> B -> A must restore every file,
      // even though A still has a lastRun timestamp from before B overwrote its output.
      const since = !needsAllFiles && activePrecompilationKey === key
        ? sinceLastRun(precompileBabel)
        : undefined;
      // A failed pipeline may leave a mixture of configurations in the output tree.
      activePrecompilationKey = null;
      const src = gulp.src(helpers.getSourcePatterns(), {
        base: '.',
        since,
        sourcemaps: true
      });
      // the source root is relative to the precompiled path, not to wherever the cache lives,
      // so that it is the same whether a file was transpiled now or on a previous run
      const transform = () => [
        babel(babelConfig),
        tap(file => {
          file.sourceMap.file = file.basename;
          file.sourceMap.sourceRoot = path.join(relativeSourceRoot, path.relative(file.dirname, sourceRoot))
        })
      ];
      const dest = gulp.dest(helpers.getPrecompiledPath(), {
        sourcemaps: '.'
      });
      let failed = false;
      const output = needsAllFiles
        ? pipeline(src, ...transform(), dest, err => {
          if (err) failed = true;
        })
        : cachedPipeline({namespace: 'precompile', key, src, transform, dest});
      output.once('error', () => {
        failed = true;
      });
      return output.once('end', () => {
        if (!failed) activePrecompilationKey = key;
      });
    }
  },
  precompilationKey
)

/**
 * Where a precompile that completed records what it was built from; see `recordPrecompiled`.
 * It lives in the tree, so `gulp clean` removes it along with the tree. `gulp clean-cache` removes
 * it too, so that the next precompile transpiles everything afresh.
 */
function precompiledState() {
  return helpers.getPrecompiledPath('.precompilation-state');
}

// Taken on load, so that it describes the scripts this process runs even if they change on disk
// while it does.
const buildScriptsDigest = (() => {
  const digest = createHash('sha256');
  helpers.getBuildScripts().forEach(file => {
    digest.update(`${path.relative(__dirname, file)}\0`);
    digest.update(createHash('sha256').update(fs.readFileSync(file)).digest());
  });
  return digest.digest('hex');
})();

/**
 * Digest of which files exist in the inputs to `dist/src`, of the one input whose contents
 * decide which outputs exist, and of the build scripts.
 *
 * Every output path in the tree is a function of these. Babel, `copyVerbatim` and
 * `copyDeclarations` map each source file to one output by its path alone; metadata modules
 * follow the names in `metadata/modules`; public modules follow the files under `modules/` and
 * `public/`, and `.submodules.json`, which decides whether a module without declarations gets a
 * public `.d.ts` through its parent; everything else is written to a fixed path on every
 * precompile. So the same digest means the same set of outputs: nothing an earlier precompile
 * wrote that the current one would not also write.
 *
 * The build scripts are included because they decide what is written for an unchanged source, which
 * the steps that skip unchanged sources would otherwise miss.
 *
 * Directories are listed whole, not just the files the build picks up: anything else that comes
 * or goes costs a full precompile, never a wrong one.
 */
function inputsDigest() {
  const digest = createHash('sha256').update(buildScriptsDigest);
  const list = dir => {
    let entries;
    try {
      entries = fs.readdirSync(dir, {recursive: true});
    } catch {
      entries = [];
    }
    digest.update(`${dir}\0`);
    entries.map(entry => entry.split(path.sep).join('/')).sort().forEach(entry => digest.update(`${entry}\0`));
  };
  helpers.getSourceFolders().forEach(list);
  list('metadata/modules');
  try {
    digest.update(fs.readFileSync('modules/.submodules.json'));
  } catch {
    // no submodules file; the listing above already records that
  }
  return digest.digest('hex');
}

function readPrecompiledState() {
  try {
    return JSON.parse(fs.readFileSync(precompiledState(), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Remove the record of a completed precompile, before anything writes to the tree: whatever
 * writes next may not complete, and a writer of configuration-dependent output other than a full
 * precompile (`gulp transpile`, `gulp verbatim`) leaves a tree the record would misdescribe.
 */
function forgetPrecompiled() {
  fs.rmSync(precompiledState(), {force: true});
}

// when the precompile in progress started; files changed after that are left for the next one
let precompileStarted;
// `inputsDigest` when this process wiped or kept the tree, or null once the inputs have differed
// from it at any precompile since. Each such precompile may have written output for a file that is
// gone again by the end, so a tree that has seen one is not recorded as matching any digest.
let treeInputs = null;
let wiped = false;

/**
 * Empty `dist/src` before the first precompile in a process, unless the tree already there can
 * hold no orphans. Never more than once per process.
 *
 * The wipe exists to remove orphans - output whose source is gone - which is only possible in a
 * tree left behind by an earlier run. Once this process has precompiled anything, the tree is its
 * own and there is nothing to sweep. A tree whose last precompile completed (`recordPrecompiled`)
 * over the same input files as now, with the same build scripts, holds none either; see
 * `inputsDigest`. That tree is kept, and the steps that only process what changed since their last
 * run treat the earlier precompile as that run, so a precompile after editing one source transpiles
 * and writes that one file instead of re-emitting the whole tree from the cache. "Changed" is a
 * newer mtime or ctime - the test `since` applies within a process too - so a restore that
 * backdates the mtime is still caught by the ctime.
 *
 * The record is removed before anything is written, whether the tree is kept or not, so that a
 * precompile that fails or is interrupted leaves a tree the next one wipes. Later precompiles in
 * the same process check the inputs again, so that a file added and removed again in a watch
 * session - whose output stays behind - stops the tree from being recorded.
 *
 * Wiping per *configuration* rather than per process breaks `gulp test`, which precompiles two
 * feature variants back to back: the second wipe empties the tree while `copyVerbatim`,
 * `generateMetadataModules`, `generatePublicModules` and `generateCreativeRenderers` are all
 * holding `gulp.lastRun(...)` timestamps from the first, so they see unchanged inputs and skip,
 * and the tree never gets its `.json` files, metadata modules or public modules back.
 *
 * A variant switch does not need a wipe. Everything that depends on the configuration is rebuilt
 * regardless - `babelPrecomp` only uses `lastRun` while its configuration still owns the output,
 * so switching back to a previously built configuration also re-emits every file; a kept tree is
 * owned only by the configuration recorded with it. `generateBuildOptions` and `generateGlobalDef`
 * have no `since` filter, while everything that does not depend on the configuration is already
 * correct on disk.
 */
function cleanPrecompiled(options = {}) {
  return function wipePrecompiled(done) {
    try {
      precompileStarted = Date.now();
      const state = readPrecompiledState();
      forgetPrecompiled();
      if (wiped || gulp.lastRun(babelPrecomp(options)) != null) {
        if (treeInputs !== inputsDigest()) {
          treeInputs = null;
        }
        done();
        return;
      }
      wiped = true;
      treeInputs = inputsDigest();
      if (state != null && typeof state.started === 'number' && state.inputs === treeInputs) {
        resumedSince = state.started;
        activePrecompilationKey = state.key;
        done();
        return;
      }
    } catch (e) {
      done(e);
      return;
    }
    fs.rm(helpers.getPrecompiledPath(), {recursive: true, force: true}, done);
  }
}

/**
 * Record that `dist/src` is complete: which configuration it was built for, from which input
 * files, and as of when. The next process to precompile reads this to decide whether it can keep
 * the tree; see `cleanPrecompiled`. Runs once every step that writes to the tree has succeeded,
 * and records nothing if the inputs have changed since this process wiped or kept the tree, or if
 * babel last ran with a key other than the configuration's current one.
 */
function recordPrecompiled(options = {}) {
  return function recordPrecompilation(done) {
    try {
      const key = precompilationKey(options);
      // babel's key is fixed when the task is built; package.json or metadata may have changed since
      if (treeInputs != null && treeInputs === inputsDigest() && activePrecompilationKey === key) {
        fs.writeFileSync(precompiledState(), JSON.stringify({
          key,
          inputs: treeInputs,
          started: precompileStarted
        }));
      } else {
        treeInputs = null;
      }
      done();
    } catch (e) {
      done(e);
    }
  }
}

/**
 * Record in the tree which configuration produced it, for the webpack caches downstream - see
 * `writePrecompilationKey`. Runs straight after the wipe, so that it is in place for every later
 * step, and so that a tree left behind by a failed build still says what it is.
 */
function stampPrecompiled(options = {}) {
  return function stampPrecompilationKey(done) {
    try {
      writePrecompilationKey(precompilationKey(options));
      done();
    } catch (e) {
      done(e);
    }
  }
}

/**
 * Generate a "metadata module" for each json file in metadata/modules
 * These are wrappers around the JSON that register themselves with the `metadata` library
 */
function generateMetadataModules() {
  const tpl = _.template(`import {metadata} from '../../libraries/metadata/metadata.js';\nmetadata.register(<%= moduleName %>, <%= data %>)`);
  function cleanMetadata(file) {
    const data = JSON.parse(file.contents.toString())
    delete data.NOTICE;
    delete data.purposes; // directly included in adapter source
    data.components.forEach(component => {
      delete component.gvlid;
      if (component.aliasOf == null) {
        delete component.aliasOf;
      }
    })
    return JSON.stringify(data);
  }
  return  gulp.src('./metadata/modules/*.json', {since: sinceLastRun(generateMetadataModules)})
    .pipe(tap(file => {
      const {dir, name} = path.parse(file.path);
      file.contents = Buffer.from(tpl({
        moduleName: JSON.stringify(name),
        data: cleanMetadata(file)
      }));
      file.path = path.join(dir, `${name}.js`);
    }))
    .pipe(gulp.dest(helpers.getPrecompiledPath('metadata/modules')));
}

/**
 * Whether `dest` already holds exactly `contents`.
 *
 * A watch task precompiles again on every source change, and anything watching `dist/src` reacts
 * to a write whether or not the bytes changed. Rewriting a file that a test build imports re-runs
 * the tests once more - against the previous version of the edited file, if the rewrite lands
 * before that file's own output does - and rewriting many files at once costs a watcher an event
 * each. A step whose output is usually identical from one precompile to the next can check this
 * and leave such a file alone.
 */
function isUpToDate(dest, contents) {
  try {
    return fs.readFileSync(dest).equals(Buffer.from(contents));
  } catch {
    return false;
  }
}

const TS_OUT = path.resolve('.cache/ts/out');

/**
 * Copy the declarations tsc emitted into the precompiled tree.
 *
 * Driven by the sources rather than by what is in `TS_OUT`: tsc never deletes an output whose input
 * is gone - there is no `--build --clean` here - so a removed or renamed `.ts` leaves its `.d.ts`
 * behind indefinitely. Copying wholesale would put those orphans back into `dist/src`, where
 * `check-declarations` type-checks every declaration it finds and `generateTypeSummary` emits an
 * import for each, so a deleted module would keep appearing in the published type surface. Skipping
 * them here leaves them inert: they cost disk and nothing else.
 *
 * The test is "does `<name>.ts` exist on disk right now", which assumes every input is a checked-in
 * file. A `.ts` generated during the build would fail it and lose its declaration - so what is
 * skipped is logged rather than dropped quietly. Anything in that list you did not just delete or
 * rename is a bug, not housekeeping.
 */
function copyDeclarations() {
  const skipped = [];
  return glob(`${TS_OUT}/**/*.d.ts`).then(files => {
    files.forEach(file => {
      const relative = path.relative(TS_OUT, file);
      if (!fs.existsSync(path.resolve(relative.replace(/\.d\.ts$/, '.ts')))) {
        skipped.push(relative);
        return;
      }
      const dest = helpers.getPrecompiledPath(relative);
      if (isUpToDate(dest, fs.readFileSync(file))) {
        return;
      }
      fs.mkdirSync(path.dirname(dest), {recursive: true});
      fs.copyFileSync(file, dest);
    });
    if (skipped.length > 0) {
      const shown = skipped.slice(0, 10);
      log.info(
        `${skipped.length} cached declaration(s) had no source and were left out of ` +
        `'${path.relative('.', helpers.getPrecompiledPath())}': ${shown.join(', ')}` +
        `${skipped.length > shown.length ? `, +${skipped.length - shown.length} more` : ''}. ` +
        `Expected after deleting or renaming a .ts - tsc keeps its old output. ` +
        `'gulp clean-cache' clears them. Anything else listed here is missing from the build.`
      );
    }
  });
}

/**
 * .json and .d.ts files are used at runtime, so make them part of the precompilation output
 */
function copyVerbatim() {
  forgetPrecompiled();
  return gulp.src(helpers.getSourceFolders().flatMap(name => [
    `${name}/**/*.json`,
    `${name}/**/*.d.ts`,
    `${name}/**/*.d.mts`,
  ]).concat([
    '!./src/types/local/**/*', // exclude "local", type definitions that should not be visible to consumers
    '!./test/fixtures/schema/**/*', // inputs to schema generation tests, some of them invalid on purpose
  ]), {base: '.', since: sinceLastRun(copyVerbatim)})
    .pipe(gulp.dest(helpers.getPrecompiledPath()))
}

const generatePublicModules = _.memoize(
  function (ext) {
    const publicDir = helpers.getPrecompiledPath('public');

    function getNames(file) {
      const filePath = path.parse(file.path);
      const fileName = filePath.name.replace(/\.d$/gi, '');
      const moduleName = fileName === 'index' ? path.basename(filePath.dir) : fileName;
      const publicName = `${moduleName}.${ext}`;
      const modulePath = path.relative(publicDir, file.path);
      const publicPath = path.join(publicDir, publicName);
      return {moduleName, modulePath, publicPath}
    }

    return function () {
      const exts = ext === 'd.ts' ? [ext, 'js'] : [ext];
      return gulp.src(exts.flatMap(ext => [
        helpers.getPrecompiledPath(`modules/*.${ext}`),
        helpers.getPrecompiledPath(`modules/**/index.${ext}`),
      ]).concat([
        `!${publicDir}/**/*`
      ]), {since: gulp.lastRun(generatePublicModules(ext))})
        .pipe(new Transform({
          objectMode: true,
          transform(file, enc, cb) {
            const {moduleName, modulePath, publicPath} = getNames(file);
            const contents = isOverridden(moduleName, ext)
              ? null
              : getPublicModule(ext, file.path, moduleName, toModulePath(modulePath), helpers.getPrecompiledPath());
            // a kept tree usually has these already, and rewriting them costs a watcher an event each
            if (contents == null || isUpToDate(publicPath, contents)) {
              cb();
            } else {
              file.contents = Buffer.from(contents);
              file.path = publicPath;
              cb(null, file);
            }
          }
        }))
        .pipe(gulp.dest(publicDir));
    }
  },
)

function generateTypeSummary(folder, dest, ignore = dest) {
  const template = _.template(`<% _.forEach(files, (file) => { %>import '<%= file %>';
<% }) %>`);
  const destDir = path.parse(dest).dir;
  return function (done) {
    glob([`${folder}/**/*.d.ts`], {ignore}).then(files => {
      // glob returns directory order, which varies between builds; sort so that the same sources
      // always produce the same summary
      files = files.map(file => path.relative(destDir, file)).sort()
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, {recursive: true});
      }
      fs.writeFile(dest, template({files: files.map(toModulePath)}), done);
    })
  }
}

const generateCoreSummary = generateTypeSummary(
  helpers.getPrecompiledPath('src'),
  helpers.getPrecompiledPath('src/types/summary/core.d.ts'),
  helpers.getPrecompiledPath('src/types/summary/**/*')
);
const generateModuleSummary = generateTypeSummary(helpers.getPrecompiledPath('modules'), helpers.getPrecompiledPath('src/types/summary/modules.d.ts'))
const publicModules = gulp.parallel(PUBLIC_MODULE_EXTENSIONS.map(ext => generatePublicModules(ext)));


/**
 * Apply the `prebid/augmentation-reachable` policy to the generated declarations.
 *
 * The same check runs on the sources as a lint rule, but only the generated declarations show
 * which imports survived declaration emit - and it is those that decide whether an augmentation
 * reaches a consumer.
 */
function checkDeclarations(done) {
  const {checkFiles, listFiles} = require('./plugins/augmentationReachable.js');
  const root = helpers.getPrecompiledPath();
  // compiled test code is not part of the types consumers see, and includes fixtures that
  // deliberately violate this policy
  const ignore = [helpers.getPrecompiledPath('test')];
  const declarations = listFiles(root, ['.d.ts'], ignore);
  if (declarations.length === 0) {
    done(new Error(`no declaration files under '${root}', run 'gulp build' first`));
    return;
  }
  const problems = checkFiles(declarations, {
    coreEntry: helpers.getPrecompiledPath('src/prebid.public.d.ts'),
    ignore,
    project: 'tsconfig-strict.json'
  });
  if (problems.length > 0) {
    done(new Error(['', ...problems.map(
      ({file, line, column, message}) => `${path.relative(__dirname, file)}(${line},${column}): ${message}`
    )].join('\n')));
    return;
  }
  done();
}

const globalTemplate = _.template(`<% if (defineGlobal) {%>
import type {PrebidJS} from "../../prebidGlobal.ts";
declare global {
  let <%= pbGlobal %>: PrebidJS;
  interface Window {
    <%= pbGlobal %>: PrebidJS;
  }
}<% } %>`);

function generateGlobalDef(options) {
  return function (done) {
    fs.writeFile(helpers.getPrecompiledPath('src/types/summary/global.d.ts'), globalTemplate(buildOptions(options)), done);
  }
}

function generateBuildOptions(options = {}) {
  return function mkBuildOptions(done) {
    options = buildOptions(getDefaults(options));
    import('./customize/buildOptions.mjs').then(({getBuildOptionsModule}) => {
      const dest = getBuildOptionsModule();
      const contents = `export default ${JSON.stringify(options, null, 2)}`;
      if (isUpToDate(dest, contents)) {
        done();
        return;
      }
      if (!fs.existsSync(path.dirname(dest))) {
        fs.mkdirSync(path.dirname(dest), {recursive: true});
      }
      fs.writeFile(dest, contents, done);
    })
  }

}


const buildCreative = _.memoize(
  function buildCreative({dev = false} = {}) {
    const opts = {
      mode: dev ? 'development' : 'production',
      devtool: dev ? 'inline-source-map': false
    };
    return function() {
      return gulp.src(['creative/**/*'], {since: gulp.lastRun(buildCreative({dev}))})
        .pipe(webpackStream(Object.assign(require('./webpack.creative.js'), opts)))
        .pipe(gulp.dest('build/creative'))
    }
  },
  ({dev}) => dev
)

function generateCreativeRenderers() {
  const tpl = _.template('// this file is autogenerated, see creative/README.md\nexport const RENDERER = <%= JSON.stringify(contents.toString()) %>');
  return gulp.src(['build/creative/creative.js', 'build/creative/renderers/**/*.js'], {since: gulp.lastRun(generateCreativeRenderers)})
    .pipe(tap((file) => {
      file.contents = Buffer.from(tpl({contents: file.contents}));
    }))
    // a renderer in `build/creative` being newer than the last run does not mean its contents
    // changed, so `since` alone does not tell which ones need writing
    .pipe(new Transform({
      objectMode: true,
      transform(file, enc, cb) {
        cb(null, isUpToDate(path.join(helpers.getCreativeRendererPath(), file.relative), file.contents) ? undefined : file);
      }
    }))
    .pipe(gulp.dest(helpers.getCreativeRendererPath()))
}


/**
 * @param options build configuration
 * @param typeCheck whether to finish with the type checks (`ts-strict`, `check-declarations`,
 *   `ts-consumer`). Nothing else depends on them; off by default for dev builds.
 */
function precompile(options = {}, {typeCheck = !options.dev} = {}) {
  return gulp.series([
    cleanPrecompiled(options),
    stampPrecompiled(options),
    gulp.parallel(['ts', generateMetadataModules, generateBuildOptions(options)]),
    gulp.parallel([copyVerbatim, copyDeclarations, babelPrecomp(options)]),
    gulp.parallel([
      gulp.series([buildCreative(options), generateCreativeRenderers]),
      publicModules,
      generateCoreSummary,
      generateModuleSummary,
      generateGlobalDef(options),
    ]),
    recordPrecompiled(options),
  ].concat(typeCheck ? [
    gulp.parallel(['ts-strict', 'check-declarations', 'ts-consumer'])
  ] : []));
}


// Always incremental: tsc emits into `.cache/ts/out` and keeps its buildinfo beside it, so the two
// agree across runs and there is nothing for a non-incremental variant to protect against.
gulp.task('ts', helpers.execaTask('tsc --incremental'));
gulp.task('ts-strict', helpers.execaTask('tsc -p tsconfig-strict.json'));
gulp.task('ts-consumer', tsConsumer('link', [TS_MIN]));
gulp.task('check-declarations', checkDeclarations);
gulp.task('transpile', babelPrecomp());
gulp.task('precompile-dev', precompile({dev: true}));
gulp.task('precompile', precompile());
gulp.task('precompile-all-features-disabled', precompile({disableFeatures: helpers.getTestDisableFeatures()}));
gulp.task('verbatim', copyVerbatim)


module.exports = {
  precompile,
  babelPrecomp,
  copyDeclarations,
  cleanPrecompiled,
  recordPrecompiled,
  precompiledState
}
