(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    var papa = null;
    try {
      papa = require('./papaparse.min.js');
    } catch (_err) {
      papa = root.Papa || null;
    }
    module.exports = factory(papa);
  } else {
    root.LeakEngine = factory(root.Papa);
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function (Papa) {
  'use strict';

  var DAY_MS = 86400000;
  var DAYS_PER_MONTH = 365 / 12;

  var CURRENCY_SYMBOLS = {
    SGD: 'S$',
    USD: '$',
    EUR: '\u20AC',
    GBP: '\u00A3',
    AUD: 'A$'
  };

  var CADENCES = [
    { name: 'weekly', minGap: 6, maxGap: 8, days: 7, minCharges: 3 },
    { name: 'biweekly', minGap: 12, maxGap: 16, days: 14, minCharges: 3 },
    { name: 'monthly', minGap: 27, maxGap: 34, days: 365 / 12, minCharges: 3 },
    { name: 'quarterly', minGap: 87, maxGap: 94, days: 365 / 4, minCharges: 2 },
    { name: 'yearly', minGap: 358, maxGap: 372, days: 365, minCharges: 2 }
  ];

  var NOISE_TOKENS = new Set([
    'POS', 'PURCHASE', 'PAYMENT', 'PMT', 'PYMT', 'DEBIT', 'DBT', 'CARD',
    'VISA', 'MASTERCARD', 'MC', 'AMEX', 'SEPA', 'IDEAL', 'INCASSO',
    'BETALING', 'DIRECT', 'DD', 'RECURRING', 'SUBSCRIPTION', 'SUBSCR',
    'AUTOPAY', 'BILL', 'BILLING', 'ONLINE', 'ECOM', 'TXN', 'REF', 'AUTH',
    'PENDING', 'NETS', 'GIRO', 'FAST', 'ACH', 'EFT', 'INC', 'LLC', 'LTD',
    'GMBH', 'BV', 'PTE', 'PTY', 'CORP', 'SA', 'NV', 'AB', 'CO', 'THE',
    'BY', 'AT', 'TO', 'FROM', 'FOR', 'PUR', 'CHQ', 'DR', 'CR'
  ]);

  var LOCATION_SUFFIXES = new Set([
    'SG', 'SGP', 'SINGAPORE',
    'US', 'USA', 'CA', 'NY', 'TX', 'WA', 'FL', 'IL', 'MA',
    'SAN', 'FRANCISCO', 'NEW', 'YORK', 'LOS', 'ANGELES', 'SEATTLE', 'AUSTIN',
    'UK', 'GB', 'GBR', 'LONDON',
    'NL', 'NLD', 'AMSTERDAM', 'ROTTERDAM', 'UTRECHT',
    'DE', 'DEU', 'BERLIN', 'MUNICH',
    'FR', 'FRA', 'PARIS',
    'IE', 'IRL', 'DUBLIN',
    'LU', 'LUX', 'LUXEMBOURG',
    'SE', 'SWE', 'STOCKHOLM',
    'AU', 'AUS', 'SYDNEY', 'MELBOURNE',
    'EU', 'EEA', 'CH', 'CHE', 'ZURICH'
  ]);

  var ALIAS_RULES = [
    { match: /\b(AMAZON\s+PRIME|AMZN\s+PRIME|PRIME\s+VIDEO)\b/, name: 'Amazon Prime', key: 'AMAZON PRIME' },
    { match: /\bYOUTUBE\b/, name: 'YouTube', key: 'YOUTUBE' },
    { match: /\b(OPENAI|CHATGPT)\b/, name: 'OpenAI', key: 'OPENAI' },
    { match: /\bNETFLIX\b/, name: 'Netflix', key: 'NETFLIX' },
    { match: /\bSPOTIFY\b/, name: 'Spotify', key: 'SPOTIFY' },
    { match: /\b(APPLE|ITUNES|ICLOUD)\b/, name: 'Apple', key: 'APPLE' },
    { match: /\bGOOGLE\b/, name: 'Google', key: 'GOOGLE' },
    { match: /\bDISNEY(?:\s*PLUS|\+)?\b/, name: 'Disney', key: 'DISNEY' },
    { match: /\bADOBE\b/, name: 'Adobe', key: 'ADOBE' },
    { match: /\b(MICROSOFT|MSFT|OFFICE\s*365|XBOX)\b/, name: 'Microsoft', key: 'MICROSOFT' },
    { match: /\bDROPBOX\b/, name: 'Dropbox', key: 'DROPBOX' },
    { match: /\bNOTION\b/, name: 'Notion', key: 'NOTION' },
    { match: /\bDUOLINGO\b/, name: 'Duolingo', key: 'DUOLINGO' }
  ];

  var EXCLUDE_REGEX = /\b(PAYROLL|SALARY|SALARIS|WAGE|WAGES|LOON|TRANSFER|OVERBOEKING|ATM|CASH|INTEREST|RENTE|TAX|TAXES|BELASTING|IRS|HMRC|IRAS)\b/i;
  var ESSENTIAL_REGEX = /\b(RENT|HUUR|MORTGAGE|INSURANCE|VERZEKERING|ELECTRIC|ELECTRICITY|WATER|GAS|UTILITY|UTILITIES|TRANSIT)\b/i;

  var OUTFLOW_DIR_SET = new Set([
    'af', 'dr', 'd', 'debit', 'debet', 'out', 'outflow', 'withdrawal', 'charge', 'expense', 'soll', 's', '-'
  ]);

  var INFLOW_DIR_SET = new Set([
    'bij', 'cr', 'c', 'credit', 'in', 'inflow', 'deposit', 'payment', 'haben', 'h', '+'
  ]);

  function stripBom(text) {
    if (!text) return '';
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  }

  function detectDelimiter(text) {
    var clean = stripBom(text);
    var lines = clean.split(/\r\n|\n|\r/).filter(function (l) {
      return l.trim().length > 0;
    }).slice(0, 15);
    if (!lines.length) return ',';

    var candidates = [',', ';', '\t'];
    var bestDelim = ',';
    var bestScore = -1;

    for (var c = 0; c < candidates.length; c++) {
      var delim = candidates[c];
      var counts = [];
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var inQuotes = false;
        var count = 0;
        for (var j = 0; j < line.length; j++) {
          var ch = line[j];
          if (ch === '"') {
            inQuotes = !inQuotes;
          } else if (ch === delim && !inQuotes) {
            count++;
          }
        }
        counts.push(count);
      }
      var nonZero = counts.filter(function (n) { return n >= 1; });
      if (nonZero.length === 0) continue;

      var freq = {};
      var maxMode = 0;
      var modeCount = 0;
      for (var k = 0; k < nonZero.length; k++) {
        var v = nonZero[k];
        freq[v] = (freq[v] || 0) + 1;
        if (freq[v] > modeCount) {
          modeCount = freq[v];
          maxMode = v;
        }
      }
      var consistency = modeCount / lines.length;
      var score = consistency * 100 + maxMode * 2 + (nonZero.length / lines.length) * 10;
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }
    return bestDelim;
  }

  function parseCsvRows(text, delimiter) {
    var clean = stripBom(text);
    var delim = delimiter || detectDelimiter(clean);
    if (Papa && typeof Papa.parse === 'function') {
      var res = Papa.parse(clean, {
        header: false,
        delimiter: delim,
        skipEmptyLines: 'greedy'
      });
      return {
        rows: res.data || [],
        delimiter: (res.meta && res.meta.delimiter) || delim,
        errors: res.errors || []
      };
    }
    // Minimal RFC4180 fallback if Papa is unavailable
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    for (var i = 0; i < clean.length; i++) {
      var ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delim) {
          row.push(field);
          field = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && clean[i + 1] === '\n') i++;
          row.push(field);
          if (row.some(function (cell) { return cell.trim() !== ''; })) rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      if (row.some(function (cell) { return cell.trim() !== ''; })) rows.push(row);
    }
    return { rows: rows, delimiter: delim, errors: [] };
  }

  function parseNumber(raw, preferDecimalComma) {
    if (raw === null || raw === undefined) return null;
    var s = String(raw).replace(/\u00A0/g, ' ').trim();
    if (!s) return null;

    var negative = false;
    if (/^\(.*\)$/.test(s)) {
      negative = true;
      s = s.slice(1, -1).trim();
    }
    if (/-$/.test(s)) {
      negative = true;
      s = s.slice(0, -1).trim();
    }
    if (/^-/.test(s)) {
      negative = true;
      s = s.slice(1).trim();
    } else if (/^\+/.test(s)) {
      s = s.slice(1).trim();
    }

    // Strip currency tokens and spaces
    s = s.replace(/(?:SGD|USD|EUR|GBP|AUD|US\$|S\$|A\$|AU\$|NZ\$|C\$|HK\$|[$€£¥])/gi, '').trim();
    if (/^-/.test(s)) {
      negative = true;
      s = s.slice(1).trim();
    }
    // Remove internal spaces used as thousands separators (e.g. "1 234,56")
    s = s.replace(/\s+/g, '');

    if (!s || !/\d/.test(s)) return null;
    if (/[^0-9.,]/.test(s)) return null;

    var hasComma = s.indexOf(',') !== -1;
    var hasDot = s.indexOf('.') !== -1;

    if (hasComma && hasDot) {
      var lastComma = s.lastIndexOf(',');
      var lastDot = s.lastIndexOf('.');
      if (lastComma > lastDot) {
        // 1.234,56 -> comma is decimal
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        // 1,234.56 -> dot is decimal
        s = s.replace(/,/g, '');
      }
    } else if (hasComma) {
      var commaParts = s.split(',');
      if (commaParts.length > 2) {
        // 1,234,567 -> thousands
        s = s.replace(/,/g, '');
      } else {
        var afterComma = commaParts[1];
        if (afterComma.length === 3 && commaParts[0].length >= 1 && !preferDecimalComma) {
          // 1,234 -> thousands separator unless column uses decimal comma
          s = s.replace(/,/g, '');
        } else {
          // 15,99 or 15,5 -> decimal comma
          s = s.replace(',', '.');
        }
      }
    } else if (hasDot) {
      var dotParts = s.split('.');
      if (dotParts.length > 2) {
        // 1.234.567 -> thousands
        s = s.replace(/\./g, '');
      } else if (dotParts[1].length === 3 && preferDecimalComma && dotParts[0].length >= 1) {
        // 1.234 in a decimal-comma column -> thousands
        s = s.replace(/\./g, '');
      }
    }

    var num = Number(s);
    if (!Number.isFinite(num)) return null;
    return negative ? -Math.abs(num) : num;
  }

  function detectDecimalCommaColumn(values) {
    var commaDecimalHits = 0;
    var dotDecimalHits = 0;
    for (var i = 0; i < values.length; i++) {
      var v = String(values[i] || '').trim();
      if (/,\d{1,2}(?:\s*[-)]?)$/.test(v) && !/\.\d{1,2}(?:\s*[-)]?)$/.test(v)) {
        commaDecimalHits++;
      } else if (/\.\d{1,2}(?:\s*[-)]?)$/.test(v) && !/,\d{1,2}(?:\s*[-)]?)$/.test(v)) {
        dotDecimalHits++;
      }
    }
    return commaDecimalHits > dotDecimalHits;
  }

  function makeUtcDate(year, month, day) {
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    var ms = Date.UTC(year, month - 1, day);
    var d = new Date(ms);
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
      return null;
    }
    return {
      ms: ms,
      iso: String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')
    };
  }

  function inspectDateColumn(rawDates, forcedOrder) {
    var slashOrDashSeen = false;
    var firstGt12 = false;
    var secondGt12 = false;
    var diffFirstSecond = false;
    var isoCount = 0;
    var compactCount = 0;
    var dotCount = 0;
    var slashDashCount = 0;

    for (var i = 0; i < rawDates.length; i++) {
      var s = String(rawDates[i] || '').trim();
      if (!s) continue;
      // Strip trailing time if present
      var datePart = s.split(/[T\s]/)[0];

      if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(datePart) || /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(datePart)) {
        isoCount++;
        continue;
      }
      if (/^\d{8}$/.test(datePart)) {
        var y = Number(datePart.slice(0, 4));
        if (y >= 1900 && y <= 2100) {
          compactCount++;
          continue;
        }
      }
      var dotMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(datePart);
      if (dotMatch) {
        dotCount++;
        continue;
      }
      var sdMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(datePart);
      if (sdMatch) {
        slashDashCount++;
        slashOrDashSeen = true;
        var a = Number(sdMatch[1]);
        var b = Number(sdMatch[2]);
        if (a > 12 && b <= 12) firstGt12 = true;
        if (b > 12 && a <= 12) secondGt12 = true;
        if (a !== b) diffFirstSecond = true;
      }
    }

    var resolvedOrder = 'DMY';
    var ambiguous = false;
    var formatLabel = 'ISO';

    if (forcedOrder && (forcedOrder === 'DMY' || forcedOrder === 'MDY' || forcedOrder === 'YMD')) {
      resolvedOrder = forcedOrder;
    } else if (slashOrDashSeen) {
      if (firstGt12 && !secondGt12) {
        resolvedOrder = 'DMY';
        formatLabel = 'DD/MM/YYYY';
      } else if (secondGt12 && !firstGt12) {
        resolvedOrder = 'MDY';
        formatLabel = 'MM/DD/YYYY';
      } else {
        resolvedOrder = 'DMY';
        if (diffFirstSecond) {
          ambiguous = true;
          formatLabel = 'AMBIGUOUS';
        } else {
          formatLabel = 'DD/MM/YYYY';
        }
      }
    } else if (dotCount > 0) {
      resolvedOrder = 'DMY';
      formatLabel = 'DD.MM.YYYY';
    } else if (compactCount > isoCount) {
      resolvedOrder = 'YMD';
      formatLabel = 'YYYYMMDD';
    } else {
      resolvedOrder = 'YMD';
      formatLabel = 'ISO';
    }

    if (forcedOrder === 'DMY' || forcedOrder === 'MDY') {
      formatLabel = forcedOrder === 'DMY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY';
    }

    return {
      order: resolvedOrder,
      ambiguous: ambiguous,
      formatLabel: formatLabel,
      looksLikeDates: (isoCount + compactCount + dotCount + slashDashCount)
    };
  }

  function parseDateValue(raw, order) {
    var s = String(raw || '').trim();
    if (!s) return null;
    var datePart = s.split(/[T\s]/)[0];

    var iso = /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/.exec(datePart);
    if (iso) {
      return makeUtcDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    }

    var compact = /^(\d{4})(\d{2})(\d{2})$/.exec(datePart);
    if (compact) {
      return makeUtcDate(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    }

    var dot = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(datePart);
    if (dot) {
      var da = Number(dot[1]);
      var db = Number(dot[2]);
      var dy = Number(dot[3]);
      if (order === 'MDY' && db > 12) return makeUtcDate(dy, da, db);
      if (db > 12 && da <= 12) return makeUtcDate(dy, da, db);
      return makeUtcDate(dy, db, da);
    }

    var sd = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(datePart);
    if (sd) {
      var p1 = Number(sd[1]);
      var p2 = Number(sd[2]);
      var yr = Number(sd[3]);
      if (order === 'MDY') {
        return makeUtcDate(yr, p1, p2);
      }
      return makeUtcDate(yr, p2, p1);
    }

    return null;
  }

  function findHeaderRowIndex(rows) {
    var limit = Math.min(rows.length, 6);
    for (var i = 0; i < limit; i++) {
      var row = rows[i];
      if (!row || row.length < 3) continue;
      var nonEmpty = row.filter(function (c) { return String(c || '').trim() !== ''; });
      if (nonEmpty.length < 3) continue;
      var headerLike = nonEmpty.filter(function (c) {
        var t = String(c).trim();
        return /[a-zA-Z]/.test(t) && !parseDateValue(t, 'DMY') && parseNumber(t, false) === null;
      });
      if (headerLike.length >= Math.min(3, nonEmpty.length)) {
        return i;
      }
    }
    return 0;
  }

  function scoreHeaderMatch(header, patterns) {
    var h = String(header || '').toLowerCase().trim();
    for (var i = 0; i < patterns.length; i++) {
      if (patterns[i].exact && h === patterns[i].exact) return patterns[i].score;
      if (patterns[i].re && patterns[i].re.test(h)) return patterns[i].score;
    }
    return 0;
  }

  function autoDetectColumns(headers, dataRows) {
    var sampleRows = dataRows.slice(0, 50);
    var colStats = headers.map(function (h, idx) {
      var vals = sampleRows.map(function (r) { return r[idx] !== undefined ? String(r[idx]).trim() : ''; });
      var nonEmpty = vals.filter(Boolean);
      var dateCheck = inspectDateColumn(nonEmpty, null);
      var dateRatio = nonEmpty.length ? dateCheck.looksLikeDates / nonEmpty.length : 0;

      var preferComma = detectDecimalCommaColumn(nonEmpty);
      var numCount = 0;
      var negCount = 0;
      var posCount = 0;
      for (var i = 0; i < nonEmpty.length; i++) {
        var n = parseNumber(nonEmpty[i], preferComma);
        if (n !== null) {
          numCount++;
          if (n < 0) negCount++;
          if (n > 0) posCount++;
        }
      }
      var numRatio = nonEmpty.length ? numCount / nonEmpty.length : 0;

      var dirMatches = 0;
      for (var j = 0; j < nonEmpty.length; j++) {
        var low = nonEmpty[j].toLowerCase();
        if (OUTFLOW_DIR_SET.has(low) || INFLOW_DIR_SET.has(low)) dirMatches++;
      }
      var dirRatio = nonEmpty.length ? dirMatches / nonEmpty.length : 0;

      var avgLen = nonEmpty.length
        ? nonEmpty.reduce(function (sum, v) { return sum + v.length; }, 0) / nonEmpty.length
        : 0;
      var alphaCount = nonEmpty.filter(function (v) { return /[a-zA-Z]{2,}/.test(v); }).length;
      var alphaRatio = nonEmpty.length ? alphaCount / nonEmpty.length : 0;

      return {
        idx: idx,
        header: h,
        nonEmptyCount: nonEmpty.length,
        dateRatio: dateRatio,
        numRatio: numRatio,
        negCount: negCount,
        posCount: posCount,
        dirRatio: dirRatio,
        avgLen: avgLen,
        alphaRatio: alphaRatio,
        preferComma: preferComma
      };
    });

    // 1. Date column
    var bestDateCol = -1;
    var bestDateScore = -1;
    for (var i = 0; i < colStats.length; i++) {
      var s = colStats[i];
      if (s.dateRatio < 0.6) continue;
      var hScore = scoreHeaderMatch(s.header, [
        { re: /^(transaction\s*)?date$|^datum$|^booking\s*date$|^value\s*date$|^posted/i, score: 30 },
        { re: /date|datum|time/i, score: 15 }
      ]);
      // Prefer transaction/booking date over value date slightly
      if (/value\s*date/i.test(s.header)) hScore -= 5;
      var total = s.dateRatio * 70 + hScore;
      if (total > bestDateScore) {
        bestDateScore = total;
        bestDateCol = i;
      }
    }

    // 2. Direction column
    var bestDirCol = -1;
    var bestDirScore = 0;
    for (var d = 0; d < colStats.length; d++) {
      if (d === bestDateCol) continue;
      var ds = colStats[d];
      var dh = scoreHeaderMatch(ds.header, [
        { re: /^af\s*\/?\s*bij$|^bij\s*\/?\s*af$|^dr\s*\/?\s*cr$|^debit\s*\/?\s*credit$|^direction$|^d\/c$/i, score: 40 },
        { re: /^(txn\s*)?type$|indicator|sign|soll/i, score: 15 }
      ]);
      if (ds.dirRatio >= 0.7 && (ds.dirRatio * 60 + dh) > bestDirScore) {
        bestDirScore = ds.dirRatio * 60 + dh;
        bestDirCol = d;
      }
    }

    // 3. Debit / Credit columns
    var bestDebitCol = -1;
    var bestCreditCol = -1;
    var debitHeaderScore = 0;
    var creditHeaderScore = 0;
    for (var k = 0; k < colStats.length; k++) {
      if (k === bestDateCol || k === bestDirCol) continue;
      var cs = colStats[k];
      if (cs.nonEmptyCount > 0 && cs.numRatio < 0.5) continue;
      var dSc = scoreHeaderMatch(cs.header, [
        { re: /^debit(\s*amount)?$|^debet$|^withdrawal(s)?$|^outflow$|^paid\s*out$|^spent$|^ausgaben$/i, score: 50 },
        { re: /debit|withdrawal|paid\s*out|outflow/i, score: 30 }
      ]);
      var cSc = scoreHeaderMatch(cs.header, [
        { re: /^credit(\s*amount)?$|^deposit(s)?$|^inflow$|^paid\s*in$|^received$|^einnahmen$/i, score: 50 },
        { re: /credit|deposit|paid\s*in|inflow/i, score: 30 }
      ]);
      if (dSc > debitHeaderScore) {
        debitHeaderScore = dSc;
        bestDebitCol = k;
      }
      if (cSc > creditHeaderScore) {
        creditHeaderScore = cSc;
        bestCreditCol = k;
      }
    }

    var layout = 'signed';
    var amountCol = -1;
    var debitCol = -1;
    var creditCol = -1;
    var directionCol = -1;

    if (bestDebitCol !== -1 && bestCreditCol !== -1 && bestDebitCol !== bestCreditCol) {
      layout = 'debit_credit';
      debitCol = bestDebitCol;
      creditCol = bestCreditCol;
    } else {
      // Find primary amount column
      var bestAmtScore = -1;
      for (var a = 0; a < colStats.length; a++) {
        if (a === bestDateCol || a === bestDirCol) continue;
        var as = colStats[a];
        if (as.numRatio < 0.7 || as.nonEmptyCount === 0) continue;
        var aHeader = scoreHeaderMatch(as.header, [
          { re: /^amount$|^bedrag$|^value$|^amt$|^montant$|^betrag$/i, score: 45 },
          { re: /amount|bedrag|sum|total/i, score: 25 },
          { re: /balance|saldo|running/i, score: -60 }
        ]);
        var hasNegBonus = as.negCount > 0 ? 15 : 0;
        var score = as.numRatio * 50 + aHeader + hasNegBonus;
        if (score > bestAmtScore) {
          bestAmtScore = score;
          amountCol = a;
        }
      }
      if (bestDirCol !== -1 && amountCol !== -1) {
        layout = 'direction';
        directionCol = bestDirCol;
      } else {
        layout = 'signed';
      }
    }

    // 4. Description column
    var bestDescCol = -1;
    var bestDescScore = -1;
    for (var m = 0; m < colStats.length; m++) {
      if (m === bestDateCol || m === amountCol || m === debitCol || m === creditCol || m === directionCol) continue;
      var ms = colStats[m];
      if (ms.alphaRatio < 0.5 && ms.nonEmptyCount > 0) continue;
      var descHeader = scoreHeaderMatch(ms.header, [
        { re: /^description$|^merchant$|^naam\s*\/?\s*omschrijving$|^omschrijving$|^narrative$|^details$|^memo$|^payee$|^counterparty$/i, score: 45 },
        { re: /desc|merchant|narr|detail|memo|payee|name|naam|particular|reference/i, score: 25 }
      ]);
      var lenBonus = Math.min(ms.avgLen, 40) * 0.8;
      var dTotal = ms.alphaRatio * 40 + descHeader + lenBonus;
      if (dTotal > bestDescScore) {
        bestDescScore = dTotal;
        bestDescCol = m;
      }
    }

    return {
      dateCol: bestDateCol,
      descCol: bestDescCol,
      layout: layout,
      amountCol: amountCol,
      debitCol: debitCol,
      creditCol: creditCol,
      directionCol: directionCol
    };
  }

  function parseCsv(text, options) {
    var opts = options || {};
    var parsed = parseCsvRows(text, opts.delimiter);
    var rows = parsed.rows;
    if (!rows || rows.length < 2) {
      return {
        transactions: [],
        allRowsCount: 0,
        outflowsCount: 0,
        headers: rows && rows[0] ? rows[0] : [],
        previewRows: [],
        mapping: { dateCol: -1, descCol: -1, layout: 'signed', amountCol: -1, debitCol: -1, creditCol: -1, directionCol: -1 },
        confidence: 'low',
        dateAmbiguous: false,
        dateFormat: 'UNKNOWN',
        delimiter: parsed.delimiter,
        errors: ['CSV has fewer than 2 rows']
      };
    }

    var headerIdx = findHeaderRowIndex(rows);
    var headers = rows[headerIdx].map(function (h, i) {
      var trimmed = String(h || '').trim();
      return trimmed || ('Column ' + (i + 1));
    });
    var dataRows = rows.slice(headerIdx + 1).filter(function (r) {
      return r.some(function (c) { return String(c || '').trim() !== ''; });
    });

    var detected = autoDetectColumns(headers, dataRows);
    var mapping = opts.mapping ? Object.assign({}, detected, opts.mapping) : detected;

    var previewRows = dataRows.slice(0, 5);

    var rawDates = mapping.dateCol >= 0
      ? dataRows.map(function (r) { return r[mapping.dateCol]; })
      : [];
    var forcedOrder = opts.dateOrder && opts.dateOrder !== 'auto' ? opts.dateOrder : null;
    var dateMeta = inspectDateColumn(rawDates, forcedOrder);

    var preferCommaAmt = mapping.amountCol >= 0
      ? detectDecimalCommaColumn(dataRows.map(function (r) { return r[mapping.amountCol]; }))
      : false;
    var preferCommaDebit = mapping.debitCol >= 0
      ? detectDecimalCommaColumn(dataRows.map(function (r) { return r[mapping.debitCol]; }))
      : false;
    var preferCommaCredit = mapping.creditCol >= 0
      ? detectDecimalCommaColumn(dataRows.map(function (r) { return r[mapping.creditCol]; }))
      : false;

    // For signed layout, determine whether outflows are negative or positive
    var signedOutflowIsPositive = false;
    if (mapping.layout === 'signed' && mapping.amountCol >= 0) {
      var negTotal = 0;
      var posTotal = 0;
      for (var i = 0; i < dataRows.length; i++) {
        var val = parseNumber(dataRows[i][mapping.amountCol], preferCommaAmt);
        if (val !== null) {
          if (val < 0) negTotal++;
          else if (val > 0) posTotal++;
        }
      }
      // If there are NO negative numbers at all, treat positive values as outflows (pure expense export)
      if (negTotal === 0 && posTotal > 0) {
        signedOutflowIsPositive = true;
      }
    }

    var transactions = [];
    var validDateCount = 0;
    var validAmountRowCount = 0;

    for (var rIdx = 0; rIdx < dataRows.length; rIdx++) {
      var row = dataRows[rIdx];
      var rawDate = mapping.dateCol >= 0 ? row[mapping.dateCol] : '';
      var rawDesc = mapping.descCol >= 0 ? row[mapping.descCol] : '';
      var parsedDate = parseDateValue(rawDate, dateMeta.order);
      if (parsedDate) validDateCount++;

      var desc = String(rawDesc || '').trim();
      var outflowAmount = null;
      var hadValidAmount = false;

      if (mapping.layout === 'debit_credit') {
        var deb = mapping.debitCol >= 0 ? parseNumber(row[mapping.debitCol], preferCommaDebit) : null;
        var cred = mapping.creditCol >= 0 ? parseNumber(row[mapping.creditCol], preferCommaCredit) : null;
        if (deb !== null || cred !== null) hadValidAmount = true;
        if (deb !== null && Math.abs(deb) > 0 && (cred === null || Math.abs(cred) === 0)) {
          outflowAmount = Math.abs(deb);
        }
      } else if (mapping.layout === 'direction') {
        var dirRaw = mapping.directionCol >= 0 ? String(row[mapping.directionCol] || '').trim().toLowerCase() : '';
        var dirAmt = mapping.amountCol >= 0 ? parseNumber(row[mapping.amountCol], preferCommaAmt) : null;
        if (dirAmt !== null) hadValidAmount = true;
        if (dirAmt !== null && Math.abs(dirAmt) > 0) {
          if (OUTFLOW_DIR_SET.has(dirRaw)) {
            outflowAmount = Math.abs(dirAmt);
          } else if (!INFLOW_DIR_SET.has(dirRaw) && dirAmt < 0) {
            outflowAmount = Math.abs(dirAmt);
          }
        }
      } else {
        var sAmt = mapping.amountCol >= 0 ? parseNumber(row[mapping.amountCol], preferCommaAmt) : null;
        if (sAmt !== null) hadValidAmount = true;
        if (sAmt !== null && sAmt !== 0) {
          if (signedOutflowIsPositive) {
            if (sAmt > 0) outflowAmount = sAmt;
          } else {
            if (sAmt < 0) outflowAmount = Math.abs(sAmt);
          }
        }
      }

      if (hadValidAmount) validAmountRowCount++;

      if (parsedDate && desc && outflowAmount !== null && outflowAmount > 0) {
        transactions.push({
          dateStr: parsedDate.iso,
          dateMs: parsedDate.ms,
          description: desc,
          amount: Math.round(outflowAmount * 100) / 100
        });
      }
    }

    var nRows = dataRows.length;
    var dateOk = mapping.dateCol >= 0 && nRows > 0 && (validDateCount / nRows) >= 0.8;
    var descOk = mapping.descCol >= 0;
    var amtOk = nRows > 0 && (validAmountRowCount / nRows) >= 0.8;
    var layoutOk = (mapping.layout === 'signed' && mapping.amountCol >= 0) ||
      (mapping.layout === 'debit_credit' && mapping.debitCol >= 0 && mapping.creditCol >= 0) ||
      (mapping.layout === 'direction' && mapping.amountCol >= 0 && mapping.directionCol >= 0);

    var confidence = (dateOk && descOk && amtOk && layoutOk && transactions.length > 0) ? 'high' : 'low';

    return {
      transactions: transactions,
      allRowsCount: nRows,
      outflowsCount: transactions.length,
      headers: headers,
      previewRows: previewRows,
      mapping: mapping,
      confidence: confidence,
      dateAmbiguous: dateMeta.ambiguous,
      dateOrder: dateMeta.order,
      dateFormat: dateMeta.formatLabel,
      delimiter: parsed.delimiter,
      errors: []
    };
  }

  function normalizeMerchant(desc) {
    if (!desc) return '';
    var s = String(desc).toUpperCase().trim();

    // Strip payment aggregator prefixes like "PAYPAL *", "SQ *"
    s = s.replace(/\b(?:PAYPAL|SQ|SQUARE|TST|SP)\s*\*\s*/g, ' ');

    // Strip reference codes after * or #
    s = s.replace(/#\s*[A-Z0-9._-]+/g, ' ');
    // Attached *refcode (e.g. NETFLIX*AB12CD or AMZN*1A2B3C)
    s = s.replace(/\*[^\s]*/g, function (match) {
      // Keep word if it looks like "*YOUTUBE" or "*CHATGPT" (pure letters <= 12, no digits)
      var inner = match.slice(1);
      if (/^[A-Z]{3,12}$/.test(inner) && !/^(REF|TXN|BILL|ORDER|ID)$/i.test(inner)) {
        return ' ' + inner + ' ';
      }
      return ' ';
    });
    // Spaced * reference codes containing digits (e.g. "* 1234AB")
    s = s.replace(/\*\s*[A-Z0-9-]*\d[A-Z0-9-]*/g, ' ');
    s = s.replace(/\*/g, ' ');

    // Strip masked card numbers & card runs
    s = s.replace(/\b\d{4}[X*]{2,}\d{2,4}\b/g, ' ');
    s = s.replace(/\bX{3,}\d{2,4}\b/g, ' ');

    // Strip dates (YYYY-MM-DD, DD/MM/YYYY, DD-MM, etc.)
    s = s.replace(/\b\d{1,4}[\/.-]\d{1,2}(?:[\/.-]\d{1,4})?\b/g, ' ');

    // Strip phone numbers and long digit runs (4+ digits) or mixed alphanumeric IDs with 3+ digits
    s = s.replace(/\+\d[\d\s-]{5,}/g, ' ');
    s = s.replace(/\b[A-Z]*\d{3,}[A-Z0-9]*\b/g, ' ');
    s = s.replace(/\b(?=(?:[A-Z]*\d){3,})(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,}\b/g, ' ');
    s = s.replace(/\b\d{4,}\b/g, ' ');

    // Strip common domain/billing suffixes attached to words
    s = s.replace(/\/BILL\b|\/ONLINE\b/g, ' ');
    s = s.replace(/\.(?:COM|NET|ORG|IO|CO\.UK|CO|SG|NL|DE|FR|AU|SO|AI|TV|APP)\b/g, ' ');

    // Replace punctuation with spaces
    s = s.replace(/[^A-Z0-9\s]/g, ' ');

    var rawTokens = s.split(/\s+/).filter(Boolean);

    // Filter noise tokens and standalone short numbers
    var tokens = [];
    for (var i = 0; i < rawTokens.length; i++) {
      var tok = rawTokens[i];
      if (NOISE_TOKENS.has(tok)) continue;
      if (/^\d+$/.test(tok)) continue;
      if (tok.length === 1 && !/^[A-Z]$/.test(tok)) continue;
      if (tok.length === 1) continue;
      tokens.push(tok);
    }

    // Strip trailing location / country suffixes while preserving at least 1 token
    while (tokens.length > 1 && LOCATION_SUFFIXES.has(tokens[tokens.length - 1])) {
      tokens.pop();
    }

    if (tokens.length === 0) {
      // Fallback to first 2 alphanumeric tokens of original uppercased string
      var fb = String(desc).toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
      return fb.slice(0, 2).join(' ');
    }

    return tokens.slice(0, 3).join(' ');
  }

  function titleCase(str) {
    return String(str || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); })
      .join(' ');
  }

  function resolveAlias(normalizedKey, rawDesc) {
    var combined = (normalizedKey + ' ' + String(rawDesc || '').toUpperCase()).trim();
    for (var i = 0; i < ALIAS_RULES.length; i++) {
      if (ALIAS_RULES[i].match.test(normalizedKey) || ALIAS_RULES[i].match.test(combined)) {
        return ALIAS_RULES[i];
      }
    }
    return null;
  }

  function jaccardSimilarity(tokensA, tokensB) {
    if (!tokensA.length || !tokensB.length) return 0;
    var setA = new Set(tokensA);
    var setB = new Set(tokensB);
    var intersection = 0;
    setA.forEach(function (t) {
      if (setB.has(t)) intersection++;
    });
    var union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }

  function median(nums) {
    if (!nums.length) return 0;
    var sorted = nums.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function detectPriceStepChange(amounts) {
    var n = amounts.length;
    if (n < 3) return null;

    var best = null;
    for (var k = 1; k <= n - 2; k++) {
      var before = amounts.slice(0, k);
      var after = amounts.slice(k);
      if (after.length < 2) continue;

      var medBefore = median(before);
      var medAfter = median(after);
      if (medBefore <= 0 || medAfter <= 0) continue;

      // Require clear increase (> 8%)
      if (medAfter <= medBefore * 1.08) continue;

      var beforeOk = before.filter(function (a) {
        return Math.abs(a - medBefore) <= medBefore * 0.10;
      }).length / before.length;

      var afterOk = after.filter(function (a) {
        return Math.abs(a - medAfter) <= medAfter * 0.10;
      }).length / after.length;

      var lastMatchesAfter = Math.abs(amounts[n - 1] - medAfter) <= medAfter * 0.10;

      if (beforeOk >= 0.8 && afterOk >= 0.8 && lastMatchesAfter) {
        best = {
          from: Math.round(medBefore * 100) / 100,
          to: Math.round(medAfter * 100) / 100
        };
      }
    }
    return best;
  }

  function detectRecurring(txns) {
    if (!txns || !txns.length) return [];

    // Filter excluded transaction types (payroll, salary, transfer, ATM, cash, interest, tax)
    var filtered = txns.filter(function (t) {
      if (!t || !t.description || !(t.amount > 0)) return false;
      return !EXCLUDE_REGEX.test(t.description);
    });

    // Group transactions by normalized merchant + alias + Jaccard >= 0.6
    var groups = [];
    for (var i = 0; i < filtered.length; i++) {
      var txn = filtered[i];
      var norm = normalizeMerchant(txn.description);
      if (!norm || EXCLUDE_REGEX.test(norm)) continue;

      var alias = resolveAlias(norm, txn.description);
      var tokens = norm.split(/\s+/).filter(Boolean);

      var matchedGroup = null;
      if (alias) {
        for (var g = 0; g < groups.length; g++) {
          if (groups[g].aliasKey && groups[g].aliasKey === alias.key) {
            matchedGroup = groups[g];
            break;
          }
        }
      }
      if (!matchedGroup) {
        var bestJ = 0;
        for (var g2 = 0; g2 < groups.length; g2++) {
          if (alias && groups[g2].aliasKey && alias.key !== groups[g2].aliasKey) continue;
          var j = jaccardSimilarity(tokens, groups[g2].tokens);
          if (j >= 0.6 && j > bestJ) {
            bestJ = j;
            matchedGroup = groups[g2];
          }
        }
      }

      if (matchedGroup) {
        matchedGroup.txns.push(txn);
      } else {
        groups.push({
          key: alias ? alias.key : norm,
          aliasKey: alias ? alias.key : null,
          displayName: alias ? alias.name : titleCase(norm),
          tokens: tokens,
          txns: [txn]
        });
      }
    }

    var results = [];

    for (var gi = 0; gi < groups.length; gi++) {
      var grp = groups[gi];
      var sorted = grp.txns.slice().sort(function (a, b) {
        return a.dateMs - b.dateMs;
      });
      if (sorted.length < 2) continue;

      var gaps = [];
      for (var t = 1; t < sorted.length; t++) {
        var gapDays = (sorted[t].dateMs - sorted[t - 1].dateMs) / DAY_MS;
        gaps.push(gapDays);
      }

      // If there are multiple same-day zero gaps, filter only positive gaps if > half are positive?
      // Better: compute median of all gaps so frequent daily/same-day shopping fails cadence check.
      var medGap = median(gaps);
      var cadence = null;
      for (var c = 0; c < CADENCES.length; c++) {
        if (medGap >= CADENCES[c].minGap && medGap <= CADENCES[c].maxGap) {
          cadence = CADENCES[c];
          break;
        }
      }
      if (!cadence) continue;
      if (sorted.length < cadence.minCharges) continue;

      // Require >= 50% of gaps to reasonably align with the detected cadence window (avoid erratic flukes)
      var alignedGaps = gaps.filter(function (gVal) {
        return gVal >= cadence.minGap * 0.7 && gVal <= cadence.maxGap * 1.35;
      }).length;
      if (alignedGaps / gaps.length < 0.5) continue;

      var amounts = sorted.map(function (x) { return x.amount; });
      var medAmt = median(amounts);
      if (medAmt <= 0) continue;

      var priceRise = detectPriceStepChange(amounts);
      var withinTenCount = amounts.filter(function (a) {
        return Math.abs(a - medAmt) <= medAmt * 0.10;
      }).length;
      var withinRatio = withinTenCount / amounts.length;

      if (withinRatio < 0.70 && !priceRise) continue;

      var typicalAmount = priceRise ? priceRise.to : Math.round(medAmt * 100) / 100;

      // Confidence calculation
      var withinFiveCount = amounts.filter(function (a) {
        return Math.abs(a - medAmt) <= medAmt * 0.05;
      }).length;
      var strictGaps = gaps.filter(function (gVal) {
        return gVal >= cadence.minGap && gVal <= cadence.maxGap;
      }).length;
      var highConfidence = (strictGaps / gaps.length >= 0.75) &&
        ((withinFiveCount / amounts.length >= 0.8) || priceRise !== null);

      var isEssential = ESSENTIAL_REGEX.test(grp.key) || sorted.some(function (x) {
        return ESSENTIAL_REGEX.test(x.description);
      });

      var lastTxn = sorted[sorted.length - 1];
      var nextMs = lastTxn.dateMs + Math.round(medGap) * DAY_MS;
      var nextDate = new Date(nextMs);
      var nextExpected = String(nextDate.getUTCFullYear()).padStart(4, '0') + '-' +
        String(nextDate.getUTCMonth() + 1).padStart(2, '0') + '-' +
        String(nextDate.getUTCDate()).padStart(2, '0');

      var monthlyCost = typicalAmount * DAYS_PER_MONTH / cadence.days;
      var yearlyCost = monthlyCost * 12;

      results.push({
        id: grp.key.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        merchant: grp.displayName,
        normalizedMerchant: grp.key,
        cadence: cadence.name,
        cadenceDays: cadence.days,
        medianGapDays: Math.round(medGap * 10) / 10,
        typicalAmount: Math.round(typicalAmount * 100) / 100,
        monthlyCost: Math.round(monthlyCost * 100) / 100,
        yearlyCost: Math.round(yearlyCost * 100) / 100,
        lastCharge: lastTxn.dateStr,
        nextExpected: nextExpected,
        chargeCount: sorted.length,
        confidence: highConfidence ? 'high' : 'likely',
        priceRise: priceRise,
        essential: isEssential,
        includedByDefault: !isEssential
      });
    }

    results.sort(function (a, b) {
      return b.yearlyCost - a.yearlyCost;
    });

    return results;
  }

  function escapeIcsText(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function formatIcsDateCompact(isoDate) {
    return String(isoDate || '').replace(/-/g, '');
  }

  function addDaysIso(isoDate, days) {
    var parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    var ms = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) + days * DAY_MS;
    var d = new Date(ms);
    return String(d.getUTCFullYear()).padStart(4, '0') + '-' +
      String(d.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(d.getUTCDate()).padStart(2, '0');
  }

  function formatCurrencyAmount(amount, currency) {
    var sym = CURRENCY_SYMBOLS[currency] || (currency ? currency + ' ' : '$');
    return sym + Number(amount || 0).toFixed(2);
  }

  function filterUpcomingRenewals(list, referenceDate, windowDays) {
    var days = typeof windowDays === 'number' ? windowDays : 90;
    var ref = referenceDate instanceof Date ? referenceDate : (referenceDate ? new Date(referenceDate) : new Date());
    var refStartMs = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
    var maxMs = refStartMs + days * DAY_MS;

    return (list || []).filter(function (item) {
      if (!item || !item.nextExpected) return false;
      var p = String(item.nextExpected).split('-');
      if (p.length !== 3) return false;
      var ms = Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
      return ms >= refStartMs && ms <= maxMs;
    });
  }

  function icsFromCharges(list, options) {
    var opts = options || {};
    var items = list || [];
    if (opts.windowDays) {
      items = filterUpcomingRenewals(items, opts.referenceDate, opts.windowDays);
    }

    var now = opts.dtstamp instanceof Date ? opts.dtstamp : new Date();
    var dtstamp = String(now.getUTCFullYear()).padStart(4, '0') +
      String(now.getUTCMonth() + 1).padStart(2, '0') +
      String(now.getUTCDate()).padStart(2, '0') + 'T' +
      String(now.getUTCHours()).padStart(2, '0') +
      String(now.getUTCMinutes()).padStart(2, '0') +
      String(now.getUTCSeconds()).padStart(2, '0') + 'Z';

    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Leak//Subscription Renewal Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH'
    ];

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || !item.nextExpected) continue;
      var startCompact = formatIcsDateCompact(item.nextExpected);
      var endCompact = formatIcsDateCompact(addDaysIso(item.nextExpected, 1));
      var slug = String(item.merchant || 'subscription').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      var currency = item.currency || opts.currency || 'USD';
      var amtText = formatCurrencyAmount(item.typicalAmount != null ? item.typicalAmount : item.amount, currency);
      var summary = escapeIcsText(item.merchant + ' renewal (' + amtText + ')');
      var desc = escapeIcsText('Expected ' + (item.cadence || 'recurring') + ' charge of ' + amtText + ' for ' + item.merchant + '.');
      var alarmDesc = escapeIcsText('Renewal in 2 days: ' + item.merchant + ' (' + amtText + ')');

      lines.push(
        'BEGIN:VEVENT',
        'UID:leak-' + slug + '-' + startCompact + '-' + i + '@leak.local',
        'DTSTAMP:' + dtstamp,
        'DTSTART;VALUE=DATE:' + startCompact,
        'DTEND;VALUE=DATE:' + endCompact,
        'SUMMARY:' + summary,
        'DESCRIPTION:' + desc,
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        'DESCRIPTION:' + alarmDesc,
        'TRIGGER:-P2D',
        'END:VALARM',
        'END:VEVENT'
      );
    }

    lines.push('END:VCALENDAR');
    return lines.join('\r\n') + '\r\n';
  }

  return {
    parseCsv: parseCsv,
    parseNumber: parseNumber,
    detectDelimiter: detectDelimiter,
    normalizeMerchant: normalizeMerchant,
    detectRecurring: detectRecurring,
    icsFromCharges: icsFromCharges,
    filterUpcomingRenewals: filterUpcomingRenewals,
    CURRENCY_SYMBOLS: CURRENCY_SYMBOLS
  };
});
