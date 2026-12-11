import assert from "node:assert/strict";
import test from "node:test";
import {
  COIN_PRICE_MARKETS,
  PRICE_TIER_MULTIPLIERS,
  USD_FALLBACK_COUNTRIES,
  getCoinBundles,
  getCountryPricing,
  roundToNearestTen,
} from "./coin-pricing.mjs";

test("country lookup returns configured base prices and currencies", () => {
  const expectedPricing = {
    KE: ["KES", 10, 10],
    BJ: ["XOF", 100, 20], BF: ["XOF", 100, 20], CI: ["XOF", 100, 20],
    GW: ["XOF", 100, 20], ML: ["XOF", 100, 20], NE: ["XOF", 100, 20],
    SN: ["XOF", 100, 20], TG: ["XOF", 100, 20],
    CM: ["XAF", 100, 20], CF: ["XAF", 100, 20], TD: ["XAF", 100, 20],
    CG: ["XAF", 100, 20], GQ: ["XAF", 100, 20], GA: ["XAF", 100, 20],
    ZA: ["ZAR", 10, 80], NA: ["NAD", 10, 80], LS: ["LSL", 10, 80], SZ: ["SZL", 10, 80],
    NG: ["NGN", 100, 10], UG: ["UGX", 1000, 30], TZ: ["TZS", 1000, 50],
    RW: ["RWF", 100, 10], GH: ["GHS", 10, 110], EG: ["EGP", 50, 120],
    ET: ["ETB", 100, 80], ZM: ["ZMW", 10, 60], MW: ["MWK", 1000, 70],
    BW: ["BWP", 10, 90], MZ: ["MZN", 50, 100], AO: ["AOA", 500, 70],
    MA: ["MAD", 10, 130], DZ: ["DZD", 100, 90], TN: ["TND", 10, 420],
    LY: ["LYD", 10, 200], MU: ["MUR", 50, 140], CV: ["CVE", 100, 130],
    DJ: ["DJF", 100, 70], KM: ["KMF", 500, 150], GM: ["GMD", 50, 90],
    BI: ["BIF", 1000, 40], SD: ["SDG", 500, 110], ER: ["ERN", 10, 90],
    ST: ["STN", 10, 60],
    CD: ["USD", 1, 130], SL: ["USD", 1, 130], LR: ["USD", 1, 130],
    GN: ["USD", 1, 130], SO: ["USD", 1, 130], SS: ["USD", 1, 130],
    MG: ["USD", 1, 130], MR: ["USD", 1, 130], SC: ["USD", 1, 130],
    ZW: ["USD", 1, 130],
  };
  for (const [countryCode, [currency, basePrice, baseCoins]] of Object.entries(expectedPricing)) {
    const pricing = getCountryPricing(countryCode);
    assert.deepEqual(
      [pricing.currency, pricing.basePrice, pricing.baseCoins],
      [currency, basePrice, baseCoins],
      countryCode,
    );
  }
});

test("bundle tiers apply every multiplier and round coin awards to tens", () => {
  const bundles = getCoinBundles("GH");
  assert.deepEqual(bundles.map(({ multiplier }) => multiplier), PRICE_TIER_MULTIPLIERS);
  assert.deepEqual(bundles.map(({ amount }) => amount), [10, 50, 100, 250, 500]);
  assert.deepEqual(bundles.map(({ coins }) => coins), [110, 550, 1100, 2750, 5500]);
  assert.ok(bundles.every(({ coins }) => Number.isInteger(coins) && coins % 10 === 0));
});

test("Kenya top-ups cannot be purchased below KES 50", () => {
  const bundles = getCoinBundles("KE");
  assert.equal(bundles[0].amount, 10);
  assert.equal(bundles[0].paymentEligible, false);
  assert.equal(bundles[0].minimumAmount, 50);
  assert.equal(bundles[1].amount, 50);
  assert.equal(bundles[1].paymentEligible, true);
});

test("unsupported currencies and Paystack minimums cannot be checked out", () => {
  assert.ok(getCoinBundles("CM").every(({ paymentEligible, paystackSupported }) =>
    !paymentEligible && !paystackSupported));
  assert.equal(getCoinBundles("CD")[0].paymentEligible, false);
  assert.equal(getCoinBundles("CD")[0].minimumAmount, 2);
  assert.ok(getCoinBundles("CD").slice(1).every(({ paymentEligible }) => paymentEligible));
  assert.ok(getCoinBundles("SN").every(({ paymentEligible }) => paymentEligible));
  assert.equal(getCoinBundles("SN")[0].amountMinor, 100);
  assert.equal(getCoinBundles("CM")[0].amountMinor, 100);
});

test("all configured African market codes are unique and have complete bundles", () => {
  const countries = [
    ...COIN_PRICE_MARKETS.flatMap(({ countries }) => countries),
    ...USD_FALLBACK_COUNTRIES,
  ];
  assert.equal(countries.length, 54);
  assert.equal(new Set(countries.map(({ code }) => code)).size, countries.length);
  for (const { code } of countries) {
    assert.equal(getCoinBundles(code).length, 5);
  }
});

test("roundToNearestTen handles rounding and rejects invalid values", () => {
  assert.equal(roundToNearestTen(14), 10);
  assert.equal(roundToNearestTen(15), 20);
  assert.equal(roundToNearestTen(25), 30);
  assert.throws(() => roundToNearestTen(-1), RangeError);
  assert.throws(() => roundToNearestTen(Number.NaN), RangeError);
});
