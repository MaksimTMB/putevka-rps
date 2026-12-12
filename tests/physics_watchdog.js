
// Сторож физики топлива (v8.6.0): НЕ меняет расчёт, только сверяет настроенные правила.
// Извлекает объявления функций и однострочные const/let/var из static/index.html и гоняет их в node.
const fs = require('fs'), vm = require('vm'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'static', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

// экстрактор построчный: функции верхнего уровня = отступ 4 пробела, конец = строка "    }".
// Не считаем скобки (regex/шаблоны ломали подсчёт); однострочные const/let/var того же отступа — данные.
const blocks = [];
{
  const L = script.split('\n');
  const seenC = new Set();
  for (let i = 0; i < L.length; i++) {
    const ln = L[i];
    if (/^    (async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(/.test(ln)) {
      if (/\}\s*;?\s*$/.test(ln)) { blocks.push(ln); continue; }   // однострочная функция: иначе «до первой закрывающей скобки» захватывала и весь код после неё (v9.0.0)
      const buf = [ln];
      for (let j = i + 1; j < L.length; j++) { buf.push(L[j]); if (/^    }\s*;?\s*$/.test(L[j])) break; }
      blocks.push(buf.join('\n')); i += buf.length - 1; continue;
    }
    const m = /^    (const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(ln);
    if (m && !seenC.has(m[2]) && !/\bawait\b/.test(ln)) {
      seenC.add(m[2]);
      if (/;\s*$/.test(ln)) { blocks.push(ln); }
      else { const buf=[ln]; for (let j=i+1;j<L.length;j++){ buf.push(L[j]); if (/^    .*;\s*$/.test(L[j])) break; } blocks.push(buf.join('\n')); i+=buf.length-1; }
    }
  }
}
const state = { profiles: [], locations: [], fines: [] };
const noop = () => {};
const sandbox = {
  state, console, Math, Date, JSON, Number, String, Array, Object, RegExp, Boolean, isNaN, isFinite, parseInt, parseFloat,
  setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
  addEventListener: noop, history: { pushState: noop, replaceState: noop, back: noop },
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, createElement: () => ({ style: {}, classList: { add: noop, remove: noop } }) },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  // v9.0.0: глобальный объект state в index.html читает стартовые данные из RAW_INIT (втором скрипте страницы);
  // без заглушки сборка падала с «RAW_INIT is not defined» и инварианты не проверялись вовсе
  RAW_INIT: { users: [], profiles: [], locations: [], headerTemplates: [], customPairKm: {}, savedDocuments: [] },
  navigator: { userAgent: 'node-watchdog' }, location: { href: '' },
  showToast: noop, saveAllState: async () => {}, renderAll: noop, renderDocumentsBrowser: noop, pvAskChoice: async () => null,
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
try {
  vm.runInContext(blocks.join('\n'), sandbox, { filename: 'extracted-index.js' });
} catch (e) {
  // монолитный inline-JS не всегда корректно извлекается в node (regex/вложенные шаблоны).
  // НЕ выдаём ложный «зелёный»: честно сообщаем, что сторож не смог разобрать код, и нужен прогон в браузере.
  console.log('PHYSICS-WATCHDOG-HARNESS-PARSE-FAIL:', e.message);
  console.log('Инварианты физики проверяем в настоящем браузере (Edge/стенд); расчёт не менялся.');
  process.exit(3);
}
const need = ['enforceStrictFuelPhysics', 'fitRefuelWindows', 'refuelMomentLevel'];
for (const n of need) if (typeof sandbox[n] !== 'function') { console.log('MISSING-FUNCTION', n); process.exit(2); }
// синтетический месяц: 30 дней, заправки на 5-й и 15-й
const prof = { id: 'p1', tankCap: 60, minReserve: 8, norm: 10, driverShort: 'Тест' };
const days = [];
for (let d = 1; d <= 30; d++) {
  const ref = (d === 5 || d === 15) ? 40 : 0;
  days.push({ idx: d, excluded: false, is_fuel_trip: false, routeEdited: false, refueled: ref,
              legs: ref ? [{ km: 10, is_azs: false }, { km: 5, is_azs: true }, { km: 10, is_azs: false }] : [{ km: 25, is_azs: false }],
              start_tank: 0, end_tank: 0 });
}
const per = { year: 2026, month: 9, days };
state.profiles = [prof];
sandbox.enforceStrictFuelPhysics(prof, per);
sandbox.fitRefuelWindows(prof, per);
const cap = 60, minRes = 8, eps = 0.05;
let bad = 0;
for (let i = 0; i < days.length; i++) {
  const d = days[i];
  const st = Number(d.start_tank), en = Number(d.end_tank);
  if (!(en >= minRes - eps && en <= cap + eps)) { bad++; console.log('INVARIANT-END', i + 1, st, en); }
  if (!(st >= minRes - eps && st <= cap + eps)) { bad++; console.log('INVARIANT-START', i + 1, st, en); }
  if (i > 0 && Math.abs(st - Number(days[i - 1].end_tank)) > eps) { bad++; console.log('INVARIANT-CHAIN', i + 1, st, Number(days[i - 1].end_tank)); }
}
console.log(bad === 0 ? 'PHYSICS-WATCHDOG-OK' : 'PHYSICS-WATCHDOG-FAIL bad=' + bad);

// =====================================================================
// v9.0.0: регрессии маршрутов и чеков (К5, К6, В10) — на настоящих точках маршрутов из стартовой базы
// =====================================================================
try {
  const init = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'app_data.json'), 'utf8'));
  state.locations = Array.isArray(init.locations) ? init.locations : [];
  state.customPairKm = init.customPairKm || {};
} catch (e) { /* точек нет — функции маршрутов работают и без них */ }

