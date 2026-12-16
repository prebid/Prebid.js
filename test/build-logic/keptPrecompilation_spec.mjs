import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import sinon from 'sinon';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRequire } from 'node:module';
import gulp from 'gulp';
import helpers from '../../gulpHelpers.js';

const require = createRequire(import.meta.url);
const MODULE = require.resolve('../../gulp.precompilation.js');

/**
 * `dist/src` is wiped before the first precompile in a process unless the precompile that left it
 * completed over the same input files. Each "process" here is a fresh copy of
 * gulp.precompilation.js, which is where that per-process state lives.
 */
describe('keeping dist/src across processes', function () {
  this.timeout(15000);

  let root, sources, buildScript, sandbox, sourceReader, options;

  function newProcess() {
    delete require.cache[MODULE];
    return require(MODULE);
  }

  function run(task) {
    return new Promise((resolve, reject) => gulp.series(task)(err => err ? reject(err) : resolve()));
  }

  /** One complete precompile, as far as the tree and its record are concerned. */
  async function completedPrecompile(opts = options) {
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(opts));
    writeOutput();
    await finish(precompilation, opts);
  }

  /** The end of a precompile: babel, then the record. */
  async function finish(precompilation, opts = options) {
    await run(precompilation.babelPrecomp(opts));
    await run(precompilation.recordPrecompiled(opts));
  }

  function writeOutput() {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'output.js'), 'output');
  }

  function outputExists() {
    return fs.existsSync(path.join(root, 'output.js'));
  }

  function sinceOfBabel(precompilation, opts = options) {
    return run(precompilation.babelPrecomp(opts)).then(() => sourceReader.lastCall.args[1].since);
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbjs-kept-precompilation-'));
    sources = fs.mkdtempSync(path.join(os.tmpdir(), 'pbjs-kept-precompilation-src-'));
    fs.writeFileSync(path.join(sources, 'a.js'), 'export const a = 1;');
    buildScript = `${root}-script.js`;
    fs.writeFileSync(buildScript, 'v1');
    sandbox = sinon.createSandbox();
    sandbox.stub(helpers, 'getBuildScripts').returns([buildScript]);
    sandbox.stub(helpers, 'getPrecompiledPath').callsFake((...parts) => path.join(root, ...parts.filter(Boolean)));
    sandbox.stub(helpers, 'getSourceFolders').returns([sources]);
    sandbox.stub(helpers, 'getSourcePatterns').returns([path.join(sources, '*.js')]);
    sourceReader = sandbox.stub(gulp, 'src').callsFake(() => Readable.from([]));
    // a key of its own, so that nothing here can read or write another build's cache
    options = { disableFeatures: [], distUrlBase: root };
  });

  afterEach(() => {
    sandbox.restore();
    delete require.cache[MODULE];
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(sources, { recursive: true, force: true });
    fs.rmSync(buildScript, { force: true });
  });

  it('wipes a tree with no record of a completed precompile', async () => {
    writeOutput();
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('keeps a tree whose inputs are unchanged, and transpiles only what changed since it was built', async () => {
    await completedPrecompile();
    const { started } = JSON.parse(fs.readFileSync(path.join(root, '.precompilation-state'), 'utf8'));
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    expect(outputExists()).to.equal(true);
    expect(await sinceOfBabel(precompilation)).to.equal(started);
  });

  it('removes the record while precompiling, so that one that does not complete leaves a tree to wipe', async () => {
    await completedPrecompile();
    await run(newProcess().cleanPrecompiled(options));
    expect(fs.existsSync(path.join(root, '.precompilation-state'))).to.equal(false);
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  Object.entries({
    'a source was added': () => fs.writeFileSync(path.join(sources, 'b.js'), ''),
    'a source was removed': () => fs.rmSync(path.join(sources, 'a.js')),
    'a source was renamed': () => fs.renameSync(path.join(sources, 'a.js'), path.join(sources, 'a.ts')),
    'a build script was changed': () => fs.writeFileSync(buildScript, 'v2'),
  }).forEach(([change, makeChange]) => {
    it(`wipes the tree when ${change}`, async () => {
      await completedPrecompile();
      makeChange();
      await run(newProcess().cleanPrecompiled(options));
      expect(outputExists()).to.equal(false);
    });
  });

  it('records the inputs as of when the tree was kept or wiped, not as of the end', async () => {
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    writeOutput();
    // a source that goes away mid-process may leave its output behind
    fs.rmSync(path.join(sources, 'a.js'));
    await finish(precompilation, options);
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('wipes a tree built by scripts that changed while the process was running', async () => {
    const precompilation = newProcess();
    fs.writeFileSync(buildScript, 'v2');
    await run(precompilation.cleanPrecompiled(options));
    writeOutput();
    await finish(precompilation);
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('transpiles everything when a babel plugin needs all files', async () => {
    if (Object.hasOwn(helpers.argv, 'polyfills')) {
      sandbox.stub(helpers.argv, 'polyfills').value(true);
    } else {
      sandbox.define(helpers.argv, 'polyfills', true);
    }
    await completedPrecompile();
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    expect(outputExists()).to.equal(true);
    expect(await sinceOfBabel(precompilation)).to.equal(undefined);
  });

  it('records nothing after a precompile that saw a source that is gone again', async () => {
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    writeOutput();
    await finish(precompilation, options);
    // a watch session precompiles a new source, which is then deleted
    fs.writeFileSync(path.join(sources, 'b.js'), '');
    await run(precompilation.cleanPrecompiled(options));
    await finish(precompilation, options);
    fs.rmSync(path.join(sources, 'b.js'));
    await run(precompilation.cleanPrecompiled(options));
    await finish(precompilation, options);
    expect(fs.existsSync(path.join(root, '.precompilation-state'))).to.equal(false);
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('wipes a tree that babel wrote to outside a precompile', async () => {
    await completedPrecompile();
    await run(newProcess().babelPrecomp({ ...options, disableFeatures: ['VIDEO'] }));
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('wipes a tree that a standalone verbatim copy wrote to', async () => {
    await completedPrecompile();
    newProcess();
    await run(gulp.task('verbatim'));
    await run(newProcess().cleanPrecompiled(options));
    expect(outputExists()).to.equal(false);
  });

  it('records nothing when babel last ran with a key other than the current one', async () => {
    // as when package.json or metadata change while a watch session keeps its babel task
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    writeOutput();
    await run(precompilation.babelPrecomp({ ...options, disableFeatures: ['VIDEO'] }));
    await run(precompilation.recordPrecompiled(options));
    expect(fs.existsSync(path.join(root, '.precompilation-state'))).to.equal(false);
  });

  it('transpiles everything when the kept tree was built for another configuration', async () => {
    await completedPrecompile();
    const precompilation = newProcess();
    await run(precompilation.cleanPrecompiled(options));
    expect(await sinceOfBabel(precompilation, { ...options, disableFeatures: ['VIDEO'] })).to.equal(undefined);
  });
});
