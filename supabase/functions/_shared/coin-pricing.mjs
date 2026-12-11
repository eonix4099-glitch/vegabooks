export const PRICE_TIER_MULTIPLIERS = [1, 5, 10, 25, 50];
export const PAYSTACK_SUPPORTED_CURRENCIES = ["KES", "USD", "GHS", "ZAR", "NGN", "XOF"];

export const CURRENCY_MINOR_UNIT_MULTIPLIERS = {
  KES: 100,
  XOF: 1,
  XAF: 1,
  ZAR: 100,
  NAD: 100,
  LSL: 100,
  SZL: 100,
  NGN: 100,
  UGX: 1,
  TZS: 100,
  RWF: 1,
  GHS: 100,
  EGP: 100,
  ETB: 100,
  ZMW: 100,
  MWK: 100,
  BWP: 100,
  MZN: 100,
  AOA: 100,
  MAD: 100,
  DZD: 100,
  TND: 1000,
  LYD: 1000,
  MUR: 100,
  CVE: 100,
  DJF: 1,
  KMF: 1,
  GMD: 100,
  BIF: 1,
  SDG: 100,
  ERN: 100,
  STN: 100,
  USD: 100,
};

export const PAYSTACK_MINIMUM_LOCAL_PRICES = {
  KES: 50,
  USD: 2,
  NGN: 50,
  GHS: 0.1,
  ZAR: 1,
  XOF: 1,
};