function chainProblems(days, minRes, cap) {
  let n = 0;
  for (let i = 0; i < days.length; i++) {
    const d = days[i], st = Number(d.start_tank), en = Number(d.end_tank);
    if (!(en >= minRes - eps && en <= cap + eps)) n++;
    if (!(st >= minRes - eps && st <= cap + eps)) n++;
    if (i > 0 && Math.abs(st - Number(days[i - 1].end_tank)) > eps) n++;
    if (d.excluded) continue;
    const legKm = (d.legs || []).reduce((a, l) => a + (parseInt(l.km, 10) || 0), 0);
    if (legKm !== Number(d.km)) n++;
  }
  return n;
}
const timesOf = d => d.legs.map(l => l.dep + '-' + l.arr).join(',');
const baseAddr = (state.locations.find(l => l.zone === 'BASE') || {}).addr || 'База';
function makeMonth(prof, withReceipts) {
  const days = [];
  for (let d = 1; d <= 30; d++) {
    const ref = withReceipts && (d === 10 || d === 20) ? 40 : 0;
    days.push({ date: '2026-10-' + String(d).padStart(2, '0'), date_ru: String(d).padStart(2, '0') + '.10.2026', excluded: false, is_fuel_trip: false, routeEdited: false,
      refueled: ref, legs: [{ from: baseAddr, to: 'Точка', km: ref ? 10 : 20, is_azs: !!ref }, { from: 'Точка', to: baseAddr, km: 15 }],
      start_tank: 0, end_tank: 0 });
  }
  return { title: 'Октябрь 2026', year: 2026, month: 10, startTank: 40, days };
}
const reg = (name, cond, info) => { if (!cond) { bad++; console.log('REGRESSION-' + name, info === undefined ? '' : JSON.stringify(info)); } };

// --- К5: маршрут, правленный вручную, переживает любой пересчёт месяца
{
  const prof = { id: 'p2', tankCap: 60, minReserve: 8, norm: 10, driverShort: 'Тест', baseAddress: baseAddr, depTimeDefault: '9-00', arrTimeDefault: '18-00' };
  const per = makeMonth(prof, true);
  prof.periods = { m_2026_10: per };
  state.profiles = [prof];
  sandbox.enforceStrictFuelPhysics(prof, per);
  sandbox.fitRefuelWindows(prof, per);
  const manual = per.days[5];
  manual.legs = [{ from: baseAddr, to: 'Точка А', km: 7, dep: '9-03', arr: '9-25' }, { from: 'Точка А', to: 'Точка Б', km: 9, dep: '10-41', arr: '11-02' }, { from: 'Точка Б', to: baseAddr, km: 8, dep: '17-12', arr: '17-40' }];
  manual.routeEdited = true; manual.timingsSettled = true;
  const kmBefore = manual.legs.map(l => l.km).join(','), timesBefore = timesOf(manual);
  sandbox.rebalanceSinglePeriodObject(prof, per);           // то, что делает «сменить остаток», «добавить чек», «вернуть день»
  reg('K5-ROUTE-KEPT', manual.legs.map(l => l.km).join(',') === kmBefore && manual.legs.length === 3, manual.legs.map(l => l.km));
  reg('K5-FLAG-KEPT', manual.routeEdited === true);
  sandbox.enforceStrictFuelPhysics(prof, per);
  sandbox.enforceStrictFuelPhysics(prof, per);
  reg('K6-MANUAL-TIMES-KEPT', timesOf(manual) === timesBefore, { before: timesBefore, after: timesOf(manual) });
  reg('K5-CHAIN-OK', chainProblems(per.days, 8, 60) === 0, chainProblems(per.days, 8, 60));
  const problems = sandbox.findPeriodIntegrityProblems(prof, per);
  reg('K5-INTEGRITY-OK', problems.length === 0, problems.slice(0, 3));
}

