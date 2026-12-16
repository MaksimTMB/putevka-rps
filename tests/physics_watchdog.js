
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
const state = { profiles: [], locations: [] };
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
// v9.1.1: когда топлива на месяц не хватает, день получает минимальный выезд (не длиннее 6 км) и может
// опустить остаток ниже резерва — но только такой день; обычный день остаток ниже резерва не опускает,
// и в минус бак не уходит никогда (решение владельца от 14.12.2026: «делить что есть»)
const MIN_TRIP_KM_MAX = 6;
const dippedOk = km => Number(km) <= MIN_TRIP_KM_MAX;
const inTankOk = v => v >= -eps && v <= cap + eps;
let bad = 0;
for (let i = 0; i < days.length; i++) {
  const d = days[i];
  const st = Number(d.start_tank), en = Number(d.end_tank);
  if (!(en >= minRes - eps && en <= cap + eps) && !(en < minRes - eps && inTankOk(en) && dippedOk(d.km))) { bad++; console.log('INVARIANT-END', i + 1, st, en); }
  if (!(st >= minRes - eps && st <= cap + eps) && !(st < minRes - eps && inTankOk(st) && i > 0 && dippedOk(days[i - 1].km))) { bad++; console.log('INVARIANT-START', i + 1, st, en); }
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
    // ниже резерва — только минимальный выезд (v9.1.1), см. MIN_TRIP_KM_MAX выше
    if (!(en >= minRes - eps && en <= cap + eps) && !(en >= -eps && en < minRes - eps && dippedOk(d.km))) n++;
    if (!(st >= minRes - eps && st <= cap + eps) && !(st >= -eps && st < minRes - eps && i > 0 && dippedOk(days[i - 1].km))) n++;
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

// =====================================================================
// v9.1.0: база адресов — часть программы; в базе пользователя только свои адреса и пометки «удалён» / «исключён».
// Те же функции страницы прогоняются второй раз — со стартовыми данными как в настоящей странице (с базой адресов)
// =====================================================================
try {
  const rawLine = script.split('\n').find(l => l.includes('const RAW_INIT = {')) || '';
  const raw = JSON.parse(rawLine.slice(rawLine.indexOf('const RAW_INIT = ') + 17).trim().replace(/;$/, ''));
  const ab = raw.address_base || {};
  reg('V91-BASE-PRESENT', Array.isArray(ab.streets) && Array.isArray(ab.items) && ab.items.length > 10000, { streets: (ab.streets || []).length, items: (ab.items || []).length });
  const sb = Object.assign(Object.create(null), sandbox);
  sb.RAW_INIT = { users: [], profiles: [], locations: raw.locations, headerTemplates: [], customPairKm: {}, savedDocuments: [], address_base: ab };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(blocks.join('\n'), sb, { filename: 'extracted-index-with-base.js' });

  // const/let из сценария не становятся свойствами «песочницы» — их читаем через сам сценарий
  const K = (expr) => vm.runInContext(expr, sb);
  const ST = K('state');
  const all = K('ADDR_BASE');
  const nOwn = raw.locations.length;
  // три прежних адреса реестра есть и в базе адресов: в списке остаётся один — свой (повторов быть не должно)
  const dups = all.filter(b => raw.locations.some(l => l.addr === b.addr)).length;
  console.log('PHYSICS-WATCHDOG-V91: адресов в базе программы ' + all.length + ', своих в стартовой базе ' + nOwn);
  reg('V91-BASE-BUILT', all.length === ab.items.length && all.every(x => x.base === true && x.active === true && typeof x.addr === 'string' && isFinite(x.lat) && isFinite(x.lon)), all.length);
  reg('V91-BASE-ZONES', all.every(x => x.zone === 'GREEN' || x.zone === 'BLUE') && all.some(x => x.zone === 'GREEN') && all.some(x => x.zone === 'BLUE'), '');
  reg('V91-BASE-UNIQUE', new Set(all.map(x => x.addr)).size === all.length, all.length - new Set(all.map(x => x.addr)).size);

  // стартовая база пользователя + адреса из базы программы: свои стоят первыми, повторов нет
  sb.applyAddressBase({});
  const L1 = ST.locations;
  reg('V91-OWN-FIRST', dups > 0 && L1.length === nOwn + all.length - dups && L1.slice(0, nOwn).every(l => !l.base) && L1.slice(nOwn).every(l => l.base), { total: L1.length, own: nOwn, base: all.length, dups });
  reg('V91-NO-DUPES', new Set(L1.map(l => l.addr)).size === L1.length, L1.length - new Set(L1.map(l => l.addr)).size);
  // «база организации» остаётся первым адресом списка — на него опирается расчёт для адресов не из реестра
  reg('V91-FIRST-KEPT', L1[0].id === raw.locations[0].id, L1[0].id);
  // генератору — только активные зелёная и синяя зоны, как и прежде
  const work = L1.filter(l => l.active && (l.zone === 'GREEN' || l.zone === 'BLUE'));
  reg('V91-WORK-SET', work.length > 10000 && work.length === all.length - dups + raw.locations.filter(l => l.active && (l.zone === 'GREEN' || l.zone === 'BLUE')).length, { work: work.length });

  // пользователь удалил 3 адреса и исключил 2: в его базу попадают только свои адреса и эти две пометки
  ST.locations.splice(nOwn + 5, 3);
  sb.getLocationByAddr(all[10].addr).active = false;
  sb.getLocationByAddr(all[11].addr).active = false;
  const ov = sb.baseOverrides();
  reg('V91-OVERRIDES', ov.hidden.length === 3 && ov.inactive.length === 2, { hidden: ov.hidden.length, inactive: ov.inactive.length });
  const saved = { locations: ST.locations.filter(l => l && !l.base), baseHidden: ov.hidden, baseInactive: ov.inactive, geoFixVersion: K('GEO_FIX_VERSION') };
  reg('V91-SAVE-SMALL', saved.locations.length === nOwn && JSON.stringify(saved).indexOf('"base":true') === -1, { saved: saved.locations.length, bytes: JSON.stringify(saved).length });

  // перезапуск: база пользователя + база программы дают прежний список — адреса, координаты и «Исключена» на месте
  ST.locations = JSON.parse(JSON.stringify(saved.locations));
  ST.geoFixVersion = sb.applyStockCoordinates(saved);
  sb.applyAddressBase(saved);
  const L2 = ST.locations;
  reg('V91-RELOAD-SAME', L2.length === L1.length && L2.every((l, i) => l.addr === L1[i].addr && l.active === L1[i].active && l.lat === L1[i].lat && l.lon === L1[i].lon), { before: L1.length, after: L2.length });
  reg('V91-FIX-SKIPPED-WHEN-DONE', ST.geoFixVersion === K('GEO_FIX_VERSION'), ST.geoFixVersion);
  reg('V91-EXCLUDED-OUT-OF-WORK', L2.filter(l => l.active && (l.zone === 'GREEN' || l.zone === 'BLUE')).length === work.length - 5, L2.length);

  // пересчёт координат прежних адресов: один раз, по номеру записи и адресу; километраж созданного маршрута не трогает
  const old = raw.locations.map(l => Object.assign({}, l, { lat: 10, lon: 10 }));
  ST.locations = old;
  const legKm = { from: old[3].addr, to: old[4].addr, km: 12 };
  const v1 = sb.applyStockCoordinates({}), v2 = sb.applyStockCoordinates({ geoFixVersion: v1 });
  const fixed = old.every(l => l.lat === raw.locations.find(s => s.id === l.id).lat && l.lon === raw.locations.find(s => s.id === l.id).lon);
  old[0].lat = 10;
  sb.applyStockCoordinates({ geoFixVersion: v2 });
  reg('V91-GEOFIX-ONCE', v1 === K('GEO_FIX_VERSION') && v2 === K('GEO_FIX_VERSION') && fixed && old[0].lat === 10 && legKm.km === 12, { v1, v2, fixed });

  // поиск: слова запроса начинают слова адреса, «5» не находит «15», середина слова не считается
  reg('V91-TOKENS', JSON.stringify(sb.addrTokens('  Ул.  Ленина, 15! ')) === '["ленина","15"]' && JSON.stringify(sb.addrTokens('г. Тамбов')) === '["тамбов"]' && JSON.stringify(sb.addrTokens('5')) === '["5"]', JSON.stringify(sb.addrTokens('  Ул.  Ленина, 15! ')));
  reg('V91-WORD-START', sb.addrTextMatches('г. тамбов, ул. ленина, 15', ['ленин', '15', 'тамб']) && !sb.addrTextMatches('г. тамбов, ул. ленина, 15', ['енина', '5', 'ленин 15', 'мск'])
    && sb.addrTextMatches('г. тамбов, ул. ленина, 15/1', ['15', '1']) && sb.addrTextMatches('г. тамбов, ул. 15-я линия, 3', ['15', 'лин']), '');
  ST.locations = L2;
  const needle = ', ул. Советская, 15';
  const probe = all.find(x => x.addr.endsWith(needle)) || all[Math.floor(all.length * 0.37)];
  const pw = probe.addr.toLowerCase().split(/[^a-zа-яё0-9]+/).filter(Boolean);
  const hits = sb.searchAddresses([pw[pw.length - 2].slice(0, 4), pw[pw.length - 1]], 50, true);
  reg('V91-SEARCH-FINDS', hits.some(l => l.addr === probe.addr) && hits.every(l => l.active !== false), { probe: probe.addr, hits: hits.length });
  // подсказки: не больше заданного числа, без повторов; точные совпадения — раньше совпадений по началу слова («15» раньше «158»)
  const sug = sb.searchAddresses(['советская', '15'], 12, true);
  const exactN = sug.filter(l => /советская, 15$/i.test(l.addr)).length;
  const wide = sb.searchAddresses(['франко'], 12, true);
  reg('V91-SEARCH-RANKED', sug.length >= 3 && exactN >= 2 && sug.slice(0, exactN).every(l => /советская, 15$/i.test(l.addr)) && sug.slice(exactN).every(l => !/советская, 15$/i.test(l.addr)) &&
    wide.length === 12 && wide.every(l => /франко/i.test(l.addr)) && new Set(wide.map(l => l.addr)).size === 12, { sug: sug.map(l => l.addr), wide: wide.length });
  const hiddenOne = saved.baseHidden[0];
  reg('V91-HIDDEN-STAYS-HIDDEN', typeof hiddenOne === 'string' && !sb.getLocationByAddr(hiddenOne) && sb.getLocationByAddr(saved.baseInactive[0]).active === false, hiddenOne);

  // генератор на большой базе: маршрут от базы до базы по адресам реестра, цепочка непрерывна, сумма подогнана к цели
  const baseAddr = raw.locations.find(l => l.zone === 'BASE').addr;
  const workLocs = L2.filter(l => l.active && (l.zone === 'GREEN' || l.zone === 'BLUE'));
  const addrSet = new Set(workLocs.map(l => l.addr));
  let chainsOk = true; const badChains = [];
  for (let k = 0; k < 20; k++) {
    const target = 20 + k * 3;
    const legs = sb.buildChainForTargetKm(baseAddr, target, workLocs);
    const sum = legs.reduce((s, l) => s + l.km, 0);
    let okC = legs.length >= 2 && legs.length <= 12 && legs[0].from === baseAddr && legs[legs.length - 1].to === baseAddr && Math.abs(sum - target) <= 2;
    for (let i = 0; okC && i < legs.length; i++) {
      const last = i + 1 === legs.length;
      if (legs[i].to !== (last ? baseAddr : legs[i + 1].from) || !(last ? legs[i].to === baseAddr : addrSet.has(legs[i].to)) || !(legs[i].km >= 2 && legs[i].km <= 48)) okC = false;
    }
    if (!okC) { chainsOk = false; badChains.push([target, sum, legs.map(l => l.km).join('+')]); }
  }
  reg('V91-CHAIN-FROM-BASE', chainsOk, badChains.slice(0, 3));
  // скорость поиска: генератор обращается к реестру тысячи раз за месяц — поиск по словарю, а не перебором
  const t0 = Date.now();
  for (let i = 0; i < 20000; i++) sb.calcPairKmAndDuration(all[i % all.length].addr, all[(i * 7 + 3) % all.length].addr);
  reg('V91-LOOKUP-FAST', Date.now() - t0 < 3000, Date.now() - t0);

  // =====================================================================
  // v9.1.1: правдоподобие строки маршрута и минимум дня (решение владельца от 14.12.2026)
  // =====================================================================
  const tolOf = nat => Math.max(1, Math.round(nat * 0.2));
  const legOk = l => l.from === l.to || Math.abs(Number(l.km) - sb.calcPairKm(l.from, l.to)) <= tolOf(sb.calcPairKm(l.from, l.to));
  // строка — в пределах ±20 % от расстояния между своими точками; сумма равна цели; точка не идёт подряд дважды
  let legsOk911 = true, sumsOk911 = true, chainOk911 = true; const bad911 = [];
  for (let k = 0; k < 34; k++) {
    const target = 4 + k * 4;
    const legs = sb.buildChainForTargetKm(baseAddr, target, workLocs);
    const sum = legs.reduce((s, l) => s + Number(l.km), 0);
    if (sum !== target) sumsOk911 = false;
    if (!legs.every(legOk)) legsOk911 = false;
    if (legs.length < 2 || legs[0].from !== baseAddr || legs[legs.length - 1].to !== baseAddr || legs.some((l, i) => l.from === l.to || (i > 0 && l.from !== legs[i - 1].to))) chainOk911 = false;
    if (sum !== target || !legs.every(legOk)) bad911.push([target, sum, legs.map(l => l.km + '/' + sb.calcPairKm(l.from, l.to)).join(' ')]);
  }
  reg('V911-LEG-WITHIN-TOLERANCE', legsOk911, bad911.slice(0, 3));
  reg('V911-BUILDER-HITS-TARGET', sumsOk911, bad911.slice(0, 3));
  reg('V911-CHAIN-NO-REPEATS', chainOk911, bad911.slice(0, 3));
  // ровно столько строк, сколько попросил пользователь; «не меньше» — строк добавляется, пока не хватит километража
  const strictCases = [[2, 20], [2, 40], [3, 20], [3, 40], [3, 60], [5, 60], [5, 100], [7, 100], [7, 126]];
  const strictBad = strictCases.filter(([c, T]) => { const l = sb.buildChainForTargetKm(baseAddr, T, workLocs, null, c, null, true); return l.length !== c || l.reduce((s, x) => s + Number(x.km), 0) !== T || !l.every(legOk); })
    .map(([c, T]) => c + ' строк, ' + T + ' км: ' + sb.buildChainForTargetKm(baseAddr, T, workLocs, null, c, null, true).map(l => l.km).join('+'));
  reg('V911-STRICT-COUNT', strictBad.length === 0, strictBad);
  reg('V911-MIN-COUNT', [2, 3].every(c => sb.buildChainForTargetKm(baseAddr, 120, workLocs, null, c, null, false).length >= c), '');
  // минимум дня: топлива на все дни хватает — день не короче 15 км; не хватает — делим что есть, но не короче 4 км
  const a100 = sb.splitWindowKmVaried(5, 100), a50 = sb.splitWindowKmVaried(5, 50), a30 = sb.splitWindowKmVaried(22, 30);
  reg('V911-MIN-DAY-15', a100.length === 5 && a100.every(x => x >= 15) && a100.reduce((s, x) => s + x, 0) === 100, a100);
  reg('V911-SPLIT-WHAT-IS', a50.length === 5 && a50.every(x => x >= 4) && a50.reduce((s, x) => s + x, 0) === 50, a50);
  // меньше 4 км в день не делится вовсе: каждому дню — минимальный выезд
  reg('V911-SPLIT-FLOOR-4', a30.length === 22 && a30.every(x => x === 4), a30);
  const mkProf = (id, cap, start) => Object.assign(sb.createNewEmptyProfileObj(), { id, driverShort: 'Тест', tankCap: cap, minReserve: 8, normSummer: 15, normWinter: 15,
    baseAddress: baseAddr, depTimeDefault: '9-00', arrTimeDefault: '18-00', _start: start });
  // топлива мало (на 22 дня — по 4 км): каждый день — короткий выезд к ближним точкам, строки в допуске, бак не в минусе
  {
    const prof = mkProf('p911s', 40, 8 + 22 * 4 * 0.15);
    const key = sb.createCleanPeriodObject(prof, 2026, 9, prof._start);
    const per = prof.periods[key];
    const ds = per.days.filter(d => !d.excluded);
    const shortLegs = ds.filter(d => !(d.legs || []).every(legOk)).slice(0, 3).map(d => d.date + ' ' + d.legs.map(l => l.km + '/' + sb.calcPairKm(l.from, l.to)).join(' '));
    reg('V911-SCARCITY-LEGS-PLAUSIBLE', ds.length === 22 && shortLegs.length === 0, shortLegs);
    reg('V911-SCARCITY-TANK-OK', ds.every(d => Number(d.km) >= 4 && Number(d.km) <= MIN_TRIP_KM_MAX && Number(d.end_tank) >= -0.011 && Number(d.end_tank) <= 40 &&
      Math.abs(Number(d.km) * Number(d.eff_norm) / 100 - Number(d.burned)) < 0.011 && d.legs.reduce((s, l) => s + Number(l.km), 0) === Number(d.km)),
      ds.map(d => d.km + '/' + Number(d.end_tank).toFixed(2)).join(' '));
    // повторный пересчёт того же месяца ничего не дёргает
    const snap = () => JSON.stringify(per.days.map(d => d.legs.map(l => [l.from, l.to, l.km])));
    const before = snap();
    sb.enforceStrictFuelPhysics(prof, per); sb.fitRefuelWindows(prof, per);
    sb.enforceStrictFuelPhysics(prof, per); sb.fitRefuelWindows(prof, per);
    reg('V911-RECALC-STABLE', before === snap(), '');
  }
  // топлива хватает: день не короче 15 км, строки в допуске
  {
    const prof = mkProf('p911n', 72, 65);
    const key = sb.createCleanPeriodObject(prof, 2026, 10, prof._start);
    const ds = prof.periods[key].days.filter(d => !d.excluded);
    reg('V911-NORMAL-MIN-15', ds.length === 22 && ds.every(d => Number(d.km) >= 15 && (d.legs || []).every(legOk) && Number(d.end_tank) >= 8 - 0.011),
      ds.map(d => d.km + '/' + Number(d.end_tank).toFixed(1)).join(' '));
  }
  // v9.2.2: правка дня не ужимает соседние дни короче 15 км, пока топлива хватает. «+» в счётчике маршрутов и
  // «Случайный маршрут» удлиняют день, а пересчёт месяца гасил это по соседним дням того же промежутка между
  // заправками — до минимального выезда 4 км (снимок владельца от 16.12.2026: день 02.09 — 8 км, четыре строки по 2 км)
  {
    // бак 72, старт 45 л: перед заправкой 30 л в четвёртый день в баке около 29 л — чек помещается с запасом,
    // поэтому после правки пересчёт укорачивает соседние дни (а не удлиняет их перед заправкой)
    const azsAddr = (ST.locations.find(l => l.zone === 'AZS' && l.active) || {}).addr || baseAddr;
    const prof = mkProf('p922w', 72, 45);
    const per = { title: 'Октябрь 2026', year: 2026, month: 10, startTank: 45, days: [] };
    for (let d = 1; d <= 12; d++) {
      const ref = d === 4 ? 30 : 0;
      per.days.push({ date: '2026-10-' + String(d).padStart(2, '0'), date_ru: String(d).padStart(2, '0') + '.10.2026', excluded: false, is_fuel_trip: false, routeEdited: false,
        refueled: ref, azs_addr: ref ? azsAddr : null, azs_time: ref ? '12-30' : null,
        legs: sb.buildChainForTargetKm(baseAddr, 30, workLocs, ref ? azsAddr : null, null, ref ? '12-30' : null),
        start_tank: 0, end_tank: 0 });
    }
    prof.periods = { m_2026_10: per };
    sb.enforceStrictFuelPhysics(prof, per);
    const all = per.days;
    const has = name => typeof sb[name] === 'function';   // на странице без правки функции нет: проверка честно падает, а не роняет остальные
    // запас соседних дней: сколько километров они отдадут, оставшись по 15. Первый день: промежуток до заправки в четвёртый —
    // два дня по 15; четвёртый (с заправкой) и пятый: промежуток до конца месяца — девять дней, минус сам день
    const roomOf = i => has('dayWindowKmRoom') ? sb.dayWindowKmRoom(per, i) : -1;
    reg('V922-ROOM', roomOf(0) === 30 && roomOf(3) === 120 && roomOf(5) === 120, [roomOf(0), roomOf(3), roomOf(5)]);
    // день заправки: новый маршрут держит путь до АЗС прежним, сумма равна цели, строк столько же, строка АЗС одна, строки в допуске
    {
      const day4 = all[3];
      const wasPre = sb.preRefuelKm(day4);
      const legs = has('buildDayRouteKeepAzs') ? sb.buildDayRouteKeepAzs(prof, day4, 60, workLocs, azsAddr, 5, '12-30') : [];
      const a = legs.findIndex(l => l && l.is_azs);
      reg('V922-KEEP-AZS', legs.length === 5 && legs.reduce((s, l) => s + Number(l.km), 0) === 60 && a >= 0 && legs.filter(l => l.is_azs).length === 1 &&
        Math.abs(legs.slice(0, a + 1).reduce((s, l) => s + Number(l.km), 0) - wasPre) <= 1 && legs.slice(0, a + 1).every(legOk), { wasPre, legs: legs.map(l => l.km), azsAt: a });
    }
    // снимок и возврат: заметь ставший коротким день; после возврата месяцы равны снимку, объекты дней те же
    {
      const snap = has('snapshotProfilePeriods') ? sb.snapshotProfilePeriods(prof) : '';
      const refDay = all[6];
      const kmBefore = Number(refDay.km);
      refDay.km = 5;
      reg('V922-RULE-DETECTS', snap !== '' && has('dayRuleBroken') && sb.dayRuleBroken(snap, prof) === refDay.date_ru && sb.dayRuleBroken(snap, prof, refDay) === '',
        has('dayRuleBroken') ? sb.dayRuleBroken(snap, prof) : 'на странице нет проверки правила');
      if (snap) sb.restoreProfilePeriods(prof, snap);
      reg('V922-RESTORE', snap !== '' && sb.snapshotProfilePeriods(prof) === snap && all[6] === refDay && Number(refDay.km) === kmBefore, '');
    }
    // стартовый остаток месяца поправили, а уровни дней остались от прежнего остатка: по настоящему остатку топлива на
    // 15 км каждому дню не хватило бы и до правки — в обоих промежутках такого месяца короткий день не поломка
    {
      const profS = mkProf('p922s', 72, 30);
      const perS = { title: 'Ноябрь 2026', year: 2026, month: 11, startTank: 30, days: [] };
      for (let d = 1; d <= 6; d++) {
        const ref = d === 4 ? 5 : 0;
        perS.days.push({ date: '2026-11-' + String(d).padStart(2, '0'), date_ru: String(d).padStart(2, '0') + '.11.2026', excluded: false, is_fuel_trip: false, routeEdited: false,
          refueled: ref, azs_addr: ref ? azsAddr : null, azs_time: ref ? '12-30' : null,
          legs: sb.buildChainForTargetKm(baseAddr, 30, workLocs, ref ? azsAddr : null, null, ref ? '12-30' : null),
          start_tank: 0, end_tank: 0 });
      }
      profS.periods = { m_2026_11: perS };
      sb.enforceStrictFuelPhysics(profS, perS);
      const daysS = perS.days, snapS = has('snapshotProfilePeriods') ? sb.snapshotProfilePeriods(profS) : '';
      const ruleS = () => has('dayRuleBroken') ? sb.dayRuleBroken(snapS, profS) : 'на странице нет проверки правила';
      daysS[5].km = 5;
      const roomyS = ruleS();
      perS.startTank = 14;
      const tightS = ruleS();
      daysS[5].km = 30; daysS[0].km = 5;
      const tightS1 = ruleS();
      if (snapS) sb.restoreProfilePeriods(profS, snapS);
      reg('V922-STALE-START-TIGHT', snapS !== '' && roomyS === daysS[5].date_ru && tightS === '' && tightS1 === '' && perS.startTank === 30 && sb.snapshotProfilePeriods(profS) === snapS,
        { roomyS, tightS, tightS1 });
    }
    // правка с откатом — так работают счётчик маршрутов, «Случайный маршрут», «Точка маршрута» и ручные правки строк
    // (routeEditBegin / routeEditEnd). Месяц с нехваткой топлива («делить что есть»): восемь дней, бак 72, старт 23 л —
    // топлива на 100 км, когда на восемь дней по 15 км нужно 120; дни идут по 12–16 км, и это не поломка.
    // Ручная правка второго дня (12 → 26 км) применяется, хотя пересчёт и перераспределяет короткие дни.
    // Кнопка на последнем дне (12 → 40 км), когда соседей трогать нельзя, — откат: топлива нет, день остался бы коротким
    {
      const prof2 = mkProf('p922d', 72, 23);
      const per2 = { title: 'Октябрь 2026', year: 2026, month: 10, startTank: 23, days: [] };
      for (let d = 1; d <= 8; d++) {
        per2.days.push({ date: '2026-10-' + String(d).padStart(2, '0'), date_ru: String(d).padStart(2, '0') + '.10.2026', excluded: false, is_fuel_trip: false, routeEdited: false,
          refueled: 0, azs_addr: null, azs_time: null,
          legs: sb.buildChainForTargetKm(baseAddr, d === 1 ? 16 : 12, workLocs, null, null, null),
          start_tank: 0, end_tank: 0 });
      }
      prof2.periods = { m_2026_10: per2 };
      sb.enforceStrictFuelPhysics(prof2, per2);
      const days2 = per2.days, second = days2[1];
      const km1 = Number(second.km);
      const edit = has('routeEditEnd') ? sb.routeEditBegin(prof2) : null;
      second.legs = sb.buildChainForTargetKm(baseAddr, km1 + 14, workLocs, null, 5, null, true);
      delete second.routeEdited;
      const why1 = edit ? sb.routeEditEnd(edit, prof2, per2, 1, false) : 'на странице нет правки с откатом';
      reg('V922-TIGHT-MANUAL-KEPT', km1 === 12 && why1 === '', { why1, kms: days2.map(x => Number(x.km)) });
      const lastD = days2[days2.length - 1], kmL = Number(lastD.km);
      days2.slice(0, -1).forEach(x => { x.routeEdited = true; });
      const snapF = has('snapshotProfilePeriods') ? sb.snapshotProfilePeriods(prof2) : '';
      const edit3 = has('routeEditBegin') ? sb.routeEditBegin(prof2) : null;
      lastD.legs = sb.buildChainForTargetKm(baseAddr, 40, workLocs, null, 6, null, true);
      delete lastD.routeEdited;
      const why3 = edit3 ? sb.routeEditEnd(edit3, prof2, per2, days2.length - 1, true) : 'на странице нет правки с откатом';
      reg('V922-EDIT-CUT-REVERTED', kmL < 15 && snapF !== '' && why3 !== '' && sb.snapshotProfilePeriods(prof2) === snapF && days2[days2.length - 1] === lastD && Number(lastD.km) === kmL,
        { why3, kmL, kmNow: Number(lastD.km) });
      // ручной километраж строки (без strict, с ownCut): свой день, обрезанный пересчётом короче 15 км, не применяется;
      // смена адреса или времени (те же аргументы без ownCut) из-за своего дня не отклоняется
      const edit4 = has('routeEditBegin') ? sb.routeEditBegin(prof2) : null;
      lastD.legs = sb.buildChainForTargetKm(baseAddr, 40, workLocs, null, 6, null, true);
      delete lastD.routeEdited;
      const why4 = edit4 ? sb.routeEditEnd(edit4, prof2, per2, days2.length - 1, false, true) : 'на странице нет правки с откатом';
      const kept4 = snapF !== '' && why4 !== '' && sb.snapshotProfilePeriods(prof2) === snapF && Number(lastD.km) === kmL;
      const edit5 = has('routeEditBegin') ? sb.routeEditBegin(prof2) : null;
      lastD.legs = sb.buildChainForTargetKm(baseAddr, 40, workLocs, null, 6, null, true);
      delete lastD.routeEdited;
      const why5 = edit5 ? sb.routeEditEnd(edit5, prof2, per2, days2.length - 1, false) : 'на странице нет правки с откатом';
      reg('V922-MANUAL-CUT-REVERTED', kmL < 15 && kept4 && why5 === '' && Number(lastD.km) < 15, { why4, why5, kmL, kmAddr: Number(lastD.km) });
      if (snapF) sb.restoreProfilePeriods(prof2, snapF);
      days2.slice(0, -1).forEach(x => { x.routeEdited = false; });
    }
    // пользователь удлинил первый день на 60 км (как несколько нажатий «+» в счётчике) — месяц пересчитывается как в программе
    const first = all[0];
    first.legs = sb.buildChainForTargetKm(baseAddr, 90, workLocs, null, 5, null, true);
    delete first.routeEdited;
    sb.rebalanceMonthAroundEditedDay(prof, per, 0);
    reg('V922-EDITED-DAY-KEPT', Number(first.km) >= 90 && first.legs.length === 5, { km: first.km, legs: first.legs.length });
    reg('V922-NEIGHBOURS-KEEP-15', all.slice(1).every(d => Number(d.km) >= 15), all.map(d => d.km).join(' '));
    reg('V922-CHAIN-OK', chainProblems(all, 8, 72) === 0, chainProblems(all, 8, 72));
    reg('V922-INTEGRITY-OK', sb.findPeriodIntegrityProblems(prof, per).length === 0, sb.findPeriodIntegrityProblems(prof, per).slice(0, 3));
    // ручная правка второго дня просторного месяца (→ на 15 км длиннее) — применяется, остальные дни остались не короче 15 км
    {
      const sec = all[1];
      const secKm = Number(sec.km), pb = sb.findPeriodIntegrityProblems(prof, per).length;
      const editK = has('routeEditEnd') ? sb.routeEditBegin(prof) : null;
      sec.legs = sb.buildChainForTargetKm(baseAddr, secKm + 15, workLocs, null, 5, null, true);
      delete sec.routeEdited;
      const whyK = editK ? sb.routeEditEnd(editK, prof, per, 1, false) : 'на странице нет правки с откатом';
      reg('V922-EDIT-KEPT', secKm >= 15 && whyK === '' && Number(sec.km) >= secKm + 13 && all.filter(x => x !== sec).every(x => Number(x.km) >= 15) &&
        sb.findPeriodIntegrityProblems(prof, per).length <= pb, { whyK, kms: all.map(d => d.km) });
    }
    // день с ручной правкой маршрута запаса не отдаёт
    all[1].routeEdited = true;
    reg('V922-ROOM-SKIPS-MANUAL', roomOf(0) === Math.max(0, Number(all[2].km) - 15), roomOf(0));
    all[1].routeEdited = false;
    // просторный месяц, но удлиняем пятый день до 230 км: соседям за заправкой не хватит, дни уйдут короче 15 км, хотя
    // топливо в этом промежутке не в дефиците, — правка откатывается: месяцы равны снимку, объект дня тот же
    {
      const fifth = all[4];
      const snapR = has('snapshotProfilePeriods') ? sb.snapshotProfilePeriods(prof) : '';
      const editR = has('routeEditBegin') ? sb.routeEditBegin(prof) : null;
      fifth.legs = sb.buildChainForTargetKm(baseAddr, 230, workLocs, null, 8, null, true);
      delete fifth.routeEdited;
      const whyR = editR ? sb.routeEditEnd(editR, prof, per, 4, true) : 'на странице нет правки с откатом';
      reg('V922-EDIT-REVERTED', snapR !== '' && whyR !== '' && sb.snapshotProfilePeriods(prof) === snapR && all[4] === fifth, whyR);
    }
    // нажатие «Случайный маршрут» целиком, как в программе: за применённой попыткой других попыток не бывает, за отказом —
    // не больше трёх, после каждого нажатия коротких дней нет. Однажды условие цикла перевернулось: за применённой
    // попыткой шли ещё две, и нажатие откатывалось из-за последней — кнопки отказывали без причины
    {
      const prof3 = mkProf('p922p', 72, 45);
      const per3 = { title: 'Октябрь 2026', year: 2026, month: 10, startTank: 45, days: [] };
      for (let d = 1; d <= 12; d++) {
        const ref = d === 4 ? 30 : 0;
        per3.days.push({ date: '2026-10-' + String(d).padStart(2, '0'), date_ru: String(d).padStart(2, '0') + '.10.2026', excluded: false, is_fuel_trip: false, routeEdited: false,
          refueled: ref, azs_addr: ref ? azsAddr : null, azs_time: ref ? '12-30' : null,
          legs: sb.buildChainForTargetKm(baseAddr, 30, workLocs, ref ? azsAddr : null, null, ref ? '12-30' : null),
          start_tank: 0, end_tank: 0 });
      }
      prof3.periods = { m_2026_10: per3 };
      sb.enforceStrictFuelPhysics(prof3, per3);
      const saved = { profiles: ST.profiles, activeProfileId: ST.activeProfileId, currentMonthKey: ST.currentMonthKey, selectedDayIndex: ST.selectedDayIndex,
        render: sb.renderAllGeneratorViews, autosave: sb.routeChangedAutosave, toast: sb.showToast };
      let bad = 0, applied = 0, refused = 0, calls = [];
      if (has('routeEditEnd') && has('setDayRouteLegsCountAndRebalance')) {
        ST.profiles = [prof3]; ST.activeProfileId = prof3.id; ST.currentMonthKey = 'm_2026_10';
        // экран и сохранение в песочнице не нужны
        sb.renderAllGeneratorViews = () => {}; sb.routeChangedAutosave = () => {}; sb.showToast = () => {};
        sb.document = { getElementById: () => null };
        const origEnd = sb.routeEditEnd;
        sb.routeEditEnd = function () { const r = origEnd.apply(this, arguments); calls.push(r); return r; };
        for (let k = 0; k < 24 && bad === 0; k++) {
          calls = [];
          ST.selectedDayIndex = k % 2 ? 5 : 1;
          try { sb.setDayRouteLegsCountAndRebalance(2 + (k % 6), true); } catch (e) { bad++; break; }
          const last = calls[calls.length - 1];
          // применённая попытка — первая и последняя; отказ — до трёх попыток, и все с отказом
          if (!calls.length || calls.length > 3 || calls.slice(0, -1).some(r => r === '')) bad++;
          if (last === '') applied++; else refused++;
          if (per3.days.some(x => !x.excluded && !x.is_fuel_trip && Number(x.km) < 15)) bad++;
        }
        sb.routeEditEnd = origEnd;
      } else bad++;
      ST.profiles = saved.profiles; ST.activeProfileId = saved.activeProfileId; ST.currentMonthKey = saved.currentMonthKey; ST.selectedDayIndex = saved.selectedDayIndex;
      sb.renderAllGeneratorViews = saved.render; sb.routeChangedAutosave = saved.autosave; sb.showToast = saved.toast;
      reg('V922-PRESS-LOOP', bad === 0 && applied >= 12, { bad, applied, refused });
    }
  }
} catch (e) {
  bad++;
  console.log('REGRESSION-V91-HARNESS', e && e.message);
}

console.log(bad === 0 ? 'PHYSICS-WATCHDOG-V9-OK' : 'PHYSICS-WATCHDOG-V9-FAIL bad=' + bad);
process.exit(bad === 0 ? 0 : 1);
