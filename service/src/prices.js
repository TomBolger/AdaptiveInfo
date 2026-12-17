// What each provider charges us, in US dollars, as published on the official pricing pages. Users pay
// exactly this (first paid tier, Standard/paid tier for Gemini), nothing added. When a price changes:
// edit the number, the `read` date and, for a dated change, add a period. cost.js turns these into
// integer micro-dollars.
//
// Units:  Gemini            dollars per 1,000,000 tokens
//         Maps Platform     dollars per 1,000 billable events (first paid tier after the free cap)
//         Text-to-Speech    dollars per 1,000,000 characters

export var READ = '2026-12-17';

export var SOURCES = {
  gemini: { name: 'Gemini Developer API pricing', url: 'https://ai.google.dev/gemini-api/docs/pricing', read: READ,
            note: 'Redirects to aistudio.google.com/docs/pricing. Paid tier, Standard.' },
  maps: { name: 'Google Maps Platform pricing', url: 'https://developers.google.com/maps/billing-and-pricing/pricing', read: READ,
          note: 'First paid tier after the free monthly cap. All prices USD per 1,000 billable events.' },
  mapsRoutesSku: { name: 'Routes SKU details', url: 'https://developers.google.com/maps/billing-and-pricing/sku-details/routes', read: READ },
  mapsPlacesFields: { name: 'Places API (New) data fields and SKUs', url: 'https://developers.google.com/maps/documentation/places/web-service/data-fields', read: READ },
  tts: { name: 'Cloud Text-to-Speech pricing', url: 'https://cloud.google.com/text-to-speech/pricing', read: READ,
         note: 'Price after the free monthly usage limit.' }
};

// Gemini models we offer (Flash and Flash-Lite only). Periods are [from, until) in UTC; null = open.
// input/output/cache: $ per 1M tokens (output includes thinking tokens). audio: input price for audio
// tokens when the page lists one. search: which Grounding with Google Search price applies.
export var GEMINI = {
  'gemini-3.8-flash': {
    label: 'Gemini 3.8 Flash', search: 'g3',
    periods: [
      { from: null, until: '2027-01-01', input: 0.75, output: 3.75, cache: 0.075 },
      { from: '2027-01-01', until: null, input: 1.50, output: 7.50, cache: 0.15 }
    ]
  },
  'gemini-3.6-flash': {
    label: 'Gemini 3.6 Flash', search: 'g3',
    periods: [
      { from: null, until: '2027-01-01', input: 0.75, output: 3.75, cache: 0.075 },
      { from: '2027-01-01', until: null, input: 1.50, output: 7.50, cache: 0.15 }
    ]
  },
  'gemini-3.5-flash-lite': {
    label: 'Gemini 3.5 Flash-Lite', search: 'g3',
    periods: [{ from: null, until: null, input: 0.30, output: 2.50, cache: 0.03 }]
  },
  'gemini-3-flash-preview': {
    label: 'Gemini 3 Flash Preview', search: 'g3',
    periods: [{ from: null, until: null, input: 0.50, audio: 1.00, output: 3.00, cache: 0.05 }]
  },
  'gemini-3.1-flash-lite': {
    label: 'Gemini 3.1 Flash-Lite', search: 'g3',
    periods: [{ from: null, until: null, input: 0.25, audio: 0.50, output: 1.50, cache: 0.025 }]
  },
  'gemini-2.5-flash-lite': {
    label: 'Gemini 2.5 Flash-Lite', search: 'g25',
    periods: [{ from: null, until: null, input: 0.10, audio: 0.30, output: 0.40, cache: 0.01 }]
  }
};

// Grounding with Google Search, $ per 1,000 grounded requests (the page's free allowances are for the
// whole service, so they are not passed on per person).
export var SEARCH = {
  g3: { label: 'Gemini 3 and newer', perThousand: 14.00, unit: 'request' },
  g25: { label: 'Gemini 2.5', perThousand: 35.00, unit: 'grounded prompt' }
};

// Google Maps Platform SKUs, $ per 1,000 events.
export var MAPS = {
  'routes.essentials': { label: 'Routes: Compute Routes Essentials', perThousand: 5.00 },
  'routes.pro': { label: 'Routes: Compute Routes Pro', perThousand: 10.00 },
  'routes.enterprise': { label: 'Routes: Compute Routes Enterprise', perThousand: 15.00 },

  'places.text.ids': { label: 'Places: Text Search Essentials (IDs Only)', perThousand: 0 },
  'places.text.pro': { label: 'Places: Text Search Pro', perThousand: 32.00 },
  'places.text.enterprise': { label: 'Places: Text Search Enterprise', perThousand: 35.00 },
  'places.text.atmosphere': { label: 'Places: Text Search Enterprise + Atmosphere', perThousand: 40.00 },

  'places.nearby.pro': { label: 'Places: Nearby Search Pro', perThousand: 32.00 },
  'places.nearby.enterprise': { label: 'Places: Nearby Search Enterprise', perThousand: 35.00 },
  'places.nearby.atmosphere': { label: 'Places: Nearby Search Enterprise + Atmosphere', perThousand: 40.00 },

  'places.details.ids': { label: 'Places: Place Details Essentials (IDs Only)', perThousand: 0 },
  'places.details.essentials': { label: 'Places: Place Details Essentials', perThousand: 5.00 },
  'places.details.pro': { label: 'Places: Place Details Pro', perThousand: 17.00 },
  'places.details.enterprise': { label: 'Places: Place Details Enterprise', perThousand: 20.00 },
  'places.details.atmosphere': { label: 'Places: Place Details Enterprise + Atmosphere', perThousand: 25.00 },

  'places.photo': { label: 'Places: Place Details Photos', perThousand: 7.00 },
  'places.autocomplete': { label: 'Places: Autocomplete Requests', perThousand: 2.83 },

  'maps.static': { label: 'Static Maps', perThousand: 2.00 },
  'maps.geocode': { label: 'Geocoding', perThousand: 5.00 },
  'maps.timezone': { label: 'Time Zone API', perThousand: 5.00 }
};

