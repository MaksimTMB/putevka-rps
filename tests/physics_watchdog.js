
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
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, createElement: () => ({ style: {}, classList: { add: noop, remove: noop } }) },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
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
process.exit(bad === 0 ? 0 : 1);
