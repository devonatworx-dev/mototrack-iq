// Session setup helpers for the portal.
// Pure functions: no DOM, no network, no storage.
// Numbers the rider types are in display units. The server converts those to
// canonical units (°C, psi, kg, km/h, mm, fuel percent) and sends canonical
// numbers back. This file converts canonical → display for prefilling and for
// day-summary diffs, and builds the optional save payload.
(function (root) {
  var KPA_PER_PSI = 6.894757293168361;
  var KG_PER_LB = 0.45359237;

  var DEFAULT_UNITS = {
    temp: 'C',
    pressure: 'psi',
    weight: 'kg',
    speed: 'km/h',
    length: 'mm',
    fuel: 'pct'
  };

  // Flat form keys → where they live in the setup object.
  // dimension is set when the server stores a different canonical unit.
  var FIELDS = [
    { key: 'surface', path: ['conditions', 'surface'], type: 'enum', options: ['dry', 'damp', 'wet', 'green'] },
    { key: 'sessionType', path: ['conditions', 'sessionType'], type: 'enum', options: ['practice', 'qualifying', 'race', 'other'] },
    { key: 'trackTempC', path: ['conditions', 'trackTempC'], type: 'number', dimension: 'temp', min: -20, max: 80, places: 2 },
    { key: 'airTempC', path: ['conditions', 'airTempC'], type: 'number', dimension: 'temp', min: -30, max: 55, places: 2 },
    { key: 'humidityPct', path: ['conditions', 'humidityPct'], type: 'number', min: 0, max: 100, places: 1, step: 1 },
    { key: 'windKph', path: ['conditions', 'windKph'], type: 'number', dimension: 'speed', min: 0, max: 120, places: 1, step: 0.1 },
    { key: 'brand', path: ['tires', 'brand'], type: 'text', max: 64 },
    { key: 'compound', path: ['tires', 'compound'], type: 'text', max: 64 },
    { key: 'ageHeatCycles', path: ['tires', 'ageHeatCycles'], type: 'number', integer: true, min: 0, max: 40, step: 1 },
    { key: 'frontColdPsi', path: ['tires', 'front', 'coldPsi'], type: 'number', dimension: 'pressure', min: 8, max: 45, places: 2 },
    { key: 'frontHotPsi', path: ['tires', 'front', 'hotPsi'], type: 'number', dimension: 'pressure', min: 8, max: 55, places: 2 },
    { key: 'rearColdPsi', path: ['tires', 'rear', 'coldPsi'], type: 'number', dimension: 'pressure', min: 8, max: 45, places: 2 },
    { key: 'rearHotPsi', path: ['tires', 'rear', 'hotPsi'], type: 'number', dimension: 'pressure', min: 8, max: 55, places: 2 },
    { key: 'fuelPct', path: ['bike', 'fuelPct'], type: 'number', dimension: 'fuel', min: 0, max: 100, places: 2 },
    { key: 'fuelType', path: ['bike', 'fuelType'], type: 'text', max: 64 },
    { key: 'engineTempC', path: ['bike', 'engineTempC'], type: 'number', dimension: 'temp', min: 0, max: 160, places: 2 },
    { key: 'engineMap', path: ['bike', 'engineMap'], type: 'text', max: 64 },
    { key: 'rideFront', path: ['bike', 'rideHeightMm', 'front'], type: 'number', dimension: 'length', min: -50, max: 400, places: 1, step: 0.1 },
    { key: 'rideRear', path: ['bike', 'rideHeightMm', 'rear'], type: 'number', dimension: 'length', min: -50, max: 400, places: 1, step: 0.1 },
    { key: 'gearFront', path: ['bike', 'gearing', 'frontTeeth'], type: 'number', integer: true, min: 8, max: 30, step: 1 },
    { key: 'gearRear', path: ['bike', 'gearing', 'rearTeeth'], type: 'number', integer: true, min: 20, max: 90, step: 1 },
    { key: 'susFrontPreload', path: ['bike', 'suspension', 'front', 'preload'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'susFrontCompression', path: ['bike', 'suspension', 'front', 'compression'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'susFrontRebound', path: ['bike', 'suspension', 'front', 'rebound'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'susRearPreload', path: ['bike', 'suspension', 'rear', 'preload'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'susRearCompression', path: ['bike', 'suspension', 'rear', 'compression'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'susRearRebound', path: ['bike', 'suspension', 'rear', 'rebound'], type: 'number', min: 0, max: 40, places: 1, step: 1 },
    { key: 'weightKg', path: ['rider', 'weightKg'], type: 'number', dimension: 'weight', min: 30, max: 200, places: 2 },
    { key: 'rating', path: ['rider', 'rating'], type: 'number', integer: true, min: 1, max: 5, step: 1 },
    { key: 'notes', path: ['notes'], type: 'text', max: 500 }
  ];

  var FIELD_BY_KEY = {};
  FIELDS.forEach(function (field) { FIELD_BY_KEY[field.key] = field; });

  function defaultUnits() {
    return {
      temp: DEFAULT_UNITS.temp,
      pressure: DEFAULT_UNITS.pressure,
      weight: DEFAULT_UNITS.weight,
      speed: DEFAULT_UNITS.speed,
      length: DEFAULT_UNITS.length,
      fuel: DEFAULT_UNITS.fuel,
      fuelCapacityL: null
    };
  }

  function sanitizeUnits(raw) {
    var units = defaultUnits();
    if (!raw || typeof raw !== 'object') return units;
    if (raw.temp === 'F' || raw.temp === 'C') units.temp = raw.temp;
    if (raw.pressure === 'psi' || raw.pressure === 'kPa' || raw.pressure === 'bar') units.pressure = raw.pressure;
    if (raw.weight === 'kg' || raw.weight === 'lb') units.weight = raw.weight;
    if (raw.speed === 'km/h') units.speed = 'km/h';
    if (raw.length === 'mm') units.length = 'mm';
    if (raw.fuel === 'L' || raw.fuel === 'pct') units.fuel = raw.fuel;
    var cap = finiteNumber(raw.fuelCapacityL);
    if (cap != null && cap >= 1 && cap <= 40) units.fuelCapacityL = round(cap, 2);
    return units;
  }

  function finiteNumber(value) {
    if (value == null || value === '') return null;
    var n = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(n) ? n : null;
  }

  function round(n, places) {
    var f = Math.pow(10, places == null ? 2 : places);
    return Math.round(n * f) / f;
  }

  function trimNum(n, places) {
    if (!Number.isFinite(n)) return '';
    var r = round(n, places == null ? 2 : places);
    return String(r);
  }

  function displayUnitSymbol(dimension, units) {
    units = sanitizeUnits(units);
    if (dimension === 'temp') return units.temp === 'F' ? '°F' : '°C';
    if (dimension === 'pressure') return units.pressure;
    if (dimension === 'weight') return units.weight === 'lb' ? 'lb' : 'kg';
    if (dimension === 'speed') return 'km/h';
    if (dimension === 'length') return 'mm';
    if (dimension === 'fuel') return units.fuel === 'L' && units.fuelCapacityL != null ? 'L' : '%';
    return '';
  }

  function canonicalToDisplay(dimension, canonical, units) {
    var n = finiteNumber(canonical);
    if (n == null) return null;
    units = sanitizeUnits(units);
    if (dimension === 'temp') return units.temp === 'F' ? (n * 9 / 5) + 32 : n;
    if (dimension === 'pressure') {
      if (units.pressure === 'kPa') return n * KPA_PER_PSI;
      if (units.pressure === 'bar') return (n * KPA_PER_PSI) / 100;
      return n;
    }
    if (dimension === 'weight') return units.weight === 'lb' ? n / KG_PER_LB : n;
    if (dimension === 'fuel') {
      if (units.fuel === 'L' && units.fuelCapacityL != null) return (n / 100) * units.fuelCapacityL;
      return n;
    }
    return n;
  }

  function displayToCanonical(dimension, display, units) {
    var n = finiteNumber(display);
    if (n == null) return null;
    units = sanitizeUnits(units);
    if (dimension === 'temp') return units.temp === 'F' ? (n - 32) * 5 / 9 : n;
    if (dimension === 'pressure') {
      if (units.pressure === 'kPa') return n / KPA_PER_PSI;
      if (units.pressure === 'bar') return (n * 100) / KPA_PER_PSI;
      return n;
    }
    if (dimension === 'weight') return units.weight === 'lb' ? n * KG_PER_LB : n;
    if (dimension === 'fuel') {
      if (units.fuel === 'L' && units.fuelCapacityL != null) return (n / units.fuelCapacityL) * 100;
      return n;
    }
    return n;
  }

  function getPath(obj, path) {
    if (!obj) return undefined;
    var parts = Array.isArray(path) ? path : String(path).split('.');
    var cur = obj;
    for (var i = 0; i < parts.length; i++) {
      if (!cur || typeof cur !== 'object') return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function setPath(obj, path, value) {
    var cur = obj;
    for (var i = 0; i < path.length - 1; i++) {
      if (!cur[path[i]] || typeof cur[path[i]] !== 'object') cur[path[i]] = {};
      cur = cur[path[i]];
    }
    cur[path[path.length - 1]] = value;
  }

  function pruneEmpty(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    Object.keys(value).forEach(function (key) {
      var child = value[key];
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        pruneEmpty(child);
        if (!Object.keys(child).length) delete value[key];
      }
    });
    return value;
  }

  // Convert the numbers currently in the form from one display unit set to another.
  // Returns a shallow copy. Fuel stays put when liters were chosen without a tank size.
  function convertFormValues(values, fromUnits, toUnits) {
    var from = sanitizeUnits(fromUnits);
    var to = sanitizeUnits(toUnits);
    var next = Object.assign({}, values || {});
    var fuelPending = false;
    FIELDS.forEach(function (field) {
      if (field.type !== 'number' || !field.dimension) return;
      if (field.dimension === 'speed' || field.dimension === 'length') return;
      var current = finiteNumber(values ? values[field.key] : null);
      if (current == null) return;
      if (field.dimension === 'fuel') {
        var converted = convertFuel(current, from, to);
        if (converted.pending) {
          fuelPending = true;
          return;
        }
        next[field.key] = trimNum(converted.value, 2);
        return;
      }
      var asFrom = Object.assign({}, from);
      var canonical = displayToCanonical(field.dimension, current, asFrom);
      if (canonical == null) return;
      var displayed = canonicalToDisplay(field.dimension, canonical, to);
      if (displayed == null) return;
      next[field.key] = trimNum(displayed, field.places == null ? 2 : field.places);
    });
    return { values: next, fuelPending: fuelPending };
  }

  function convertFuel(value, fromUnits, toUnits) {
    var fromL = fromUnits.fuel === 'L' && fromUnits.fuelCapacityL != null;
    var toL = toUnits.fuel === 'L' && toUnits.fuelCapacityL != null;
    if (fromUnits.fuel !== 'L' && toUnits.fuel !== 'L') return { value: value, pending: false };
    if (fromUnits.fuel === 'L' && toUnits.fuel === 'L') {
      if (fromUnits.fuelCapacityL == null || toUnits.fuelCapacityL == null) return { value: value, pending: true };
      if (fromUnits.fuelCapacityL === toUnits.fuelCapacityL) return { value: value, pending: false };
      var pctSame = (value / fromUnits.fuelCapacityL) * 100;
      return { value: (pctSame / 100) * toUnits.fuelCapacityL, pending: false };
    }
    if (!fromL && toUnits.fuel === 'L') {
      if (toUnits.fuelCapacityL == null) return { value: value, pending: true };
      return { value: (value / 100) * toUnits.fuelCapacityL, pending: false };
    }
    if (fromUnits.fuel === 'L' && !toL) {
      if (fromUnits.fuelCapacityL == null) return { value: value, pending: true };
      return { value: (value / fromUnits.fuelCapacityL) * 100, pending: false };
    }
    return { value: value, pending: false };
  }

  function inputBounds(field, units) {
    units = sanitizeUnits(units);
    if (!field || field.type !== 'number') return null;
    var min = field.min;
    var max = field.max;
    if (field.dimension === 'temp' || field.dimension === 'pressure' || field.dimension === 'weight') {
      min = canonicalToDisplay(field.dimension, field.min, units);
      max = canonicalToDisplay(field.dimension, field.max, units);
    } else if (field.dimension === 'fuel' && units.fuel === 'L' && units.fuelCapacityL != null) {
      min = 0;
      max = units.fuelCapacityL;
    }
    var places = field.dimension === 'pressure' && units.pressure === 'bar' ? 2 : (field.places == null ? 1 : field.places);
    if (typeof min === 'number') min = Math.floor(min * Math.pow(10, places)) / Math.pow(10, places);
    if (typeof max === 'number') max = Math.ceil(max * Math.pow(10, places)) / Math.pow(10, places);
    var step = field.step || (field.integer ? 1 : 0.1);
    if (field.dimension === 'pressure' && units.pressure === 'kPa') step = 0.5;
    if (field.dimension === 'pressure' && units.pressure === 'bar') step = 0.01;
    if (field.dimension === 'temp') step = 0.1;
    if (field.dimension === 'weight') step = 0.1;
    if (field.dimension === 'fuel') step = 0.1;
    return { min: min, max: max, step: step };
  }

  function canonicalToForm(setup, units) {
    var form = {};
    var fuelUnconverted = false;
    FIELDS.forEach(function (field) { form[field.key] = ''; });
    if (!setup || typeof setup !== 'object') return { values: form, fuelUnconverted: false };
    units = sanitizeUnits(units);
    FIELDS.forEach(function (field) {
      var raw = getPath(setup, field.path);
      if (raw == null || raw === '') return;
      if (field.type === 'number') {
        var n = finiteNumber(raw);
        if (n == null) return;
        if (field.dimension === 'fuel' && units.fuel === 'L' && units.fuelCapacityL == null) {
          form[field.key] = trimNum(n, 2);
          fuelUnconverted = true;
          return;
        }
        var shown = field.dimension ? canonicalToDisplay(field.dimension, n, units) : n;
        if (shown == null) return;
        form[field.key] = trimNum(shown, field.integer ? 0 : (field.places == null ? 2 : field.places));
        return;
      }
      form[field.key] = String(raw);
    });
    return { values: form, fuelUnconverted: fuelUnconverted };
  }

  function buildSetupPayload(values, units) {
    units = sanitizeUnits(units);
    var displayUnits = {
      temp: units.temp,
      pressure: units.pressure,
      weight: units.weight,
      speed: 'km/h',
      length: 'mm',
      fuel: units.fuel === 'L' ? 'L' : 'pct'
    };
    if (displayUnits.fuel === 'L' && units.fuelCapacityL != null) displayUnits.fuelCapacityL = units.fuelCapacityL;

    var fuelValue = finiteNumber(values && values.fuelPct);
    if (displayUnits.fuel === 'L' && fuelValue != null && displayUnits.fuelCapacityL == null) {
      return { setup: null, error: 'Fuel in liters needs a tank capacity between 1 and 40 L.' };
    }
    if (displayUnits.fuel === 'L' && displayUnits.fuelCapacityL == null) displayUnits.fuel = 'pct';

    var setup = { displayUnits: displayUnits };
    var any = false;
    FIELDS.forEach(function (field) {
      var raw = values ? values[field.key] : null;
      if (raw == null) return;
      if (field.type === 'text' || field.type === 'enum') {
        var text = String(raw).trim();
        if (!text) return;
        if (field.type === 'enum' && field.options.indexOf(text) === -1) {
          setup.__invalid = field.key;
          return;
        }
        setPath(setup, field.path, text);
        any = true;
        return;
      }
      var n = finiteNumber(raw);
      if (n == null) return;
      setPath(setup, field.path, n);
      any = true;
    });
    if (setup.__invalid) {
      return { setup: null, error: 'Check the setup values and try again.' };
    }
    if (!any) return { setup: null, error: null };
    pruneEmpty(setup);
    return { setup: setup, error: null };
  }

  function formatSigned(delta, unit) {
    if (!Number.isFinite(delta)) return '';
    var n = round(delta, 2);
    var sign = n > 0 ? '+' : n < 0 ? '-' : '';
    var body = sign + trimNum(Math.abs(n), 2);
    if (!unit) return body;
    if (unit === '°C' || unit === '°F' || unit === '%') return body + unit;
    return body + ' ' + unit;
  }

  function convertDelta(delta, unit, units) {
    units = sanitizeUnits(units);
    if (!Number.isFinite(delta)) return { delta: delta, unit: unit || '' };
    if (unit === '°C') {
      if (units.temp === 'F') return { delta: delta * 9 / 5, unit: '°F' };
      return { delta: delta, unit: '°C' };
    }
    if (unit === 'psi') {
      if (units.pressure === 'kPa') return { delta: delta * KPA_PER_PSI, unit: 'kPa' };
      if (units.pressure === 'bar') return { delta: (delta * KPA_PER_PSI) / 100, unit: 'bar' };
      return { delta: delta, unit: 'psi' };
    }
    if (unit === 'kg') {
      if (units.weight === 'lb') return { delta: delta / KG_PER_LB, unit: 'lb' };
      return { delta: delta, unit: 'kg' };
    }
    if (unit === '%') {
      if (units.fuel === 'L' && units.fuelCapacityL != null) {
        return { delta: (delta / 100) * units.fuelCapacityL, unit: 'L' };
      }
      return { delta: delta, unit: '%' };
    }
    return { delta: delta, unit: unit || '' };
  }

  function formatAbsolute(dimension, canonical, units) {
    var shown = canonicalToDisplay(dimension, canonical, units);
    if (shown == null) return '';
    var places = dimension === 'pressure' && sanitizeUnits(units).pressure === 'bar' ? 2 : 2;
    var num = trimNum(shown, places);
    var symbol = displayUnitSymbol(dimension, units);
    if (!symbol) return num;
    if (symbol === '°C' || symbol === '°F' || symbol === '%') return num + symbol;
    return num + ' ' + symbol;
  }

  // Short clause for a day-summary step. Empty when there is nothing to show.
  // Numeric changes keep the backend's "label +delta" shape. Text changes say
  // "changed". The word "caused" is never used.
  function setupDiffClause(diff, units) {
    if (!diff || typeof diff !== 'object' || !Array.isArray(diff.changed) || !diff.changed.length) return '';
    var parts = [];
    diff.changed.forEach(function (change) {
      if (!change || change.path === 'notes') return;
      var phrase = changePhrase(change, units);
      if (phrase) parts.push(phrase);
    });
    return parts.join(', ');
  }

  function changePhrase(change, units) {
    var label = change.label || 'setup';
    if (typeof change.delta === 'number') {
      var converted = convertDelta(change.delta, change.unit, units);
      var signed = formatSigned(converted.delta, converted.unit);
      return signed ? (label + ' ' + signed) : '';
    }
    if (change.from != null && change.to != null) return label + ' changed ' + change.from + ' → ' + change.to;
    if (change.to != null) return label + ' changed to ' + change.to;
    if (change.from != null) return label + ' changed (cleared)';
    return '';
  }

  function chipLabels(setup, units) {
    if (!setup || typeof setup !== 'object') return [];
    var chips = [];
    var hot = getPath(setup, ['tires', 'front', 'hotPsi']);
    if (typeof hot === 'number') {
      var hotText = formatAbsolute('pressure', hot, units);
      if (hotText) chips.push('front hot ' + hotText);
    }
    var track = getPath(setup, ['conditions', 'trackTempC']);
    if (typeof track === 'number') {
      var trackText = formatAbsolute('temp', track, units);
      if (trackText) chips.push('track ' + trackText);
    }
    var surface = getPath(setup, ['conditions', 'surface']);
    if (typeof surface === 'string' && surface.trim()) chips.push(surface.trim());
    return chips;
  }

  function matchLabel(matched) {
    if (matched === 'track+bike') return 'same track and bike';
    if (matched === 'bike') return 'same bike';
    if (matched === 'recent') return 'most recent setup';
    return '';
  }

  function hasSetupContent(setup) {
    return !!(setup && typeof setup === 'object' && (
      setup.conditions || setup.tires || setup.bike || setup.rider || setup.notes
    ));
  }

  root.MtiqSetup = {
    FIELDS: FIELDS,
    FIELD_BY_KEY: FIELD_BY_KEY,
    KPA_PER_PSI: KPA_PER_PSI,
    KG_PER_LB: KG_PER_LB,
    defaultUnits: defaultUnits,
    sanitizeUnits: sanitizeUnits,
    finiteNumber: finiteNumber,
    trimNum: trimNum,
    displayUnitSymbol: displayUnitSymbol,
    canonicalToDisplay: canonicalToDisplay,
    displayToCanonical: displayToCanonical,
    convertFormValues: convertFormValues,
    inputBounds: inputBounds,
    canonicalToForm: canonicalToForm,
    buildSetupPayload: buildSetupPayload,
    formatSigned: formatSigned,
    convertDelta: convertDelta,
    formatAbsolute: formatAbsolute,
    setupDiffClause: setupDiffClause,
    chipLabels: chipLabels,
    matchLabel: matchLabel,
    hasSetupContent: hasSetupContent
  };
})(typeof window !== 'undefined' ? window : globalThis);