// Cloud Text-to-Speech voice types, $ per 1M characters. A request that names no voice lets Google
// pick one, so it is charged at the highest automatic voice price (Chirp 3: HD).
export var TTS = {
  standard: { label: 'Standard voices', perMillion: 4.00 },
  wavenet: { label: 'WaveNet voices', perMillion: 4.00 },
  neural2: { label: 'Neural2 voices', perMillion: 16.00 },
  polyglot: { label: 'Polyglot voices (Preview)', perMillion: 16.00 },
  chirp3hd: { label: 'Chirp 3: HD voices (also unnamed voices)', perMillion: 30.00 },
  studio: { label: 'Studio voices', perMillion: 160.00 }
};

// Fields per Places tier (data-fields page). Top-level names; a nested mask such as
// "currentOpeningHours.openNow" bills as its top-level field.
var ATMOSPHERE = ['allowsDogs', 'curbsidePickup', 'delivery', 'dineIn', 'editorialSummary', 'evChargeAmenitySummary',
  'evChargeOptions', 'fuelOptions', 'generativeSummary', 'goodForChildren', 'goodForGroups', 'goodForWatchingSports',
  'liveMusic', 'menuForChildren', 'neighborhoodSummary', 'outdoorSeating', 'parkingOptions', 'paymentOptions',
  'reservable', 'restroom', 'reviews', 'reviewSummary', 'routingSummaries', 'servesBeer', 'servesBreakfast',
  'servesBrunch', 'servesCocktails', 'servesCoffee', 'servesDessert', 'servesDinner', 'servesLunch',
  'servesVegetarianFood', 'servesWine', 'takeout'];
var ENTERPRISE = ['currentOpeningHours', 'currentSecondaryOpeningHours', 'internationalPhoneNumber', 'nationalPhoneNumber',
  'priceLevel', 'priceRange', 'rating', 'regularOpeningHours', 'regularSecondaryOpeningHours', 'transitStation',
  'userRatingCount', 'websiteUri'];
var DETAILS_PRO = ['accessibilityOptions', 'businessStatus', 'containingPlaces', 'darkIconBackgroundColor', 'displayName',
  'entrances', 'googleMapsLinks', 'googleMapsTypeLabel', 'googleMapsUri', 'iconBackgroundColor', 'iconMaskBaseUri',
  'navigationPoints', 'openingDate', 'primaryType', 'primaryTypeDisplayName', 'pureServiceAreaBusiness',
  'subDestinations', 'timeZone', 'utcOffsetMinutes'];
var DETAILS_ESSENTIALS = ['addressComponents', 'addressDescriptor', 'adrFormatAddress', 'formattedAddress', 'location',
  'plusCode', 'postalAddress', 'shortFormattedAddress', 'types', 'viewport'];
var DETAILS_IDS = ['attributions', 'consumerAlert', 'movedPlace', 'movedPlaceId', 'name', 'id', 'photos'];
var TEXT_IDS = ['attributions', 'consumerAlert', 'movedPlace', 'movedPlaceId', 'name', 'id', 'nextPageToken'];
// Text Search bills Essentials fields and photos at Pro; Nearby Search bills IDs and Essentials at Pro.
var TEXT_PRO = DETAILS_PRO.concat(DETAILS_ESSENTIALS, ['photos']);
var NEARBY_PRO = DETAILS_PRO.concat(DETAILS_ESSENTIALS, DETAILS_IDS);

function tiers(list) { var m = {}; list.forEach(function (t) { t[1].forEach(function (f) { m[f] = t[0]; }); }); return m; }

// Tier of each field, per Places method. Anything not listed (including "*") bills at the top tier.
export var PLACES_FIELDS = {
  text: { order: ['ids', 'pro', 'enterprise', 'atmosphere'],
          fields: tiers([['ids', TEXT_IDS], ['pro', TEXT_PRO], ['enterprise', ENTERPRISE], ['atmosphere', ATMOSPHERE]]) },
  nearby: { order: ['pro', 'enterprise', 'atmosphere'],
            fields: tiers([['pro', NEARBY_PRO], ['enterprise', ENTERPRISE], ['atmosphere', ATMOSPHERE]]) },
  details: { order: ['ids', 'essentials', 'pro', 'enterprise', 'atmosphere'],
             fields: tiers([['ids', DETAILS_IDS], ['essentials', DETAILS_ESSENTIALS], ['pro', DETAILS_PRO],
                            ['enterprise', ENTERPRISE], ['atmosphere', ATMOSPHERE]]) }
};

// Routes response fields that belong to Enterprise features (traffic on polylines, tolls).
export var ROUTES_ENTERPRISE_FIELDS = [
  'routes.travelAdvisory.speedReadingIntervals', 'routes.travelAdvisory.tollInfo',
  'routes.legs.travelAdvisory.speedReadingIntervals', 'routes.legs.travelAdvisory.tollInfo',
  'routes.legs.steps.travelAdvisory.speedReadingIntervals'
];
