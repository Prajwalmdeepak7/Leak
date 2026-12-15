'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var engine = require('../engine.js');

function readFixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
}

test('parses semicolon-delimited CSV with BOM, decimal commas, thousands separators, and DD.MM.YYYY dates', function () {
  var raw = '\uFEFF' + readFixture('eu_semicolon_decimal_comma.csv');
  var parsed = engine.parseCsv(raw);

  assert.equal(parsed.delimiter, ';');
  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.dateFormat, 'DD.MM.YYYY');
  assert.equal(parsed.dateAmbiguous, false);
  // 16 data rows minus 3 salary inflows = 13 outflows
  assert.equal(parsed.outflowsCount, 13);

  var rent = parsed.transactions.find(function (t) { return /HUUR/i.test(t.description); });
  assert.ok(rent);
  assert.equal(rent.amount, 1250);
  assert.equal(rent.dateStr, '2026-09-01');

  var spotify = parsed.transactions.find(function (t) { return /SPOTIFY/i.test(t.description); });
  assert.ok(spotify);
  assert.equal(spotify.amount, 10.99);
});

test('parses tab-delimited CSV with quoted fields containing commas', function () {
  var tsv = [
    'Date\tDescription\tAmount',
    '2026-09-01\t"DROPBOX, INC. PLAN"\t"-11.99"',
    '2026-10-01\t"DROPBOX, INC. PLAN"\t"-11.99"',
    '2026-11-01\t"DROPBOX, INC. PLAN"\t"-11.99"'
  ].join('\n');

  var parsed = engine.parseCsv(tsv);
  assert.equal(parsed.delimiter, '\t');
  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.outflowsCount, 3);
  assert.equal(parsed.transactions[0].description, 'DROPBOX, INC. PLAN');
  assert.equal(parsed.transactions[0].amount, 11.99);
});

test('resolves DD/MM vs MM/DD across all rows and flags truly ambiguous dates', function () {
  var dmyRaw = readFixture('dmy_resolved_from_rows.csv');
  var dmyParsed = engine.parseCsv(dmyRaw);
  assert.equal(dmyParsed.dateOrder, 'DMY');
  assert.equal(dmyParsed.dateAmbiguous, false);
  assert.equal(dmyParsed.transactions[0].dateStr, '2026-09-05');

  var mdyCsv = [
    'Date,Description,Amount',
    '09/05/2026,NETFLIX,-15.99',
    '10/05/2026,NETFLIX,-15.99',
    '10/22/2026,SPOTIFY,-10.99'
  ].join('\n');
  var mdyParsed = engine.parseCsv(mdyCsv);
  assert.equal(mdyParsed.dateOrder, 'MDY');
  assert.equal(mdyParsed.dateAmbiguous, false);
  assert.equal(mdyParsed.transactions[0].dateStr, '2026-09-05');

  var ambiguousCsv = [
    'Date,Description,Amount',
    '04/05/2026,NETFLIX,-15.99',
    '04/06/2026,NETFLIX,-15.99',
    '04/07/2026,NETFLIX,-15.99'
  ].join('\n');
  var ambigParsed = engine.parseCsv(ambiguousCsv);
  assert.equal(ambigParsed.dateAmbiguous, true);

  var forcedMdy = engine.parseCsv(ambiguousCsv, { dateOrder: 'MDY' });
  assert.equal(forcedMdy.transactions[0].dateStr, '2026-04-05');
});

test('handles separate Debit/Credit column layout and keeps outflows only', function () {
  var raw = readFixture('debit_credit_layout.csv');
  var parsed = engine.parseCsv(raw);

  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.mapping.layout, 'debit_credit');
  // 17 rows minus 2 payroll credit rows = 15 outflows
  assert.equal(parsed.outflowsCount, 15);
  assert.ok(parsed.transactions.every(function (t) { return !/PAYROLL/i.test(t.description); }));
});

test('handles amount + direction column layout (Af/Bij and DR/CR)', function () {
  var raw = readFixture('direction_layout.csv');
  var parsed = engine.parseCsv(raw);

  assert.equal(parsed.confidence, 'high');
  assert.equal(parsed.mapping.layout, 'direction');
  assert.equal(parsed.dateFormat, 'YYYYMMDD');
  assert.equal(parsed.outflowsCount, 7);

  var drCrCsv = [
    'Date,Memo,Amount,DR/CR',
    '2026-09-01,DUOLINGO PLUS,9.99,DR',
    '2026-09-15,BONUS,500.00,CR',
    '2026-10-01,DUOLINGO PLUS,9.99,DR',
    '2026-11-01,DUOLINGO PLUS,9.99,DR'
  ].join('\n');
  var drCrParsed = engine.parseCsv(drCrCsv);
  assert.equal(drCrParsed.mapping.layout, 'direction');
  assert.equal(drCrParsed.outflowsCount, 3);
  assert.equal(drCrParsed.transactions[0].amount, 9.99);
});