// --- К6: автоматический день «оживается» один раз и дальше не меняется; сломанное время чинится
{
  const prof = { id: 'p3', tankCap: 60, minReserve: 8, norm: 10, driverShort: 'Тест', baseAddress: baseAddr, depTimeDefault: '9-00', arrTimeDefault: '18-00' };
  const per = makeMonth(prof, false);
  per.days.forEach(d => { d.legs = [{ from: baseAddr, to: 'Точка', km: 20, dep: '9-00', arr: '9-30' }, { from: 'Точка', to: baseAddr, km: 15, dep: '17-30', arr: '18-00' }]; });   // «шаблонное» время
  state.profiles = [prof];
  sandbox.enforceStrictFuelPhysics(prof, per);
  const settled = per.days.every(d => d.timingsSettled === true);
  const first = per.days.map(timesOf);
  sandbox.enforceStrictFuelPhysics(prof, per);
  sandbox.enforceStrictFuelPhysics(prof, per);
  sandbox.fitRefuelWindows(prof, per);
  const same = per.days.every((d, i) => timesOf(d) === first[i]);
  reg('K6-SETTLED-ONCE', settled && same, { settled, same });
  const broken = per.days[3];
  broken.routeEdited = true;
  broken.legs = [{ from: baseAddr, to: 'Точка', km: 20, dep: '10-20', arr: '9-30' }, { from: 'Точка', to: baseAddr, km: 15, dep: '10-45', arr: '11-10' }];
  sandbox.enforceStrictFuelPhysics(prof, per);
  reg('K6-BROKEN-TIME-FIXED', sandbox.dayTimingsBroken(broken) === false && broken.routeEdited === true, timesOf(broken));
}

// --- В10: чек больше бака — урезан в расчёте, но введённое число сохранено и о нём сказано
{
  const prof = { id: 'p4', tankCap: 60, minReserve: 8, norm: 10, driverShort: 'Тест', baseAddress: baseAddr };
  const per = makeMonth(prof, false);
  const d = per.days[9];
  d.refueled = 80; d.legs = [{ from: baseAddr, to: 'АЗС', km: 10, is_azs: true }, { from: 'АЗС', to: baseAddr, km: 5 }];
  prof.periods = { m_2026_10: per };
  state.profiles = [prof];
  sandbox.enforceStrictFuelPhysics(prof, per);
  sandbox.rebalanceSinglePeriodObject(prof, per);
  reg('V10-ENTERED-KEPT', Number(d.refueled_entered) === 80 && Number(d.refueled) < 80, { refueled: d.refueled, entered: d.refueled_entered });
  reg('V10-WARNED', /влезает в бак/.test(String(d.fuel_warn || '')), d.fuel_warn);
  const problems = sandbox.findPeriodIntegrityProblems(prof, per);
  reg('V10-INTEGRITY-NOTED', problems.some(x => /уменьшен/.test(x)), problems.slice(0, 3));
  d.refueled = 30; delete d.refueled_entered;              // человек поправил чек
  sandbox.enforceStrictFuelPhysics(prof, per);
  reg('V10-CLEARED-AFTER-EDIT', d.refueled_entered === undefined && !/влезает в бак/.test(String(d.fuel_warn || '')), d.fuel_warn);
}

console.log(bad === 0 ? 'PHYSICS-WATCHDOG-V9-OK' : 'PHYSICS-WATCHDOG-V9-FAIL bad=' + bad);
process.exit(bad === 0 ? 0 : 1);
