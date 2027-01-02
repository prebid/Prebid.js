import { expect } from 'chai';
import { getPriceBucketString, isValidPriceConfig } from 'src/cpmBucketManager.js';
import { config } from 'src/config.js';

const cpmFixtures = require('test/fixtures/cpmInputsOutputs.json');

describe('cpmBucketManager', function () {
  describe('getPriceBucketString', function () {
    it('getPriceBucketString function generates the correct price strings', function () {
      const input = cpmFixtures.cpmInputs;
      for (let i = 0; i < input.length; i++) {
        const output = getPriceBucketString(input[i]);
        const jsonOutput = JSON.stringify(output);
        expect(jsonOutput).to.deep.equal(JSON.stringify(cpmFixtures.priceStringOutputs[i]));
      }
    });

    it('gets the correct custom bucket strings', function () {
      const cpm = 16.50908;
      const customConfig = {
        'buckets': [{
          'precision': 4,
          'max': 3,
          'increment': 0.01,
        },
        {
          'precision': 4,
          'max': 18,
          'increment': 0.05,
          'cap': true
        }]
      };
      const expected = '{"low":"5.00","med":"16.50","high":"16.50","auto":"16.50","dense":"16.50","custom":"16.5000"}';
      const output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('gets the correct custom bucket strings with irregular increment', function () {
      const cpm = 14.50908;
      const customConfig = {
        'buckets': [{
          'precision': 4,
          'max': 4,
          'increment': 0.01,
        },
        {
          'precision': 4,
          'max': 18,
          'increment': 0.3,
          'cap': true
        }]
      };
      const expected = '{"low":"5.00","med":"14.50","high":"14.50","auto":"14.50","dense":"14.50","custom":"14.5000"}';
      const output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('gets the correct custom bucket strings in non-USD currency', function () {
      const cpm = 16.50908 * 110.49;
      const customConfig = {
        'buckets': [{
          'precision': 4,
          'max': 3,
          'increment': 0.01,
        },
        {
          'precision': 4,
          'max': 18,
          'increment': 0.05,
          'cap': true
        }]
      };
      const expected = '{"low":"552.45","med":"1823.09","high":"1823.09","auto":"1823.09","dense":"1823.09","custom":"1823.0850"}';
      const output = getPriceBucketString(cpm, customConfig, 110.49);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('gets the correct custom bucket strings with specific cpms that round oddly with certain increments', function () {
      let customConfig = {
        'buckets': [{
          'precision': 4,
          'max': 4,
          'increment': 0.10,
        }]
      };
      let cpm = 2.21;
      let expected = '{"low":"2.00","med":"2.20","high":"2.21","auto":"2.20","dense":"2.21","custom":"2.2000"}';
      let output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      cpm = 3.15;
      expected = '{"low":"3.00","med":"3.10","high":"3.15","auto":"3.15","dense":"3.15","custom":"3.1000"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      customConfig = {
        'buckets': [{
          'precision': 3,
          'max': 6,
          'increment': 0.08,
        }]
      };
      cpm = 4.89;
      expected = '{"low":"4.50","med":"4.80","high":"4.89","auto":"4.85","dense":"4.85","custom":"4.880"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      customConfig = {
        'buckets': [{
          'precision': 3,
          'max': 6,
          'increment': 0.05,
        }]
      };
      cpm = 2.98;
      expected = '{"low":"2.50","med":"2.90","high":"2.98","auto":"2.95","dense":"2.98","custom":"2.950"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      cpm = 2.99;
      expected = '{"low":"2.50","med":"2.90","high":"2.99","auto":"2.95","dense":"2.99","custom":"2.950"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      customConfig = {
        'buckets': [{
          'precision': 2,
          'max': 6,
          'increment': 0.01,
        }]
      };
      cpm = 4.01;
      expected = '{"low":"4.00","med":"4.00","high":"4.01","auto":"4.00","dense":"4.00","custom":"4.01"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      cpm = 4.68;
      expected = '{"low":"4.50","med":"4.60","high":"4.68","auto":"4.65","dense":"4.65","custom":"4.68"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);

      cpm = 4.69;
      expected = '{"low":"4.50","med":"4.60","high":"4.69","auto":"4.65","dense":"4.65","custom":"4.69"}';
      output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('keeps a cpm that is exactly on an increment in its own bucket', function () {
      for (let cents = 1; cents <= 2000; cents++) {
        const cpm = cents / 100;
        expect(getPriceBucketString(cpm).high).to.equal(cpm.toFixed(2));
      }
    });

    it('keeps a cpm on an increment in its own bucket when the bucket does not start at 0', function () {
      const customConfig = {
        buckets: [
          { max: 2.5, increment: 0.05 },
          { max: 20, increment: 0.01 }
        ]
      };
      expect(getPriceBucketString(2.51, customConfig).custom).to.equal('2.51');
      expect(getPriceBucketString(2.78, customConfig).custom).to.equal('2.78');
    });

    it('does not round a cpm just below an increment up to it', function () {
      expect(getPriceBucketString(1.1399).high).to.equal('1.13');
      expect(getPriceBucketString(1.13999999999).high).to.equal('1.13');
      expect(getPriceBucketString(4.9999).auto).to.equal('4.95');
    });

    it('uses the highest maximum and its precision above the cap', function () {
      const buckets = [{ max: 20, increment: 0.5, precision: 3 }, { max: 5, increment: 0.1 }];
      expect(getPriceBucketString(25, { buckets }).custom).to.equal('20.000');
      expect(getPriceBucketString(50, { buckets }, 2).custom).to.equal('40.000');
    });

    it('gets custom bucket strings and it should honor 0', function () {
      const cpm = 16.50908;
      const customConfig = {
        'buckets': [
          {
            'precision': 0,
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      const expected = '{"low":"5.00","med":"16.50","high":"16.50","auto":"16.50","dense":"16.50","custom":"17"}';
      const output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('gets the custom bucket strings without passing precision and it should honor the default precision', function () {
      const cpm = 16.50908;
      const customConfig = {
        'buckets': [
          {
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      const expected = '{"low":"5.00","med":"16.50","high":"16.50","auto":"16.50","dense":"16.50","custom":"16.50"}';
      const output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('defaults to Math.floor if no rounding function is provided', function () {
      const cpm = 6.516;
      const customConfig = {
        'buckets': [
          {
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      const expected = '{"low":"5.00","med":"6.50","high":"6.51","auto":"6.50","dense":"6.50","custom":"6.50"}';
      const output = getPriceBucketString(cpm, customConfig);
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('accepts custom rounding functions', function () {
      const cpm = 6.516;
      const customConfig = {
        'buckets': [
          {
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      const getConfig = config.getConfig;
      config.getConfig = () => Math.ceil;
      const expected = '{"low":"5.00","med":"6.60","high":"6.52","auto":"6.60","dense":"6.55","custom":"6.55"}';
      const output = getPriceBucketString(cpm, customConfig);
      config.getConfig = getConfig;
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });

    it('preserves exact increments and prices just above them with Math.ceil', function () {
      const stub = sinon.stub(config, 'getConfig');
      try {
        stub.withArgs('cpmRoundingFunction').returns(Math.ceil);
        expect(getPriceBucketString(0.07).high).to.equal('0.07');
        expect(getPriceBucketString(0.07000000001).high).to.equal('0.08');
      } finally {
        stub.restore();
      }
    });

    it('distinguishes half steps from prices just below them with Math.round', function () {
      const stub = sinon.stub(config, 'getConfig');
      try {
        stub.withArgs('cpmRoundingFunction').returns(Math.round);
        expect(getPriceBucketString(0.145).high).to.equal('0.15');
        expect(getPriceBucketString(0.14499999999).high).to.equal('0.14');
      } finally {
        stub.restore();
      }
    });

    it('falls back to Math.floor when the callback returns an invalid value or throws', function () {
      const stub = sinon.stub(config, 'getConfig');
      try {
        for (const result of [undefined, null, 'bad', '2', NaN, Infinity, -Infinity]) {
          stub.withArgs('cpmRoundingFunction').returns(() => result);
          expect(getPriceBucketString(6.516).dense).to.equal('6.50');
        }
        stub.withArgs('cpmRoundingFunction').returns(() => { throw new Error(); });
        expect(getPriceBucketString(6.516).high).to.equal('6.51');
      } finally {
        stub.restore();
      }
    });

    it('will default to Math.floor if passed an invalid rounding function', function () {
      const cpm = 6.516;
      const customConfig = {
        'buckets': [
          {
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      const getConfig = config.getConfig;
      config.getConfig = () => Math.ceil(5.3);
      const expected = '{"low":"5.00","med":"6.50","high":"6.51","auto":"6.50","dense":"6.50","custom":"6.50"}';
      const output = getPriceBucketString(cpm, customConfig);
      config.getConfig = getConfig;
      expect(JSON.stringify(output)).to.deep.equal(expected);
    });
  });

  describe('isValidPriceConfig', function () {
    it('requires at least one bucket', function () {
      expect(isValidPriceConfig({ buckets: [] })).to.be.false;
    });

    it('checks whether custom config is valid', function () {
      const badConfig = {
        'buckets': [{
          'max': 3,
          'increment': 0.01,
        },
        {
          'max': 18,
          // missing increment prop
          'cap': true
        }]
      };
      expect(isValidPriceConfig(badConfig)).to.be.false;

      const customConfig = {
        'buckets': [
          {
            'max': 18,
            'increment': 0.05,
          }
        ]
      };
      expect(isValidPriceConfig(customConfig)).to.be.true;
    });
  });
});