test('normalizes merchant names by stripping card numbers, dates, refs, noise tokens, and locations', function () {
  assert.equal(engine.normalizeMerchant('PAYPAL *NETFLIX.COM 4029357733 SG'), 'NETFLIX');
  assert.equal(engine.normalizeMerchant('POS PURCHASE SPOTIFY P2A3B4C5D 15/03/2026 SE'), 'SPOTIFY');
  assert.equal(engine.normalizeMerchant('SQ *BLUE BOTTLE COFFEE #1042 SAN FRANCISCO CA'), 'BLUE BOTTLE COFFEE');
  assert.equal(engine.normalizeMerchant('CARD 4812XXXX9012 SEPA IDEAL DROPBOX*99182 NL'), 'DROPBOX');
  assert.equal(engine.normalizeMerchant('APPLE.COM/BILL ITUNES.COM IE'), 'APPLE ITUNES');
  assert.equal(engine.normalizeMerchant('AMAZON PRIME*2H8K9J0L US'), 'AMAZON PRIME');
});

test('detects monthly, annual, weekly, and price-rise subscriptions while excluding groceries and non-sub keywords', function () {
  var dcRaw = readFixture('debit_credit_layout.csv');
  var dcParsed = engine.parseCsv(dcRaw);
  var dcRec = engine.detectRecurring(dcParsed.transactions);

  // Expect Adobe (annual) + Netflix (monthly with price rise from 13.99 to 17.99)
  // Expect Whole Foods (variable amounts, weekly-ish), ATM, Transfer, Tax, Interest to NOT be flagged
  var names = dcRec.map(function (r) { return r.merchant; });
  assert.ok(names.includes('Adobe'));
  assert.ok(names.includes('Netflix'));
  assert.equal(dcRec.length, 2);

  var adobe = dcRec.find(function (r) { return r.merchant === 'Adobe'; });
  assert.equal(adobe.cadence, 'yearly');
  assert.equal(adobe.typicalAmount, 599.88);
  assert.equal(adobe.monthlyCost, 49.99);
  assert.equal(adobe.nextExpected, '2027-11-15');
  assert.equal(adobe.lastCharge, '2026-11-15');

  var netflix = dcRec.find(function (r) { return r.merchant === 'Netflix'; });
  assert.equal(netflix.cadence, 'monthly');
  assert.ok(netflix.priceRise);
  assert.equal(netflix.priceRise.from, 13.99);
  assert.equal(netflix.priceRise.to, 17.99);
  assert.equal(netflix.typicalAmount, 17.99);
  assert.equal(netflix.monthlyCost, 17.99);
});

test('fixes Adobe nextExpected check and verifies essential tagging vs non-essential leaks', function () {
  var euRaw = '\uFEFF' + readFixture('eu_semicolon_decimal_comma.csv');
  var euParsed = engine.parseCsv(euRaw);
  var euRec = engine.detectRecurring(euParsed.transactions);

  var spotify = euRec.find(function (r) { return r.merchant === 'Spotify'; });
  var rent = euRec.find(function (r) { return /Huur/i.test(r.merchant); });
  var electric = euRec.find(function (r) { return /Vattenfall/i.test(r.merchant); });
  var groceries = euRec.find(function (r) { return /Albert/i.test(r.merchant); });

  assert.ok(spotify);
  assert.equal(spotify.essential, false);
  assert.equal(spotify.includedByDefault, true);

  assert.ok(rent);
  assert.equal(rent.essential, true);
  assert.equal(rent.includedByDefault, false);

  assert.ok(electric);
  assert.equal(electric.essential, true);
  assert.equal(electric.includedByDefault, false);

  assert.equal(groceries, undefined);
});

test('groups near-duplicate merchant descriptions using Jaccard >= 0.6 and detects weekly cadence', function () {
  var dirRaw = readFixture('direction_layout.csv');
  var dirParsed = engine.parseCsv(dirRaw);
  var dirRec = engine.detectRecurring(dirParsed.transactions);

  var openai = dirRec.find(function (r) { return r.merchant === 'OpenAI'; });
  var coffee = dirRec.find(function (r) { return /Blue Bottle/i.test(r.merchant); });
  assert.ok(openai);
  assert.equal(openai.cadence, 'monthly');
  assert.ok(coffee);
  assert.equal(coffee.cadence, 'weekly');

  // Near-duplicates with Jaccard >= 0.6: "ACME CLOUD PRO" and "ACME CLOUD" -> 2/3 = 0.667
  var nearDupTxns = [
    { dateStr: '2026-09-01', dateMs: Date.UTC(2026, 8, 1), description: 'ACME CLOUD PRO #111', amount: 12 },
    { dateStr: '2026-10-01', dateMs: Date.UTC(2026, 9, 1), description: 'ACME CLOUD #222', amount: 12 },
    { dateStr: '2026-11-01', dateMs: Date.UTC(2026, 10, 1), description: 'ACME CLOUD PRO #333', amount: 12 }
  ];
  var nearRec = engine.detectRecurring(nearDupTxns);
  assert.equal(nearRec.length, 1);
  assert.equal(nearRec[0].cadence, 'monthly');
  assert.equal(nearRec[0].chargeCount, 3);
});

