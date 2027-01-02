import { isEmpty, logWarn } from './utils.js';
import { config } from './config.js';

const _defaultPrecision = 2;
const _lgPriceConfig = {
  'buckets': [{
    'max': 5,
    'increment': 0.5
  }]
};
const _mgPriceConfig = {
  'buckets': [{
    'max': 20,
    'increment': 0.1
  }]
};
const _hgPriceConfig = {
  'buckets': [{
    'max': 20,
    'increment': 0.01
  }]
};
const _densePriceConfig = {
  'buckets': [{
    'max': 3,
    'increment': 0.01
  },
  {
    'max': 8,
    'increment': 0.05
  },
  {
    'max': 20,
    'increment': 0.5
  }]
};
const _autoPriceConfig = {
  'buckets': [{
    'max': 5,
    'increment': 0.05
  },
  {
    'max': 10,
    'increment': 0.1
  },
  {
    'max': 20,
    'increment': 0.5
  }]
};

function getPriceBucketString(cpm, customConfig, granularityMultiplier = 1) {
  let cpmFloat: any = parseFloat(cpm);
  if (isNaN(cpmFloat)) {
    cpmFloat = '';
  }

  return {
    low: (cpmFloat === '') ? '' : getCpmStringValue(cpm, _lgPriceConfig, granularityMultiplier),
    med: (cpmFloat === '') ? '' : getCpmStringValue(cpm, _mgPriceConfig, granularityMultiplier),
    high: (cpmFloat === '') ? '' : getCpmStringValue(cpm, _hgPriceConfig, granularityMultiplier),
    auto: (cpmFloat === '') ? '' : getCpmStringValue(cpm, _autoPriceConfig, granularityMultiplier),
    dense: (cpmFloat === '') ? '' : getCpmStringValue(cpm, _densePriceConfig, granularityMultiplier),
    custom: (cpmFloat === '') ? '' : getCpmStringValue(cpm, customConfig, granularityMultiplier)
  };
}

function getCpmStringValue(cpm, config, granularityMultiplier) {
  if (!isValidPriceConfig(config)) {
    return '';
  }
  const cap = config.buckets.reduce((prev, curr) => {
    if (prev.max > curr.max) {
      return prev;
    }
    return curr;
  }, {
    'max': 0,
  });

  if (cpm > cap.max * granularityMultiplier) {
    const { precision = _defaultPrecision } = cap;
    return (cap.max * granularityMultiplier).toFixed(precision);
  }
  let bucketMin = 0;
  for (const bucket of config.buckets) {
    const bucketMax = bucket.max * granularityMultiplier;
    if (cpm <= bucketMax && cpm >= bucketMin) {
      return getCpmTarget(cpm, bucket, bucketMin, granularityMultiplier);
    }
    bucketMin = bucketMax;
  }
  return '';
}

function isValidPriceConfig(config) {
  if (isEmpty(config) || !Array.isArray(config.buckets) || config.buckets.length === 0) {
    return false;
  }
  let isValid = true;
  config.buckets.forEach(bucket => {
    if (!bucket.max || !bucket.increment) {
      isValid = false;
    }
  });
  return isValid;
}

declare module './config' {
  interface Config {
    /**
     * CPM rounding function. Default is Math.floor.
     * @param cpm
     */
    cpmRoundingFunction?: (cpm: number) => number;
  }
}

function getCpmTarget(cpm, bucket, bucketMin, granularityMultiplier) {
  const precision = typeof bucket.precision !== 'undefined' ? bucket.precision : _defaultPrecision;
  const increment = bucket.increment * granularityMultiplier;
  let roundingFunction = Math.floor;
  const customRoundingFunction = config.getConfig('cpmRoundingFunction');
  if (typeof customRoundingFunction === 'function') {
    roundingFunction = customRoundingFunction;
  }

  // Floor and ceil change at whole steps, Math.round at half steps. Subtracting a nonzero
  // bucket minimum can lose precision relative to the original CPM (e.g. 2.51 - 2.50).
  const steps = (cpm - bucketMin) / increment;
  const boundary = Math.round(steps * 2) / 2;
  const tolerance = 2 * Number.EPSILON * Math.abs(cpm / increment);
  const cpmToRound = Math.abs(steps - boundary) <= tolerance ? boundary : steps;
  let rounded;
  try {
    rounded = roundingFunction(cpmToRound);
  } catch (err) {
    rounded = NaN;
  }
  if (!Number.isFinite(rounded)) {
    logWarn('Invalid rounding function passed in config');
    rounded = Math.floor(cpmToRound);
  }
  let cpmTarget = rounded * increment + bucketMin;
  // force to 10 decimal places to deal with imprecise decimal/binary conversions
  //    (for example 0.1 * 3 = 0.30000000000000004)

  cpmTarget = Number(cpmTarget.toFixed(10));
  return cpmTarget.toFixed(precision);
}

export { getPriceBucketString, isValidPriceConfig };
