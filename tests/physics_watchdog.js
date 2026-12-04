
// Сторож физики топлива (v8.6.0): НЕ меняет расчёт, только сверяет настроенные правила.
// Извлекает объявления функций и однострочные const/let/var из static/index.html и гоняет их в node.
const fs = require('fs'), vm = require('vm'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'static', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');

// экстрактор: объявления функций целиком, скобки считаем ВНЕ строк и комментариев
const blocks = [];
{
  let i = 0, n = script.length;
  let mode = 0; // 0 code, 1 ', 2 ", 3 `, 4 //, 5 /*
  const isId = c => /[A-Za-z0-9_$]/.test(c);
  while (i < n) {
    const c = script[i], d = script[i + 1];
    if (mode === 0) {
      if (c === '/' && d === '/') { mode = 4; i += 2; continue; }
      if (c === '/' && d === '*') { mode = 5; i += 2; continue; }
      if (c === "'") { mode = 1; i++; continue; }
      if (c === '"') { mode = 2; i++; continue; }
      if (c === '`') { mode = 3; i++; continue; }
      const m = /^(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(script.slice(i, i + 90));
      if (m && !m[1] && script.slice(i - 6, i) === 'async ') { i++; continue; }
      if (m && (i === 0 || /[\s;{}]/.test(script[i - 1]))) {
        let j = i, depth = 0, started = false, mm = 0;
        while (j < n) {
          const ch = script[j], dd = script[j + 1];
          if (mm === 0) {
            if (ch === '/' && dd === '/') { mm = 4; j += 2; continue; }
            if (ch === '/' && dd === '*') { mm = 5; j += 2; continue; }
            if (ch === "'") { mm = 1; j++; continue; }
            if (ch === '"') { mm = 2; j++; continue; }
            if (ch === '`') { mm = 3; j++; continue; }
            if (ch === '{') { depth++; started = true; }
            else if (ch === '}') { depth--; if (started && depth === 0) { j++; break; } }
          } else if (mm === 1) { if (ch === '\\') j++; else if (ch === "'") mm = 0; }
          else if (mm === 2) { if (ch === '\\') j++; else if (ch === '"') mm = 0; }
          else if (mm === 3) { if (ch === '\\') j++; else if (ch === '`') mm = 0; }
          else if (mm === 4) { if (ch === '\n') mm = 0; }
          else if (mm === 5) { if (ch === '*' && dd === '/') { mm = 0; j++; } }
          j++;
        }
        blocks.push(script.slice(i, j)); i = j; continue;
      }
      i++; continue;
    }
    if (mode === 1) { if (c === '\\') i++; else if (c === "'") mode = 0; }
    else if (mode === 2) { if (c === '\\') i++; else if (c === '"') mode = 0; }
    else if (mode === 3) { if (c === '\\') i++; else if (c === '`') mode = 0; }
    else if (mode === 4) { if (c === '\n') mode = 0; }
    else if (mode === 5) { if (c === '*' && d === '/') { mode = 0; i++; } }
    i++;
  }
  // однострочные const/let/var (данные)
  const seenC = new Set();
  for (const ln of script.split('\n')) {
    const m = /^(\s*)(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=.*;\s*$/.exec(ln);
    if (m && m[1].length <= 4 && !seenC.has(m[3])) { seenC.add(m[3]); blocks.push(ln); }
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
