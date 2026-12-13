import { anonymisedIdSubmodule } from 'modules/anonymisedIdSystem.js';
import * as utils from 'src/utils.js';
import { expect } from 'chai';
import sinon from 'sinon';

describe('anonymisedId submodule (removed, no-op stub)', function () {
  let logWarnStub;

  beforeEach(function () {
    logWarnStub = sinon.stub(utils, 'logWarn');
  });

  afterEach(function () {
    logWarnStub.restore();
  });

  it('keeps the anonymisedId name so existing configurations still match', function () {
    expect(anonymisedIdSubmodule.name).to.equal('anonymisedId');
  });

  it('getId provides no ID and warns that the module has been removed', function () {
    expect(anonymisedIdSubmodule.getId()).to.equal(undefined);
    sinon.assert.calledOnce(logWarnStub);
    expect(logWarnStub.firstCall.args[0]).to.contain('has been removed');
  });

  it('decode provides no ID, even for a previously valid value', function () {
    expect(anonymisedIdSubmodule.decode('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).to.equal(undefined);
  });
});
