// What's handy to know on arrival in another country: its currency, who to call, its plugs, how
// tipping works, which side people drive on, and how to say thank you. ISO 3166 codes.
// [name, currency, emergency, plugs, tipping, drives on the left, thank you]
var T = {
  US: ['the US', 'USD', '911', 'A/B', '15-20% at restaurants', 0, 'Thank you'],
  CA: ['Canada', 'CAD', '911', 'A/B', '15-20% at restaurants', 0, 'Thank you / Merci'],
  MX: ['Mexico', 'MXN', '911', 'A/B', '10-15%', 0, 'Gracias'],
  GB: ['the UK', 'GBP', '999 or 112', 'G', '10-12.5% unless service is added', 1, 'Cheers'],
  IE: ['Ireland', 'EUR', '112 or 999', 'G', 'about 10%', 1, 'Thanks / Go raibh maith agat'],
  FR: ['France', 'EUR', '112', 'C/E', 'service included; round up', 0, 'Merci'],
  DE: ['Germany', 'EUR', '112', 'C/F', 'round up 5-10%', 0, 'Danke'],
  ES: ['Spain', 'EUR', '112', 'C/F', 'round up', 0, 'Gracias'],
  PT: ['Portugal', 'EUR', '112', 'C/F', '5-10%', 0, 'Obrigado (Obrigada)'],
  IT: ['Italy', 'EUR', '112', 'C/F/L', 'cover charge included; round up', 0, 'Grazie'],
  NL: ['the Netherlands', 'EUR', '112', 'C/F', 'round up', 0, 'Dank je'],
  BE: ['Belgium', 'EUR', '112', 'C/E', 'service included', 0, 'Merci / Dank u'],
  CH: ['Switzerland', 'CHF', '112', 'C/J', 'included; round up', 0, 'Merci / Danke'],
  AT: ['Austria', 'EUR', '112', 'C/F', '5-10%', 0, 'Danke'],
  GR: ['Greece', 'EUR', '112', 'C/F', '5-10%', 0, 'Efcharistó'],
  SE: ['Sweden', 'SEK', '112', 'C/F', 'included', 0, 'Tack'],
  NO: ['Norway', 'NOK', '112', 'C/F', 'included', 0, 'Takk'],
  DK: ['Denmark', 'DKK', '112', 'C/F/K', 'included', 0, 'Tak'],
  FI: ['Finland', 'EUR', '112', 'C/F', 'included', 0, 'Kiitos'],
  IS: ['Iceland', 'ISK', '112', 'C/F', 'included', 0, 'Takk'],
  PL: ['Poland', 'PLN', '112', 'C/E', 'about 10%', 0, 'Dziękuję'],
  CZ: ['Czechia', 'CZK', '112', 'C/E', 'about 10%', 0, 'Děkuji'],
  HU: ['Hungary', 'HUF', '112', 'C/F', '10-15%', 0, 'Köszönöm'],
  HR: ['Croatia', 'EUR', '112', 'C/F', 'about 10%', 0, 'Hvala'],
  TR: ['Türkiye', 'TRY', '112', 'C/F', '5-10%', 0, 'Teşekkürler'],
  JP: ['Japan', 'JPY', '110 police, 119 ambulance', 'A/B', 'no tipping', 1, 'Arigatō'],
  KR: ['Korea', 'KRW', '112 police, 119 ambulance', 'C/F', 'no tipping', 0, 'Kamsahamnida'],
  CN: ['China', 'CNY', '110 police, 120 ambulance', 'A/C/I', 'no tipping', 0, 'Xièxie'],
  HK: ['Hong Kong', 'HKD', '999', 'G', '10% service charge', 1, "M̀h'gōi"],
  TW: ['Taiwan', 'TWD', '110 police, 119 ambulance', 'A/B', 'no tipping', 0, 'Xièxie'],
  SG: ['Singapore', 'SGD', '999 police, 995 ambulance', 'G', 'service charge included', 1, 'Thank you'],
  TH: ['Thailand', 'THB', '191 police, 1669 ambulance', 'A/B/C/O', 'round up', 1, 'Khop khun'],
  VN: ['Vietnam', 'VND', '113 police, 115 ambulance', 'A/C', 'not expected', 0, 'Cảm ơn'],
  ID: ['Indonesia', 'IDR', '112', 'C/F', '5-10%', 1, 'Terima kasih'],
  MY: ['Malaysia', 'MYR', '999', 'G', 'service charge added', 1, 'Terima kasih'],
  PH: ['the Philippines', 'PHP', '911', 'A/B/C', 'about 10%', 0, 'Salamat'],
  IN: ['India', 'INR', '112', 'C/D/M', 'about 10%', 1, 'Dhanyavaad'],
  AE: ['the UAE', 'AED', '999 police, 998 ambulance', 'G', '10-15%', 0, 'Shukran'],
  IL: ['Israel', 'ILS', '100 police, 101 ambulance', 'C/H', '10-15%', 0, 'Toda'],
  EG: ['Egypt', 'EGP', '122 police, 123 ambulance', 'C/F', 'about 10%', 0, 'Shukran'],
  MA: ['Morocco', 'MAD', '19 police, 15 ambulance', 'C/E', 'about 10%', 0, 'Shukran / Merci'],
  ZA: ['South Africa', 'ZAR', '10111 police, 10177 ambulance', 'M/N', '10-15%', 1, 'Thank you / Dankie'],
  AU: ['Australia', 'AUD', '000', 'I', 'not expected', 1, 'Thanks'],
  NZ: ['New Zealand', 'NZD', '111', 'I', 'not expected', 1, 'Thanks / Kia ora'],
  BR: ['Brazil', 'BRL', '190 police, 192 ambulance', 'N/C', '10% usually added', 0, 'Obrigado (Obrigada)'],
  AR: ['Argentina', 'ARS', '911', 'C/I', 'about 10%', 0, 'Gracias'],
  CL: ['Chile', 'CLP', '133 police, 131 ambulance', 'C/L', 'about 10%', 0, 'Gracias'],
  CO: ['Colombia', 'COP', '123', 'A/B', '10% often added', 0, 'Gracias'],
  PE: ['Peru', 'PEN', '105 police, 117 ambulance', 'A/C', 'about 10%', 0, 'Gracias'],
  CR: ['Costa Rica', 'CRC', '911', 'A/B', '10% included', 0, 'Gracias']
};

function info(cc) {
  var r = T[String(cc || '').toUpperCase()];
  if (!r) return null;
  return { cc: String(cc).toUpperCase(), name: r[0], currency: r[1], emergency: r[2], plugs: r[3], tipping: r[4],
           left: !!r[5], thanks: r[6] };
}

// The country the phone is set up for (its locale), as a fallback for home.
function fromLocale(lang) {
  var m = /[-_]([A-Za-z]{2})\b/.exec(String(lang || ''));
  return m ? m[1].toUpperCase() : null;
}

module.exports = { info: info, fromLocale: fromLocale };