export const COIN_PRICE_MARKETS = [
  {
    regionCode: "KE",
    regionName: "Kenya",
    currency: "KES",
    basePrice: 10,
    baseCoins: 10,
    countries: [{ code: "KE", name: "Kenya" }],
  },
  {
    regionCode: "WAEMU",
    regionName: "WAEMU",
    currency: "XOF",
    basePrice: 100,
    baseCoins: 20,
    countries: [
      { code: "BJ", name: "Benin" },
      { code: "BF", name: "Burkina Faso" },
      { code: "CI", name: "Cote d'Ivoire" },
      { code: "GW", name: "Guinea-Bissau" },
      { code: "ML", name: "Mali" },
      { code: "NE", name: "Niger" },
      { code: "SN", name: "Senegal" },
      { code: "TG", name: "Togo" },
    ],
  },
  {
    regionCode: "CEMAC",
    regionName: "CEMAC",
    currency: "XAF",
    basePrice: 100,
    baseCoins: 20,
    countries: [
      { code: "CM", name: "Cameroon" },
      { code: "CF", name: "Central African Republic" },
      { code: "TD", name: "Chad" },
      { code: "CG", name: "Republic of the Congo" },
      { code: "GQ", name: "Equatorial Guinea" },
      { code: "GA", name: "Gabon" },
    ],
  },
  {
    regionCode: "CMA",
    regionName: "Common Monetary Area",
    basePrice: 10,
    baseCoins: 80,
    countries: [
      { code: "ZA", name: "South Africa", currency: "ZAR" },
      { code: "NA", name: "Namibia", currency: "NAD" },
      { code: "LS", name: "Lesotho", currency: "LSL" },
      { code: "SZ", name: "Eswatini", currency: "SZL" },
    ],
  },
  {
    regionCode: "NG",
    regionName: "Nigeria",
    currency: "NGN",
    basePrice: 100,
    baseCoins: 10,
    countries: [{ code: "NG", name: "Nigeria" }],
  },
  {
    regionCode: "UG",
    regionName: "Uganda",
    currency: "UGX",
    basePrice: 1000,
    baseCoins: 30,
    countries: [{ code: "UG", name: "Uganda" }],
  },
  {
    regionCode: "TZ",
    regionName: "Tanzania",
    currency: "TZS",
    basePrice: 1000,
    baseCoins: 50,
    countries: [{ code: "TZ", name: "Tanzania" }],
  },
  {
    regionCode: "RW",
    regionName: "Rwanda",
    currency: "RWF",
    basePrice: 100,
    baseCoins: 10,
    countries: [{ code: "RW", name: "Rwanda" }],
  },
  {
    regionCode: "GH",
    regionName: "Ghana",
    currency: "GHS",
    basePrice: 10,
    baseCoins: 110,
    countries: [{ code: "GH", name: "Ghana" }],
  },
  {
    regionCode: "EG",
    regionName: "Egypt",
    currency: "EGP",
    basePrice: 50,
    baseCoins: 120,
    countries: [{ code: "EG", name: "Egypt" }],
  },
  {
    regionCode: "ET",
    regionName: "Ethiopia",
    currency: "ETB",
    basePrice: 100,
    baseCoins: 80,
    countries: [{ code: "ET", name: "Ethiopia" }],
  },
  {
    regionCode: "ZM",
    regionName: "Zambia",
    currency: "ZMW",
    basePrice: 10,
    baseCoins: 60,
    countries: [{ code: "ZM", name: "Zambia" }],
  },
  {
    regionCode: "MW",
    regionName: "Malawi",
    currency: "MWK",
    basePrice: 1000,
    baseCoins: 70,
    countries: [{ code: "MW", name: "Malawi" }],
  },
  {
    regionCode: "BW",
    regionName: "Botswana",
    currency: "BWP",
    basePrice: 10,
    baseCoins: 90,
    countries: [{ code: "BW", name: "Botswana" }],
  },
  {
    regionCode: "MZ",
    regionName: "Mozambique",
    currency: "MZN",
    basePrice: 50,
    baseCoins: 100,
    countries: [{ code: "MZ", name: "Mozambique" }],
  },
  {
    regionCode: "AO",
    regionName: "Angola",
    currency: "AOA",
    basePrice: 500,
    baseCoins: 70,
    countries: [{ code: "AO", name: "Angola" }],
  },
  {
    regionCode: "MA",
    regionName: "Morocco",
    currency: "MAD",
    basePrice: 10,
    baseCoins: 130,
    countries: [{ code: "MA", name: "Morocco" }],
  },
  {
    regionCode: "DZ",
    regionName: "Algeria",
    currency: "DZD",
    basePrice: 100,
    baseCoins: 90,
    countries: [{ code: "DZ", name: "Algeria" }],
  },
  {
    regionCode: "TN",
    regionName: "Tunisia",
    currency: "TND",
    basePrice: 10,
    baseCoins: 420,
    countries: [{ code: "TN", name: "Tunisia" }],
  },
  {
    regionCode: "LY",
    regionName: "Libya",
    currency: "LYD",
    basePrice: 10,
    baseCoins: 200,
    countries: [{ code: "LY", name: "Libya" }],
  },
  {
    regionCode: "MU",
    regionName: "Mauritius",
    currency: "MUR",
    basePrice: 50,
    baseCoins: 140,
    countries: [{ code: "MU", name: "Mauritius" }],
  },
  {
    regionCode: "CV",
    regionName: "Cabo Verde",
    currency: "CVE",
    basePrice: 100,
    baseCoins: 130,
    countries: [{ code: "CV", name: "Cabo Verde" }],
  },
  {
    regionCode: "DJ",
    regionName: "Djibouti",
    currency: "DJF",
    basePrice: 100,
    baseCoins: 70,
    countries: [{ code: "DJ", name: "Djibouti" }],
  },
  {
    regionCode: "KM",
    regionName: "Comoros",
    currency: "KMF",
    basePrice: 500,
    baseCoins: 150,
    countries: [{ code: "KM", name: "Comoros" }],
  },
  {
    regionCode: "GM",
    regionName: "The Gambia",
    currency: "GMD",
    basePrice: 50,
    baseCoins: 90,
    countries: [{ code: "GM", name: "The Gambia" }],
  },
  {
    regionCode: "BI",
    regionName: "Burundi",
    currency: "BIF",
    basePrice: 1000,
    baseCoins: 40,
    countries: [{ code: "BI", name: "Burundi" }],
  },
  {
    regionCode: "SD",
    regionName: "Sudan",
    currency: "SDG",
    basePrice: 500,
    baseCoins: 110,
    countries: [{ code: "SD", name: "Sudan" }],
  },
  {
    regionCode: "ER",
    regionName: "Eritrea",
    currency: "ERN",
    basePrice: 10,
    baseCoins: 90,
    countries: [{ code: "ER", name: "Eritrea" }],
  },
  {
    regionCode: "ST",
    regionName: "Sao Tome and Principe",
    currency: "STN",
    basePrice: 10,
    baseCoins: 60,
    countries: [{ code: "ST", name: "Sao Tome and Principe" }],
  },
];