test('generates valid RFC 5545 ICS with CRLF, UID, DTSTAMP, all-day events, and 2-day VALARM', function () {
  var charges = [
    { merchant: 'Netflix', cadence: 'monthly', typicalAmount: 17.99, currency: 'SGD', nextExpected: '2026-12-25' },
    { merchant: 'Adobe', cadence: 'yearly', typicalAmount: 599.88, currency: 'SGD', nextExpected: '2027-06-15' }
  ];

  var upcoming = engine.filterUpcomingRenewals(charges, new Date('2026-12-15T00:00:00Z'), 90);
  assert.equal(upcoming.length, 1);
  assert.equal(upcoming[0].merchant, 'Netflix');

  var ics = engine.icsFromCharges(upcoming, { dtstamp: new Date('2026-12-15T12:00:00Z') });
  assert.ok(ics.indexOf('\r\n') !== -1);
  assert.equal(ics.replace(/\r\n/g, '').indexOf('\n'), -1, 'All line endings must be CRLF');
  assert.ok(ics.includes('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('BEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('UID:leak-netflix-20261225-0@leak.local\r\n'));
  assert.ok(ics.includes('DTSTAMP:20261215T120000Z\r\n'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261225\r\n'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261226\r\n'));
  assert.ok(ics.includes('BEGIN:VALARM\r\n'));
  assert.ok(ics.includes('TRIGGER:-P2D\r\n'));
  assert.ok(ics.includes('END:VCALENDAR\r\n'));
});

test('detects quarterly and biweekly cadences and supports manual column mapping', function () {
  var txns = [
    { dateStr: '2026-06-01', dateMs: Date.UTC(2026, 5, 1), description: 'QUARTERLY CLOUD BACKUP', amount: 45 },
    { dateStr: '2026-08-30', dateMs: Date.UTC(2026, 7, 30), description: 'QUARTERLY CLOUD BACKUP', amount: 45 },
    { dateStr: '2026-09-01', dateMs: Date.UTC(2026, 8, 1), description: 'BIWEEKLY MEAL BOX', amount: 60 },
    { dateStr: '2026-09-15', dateMs: Date.UTC(2026, 8, 15), description: 'BIWEEKLY MEAL BOX', amount: 60 },
    { dateStr: '2026-09-29', dateMs: Date.UTC(2026, 8, 29), description: 'BIWEEKLY MEAL BOX', amount: 60 }
  ];
  var rec = engine.detectRecurring(txns);
  var q = rec.find(function (r) { return /Quarterly Cloud/i.test(r.merchant); });
  var bw = rec.find(function (r) { return /Biweekly Meal/i.test(r.merchant); });
  assert.ok(q);
  assert.equal(q.cadence, 'quarterly');
  assert.equal(q.monthlyCost, 15);
  assert.ok(bw);
  assert.equal(bw.cadence, 'biweekly');

  var customCsv = [
    'ColA,ColB,ColC',
    '2026-09-01,NOTION LABS,-10.00',
    '2026-10-01,NOTION LABS,-10.00',
    '2026-11-01,NOTION LABS,-10.00'
  ].join('\n');
  var mapped = engine.parseCsv(customCsv, {
    mapping: { dateCol: 0, descCol: 1, layout: 'signed', amountCol: 2, debitCol: -1, creditCol: -1, directionCol: -1 }
  });
  assert.equal(mapped.outflowsCount, 3);
  assert.equal(mapped.transactions[0].amount, 10);
});

test('all sample statements parse with high confidence and detect recurring subscriptions', function () {
  var samplesDir = path.join(__dirname, '..', 'samples');
  var files = ['sgd_statement.csv', 'eur_sepa_statement.csv', 'usd_debit_credit.csv'];
  files.forEach(function (f) {
    var raw = fs.readFileSync(path.join(samplesDir, f), 'utf8');
    var parsed = engine.parseCsv(raw);
    assert.equal(parsed.confidence, 'high', f + ' should parse with high confidence');
    var rec = engine.detectRecurring(parsed.transactions);
    assert.ok(rec.length >= 4, f + ' should detect >= 4 recurring charges');
  });
});

