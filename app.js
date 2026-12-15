(function () {
  'use strict';

  var Engine = window.LeakEngine;
  if (!Engine) return;

  var CURRENCY_SYMBOLS = Engine.CURRENCY_SYMBOLS || {
    SGD: 'S$',
    USD: '$',
    EUR: '\u20AC',
    GBP: '\u00A3',
    AUD: 'A$'
  };

  var CADENCE_LABELS = {
    weekly: 'Weekly',
    biweekly: 'Biweekly',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly'
  };

  var state = {
    step: 'guess',
    guess: 86,
    currency: 'SGD',
    filename: '',
    rawCsvText: '',
    parsed: null,
    wasDateAmbiguous: false,
    manualMapping: null,
    manualDateOrder: null,
    items: [],
    flaggedCount: 0,
    removedCount: 0,
    hasAnimatedReveal: false,
    lastFocusedBeforeModal: null
  };

  // Elements
  var els = {
    logoImg: document.getElementById('logo'),
    logoSvg: document.querySelector('.brand-logo-svg'),
    brandHome: document.getElementById('brand-home'),
    btnReset: document.getElementById('btn-reset'),
    navItems: document.querySelectorAll('[data-step-nav]'),

    stepGuess: document.getElementById('step-guess'),
    stepDrop: document.getElementById('step-drop'),
    stepMap: document.getElementById('step-map'),
    stepReveal: document.getElementById('step-reveal'),

    guessForm: document.getElementById('guess-form'),
    guessAmount: document.getElementById('guess-amount'),
    guessCurrency: document.getElementById('guess-currency'),
    guessPrefix: document.getElementById('guess-currency-prefix'),
    guessError: document.getElementById('guess-error'),

    btnBackToGuess: document.getElementById('btn-back-to-guess'),
    guessReminder: document.getElementById('guess-reminder'),
    dropZone: document.getElementById('drop-zone'),
    fileInput: document.getElementById('csv-file-input'),
    dropError: document.getElementById('drop-error'),
    btnTrySample: document.getElementById('btn-try-sample'),
    sampleSelect: document.getElementById('sample-select'),

    btnBackToDrop: document.getElementById('btn-back-to-drop'),
    mapFileLabel: document.getElementById('map-file-label'),
    mapReason: document.getElementById('map-reason'),
    mapForm: document.getElementById('map-form'),
    mapDateCol: document.getElementById('map-date-col'),
    mapDescCol: document.getElementById('map-desc-col'),
    mapLayout: document.getElementById('map-layout'),
    mapAmountGroup: document.getElementById('map-amount-group'),
    mapAmountCol: document.getElementById('map-amount-col'),
    mapDebitGroup: document.getElementById('map-debit-group'),
    mapDebitCol: document.getElementById('map-debit-col'),
    mapCreditGroup: document.getElementById('map-credit-group'),
    mapCreditCol: document.getElementById('map-credit-col'),
    mapDirectionGroup: document.getElementById('map-direction-group'),
    mapDirectionCol: document.getElementById('map-direction-col'),
    dateOrderFieldset: document.getElementById('date-order-fieldset'),
    dateOrderRadios: document.querySelectorAll('input[name="dateOrder"]'),
    mapPreviewHead: document.getElementById('map-preview-head'),
    mapPreviewBody: document.getElementById('map-preview-body'),

    revealFileMeta: document.getElementById('reveal-file-meta'),
    btnEditMapping: document.getElementById('btn-edit-mapping'),
    revealCountup: document.getElementById('reveal-countup'),
    revealHeadline: document.getElementById('reveal-headline'),
    revealSummaryMeta: document.getElementById('reveal-summary-meta'),
    btnDownloadIcs: document.getElementById('btn-download-ics'),
    btnCopyResult: document.getElementById('btn-copy-result'),
    btnAuditAnother: document.getElementById('btn-audit-another'),
    actionStatus: document.getElementById('action-status'),
    resultsEmpty: document.getElementById('results-empty'),
    btnEmptyMap: document.getElementById('btn-empty-map'),
    resultsTableWrap: document.getElementById('results-table-wrap'),
    resultsTbody: document.getElementById('results-tbody'),

    modalBackdrop: document.getElementById('cancel-modal-backdrop'),
    modalTitle: document.getElementById('cancel-modal-title'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    cancelEmailText: document.getElementById('cancel-email-text'),
    modalCopyStatus: document.getElementById('modal-copy-status'),
    btnModalCopy: document.getElementById('btn-modal-copy')
  };

  // Logo swap support if logo.png src is provided on <img id="logo">
  function initLogoSlot() {
    if (!els.logoImg || !els.logoSvg) return;
    var src = els.logoImg.getAttribute('src');
    if (src) {
      if (els.logoImg.complete && els.logoImg.naturalWidth > 0) {
        els.logoImg.hidden = false;
        els.logoSvg.hidden = true;
      } else {
        els.logoImg.addEventListener('load', function () {
          els.logoImg.hidden = false;
          els.logoSvg.hidden = true;
        });
      }
    }
  }

  function currencySymbol(code) {
    return CURRENCY_SYMBOLS[code] || (code + ' ');
  }

  function formatWholeCurrency(amount, currency) {
    var rounded = Math.round(Number(amount) || 0);
    return currencySymbol(currency) + rounded.toLocaleString('en-US');
  }

  function formatExactCurrency(amount, currency) {
    var val = Number(amount) || 0;
    return currencySymbol(currency) + val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function setStep(step) {
    state.step = step;
    els.stepGuess.hidden = step !== 'guess';
    els.stepDrop.hidden = step !== 'drop';
    els.stepMap.hidden = step !== 'map';
    els.stepReveal.hidden = step !== 'reveal';
    els.btnReset.hidden = step === 'guess';

    var order = ['guess', 'drop', 'reveal'];
    var activeIdx = step === 'map' ? 1 : order.indexOf(step);
    for (var i = 0; i < els.navItems.length; i++) {
      var item = els.navItems[i];
      var navStep = item.getAttribute('data-step-nav');
      var idx = order.indexOf(navStep);
      item.classList.toggle('is-active', idx === activeIdx);
      item.classList.toggle('is-done', idx < activeIdx);
    }

    if (step === 'drop') {
      els.guessReminder.textContent = 'Your guess: ' + formatWholeCurrency(state.guess, state.currency) + '/month';
      els.dropError.hidden = true;
      syncDefaultSampleForCurrency();
    }
  }

  function syncDefaultSampleForCurrency() {
    if (!els.sampleSelect) return;
    if (state.currency === 'EUR') {
      els.sampleSelect.value = 'eur';
    } else if (state.currency === 'USD') {
      els.sampleSelect.value = 'usd';
    } else {
      els.sampleSelect.value = 'sgd';
    }
  }

  function updateCurrencyPrefix() {
    var code = els.guessCurrency.value;
    state.currency = code;
    els.guessPrefix.textContent = currencySymbol(code);
  }

  function handleGuessSubmit(e) {
    e.preventDefault();
    var raw = els.guessAmount.value.trim();
    var num = Number(raw);
    if (raw === '' || !Number.isFinite(num) || num < 0) {
      els.guessError.textContent = 'Enter a monthly amount of 0 or more.';
      els.guessError.hidden = false;
      els.guessAmount.focus();
      return;
    }
    els.guessError.hidden = true;
    state.guess = num;
    state.currency = els.guessCurrency.value;
    setStep('drop');
  }

  function readCsvFile(file) {
    if (!file) return;
    els.dropError.hidden = true;
    state.filename = file.name || 'statement.csv';

    var reader = new FileReader();
    reader.onload = function (evt) {
      var text = evt.target && typeof evt.target.result === 'string' ? evt.target.result : '';
      if (!text.trim()) {
        showDropError('This file is empty. Please choose a CSV bank or card export.');
        return;
      }
      processCsvText(text);
    };
    reader.onerror = function () {
      showDropError('Could not read this file. Please try another CSV.');
    };
    reader.readAsText(file);
  }

  function showDropError(msg) {
    els.dropError.textContent = msg;
    els.dropError.hidden = false;
  }

  function processCsvText(text) {
    state.rawCsvText = text;
    state.manualMapping = null;
    state.manualDateOrder = null;
    state.hasAnimatedReveal = false;

    var parsed = Engine.parseCsv(text);
    state.parsed = parsed;
    state.wasDateAmbiguous = Boolean(parsed.dateAmbiguous);

    if (!parsed.headers || parsed.headers.length < 2 || parsed.allRowsCount === 0) {
      showDropError('We could not find transaction rows in this CSV. Check that it is a plain CSV export.');
      return;
    }

    if (parsed.confidence === 'low' || parsed.dateAmbiguous) {
      openMappingStep();
    } else {
      runDetectionAndReveal(parsed);
    }
  }

  function populateSelect(selectEl, headers, selectedIdx) {
    selectEl.innerHTML = '';
    var noneOpt = document.createElement('option');
    noneOpt.value = '-1';
    noneOpt.textContent = '— Not present —';
    selectEl.appendChild(noneOpt);

    for (var i = 0; i < headers.length; i++) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = headers[i] || ('Column ' + (i + 1));
      selectEl.appendChild(opt);
    }
    selectEl.value = String(typeof selectedIdx === 'number' ? selectedIdx : -1);
  }

  function syncMappingLayoutVisibility() {
    var layout = els.mapLayout.value;
    els.mapAmountGroup.hidden = layout === 'debit_credit';
    els.mapDebitGroup.hidden = layout !== 'debit_credit';
    els.mapCreditGroup.hidden = layout !== 'debit_credit';
    els.mapDirectionGroup.hidden = layout !== 'direction';
  }

  function getMappingFromForm() {
    return {
      dateCol: Number(els.mapDateCol.value),
      descCol: Number(els.mapDescCol.value),
      layout: els.mapLayout.value,
      amountCol: Number(els.mapAmountCol.value),
      debitCol: Number(els.mapDebitCol.value),
      creditCol: Number(els.mapCreditCol.value),
      directionCol: Number(els.mapDirectionCol.value)
    };
  }

  function getSelectedDateOrder() {
    for (var i = 0; i < els.dateOrderRadios.length; i++) {
      if (els.dateOrderRadios[i].checked) return els.dateOrderRadios[i].value;
    }
    return 'auto';
  }

  function renderMappingPreview() {
    if (!state.parsed) return;
    var mapping = getMappingFromForm();
    var dateOrder = els.dateOrderFieldset.hidden ? 'auto' : getSelectedDateOrder();
    var previewParsed = Engine.parseCsv(state.rawCsvText, {
      mapping: mapping,
      dateOrder: dateOrder
    });

    var headers = state.parsed.headers;
    var previewRows = state.parsed.previewRows || [];

    els.mapPreviewHead.innerHTML = '';
    for (var h = 0; h < headers.length; h++) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.textContent = headers[h];
      els.mapPreviewHead.appendChild(th);
    }
    var thOut = document.createElement('th');
    thOut.scope = 'col';
    thOut.textContent = 'Parsed date / outflow';
    els.mapPreviewHead.appendChild(thOut);

    els.mapPreviewBody.innerHTML = '';
    for (var r = 0; r < previewRows.length; r++) {
      var row = previewRows[r];
      var tr = document.createElement('tr');
      for (var c = 0; c < headers.length; c++) {
        var td = document.createElement('td');
        td.textContent = row[c] !== undefined ? String(row[c]) : '';
        tr.appendChild(td);
      }

      // Compute single-row preview parse
      var miniCsvRows = [headers, row];
      var rowDateStr = mapping.dateCol >= 0 ? (row[mapping.dateCol] || '') : '';
      var miniLine = miniCsvRows.map(function (cols) {
        return cols.map(function (cell) {
          return '"' + String(cell || '').replace(/"/g, '""') + '"';
        }).join(',');
      }).join('\n');
      var miniParsed = Engine.parseCsv(miniLine, {
        delimiter: ',',
        mapping: mapping,
        dateOrder: dateOrder === 'auto' ? previewParsed.dateOrder : dateOrder
      });
      var tdParsed = document.createElement('td');
      tdParsed.className = 'date-cell';
      if (miniParsed.transactions.length > 0) {
        var t = miniParsed.transactions[0];
        tdParsed.textContent = t.dateStr + ' · ' + formatExactCurrency(t.amount, state.currency);
      } else {
        tdParsed.textContent = rowDateStr ? 'Skipped (inflow or invalid)' : 'Skipped';
      }
      tr.appendChild(tdParsed);
      els.mapPreviewBody.appendChild(tr);
    }
  }

  function openMappingStep() {
    var parsed = state.parsed;
    if (!parsed) return;

    els.mapFileLabel.textContent = state.filename + ' (' + parsed.allRowsCount + ' rows)';
    if (parsed.confidence === 'low' && state.wasDateAmbiguous) {
      els.mapReason.textContent = 'We could not confidently auto-detect all columns, and the date order looks ambiguous. Confirm the fields below.';
    } else if (state.wasDateAmbiguous) {
      els.mapReason.textContent = 'Every date in this file is 12 or under, so DD/MM and MM/DD look identical. Confirm which format your bank uses.';
    } else if (parsed.confidence === 'low') {
      els.mapReason.textContent = 'Auto-detect had low confidence for this CSV layout. Match your columns below.';
    } else {
      els.mapReason.textContent = 'Adjust the column mapping or date order if something looks off.';
    }

    var m = state.manualMapping || parsed.mapping;
    populateSelect(els.mapDateCol, parsed.headers, m.dateCol);
    populateSelect(els.mapDescCol, parsed.headers, m.descCol);
    els.mapLayout.value = m.layout || 'signed';
    populateSelect(els.mapAmountCol, parsed.headers, m.amountCol);
    populateSelect(els.mapDebitCol, parsed.headers, m.debitCol);
    populateSelect(els.mapCreditCol, parsed.headers, m.creditCol);
    populateSelect(els.mapDirectionCol, parsed.headers, m.directionCol);

    syncMappingLayoutVisibility();

    els.dateOrderFieldset.hidden = !state.wasDateAmbiguous && parsed.confidence === 'high';
    if (state.manualDateOrder) {
      for (var i = 0; i < els.dateOrderRadios.length; i++) {
        els.dateOrderRadios[i].checked = els.dateOrderRadios[i].value === state.manualDateOrder;
      }
    }

    renderMappingPreview();
    setStep('map');
  }

  function handleMapSubmit(e) {
    e.preventDefault();
    var mapping = getMappingFromForm();
    var dateOrder = els.dateOrderFieldset.hidden ? 'auto' : getSelectedDateOrder();
    state.manualMapping = mapping;
    state.manualDateOrder = dateOrder;
    state.hasAnimatedReveal = false;

    var reParsed = Engine.parseCsv(state.rawCsvText, {
      mapping: mapping,
      dateOrder: dateOrder
    });
    state.parsed = reParsed;
    runDetectionAndReveal(reParsed);
  }

  function runDetectionAndReveal(parsed) {
    var detected = Engine.detectRecurring(parsed.transactions);
    state.items = detected.map(function (item) {
      return Object.assign({}, item, {
        currency: state.currency,
        included: item.includedByDefault
      });
    });

    recomputeCounters();
    setStep('reveal');
    renderReveal(true);
  }

  function recomputeCounters() {
    var flagged = 0;
    var removed = 0;
    for (var i = 0; i < state.items.length; i++) {
      var item = state.items[i];
      if (!item.essential) {
        flagged++;
        if (!item.included) {
          removed++;
        }
      }
    }
    state.flaggedCount = flagged;
    state.removedCount = removed;
  }

  function computeActualTotals() {
    var monthly = 0;
    var essentialExcludedCount = 0;
    for (var i = 0; i < state.items.length; i++) {
      var item = state.items[i];
      if (item.included) {
        monthly += item.monthlyCost;
      } else if (item.essential) {
        essentialExcludedCount++;
      }
    }
    var yearly = monthly * 12;
    return {
      monthly: monthly,
      yearly: yearly,
      essentialExcludedCount: essentialExcludedCount
    };
  }

  function animateRevealNumber(targetMonthly) {
    var startVal = Number(state.guess) || 0;
    var endVal = Math.round(targetMonthly);
    els.revealCountup.classList.toggle('is-safe', endVal <= Math.round(startVal));

    if (prefersReducedMotion() || state.hasAnimatedReveal) {
      els.revealCountup.textContent = formatWholeCurrency(endVal, state.currency);
      state.hasAnimatedReveal = true;
      return;
    }

    state.hasAnimatedReveal = true;
    var duration = 680;
    var startTime = null;

    function tick(now) {
      if (startTime === null) startTime = now;
      var progress = Math.min((now - startTime) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      var current = startVal + (endVal - startVal) * eased;
      els.revealCountup.textContent = formatWholeCurrency(current, state.currency);
      if (progress < 1) {
        window.requestAnimationFrame(tick);
      } else {
        els.revealCountup.textContent = formatWholeCurrency(endVal, state.currency);
      }
    }

    window.requestAnimationFrame(tick);
  }

  function renderHeadlineAndMeta() {
    recomputeCounters();
    var totals = computeActualTotals();
    var actualMonthlyRounded = Math.round(totals.monthly);
    var actualYearlyRounded = Math.round(totals.yearly);
    var guessRounded = Math.round(state.guess);

    els.revealCountup.textContent = formatWholeCurrency(actualMonthlyRounded, state.currency);
    els.revealCountup.classList.toggle('is-safe', actualMonthlyRounded <= guessRounded);

    els.revealHeadline.textContent =
      'You guessed ' + formatWholeCurrency(guessRounded, state.currency) +
      '. You actually pay ' + formatWholeCurrency(actualMonthlyRounded, state.currency) +
      ' a month, ' + formatWholeCurrency(actualYearlyRounded, state.currency) + ' a year.';

    var diff = actualMonthlyRounded - guessRounded;
    var deltaSpan = document.createElement('span');
    if (diff > 0) {
      deltaSpan.className = 'summary-delta-leak';
      deltaSpan.textContent = formatWholeCurrency(diff, state.currency) + '/mo over your guess';
    } else if (diff < 0) {
      deltaSpan.className = 'summary-delta-safe';
      deltaSpan.textContent = formatWholeCurrency(Math.abs(diff), state.currency) + '/mo under your guess';
    } else {
      deltaSpan.className = 'summary-delta-safe';
      deltaSpan.textContent = 'Exact match with your guess';
    }

    els.revealSummaryMeta.innerHTML = '';
    els.revealSummaryMeta.appendChild(deltaSpan);

    var parts = [
      state.flaggedCount + ' flagged',
      state.removedCount + ' removed',
      (state.parsed ? state.parsed.allRowsCount : 0) + ' rows scanned'
    ];
    if (totals.essentialExcludedCount > 0) {
      parts.push(totals.essentialExcludedCount + ' essential excluded');
    }

    for (var i = 0; i < parts.length; i++) {
      var sep = document.createElement('span');
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '·';
      els.revealSummaryMeta.appendChild(sep);

      var txt = document.createElement('span');
      txt.textContent = parts[i];
      els.revealSummaryMeta.appendChild(txt);
    }
  }

  function renderTable() {
    var items = state.items;
    var hasItems = items.length > 0;
    els.resultsEmpty.hidden = hasItems;
    els.resultsTableWrap.hidden = !hasItems;
    els.resultsTbody.innerHTML = '';

    for (var i = 0; i < items.length; i++) {
      (function (item) {
        var tr = document.createElement('tr');
        if (!item.included) tr.className = 'is-excluded';

        // 1. Checkbox cell
        var tdCheck = document.createElement('td');
        tdCheck.className = 'col-check';
        tdCheck.setAttribute('data-label', 'Include');

        var labelWrap = document.createElement('label');
        labelWrap.className = 'row-checkbox-wrap';
        labelWrap.title = 'Uncheck if not a subscription';

        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'row-checkbox';
        cb.checked = Boolean(item.included);
        cb.setAttribute(
          'aria-label',
          'Include ' + item.merchant + ' in subscription total (uncheck if not a subscription)'
        );
        cb.addEventListener('change', function () {
          item.included = cb.checked;
          tr.classList.toggle('is-excluded', !item.included);
          renderHeadlineAndMeta();
          showActionStatus('');
        });

        labelWrap.appendChild(cb);
        tdCheck.appendChild(labelWrap);
        tr.appendChild(tdCheck);

        // 2. Merchant + badges cell
        var tdMerchant = document.createElement('td');
        tdMerchant.setAttribute('data-label', 'Merchant');
        var merchCell = document.createElement('div');
        merchCell.className = 'merchant-cell';

        var merchName = document.createElement('span');
        merchName.className = 'merchant-name';
        merchName.textContent = item.merchant;
        merchCell.appendChild(merchName);

        var badges = [];
        if (item.priceRise) {
          badges.push({
            cls: 'tag tag-rise',
            text: 'Price rose from ' + formatExactCurrency(item.priceRise.from, state.currency) +
              ' to ' + formatExactCurrency(item.priceRise.to, state.currency)
          });
        }
        if (item.essential) {
          badges.push({ cls: 'tag tag-essential', text: 'Probably essential' });
        }
        if (item.confidence === 'likely') {
          badges.push({ cls: 'tag tag-likely', text: 'Likely' });
        }

        if (badges.length > 0) {
          var badgeRow = document.createElement('div');
          badgeRow.className = 'badge-row';
          for (var b = 0; b < badges.length; b++) {
            var span = document.createElement('span');
            span.className = badges[b].cls;
            span.textContent = badges[b].text;
            badgeRow.appendChild(span);
          }
          merchCell.appendChild(badgeRow);
        }

        tdMerchant.appendChild(merchCell);
        tr.appendChild(tdMerchant);

        // 3. Cadence cell
        var tdCadence = document.createElement('td');
        tdCadence.setAttribute('data-label', 'Cadence');
        tdCadence.textContent = CADENCE_LABELS[item.cadence] || item.cadence;
        tr.appendChild(tdCadence);

        // 4. Typical amount cell
        var tdAmt = document.createElement('td');
        tdAmt.className = 'num';
        tdAmt.setAttribute('data-label', 'Typical amount');
        var amtPrimary = document.createElement('span');
        amtPrimary.className = 'amount-primary';
        amtPrimary.textContent = formatExactCurrency(item.typicalAmount, state.currency);
        var amtYearly = document.createElement('span');
        amtYearly.className = 'amount-yearly';
        amtYearly.textContent = formatWholeCurrency(item.yearlyCost, state.currency) + '/yr';
        tdAmt.appendChild(amtPrimary);
        tdAmt.appendChild(amtYearly);
        tr.appendChild(tdAmt);

        // 5. Last charge cell
        var tdLast = document.createElement('td');
        tdLast.className = 'num date-cell';
        tdLast.setAttribute('data-label', 'Last charge');
        tdLast.textContent = item.lastCharge;
        tr.appendChild(tdLast);

        // 6. Next expected cell
        var tdNext = document.createElement('td');
        tdNext.className = 'num date-cell';
        tdNext.setAttribute('data-label', 'Next expected');
        tdNext.textContent = item.nextExpected;
        tr.appendChild(tdNext);

        // 7. Action cell
        var tdAction = document.createElement('td');
        tdAction.className = 'col-action';
        tdAction.setAttribute('data-label', 'Action');
        var btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn btn-secondary btn-sm';
        btnCancel.textContent = 'Copy cancel email';
        btnCancel.addEventListener('click', function () {
          openCancelEmailModal(item, btnCancel);
        });
        tdAction.appendChild(btnCancel);
        tr.appendChild(tdAction);

        els.resultsTbody.appendChild(tr);
      })(items[i]);
    }
  }

  function renderReveal(animate) {
    els.revealFileMeta.textContent =
      state.filename + ' · ' + (state.parsed ? state.parsed.outflowsCount : 0) + ' outflows analyzed';
    els.actionStatus.hidden = true;
    renderHeadlineAndMeta();
    renderTable();
    if (animate) {
      var totals = computeActualTotals();
      animateRevealNumber(totals.monthly);
    }
  }

  function showActionStatus(msg) {
    if (!msg) {
      els.actionStatus.hidden = true;
      els.actionStatus.textContent = '';
      return;
    }
    els.actionStatus.textContent = msg;
    els.actionStatus.hidden = false;
  }

  function copyTextToClipboard(text, callback) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        function () { callback(true); },
        function () { fallbackCopy(text, callback); }
      );
    } else {
      fallbackCopy(text, callback);
    }
  }

  function fallbackCopy(text, callback) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      callback(Boolean(ok));
    } catch (_e) {
      callback(false);
    }
  }

  function handleDownloadIcs() {
    var included = state.items.filter(function (i) { return i.included; });
    if (included.length === 0) {
      showActionStatus('No included subscriptions to export.');
      return;
    }

    var today = new Date();
    var upcoming = Engine.filterUpcomingRenewals(included, today, 90);
    if (upcoming.length === 0) {
      showActionStatus('No renewals from included items fall within the next 90 days.');
      return;
    }

    var icsText = Engine.icsFromCharges(upcoming, { currency: state.currency });
    var blob = new Blob([icsText], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'leak-renewals-next-90-days.ics';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);

    showActionStatus('Downloaded renewal calendar (.ics) with ' + upcoming.length + ' upcoming charge' + (upcoming.length === 1 ? '' : 's') + '.');
  }

  function handleCopyResult() {
    recomputeCounters();
    var totals = computeActualTotals();
    var guessVal = Math.round(Number(state.guess) || 0);
    var actualVal = Math.round(totals.monthly);
    var rowsVal = state.parsed ? state.parsed.allRowsCount : 0;

    var payload =
      'guess=' + guessVal +
      ';actual=' + actualVal +
      ';flagged=' + state.flaggedCount +
      ';removed=' + state.removedCount +
      ';currency=' + state.currency +
      ';rows=' + rowsVal;

    copyTextToClipboard(payload, function (ok) {
      if (ok) {
        showActionStatus('Copied result: ' + payload);
      } else {
        showActionStatus('Result: ' + payload);
      }
    });
  }

  function buildCancelEmail(item) {
    return [
      'Subject: Cancellation request — ' + item.merchant + ' ([your account email])',
      '',
      'Hello ' + item.merchant + ' Support,',
      '',
      'Please cancel the recurring subscription associated with [your account email] effective immediately, and confirm once auto-renewal has been disabled.',
      '',
      'Reference: recent ' + item.cadence + ' charge of ' +
        formatExactCurrency(item.typicalAmount, state.currency) +
        ' on ' + item.lastCharge + '.',
      '',
      'Thank you,',
      '[Your name]',
      '',
      'Note: If you subscribed via Apple App Store, Google Play, or PayPal, cancel directly in that platform\'s subscription list as well.'
    ].join('\n');
  }

  function openCancelEmailModal(item, triggerEl) {
    state.lastFocusedBeforeModal = triggerEl || document.activeElement;
    var body = buildCancelEmail(item);
    els.modalTitle.textContent = 'Cancel ' + item.merchant;
    els.cancelEmailText.value = body;
    els.modalBackdrop.hidden = false;

    copyTextToClipboard(body, function (ok) {
      els.modalCopyStatus.textContent = ok
        ? 'Template copied to clipboard.'
        : 'Select and copy the template below.';
    });

    els.btnCloseModal.focus();
  }

  function closeCancelModal() {
    els.modalBackdrop.hidden = true;
    if (state.lastFocusedBeforeModal && typeof state.lastFocusedBeforeModal.focus === 'function') {
      state.lastFocusedBeforeModal.focus();
    }
  }

  function handleLoadSample() {
    var samples = window.LEAK_SAMPLES || [];
    var chosenId = els.sampleSelect ? els.sampleSelect.value : 'sgd';
    var sample = samples.find(function (s) { return s.id === chosenId; }) || samples[0];
    if (!sample) {
      showDropError('Sample statements could not be loaded.');
      return;
    }

    // Update currency to match sample so figures are coherent
    state.currency = sample.currency;
    els.guessCurrency.value = sample.currency;
    updateCurrencyPrefix();

    var file = new File([sample.csv], sample.filename, { type: 'text/csv' });
    readCsvFile(file);
  }

  function resetAll() {
    state.filename = '';
    state.rawCsvText = '';
    state.parsed = null;
    state.wasDateAmbiguous = false;
    state.manualMapping = null;
    state.manualDateOrder = null;
    state.items = [];
    state.flaggedCount = 0;
    state.removedCount = 0;
    state.hasAnimatedReveal = false;
    els.fileInput.value = '';
    els.dropError.hidden = true;
    els.actionStatus.hidden = true;
    setStep('guess');
    els.guessAmount.focus();
  }

  // Event listeners
  initLogoSlot();
  updateCurrencyPrefix();
  setStep('guess');

  els.guessCurrency.addEventListener('change', updateCurrencyPrefix);
  els.guessForm.addEventListener('submit', handleGuessSubmit);

  els.btnBackToGuess.addEventListener('click', function () {
    setStep('guess');
    els.guessAmount.focus();
  });

  els.btnBackToDrop.addEventListener('click', function () {
    setStep('drop');
  });

  els.btnReset.addEventListener('click', resetAll);
  els.brandHome.addEventListener('click', function (e) {
    e.preventDefault();
    resetAll();
  });

  els.btnAuditAnother.addEventListener('click', function () {
    els.fileInput.value = '';
    setStep('drop');
  });

  els.btnEditMapping.addEventListener('click', openMappingStep);
  els.btnEmptyMap.addEventListener('click', openMappingStep);

  // Drop zone & File API
  els.fileInput.addEventListener('change', function () {
    if (els.fileInput.files && els.fileInput.files[0]) {
      readCsvFile(els.fileInput.files[0]);
    }
  });

  els.dropZone.addEventListener('click', function (e) {
    if (e.target.tagName !== 'LABEL') {
      els.fileInput.click();
    }
  });

  els.dropZone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  els.dropZone.addEventListener('dragenter', function (e) {
    e.preventDefault();
    els.dropZone.classList.add('is-dragover');
  });

  els.dropZone.addEventListener('dragover', function (e) {
    e.preventDefault();
    els.dropZone.classList.add('is-dragover');
  });

  els.dropZone.addEventListener('dragleave', function () {
    els.dropZone.classList.remove('is-dragover');
  });

  els.dropZone.addEventListener('drop', function (e) {
    e.preventDefault();
    els.dropZone.classList.remove('is-dragover');
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) {
      readCsvFile(files[0]);
    }
  });

  els.btnTrySample.addEventListener('click', handleLoadSample);

  // Mapping live preview
  els.mapLayout.addEventListener('change', function () {
    syncMappingLayoutVisibility();
    renderMappingPreview();
  });
  [els.mapDateCol, els.mapDescCol, els.mapAmountCol, els.mapDebitCol, els.mapCreditCol, els.mapDirectionCol].forEach(function (sel) {
    sel.addEventListener('change', renderMappingPreview);
  });
  for (var r = 0; r < els.dateOrderRadios.length; r++) {
    els.dateOrderRadios[r].addEventListener('change', renderMappingPreview);
  }
  els.mapForm.addEventListener('submit', handleMapSubmit);

  // Reveal actions
  els.btnDownloadIcs.addEventListener('click', handleDownloadIcs);
  els.btnCopyResult.addEventListener('click', handleCopyResult);

  // Modal events
  els.btnCloseModal.addEventListener('click', closeCancelModal);
  els.modalBackdrop.addEventListener('click', function (e) {
    if (e.target === els.modalBackdrop) closeCancelModal();
  });
  els.btnModalCopy.addEventListener('click', function () {
    copyTextToClipboard(els.cancelEmailText.value, function (ok) {
      els.modalCopyStatus.textContent = ok
        ? 'Copied email template to clipboard.'
        : 'Copy failed — select the text above manually.';
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !els.modalBackdrop.hidden) {
      closeCancelModal();
    }
  });
})();