export const USD_FALLBACK_COUNTRIES = [
  { code: "CD", name: "Democratic Republic of the Congo" },
  { code: "SL", name: "Sierra Leone" },
  { code: "LR", name: "Liberia" },
  { code: "GN", name: "Guinea" },
  { code: "SO", name: "Somalia" },
  { code: "SS", name: "South Sudan" },
  { code: "MG", name: "Madagascar" },
  { code: "MR", name: "Mauritania" },
  { code: "SC", name: "Seychelles" },
  { code: "ZW", name: "Zimbabwe" },
];

export const USD_FALLBACK_MARKET = {
  regionCode: "USD",
  regionName: "USD fallback",
  currency: "USD",
  basePrice: 1,
  baseCoins: 130,
  countries: USD_FALLBACK_COUNTRIES,
};

const countryPricing = new Map();
for (const market of [...COIN_PRICE_MARKETS, USD_FALLBACK_MARKET]) {
  for (const country of market.countries) {
    const currency = country.currency ?? market.currency;
    if (countryPricing.has(country.code)) {
      throw new Error(`Duplicate coin-pricing country code: ${country.code}`);
    }
    countryPricing.set(country.code, {
      countryCode: country.code,
      countryName: country.name,
      regionCode: market.regionCode,
      regionName: market.regionName,
      currency,
      minorUnitMultiplier: CURRENCY_MINOR_UNIT_MULTIPLIERS[currency] ?? 100,
      basePrice: market.basePrice,
      baseCoins: market.baseCoins,
    });
  }
}

export function roundToNearestTen(amount) {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError("Coin amount must be a non-negative finite number.");
  }
  const rounded = Math.round(amount / 10) * 10;
  if (!Number.isSafeInteger(rounded)) {
    throw new RangeError("Rounded coin amount is outside the safe integer range.");
  }
  return rounded;
}

export function getCountryPricing(countryCode) {
  const normalizedCode = typeof countryCode === "string" ? countryCode.trim().toUpperCase() : "";
  const configured = countryPricing.get(normalizedCode);
  if (configured) return { ...configured };
  return {
    countryCode: normalizedCode,
    countryName: "Other",
    regionCode: USD_FALLBACK_MARKET.regionCode,
    regionName: USD_FALLBACK_MARKET.regionName,
    currency: USD_FALLBACK_MARKET.currency,
    minorUnitMultiplier: CURRENCY_MINOR_UNIT_MULTIPLIERS.USD,
    basePrice: USD_FALLBACK_MARKET.basePrice,
    baseCoins: USD_FALLBACK_MARKET.baseCoins,
  };
}

export function getCoinBundles(countryCode) {
  const pricing = getCountryPricing(countryCode);
  return PRICE_TIER_MULTIPLIERS.map((multiplier) => {
    const amount = pricing.basePrice * multiplier;
    const amountMinor = amount * pricing.minorUnitMultiplier;
    const paystackSupported = PAYSTACK_SUPPORTED_CURRENCIES.includes(pricing.currency);
    if (!Number.isSafeInteger(amountMinor)) {
      throw new RangeError("Bundle amount is outside the safe integer range.");
    }
    return {
      multiplier,
      currency: pricing.currency,
      amount,
      amountMinor,
      minimumAmount: PAYSTACK_MINIMUM_LOCAL_PRICES[pricing.currency] ?? null,
      paystackSupported,
      paymentEligible: paystackSupported &&
        amount >= (PAYSTACK_MINIMUM_LOCAL_PRICES[pricing.currency] ?? 0),
      coins: roundToNearestTen(pricing.baseCoins * multiplier),
    };
  });
}
