// Lightweight checks for the session-setup helpers in src/setup.js.
// The portal has no test runner. Run with: node scripts/setup-panel-check.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(fileURLToPath(new URL('../src/setup.js', import.meta.url)), 'utf8');
const sandbox = { window: {}, console };
vm.runInNewContext(source, sandbox);
const S = sandbox.window.MtiqSetup;
if (!S) throw new Error('MtiqSetup was not installed');

let failed = 0;
function check(name, cond) {
  if (!cond) {
    failed += 1;
    console.error('FAIL ' + name);
  }
}

const blank = S.buildSetupPayload({}, S.defaultUnits());
check('blank panel omits setup', blank.setup == null && blank.error == null);

const fahrenheit = S.buildSetupPayload(
  { trackTempC: '86', surface: 'dry' },
  S.sanitizeUnits({ temp: 'F' })
);
check('sends display number, not canonical', fahrenheit.setup.conditions.trackTempC === 86);
check('sends displayUnits with the value', fahrenheit.setup.displayUnits.temp === 'F');
check('keeps canonical key name', fahrenheit.setup.conditions.surface === 'dry');
check('does not pre-convert °F', fahrenheit.setup.conditions.trackTempC !== 30);

const liters = S.buildSetupPayload(
  { fuelPct: '8' },
  S.sanitizeUnits({ fuel: 'L', fuelCapacityL: 16 })
);
check('liters stay liters in the payload', liters.setup.bike.fuelPct === 8);
check('tank size is sent with liters', liters.setup.displayUnits.fuel === 'L' && liters.setup.displayUnits.fuelCapacityL === 16);

const missingTank = S.buildSetupPayload({ fuelPct: '8' }, S.sanitizeUnits({ fuel: 'L' }));
check('liters without a tank is an error', missingTank.error && missingTank.setup == null);

const notesOnly = S.buildSetupPayload({ notes: '   ' }, S.defaultUnits());
check('whitespace notes do not count as setup', notesOnly.setup == null);

const defaults = S.defaultUnits();
const asF = S.canonicalToForm({ conditions: { trackTempC: 30 }, tires: { front: { hotPsi: 31.5 } } }, S.sanitizeUnits({ temp: 'F' }));
check('canonical °C prefills as °F', asF.values.trackTempC === '86');
check('canonical psi stays psi by default', S.canonicalToForm({ tires: { front: { hotPsi: 31.5 } } }, defaults).values.frontHotPsi === '31.5');

const toKpa = S.convertFormValues({ frontHotPsi: '30' }, defaults, S.sanitizeUnits({ pressure: 'kPa' }));
check('psi converts when the toggle changes', Math.abs(Number(toKpa.values.frontHotPsi) - 30 * S.KPA_PER_PSI) < 0.02);
const backPsi = S.convertFormValues(toKpa.values, S.sanitizeUnits({ pressure: 'kPa' }), defaults);
check('pressure round-trips', Math.abs(Number(backPsi.values.frontHotPsi) - 30) < 0.05);

const toLb = S.convertFormValues({ weightKg: '80' }, defaults, S.sanitizeUnits({ weight: 'lb' }));
const backKg = S.convertFormValues(toLb.values, S.sanitizeUnits({ weight: 'lb' }), defaults);
check('weight round-trips', Math.abs(Number(backKg.values.weightKg) - 80) < 0.05);

const toFuel = S.convertFormValues({ fuelPct: '50' }, defaults, S.sanitizeUnits({ fuel: 'L', fuelCapacityL: 16 }));
check('percent converts to liters', toFuel.values.fuelPct === '8');
const fuelPending = S.convertFormValues({ fuelPct: '50' }, defaults, S.sanitizeUnits({ fuel: 'L' }));
check('liters without a tank leaves the percent', fuelPending.fuelPending && fuelPending.values.fuelPct === '50');

const diffUnits = S.defaultUnits();
const clause = S.setupDiffClause({
  changed: [
    { path: 'tires.front.hotPsi', label: 'front hot pressure', from: 30, to: 31.5, delta: 1.5, unit: 'psi' },
    { path: 'conditions.trackTempC', label: 'track temp', from: 28, to: 32, delta: 4, unit: '°C' }
  ]
}, diffUnits);
check('default diff clause', clause === 'front hot pressure +1.5 psi, track temp +4°C');

const fClause = S.setupDiffClause({
  changed: [{ path: 'conditions.trackTempC', label: 'track temp', from: 28, to: 32, delta: 4, unit: '°C' }]
}, S.sanitizeUnits({ temp: 'F' }));
check('temp delta uses the rider unit', fClause === 'track temp +7.2°F');

const text = S.setupDiffClause({
  changed: [{ path: 'conditions.surface', label: 'surface', from: 'dry', to: 'wet', delta: null, unit: null }]
}, diffUnits);
check('text changes say changed', text.indexOf('changed') !== -1 && text.indexOf('caused') === -1);
check('null diff shows nothing', S.setupDiffClause(null, diffUnits) === '');
check('missing diff shows nothing', S.setupDiffClause(undefined, diffUnits) === '');
check('empty changed shows nothing', S.setupDiffClause({ changed: [] }, diffUnits) === '');

check('null setup has no chips', S.chipLabels(null, diffUnits).length === 0);
check('missing setup has no chips', S.chipLabels(undefined, diffUnits).length === 0);
const chips = S.chipLabels({
  conditions: { surface: 'dry', trackTempC: 32 },
  tires: { front: { hotPsi: 31.5 } }
}, diffUnits);
check('chips are the key values', chips.join(' | ') === 'front hot 31.5 psi | track 32°C | dry');

check('match labels', S.matchLabel('track+bike') === 'same track and bike' && S.matchLabel('bike') === 'same bike' && S.matchLabel('recent') === 'most recent setup' && S.matchLabel(null) === '');

const bounds = S.inputBounds(S.FIELD_BY_KEY.trackTempC, S.sanitizeUnits({ temp: 'F' }));
check('track temp bounds follow °F', bounds.min <= -4 && bounds.max >= 176);

if (failed) {
  console.error(failed + ' failed');
  process.exit(1);
}
console.log('setup-panel-check: ok');
