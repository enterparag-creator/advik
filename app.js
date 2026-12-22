/* Advik — Self-Extending Local-LLM Personal AI Agent
 * Zero external dependencies. All state stored locally in localStorage.
 * Safe declarative capability runtime (no eval / new Function).
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'advik_state_v1';
  const VALID_KINDS = ['tracker', 'checklist', 'calculator', 'notes', 'timer'];
  const VALID_FIELD_TYPES = ['text', 'number', 'select', 'date', 'boolean', 'textarea'];

  /* ---------------- Safe Math Expression Evaluator ---------------- */
  function safeEvalFormula(expr, vars) {
    if (typeof expr !== 'string' || !expr.trim()) return NaN;
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
      const ch = expr[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        let num = '';
        while (i < expr.length && /[0-9.]/.test(expr[i])) num += expr[i++];
        const val = parseFloat(num);
        if (!Number.isFinite(val)) return NaN;
        tokens.push({ t: 'num', v: val });
        continue;
      }
      if (/[a-zA-Z_]/.test(ch)) {
        let id = '';
        while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) id += expr[i++];
        tokens.push({ t: 'id', v: id });
        continue;
      }
      if ('+-*/^(),'.includes(ch)) {
        tokens.push({ t: 'op', v: ch });
        i++;
        continue;
      }
      return NaN;
    }

    const FUNCS = {
      min: (...a) => Math.min(...a),
      max: (...a) => Math.max(...a),
      abs: (x) => Math.abs(x),
      round: (x, d = 0) => {
        const f = Math.pow(10, d);
        return Math.round(x * f) / f;
      },
      sqrt: (x) => Math.sqrt(x),
      pow: (a, b) => Math.pow(a, b),
      floor: (x) => Math.floor(x),
      ceil: (x) => Math.ceil(x)
    };

    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
        const op = consume().v;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/')) {
        const op = consume().v;
        const right = parsePower();
        left = op === '*' ? left * right : (right === 0 ? NaN : left / right);
      }
      return left;
    }

    function parsePower() {
      let base = parseUnary();
      if (peek() && peek().t === 'op' && peek().v === '^') {
        consume();
        const exp = parsePower();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().t === 'op' && peek().v === '-') {
        consume();
        return -parseUnary();
      }
      if (peek() && peek().t === 'op' && peek().v === '+') {
        consume();
        return parseUnary();
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) return NaN;
      if (tok.t === 'num') { consume(); return tok.v; }
      if (tok.t === 'op' && tok.v === '(') {
        consume();
        const v = parseExpr();
        if (!peek() || peek().v !== ')') return NaN;
        consume();
        return v;
      }
      if (tok.t === 'id') {
        consume();
        if (peek() && peek().t === 'op' && peek().v === '(') {
          consume();
          const args = [];
          if (!(peek() && peek().t === 'op' && peek().v === ')')) {
            args.push(parseExpr());
            while (peek() && peek().t === 'op' && peek().v === ',') {
              consume();
              args.push(parseExpr());
            }
          }
          if (!peek() || peek().v !== ')') return NaN;
          consume();
          const fn = FUNCS[tok.v.toLowerCase()];
          return fn ? fn(...args) : NaN;
        }
        if (vars && Object.prototype.hasOwnProperty.call(vars, tok.v)) {
          const n = Number(vars[tok.v]);
          return Number.isFinite(n) ? n : 0;
        }
        if (tok.v.toLowerCase() === 'pi') return Math.PI;
        return 0;
      }
      return NaN;
    }

    const result = parseExpr();
    return pos === tokens.length && Number.isFinite(result) ? result : NaN;
  }

  /* ---------------- Utilities ---------------- */
  const uid = (p = 'id') => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const slugify = (s) => String(s || 'cap').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || uid('cap');
  const todayISO = () => new Date().toISOString().slice(0, 10);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(n, unit = '') {
    if (!Number.isFinite(Number(n))) return '—';
    const num = Number(n);
    const formatted = Math.abs(num) >= 1000
      ? num.toLocaleString('en-IN', { maximumFractionDigits: 2 })
      : num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    if (!unit) return formatted;
    if (['₹', '$', '€', '£'].includes(unit.trim())) return `${unit.trim()}${formatted}`;
    return `${formatted} ${unit.trim()}`;
  }

  function formatRelativeDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  }

  function formatMarkdownLight(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    return html;
  }

  /* ---------------- Default Seed State ---------------- */
  function createDefaultCapabilities(currency = '₹') {
    return [
      {
        id: 'cap_expenses',
        name: 'Daily Expenses',
        icon: '💸',
        description: 'Log everyday spending and watch category totals update automatically.',
        kind: 'tracker',
        version: 1,
        createdAt: new Date().toISOString(),
        keywords: ['expense', 'spend', 'spent', 'paid', 'cost', 'buy', 'bought', 'lunch', 'dinner', 'coffee', 'uber', 'bill', 'money', 'rupee', 'inr'],
        primaryField: 'item',
        metricField: 'amount',
        metricUnit: currency,
        metricAgg: 'sum',
        fields: [
          { key: 'item', label: 'What for', type: 'text', required: true },
          { key: 'amount', label: 'Amount', type: 'number', unit: currency, required: true },
          { key: 'category', label: 'Category', type: 'select', options: ['Food', 'Transport', 'Bills', 'Shopping', 'Health', 'Other'], default: 'Food' },
          { key: 'date', label: 'Date', type: 'date', default: 'today' }
        ],
        systemNote: 'Extract numeric amount, concise item label, and closest category.',
        entries: [
          { id: uid('e'), item: 'Filter coffee & breakfast', amount: 180, category: 'Food', date: todayISO(), createdAt: new Date(Date.now() - 86400000 * 2).toISOString() },
          { id: uid('e'), item: 'Metro recharge', amount: 300, category: 'Transport', date: todayISO(), createdAt: new Date(Date.now() - 86400000).toISOString() }
        ]
      },
      {
        id: 'cap_quick_notes',
        name: 'Quick Capture',
        icon: '📝',
        description: 'Capture ideas, reminders, links, and random thoughts in seconds.',
        kind: 'notes',
        version: 1,
        createdAt: new Date().toISOString(),
        keywords: ['note', 'notes', 'remember', 'idea', 'capture', 'save', 'thought', 'memo'],
        primaryField: 'text',
        fields: [
          { key: 'text', label: 'Note', type: 'textarea', required: true },
          { key: 'tag', label: 'Tag', type: 'select', options: ['Idea', 'Task', 'Personal', 'Work', 'Link'], default: 'Idea' }
        ],
        systemNote: 'Preserve the user note concisely and pick the best tag.',
        entries: [
          { id: uid('e'), text: 'Ask Advik to build any mini-app I need — like a gym log, EMI calculator, or grocery list.', tag: 'Idea', createdAt: new Date().toISOString() }
        ]
      }
    ];
  }

  const isAndroidApk = () => typeof window !== 'undefined' && window.AdvikNative && typeof window.AdvikNative.httpRequest === 'function';

  function createDefaultState() {
    return {
      settings: {
        mode: 'auto', // 'auto' | 'local' | 'offline'
        endpoint: isAndroidApk() ? 'http://192.168.1.100:11434/v1' : '/llm/v1',
        model: '',
        apiKey: '',
        userName: '',
        currency: '₹',
        memory: '',
        theme: 'system'
      },
      capabilities: createDefaultCapabilities('₹'),
      messages: [],
      llmStatus: { state: 'offline', label: 'Offline Builder', detectedModels: [] }
    };
  }

  /* ---------------- Capability Schema Validator / Normalizer ---------------- */
  function normalizeCapability(raw, fallbackCurrency = '₹') {
    if (!raw || typeof raw !== 'object') throw new Error('Capability must be an object');
    const name = String(raw.name || '').trim();
    if (!name) throw new Error('Capability needs a name');
    const kind = VALID_KINDS.includes(raw.kind) ? raw.kind : 'tracker';

    const fields = Array.isArray(raw.fields)
      ? raw.fields
          .filter((f) => f && typeof f === 'object' && (f.key || f.label))
          .map((f) => {
            const label = String(f.label || f.key).trim();
            const key = slugify(f.key || label);
            const type = VALID_FIELD_TYPES.includes(f.type) ? f.type : 'text';
            const out = { key, label, type };
            if (Array.isArray(f.options) && f.options.length) out.options = f.options.map(String);
            if (f.unit) out.unit = String(f.unit);
            if (f.required) out.required = true;
            if (f.default !== undefined && f.default !== '') out.default = f.default;
            return out;
          })
      : [];

    if (!fields.length) {
      if (kind === 'checklist') {
        fields.push({ key: 'text', label: 'Item', type: 'text', required: true });
      } else if (kind === 'notes') {
        fields.push({ key: 'text', label: 'Note', type: 'textarea', required: true });
      } else if (kind === 'calculator') {
        fields.push({ key: 'a', label: 'Value A', type: 'number', default: 100 });
        fields.push({ key: 'b', label: 'Value B', type: 'number', default: 10 });
      } else if (kind === 'timer') {
        fields.push({ key: 'label', label: 'Session label', type: 'text', default: 'Focus' });
      } else {
        fields.push({ key: 'title', label: 'Entry', type: 'text', required: true });
        fields.push({ key: 'value', label: 'Value', type: 'number' });
      }
    }

    const numericField = fields.find((f) => f.type === 'number');
    const textField = fields.find((f) => f.type === 'text' || f.type === 'textarea') || fields[0];

    const cap = {
      id: raw.id ? String(raw.id) : `cap_${slugify(name)}`,
      name,
      icon: raw.icon ? String(raw.icon).slice(0, 4) : ({
        tracker: '📊', checklist: '✅', calculator: '🧮', notes: '📝', timer: '⏱️'
      }[kind] || '✨'),
      description: String(raw.description || `Custom ${kind} capability created by Advik.`).trim(),
      kind,
      version: Number(raw.version) || 1,
      createdAt: raw.createdAt || new Date().toISOString(),
      keywords: Array.isArray(raw.keywords) && raw.keywords.length
        ? raw.keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean)
        : name.toLowerCase().split(/\s+/).filter((w) => w.length > 2),
      primaryField: raw.primaryField && fields.some((f) => f.key === raw.primaryField) ? raw.primaryField : textField.key,
      fields,
      systemNote: String(raw.systemNote || '').trim(),
      entries: Array.isArray(raw.entries) ? raw.entries : []
    };

    if (kind === 'tracker' && numericField) {
      cap.metricField = raw.metricField && fields.some((f) => f.key === raw.metricField) ? raw.metricField : numericField.key;
      cap.metricUnit = raw.metricUnit !== undefined ? String(raw.metricUnit) : (numericField.unit || '');
      cap.metricAgg = ['sum', 'avg', 'count', 'latest'].includes(raw.metricAgg) ? raw.metricAgg : 'sum';
    }

    if (kind === 'calculator') {
      cap.formula = String(raw.formula || `${fields[0].key} + ${fields[1] ? fields[1].key : 0}`).trim();
      cap.resultLabel = String(raw.resultLabel || 'Result').trim();
      cap.resultUnit = raw.resultUnit !== undefined ? String(raw.resultUnit) : (fallbackCurrency && /price|cost|emi|amount|total|salary|tax/i.test(name) ? fallbackCurrency : '');
      cap.secondaryFormulas = Array.isArray(raw.secondaryFormulas) ? raw.secondaryFormulas.filter((sf) => sf && sf.label && sf.formula) : [];
    }

    if (kind === 'timer') {
      cap.presets = Array.isArray(raw.presets) && raw.presets.length
        ? raw.presets.map((p) => Number(p)).filter((n) => n > 0)
        : [5, 15, 25, 45];
      cap.defaultMinutes = Number(raw.defaultMinutes) || cap.presets[0] || 25;
    }

    return cap;
  }

  /* ---------------- State Persistence ---------------- */
  let state = loadState();
  let activeView = 'chat';
  let activeCapId = null;
  let timerRuntime = { capId: null, totalSec: 1500, remainingSec: 1500, running: false, interval: null };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      return {
        settings: { ...base.settings, ...(parsed.settings || {}) },
        capabilities: Array.isArray(parsed.capabilities) ? parsed.capabilities : base.capabilities,
        messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-80) : [],
        llmStatus: { state: 'offline', label: 'Offline Builder', detectedModels: [] }
      };
    } catch {
      return createDefaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        settings: state.settings,
        capabilities: state.capabilities,
        messages: state.messages.slice(-80)
      }));
    } catch (err) {
      console.warn('Could not persist state:', err);
    }
  }

  /* ---------------- Offline Smart Heuristic Builder ---------------- */
  function synthesizeCapabilityFromText(prompt, currency) {
    const lower = prompt.toLowerCase();
    const clean = prompt.trim();

    if (/emi|loan|interest|mortgage/.test(lower)) {
      return normalizeCapability({
        id: 'cap_emi_calc',
        name: 'EMI Calculator',
        icon: '🏦',
        description: 'Monthly loan EMI, total interest, and total payable amount.',
        kind: 'calculator',
        keywords: ['emi', 'loan', 'interest', 'mortgage'],
        fields: [
          { key: 'principal', label: 'Loan Amount', type: 'number', unit: currency, default: 500000 },
          { key: 'rate', label: 'Annual Rate (%)', type: 'number', unit: '%', default: 9.5 },
          { key: 'months', label: 'Tenure (Months)', type: 'number', unit: 'mo', default: 36 }
        ],
        formula: 'round((principal * (rate/1200) * pow(1 + rate/1200, months)) / (pow(1 + rate/1200, months) - 1), 0)',
        resultLabel: 'Monthly EMI',
        resultUnit: currency,
        secondaryFormulas: [
          { label: 'Total Payable', formula: 'round(((principal * (rate/1200) * pow(1 + rate/1200, months)) / (pow(1 + rate/1200, months) - 1)) * months, 0)', unit: currency },
          { label: 'Total Interest', formula: 'round((((principal * (rate/1200) * pow(1 + rate/1200, months)) / (pow(1 + rate/1200, months) - 1)) * months) - principal, 0)', unit: currency }
        ]
      }, currency);
    }

    if (/sip|compound|investment|mutual fund|fd/.test(lower)) {
      return normalizeCapability({
        id: 'cap_sip_calc',
        name: 'SIP Estimator',
        icon: '📈',
        description: 'Project future value for monthly SIP investments.',
        kind: 'calculator',
        keywords: ['sip', 'invest', 'compound', 'mutual'],
        fields: [
          { key: 'monthly', label: 'Monthly SIP', type: 'number', unit: currency, default: 5000 },
          { key: 'rate', label: 'Expected Return (%)', type: 'number', unit: '%', default: 12 },
          { key: 'years', label: 'Years', type: 'number', unit: 'yr', default: 10 }
        ],
        formula: 'round(monthly * ((pow(1 + rate/1200, years*12) - 1) / (rate/1200)) * (1 + rate/1200), 0)',
        resultLabel: 'Estimated Value',
        resultUnit: currency,
        secondaryFormulas: [
          { label: 'Invested', formula: 'monthly * years * 12', unit: currency }
        ]
      }, currency);
    }

    if (/bmi|body mass/.test(lower)) {
      return normalizeCapability({
        id: 'cap_bmi_calc',
        name: 'BMI Calculator',
        icon: '⚖️',
        description: 'Quick Body Mass Index check using kg and cm.',
        kind: 'calculator',
        keywords: ['bmi', 'weight', 'height'],
        fields: [
          { key: 'weight', label: 'Weight (kg)', type: 'number', unit: 'kg', default: 70 },
          { key: 'height', label: 'Height (cm)', type: 'number', unit: 'cm', default: 175 }
        ],
        formula: 'round(weight / pow(height / 100, 2), 1)',
        resultLabel: 'BMI Score',
        resultUnit: ''
      }, currency);
    }

    if (/split|tip|bill split/.test(lower)) {
      return normalizeCapability({
        id: 'cap_split_bill',
        name: 'Split Bill',
        icon: '🧾',
        description: 'Split any bill with optional tip across friends.',
        kind: 'calculator',
        keywords: ['split', 'tip', 'bill'],
        fields: [
          { key: 'bill', label: 'Total Bill', type: 'number', unit: currency, default: 1800 },
          { key: 'tip', label: 'Tip (%)', type: 'number', unit: '%', default: 10 },
          { key: 'people', label: 'People', type: 'number', default: 3 }
        ],
        formula: 'round((bill * (1 + tip/100)) / max(people, 1), 2)',
        resultLabel: 'Per Person',
        resultUnit: currency
      }, currency);
    }

    if (/pomodoro|timer|focus|meditat|stopwatch|rest/.test(lower)) {
      const nameMatch = /meditat/.test(lower) ? 'Meditation Timer' : /workout|rest/.test(lower) ? 'Workout Timer' : 'Focus Timer';
      return normalizeCapability({
        name: nameMatch,
        icon: /meditat/.test(lower) ? '🧘' : '⏱️',
        description: 'Countdown timer with chime, vibration, and completed session log.',
        kind: 'timer',
        keywords: ['timer', 'focus', 'pomodoro', 'meditation', 'session'],
        presets: /meditat/.test(lower) ? [5, 10, 15, 20] : [5, 15, 25, 50],
        defaultMinutes: /meditat/.test(lower) ? 10 : 25,
        fields: [{ key: 'label', label: 'Session', type: 'text', default: nameMatch.replace(' Timer', '') }]
      }, currency);
    }

    if (/water|hydrat/.test(lower)) {
      return normalizeCapability({
        id: 'cap_water',
        name: 'Water Intake',
        icon: '💧',
        description: 'Track daily hydration in milliliters.',
        kind: 'tracker',
        keywords: ['water', 'hydrate', 'ml', 'drink', 'glass'],
        primaryField: 'note',
        metricField: 'ml',
        metricUnit: 'ml',
        metricAgg: 'sum',
        fields: [
          { key: 'ml', label: 'Amount (ml)', type: 'number', unit: 'ml', default: 250, required: true },
          { key: 'note', label: 'Drink', type: 'text', default: 'Water glass' },
          { key: 'date', label: 'Date', type: 'date', default: 'today' }
        ]
      }, currency);
    }

    if (/gym|workout|exercise|fitness|lift/.test(lower)) {
      return normalizeCapability({
        id: 'cap_workouts',
        name: 'Workout Log',
        icon: '🏋️',
        description: 'Log exercises, sets, reps, and weights lifted.',
        kind: 'tracker',
        keywords: ['gym', 'workout', 'exercise', 'sets', 'reps', 'lift', 'bench', 'squat', 'run'],
        primaryField: 'exercise',
        metricField: 'weight',
        metricUnit: 'kg',
        metricAgg: 'latest',
        fields: [
          { key: 'exercise', label: 'Exercise', type: 'text', required: true },
          { key: 'sets', label: 'Sets', type: 'number', default: 3 },
          { key: 'reps', label: 'Reps', type: 'number', default: 10 },
          { key: 'weight', label: 'Weight (kg)', type: 'number', unit: 'kg', default: 20 },
          { key: 'date', label: 'Date', type: 'date', default: 'today' }
        ]
      }, currency);
    }

    if (/habit|streak|routine/.test(lower)) {
      return normalizeCapability({
        id: 'cap_habits',
        name: 'Daily Habits',
        icon: '🔥',
        description: 'Check off your daily non-negotiable habits.',
        kind: 'checklist',
        keywords: ['habit', 'habits', 'routine', 'daily', 'streak'],
        primaryField: 'text',
        fields: [
          { key: 'text', label: 'Habit', type: 'text', required: true },
          { key: 'time', label: 'When', type: 'select', options: ['Morning', 'Afternoon', 'Evening', 'Anytime'], default: 'Anytime' }
        ],
        entries: [
          { id: uid('e'), text: '20 min walk', time: 'Morning', done: false, createdAt: new Date().toISOString() },
          { id: uid('e'), text: 'Read 10 pages', time: 'Evening', done: false, createdAt: new Date().toISOString() }
        ]
      }, currency);
    }

    if (/grocery|groceries|shopping|todo|task|checklist|pack|list/.test(lower)) {
      const isGrocery = /grocer/.test(lower);
      const isPack = /pack|travel/.test(lower);
      const isBook = /book|read/.test(lower);
      return normalizeCapability({
        name: isGrocery ? 'Grocery List' : isPack ? 'Packing List' : isBook ? 'Reading List' : 'Task Checklist',
        icon: isGrocery ? '🛒' : isPack ? '🎒' : isBook ? '📚' : '✅',
        description: 'Fast tap-to-complete checklist with categories.',
        kind: 'checklist',
        keywords: isGrocery ? ['grocery', 'groceries', 'milk', 'veggies', 'buy'] : isBook ? ['book', 'read', 'reading'] : ['task', 'todo', 'list', 'check'],
        primaryField: 'text',
        fields: [
          { key: 'text', label: isBook ? 'Book Title' : 'Item', type: 'text', required: true },
          { key: 'group', label: 'Group', type: 'select', options: isGrocery ? ['Produce', 'Dairy', 'Pantry', 'Household'] : isBook ? ['Non-fiction', 'Fiction', 'Tech', 'Biography'] : ['Today', 'Soon', 'Later'], default: isGrocery ? 'Pantry' : 'Today' }
        ]
      }, currency);
    }

    if (/recipe|journal|diary|book|idea|log/.test(lower) && !/tracker|track/.test(lower)) {
      const match = clean.replace(/^(please\s+)?(create|build|make|add|develop)\s+(me\s+)?(a|an|my)?\s*/i, '').replace(/[.!?]+$/, '');
      const title = match.split(/\s+/).slice(0, 4).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || 'Custom Notes';
      return normalizeCapability({
        name: title,
        icon: /recipe/.test(lower) ? '🍳' : /journal|diary/.test(lower) ? '📓' : '📝',
        description: `Personal space for ${title.toLowerCase()}.`,
        kind: 'notes',
        primaryField: 'text',
        fields: [
          { key: 'title', label: 'Title', type: 'text', required: true },
          { key: 'text', label: 'Details', type: 'textarea', required: true }
        ]
      }, currency);
    }

    // Generic fallback tracker for literally anything requested!
    const stripped = clean
      .replace(/^(please\s+|can you\s+|could you\s+)?(create|build|make|add|develop|design|set up)\s+(me\s+)?(a|an|my|new)?\s*/i, '')
      .replace(/\s+(capability|mini[- ]?app|app|tool|for me).*$/i, '')
      .replace(/[.!?]+$/, '')
      .trim();
    const title = (stripped || 'Custom Tracker')
      .split(/\s+/)
      .slice(0, 4)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    const kind = /calc|convert|compute/.test(lower) ? 'calculator'
      : /check|list|todo/.test(lower) ? 'checklist'
      : /note|memo|journal/.test(lower) ? 'notes'
      : /timer|countdown/.test(lower) ? 'timer'
      : 'tracker';

    return normalizeCapability({
      name: title,
      icon: kind === 'calculator' ? '🧮' : kind === 'checklist' ? '✅' : kind === 'notes' ? '📝' : kind === 'timer' ? '⏱️' : '📊',
      description: `Custom ${kind} built for "${stripped || title}". Ask Advik anytime to add or tweak fields.`,
      kind,
      fields: kind === 'tracker'
        ? [
            { key: 'label', label: 'Entry', type: 'text', required: true },
            { key: 'value', label: 'Value', type: 'number' },
            { key: 'date', label: 'Date', type: 'date', default: 'today' }
          ]
        : undefined
    }, currency);
  }

  function runOfflineAgent(userText) {
    const text = userText.trim();
    const lower = text.toLowerCase();
    const currency = state.settings.currency || '₹';

    // 1. List capabilities
    if (/^(what can you do|list|show)\s*(my\s+)?(capabilities|apps|tools)?\??$/.test(lower)) {
      const names = state.capabilities.map((c) => `• ${c.icon} **${c.name}** (${c.kind}, ${c.entries.length} items)`).join('\n');
      return {
        reply: `Right now I have **${state.capabilities.length}** capabilities installed:\n${names}\n\nTell me to build anything new — like *"Create a habit tracker"* or *"Make an EMI calculator"*.`,
        actions: []
      };
    }

    // 2. Delete capability
    const delMatch = lower.match(/(?:delete|remove)\s+(?:the\s+)?(.+?)(?:\s+capability|\s+app|\s+tracker)?$/);
    if (delMatch) {
      const target = delMatch[1].trim();
      const cap = state.capabilities.find((c) => c.name.toLowerCase().includes(target));
      if (cap) {
        return {
          reply: `Removed **${cap.name}**.`,
          actions: [{ type: 'delete_capability', capabilityId: cap.id }]
        };
      }
    }

    // 3. Add field to existing capability
    const fieldMatch = text.match(/add\s+(?:a\s+)?(?:new\s+)?([a-zA-Z ]+?)\s+field\s+to\s+(.+?)(?:[.!?]|$)/i);
    if (fieldMatch) {
      const fieldLabel = fieldMatch[1].trim();
      const capTarget = fieldMatch[2].trim().toLowerCase();
      const cap = state.capabilities.find((c) => c.name.toLowerCase().includes(capTarget));
      if (cap) {
        const key = slugify(fieldLabel);
        const type = /amount|cost|price|score|count|rating|weight|minutes|hours/i.test(fieldLabel) ? 'number'
          : /date|day|when/i.test(fieldLabel) ? 'date'
          : /note|desc|detail/i.test(fieldLabel) ? 'textarea'
          : 'text';
        const updated = structuredClone(cap);
        if (!updated.fields.some((f) => f.key === key)) {
          updated.fields.push({ key, label: fieldLabel.charAt(0).toUpperCase() + fieldLabel.slice(1), type });
          updated.version = (updated.version || 1) + 1;
        }
        return {
          reply: `Updated **${cap.name}** (v${updated.version}) with a new **${fieldLabel}** (${type}) field.`,
          actions: [{ type: 'update_capability', capability: updated }]
        };
      }
    }

    // 4. Create new capability
    const wantsCreate = /\b(create|build|make|develop|design|new|set up)\b/i.test(text) &&
      /\b(tracker|calculator|calc|checklist|list|logger|log|timer|notes?|journal|habit|workout|gym|grocery|reading|recipe|water|emi|sip|bmi|split|capability|app|tool|manager)\b/i.test(lower);
    if (wantsCreate) {
      const cap = synthesizeCapabilityFromText(text, currency);
      const exists = state.capabilities.find((c) => c.id === cap.id || c.name.toLowerCase() === cap.name.toLowerCase());
      if (exists) {
        return {
          reply: `You already have **${exists.name}** installed! Tap it below to open it, or ask me to add fields to it.`,
          actions: [{ type: 'open_hint', capabilityId: exists.id }]
        };
      }
      return {
        reply: `Done — I built **${cap.name}** (${cap.kind}) and added it to your Capabilities tab. Connect your laptop's local LLM in Settings anytime for richer AI-designed schemas.`,
        actions: [{ type: 'create_capability', capability: cap }]
      };
    }

    // 5. Log expense pattern ("₹250 lunch" / "spent 180 on coffee")
    const moneyMatch = text.match(/(?:₹|rs\.?|inr|\$|€)?\s*(\d+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|rupees?)?\s+(?:on|for)?\s*(.+)/i) ||
      text.match(/(?:spent|paid)\s+(?:₹|rs\.?|inr|\$)?\s*(\d+(?:\.\d{1,2})?)\s*(?:on|for)?\s*(.+)/i);
    const expenseCap = state.capabilities.find((c) => c.kind === 'tracker' && /expense|spend/i.test(c.name));
    if (moneyMatch && expenseCap && (/[₹$€]|rs\.?|inr|spent|paid|bought|coffee|lunch|dinner|food|uber|auto|metro|bill/i.test(lower))) {
      const amount = parseFloat(moneyMatch[1]);
      const item = moneyMatch[2].replace(/^(on|for)\s+/i, '').trim() || 'Expense';
      const category = /coffee|lunch|dinner|food|tea|snack|breakfast|zomato|swiggy/i.test(item) ? 'Food'
        : /uber|ola|auto|metro|bus|cab|fuel|petrol|train/i.test(item) ? 'Transport'
        : /bill|electricity|wifi|rent|recharge/i.test(item) ? 'Bills'
        : /med|pharmacy|doctor|health/i.test(item) ? 'Health'
        : /shirt|shoe|amazon|flipkart|buy/i.test(item) ? 'Shopping'
        : 'Other';
      return {
        reply: `Logged **${formatNumber(amount, currency)}** for **${item}** under *${category}*.`,
        actions: [{ type: 'add_entry', capabilityId: expenseCap.id, entry: { item, amount, category, date: todayISO() } }]
      };
    }

    // 6. Add item to matching checklist ("add milk to groceries")
    const addToMatch = text.match(/^add\s+(.+?)\s+to\s+(?:my\s+)?(.+?)$/i);
    if (addToMatch) {
      const val = addToMatch[1].trim();
      const target = addToMatch[2].trim().toLowerCase();
      const cap = state.capabilities.find((c) => c.name.toLowerCase().includes(target));
      if (cap) {
        const entry = cap.kind === 'checklist'
          ? { text: val, done: false }
          : { [cap.primaryField]: val, date: todayISO() };
        return {
          reply: `Added **${val}** to **${cap.name}**.`,
          actions: [{ type: 'add_entry', capabilityId: cap.id, entry }]
        };
      }
    }

    // 7. Quick note capture
    const noteMatch = text.match(/^(?:note|remember|save|memo)[:\s-]+(.+)/i);
    const noteCap = state.capabilities.find((c) => c.kind === 'notes');
    if (noteMatch && noteCap) {
      return {
        reply: `Saved to **${noteCap.name}**.`,
        actions: [{ type: 'add_entry', capabilityId: noteCap.id, entry: { text: noteMatch[1].trim(), tag: 'Personal' } }]
      };
    }

    // 8. Keyword match for water tracker
    const waterCap = state.capabilities.find((c) => /water/i.test(c.name));
    if (waterCap && /\b(\d+)\s*ml\b|\bwater\b/i.test(lower)) {
      const mlMatch = lower.match(/(\d+)\s*ml/);
      const ml = mlMatch ? parseInt(mlMatch[1], 10) : 250;
      return {
        reply: `Logged **${ml} ml** to **${waterCap.name}**.`,
        actions: [{ type: 'add_entry', capabilityId: waterCap.id, entry: { ml, note: 'Water', date: todayISO() } }]
      };
    }

    // 9. Helpful fallback encouraging connection or capability creation
    return {
      reply: `I'm currently in **Offline Builder** mode (no local LLM connected yet).\n\nI can still:\n• Build new mini-apps: *"Create a habit tracker"*, *"Build an EMI calculator"*, *"Make a grocery list"*\n• Extend existing ones: *"Add a payment mode field to Daily Expenses"*\n• Log entries directly: *"₹240 lunch"*, *"Note: call Mom at 7pm"*\n\nTo unlock full open-ended conversations and smart AI-designed capabilities, connect your laptop's **Ollama / LM Studio** server in **Settings**.`,
      actions: []
    };
  }

  /* ---------------- Local LLM Client (OpenAI-compatible) ---------------- */
  function buildSystemPrompt() {
    const capSummary = state.capabilities.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      fields: c.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options }))
    }));
    const profile = [
      state.settings.userName ? `User name: ${state.settings.userName}` : '',
      `Preferred currency symbol: ${state.settings.currency || '₹'}`,
      state.settings.memory ? `User preferences: ${state.settings.memory}` : ''
    ].filter(Boolean).join('\n');

    return `You are Advik, a sharp, friendly, self-extending personal AI agent running on a private local LLM for your user's laptop and Android phone.
${profile}

Installed capabilities (JSON):
${JSON.stringify(capSummary)}

Whenever the user asks you to CREATE a new capability/tool/tracker/calculator/checklist/timer/notes app, UPDATE an existing one (add fields/formula), LOG an entry into one, or DELETE one, include ONE fenced JSON block tagged \`advik_action\` in your response with this exact schema:

\`\`\`advik_action
{
  "actions": [
    // Supported action objects:
    // { "type": "create_capability", "capability": { "name": "...", "icon": "emoji", "description": "...", "kind": "tracker|checklist|calculator|notes|timer", "fields": [{ "key": "snake_case", "label": "Label", "type": "text|number|select|date|boolean|textarea", "options": ["..."], "unit": "" }], "metricField": "optional_numeric_key", "metricAgg": "sum|avg|count|latest", "formula": "math expr for calculator using field keys, + - * / ^ pow() round() min() max() sqrt()", "resultLabel": "Result", "resultUnit": "", "presets": [5,15,25] } }
    // { "type": "update_capability", "capabilityId": "existing_id", "capability": { ...full updated spec... } }
    // { "type": "add_entry", "capabilityId": "existing_id", "entry": { ...field values... } }
    // { "type": "delete_capability", "capabilityId": "existing_id" }
  ]
}
\`\`\`

Rules:
- Keep normal replies concise and mobile-friendly.
- Only include \`advik_action\` when actually performing a capability action.
- Today's date is ${todayISO()}.
- Ensure calculator formulas use ONLY arithmetic, parentheses, field keys, and min/max/round/abs/sqrt/pow.`;
  }

  function extractAdvikActions(text) {
    const match = text.match(/```(?:advik_action|json)\s*([\s\S]*?)```/i);
    if (!match) return { cleanText: text.trim(), actions: [], parseError: null };
    const cleanText = text.replace(match[0], '').trim();
    try {
      const parsed = JSON.parse(match[1].trim());
      const actions = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.actions) ? parsed.actions : (parsed.type ? [parsed] : []));
      return { cleanText, actions, parseError: null };
    } catch (err) {
      return { cleanText, actions: [], parseError: err.message };
    }
  }

  function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function getAuthHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (state.settings.apiKey) h['Authorization'] = `Bearer ${state.settings.apiKey}`;
    return h;
  }

  const _pendingNativeReqs = new Map();
  let _nativeReqSeq = 0;

  if (typeof window !== 'undefined') {
    window.__advikNativeCallback = (reqId, res) => {
      const pending = _pendingNativeReqs.get(reqId);
      if (!pending) return;
      _pendingNativeReqs.delete(reqId);
      clearTimeout(pending.timer);
      if (res && res.status === 0 && res.error) {
        pending.reject(new Error(res.error));
      } else {
        const body = res && typeof res.body === 'string' ? res.body : '';
        pending.resolve({
          ok: Boolean(res && res.ok),
          status: res ? res.status : 0,
          text: async () => body,
          json: async () => JSON.parse(body || '{}')
        });
      }
    };
  }

  async function advikFetch(url, { method = 'GET', headers = {}, body = null, timeoutMs = 30000 } = {}) {
    if (isAndroidApk()) {
      return new Promise((resolve, reject) => {
        const reqId = `nat_${++_nativeReqSeq}_${Date.now()}`;
        const timer = setTimeout(() => {
          _pendingNativeReqs.delete(reqId);
          reject(new Error('Request timed out'));
        }, timeoutMs + 2000);
        _pendingNativeReqs.set(reqId, { resolve, reject, timer });
        try {
          window.AdvikNative.httpRequest(reqId, url, method, JSON.stringify(headers || {}), body, timeoutMs);
        } catch (err) {
          _pendingNativeReqs.delete(reqId);
          clearTimeout(timer);
          reject(err);
        }
      });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { method, headers, body: body ?? undefined, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function testAndDetectModels(endpointOverride) {
    const base = normalizeBaseUrl(endpointOverride ?? state.settings.endpoint);
    if (!base) throw new Error('Enter an endpoint URL first');
    const res = await advikFetch(`${base}/models`, {
      method: 'GET',
      headers: getAuthHeaders(),
      timeoutMs: 6000
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${base}/models`);
    const data = await res.json();
    const ids = Array.isArray(data.data)
      ? data.data.map((m) => m.id || m.name).filter(Boolean)
      : (Array.isArray(data.models) ? data.models.map((m) => m.name || m.model).filter(Boolean) : []);
    state.llmStatus = {
      state: 'connected',
      label: state.settings.model || ids[0] || 'Local LLM',
      detectedModels: ids
    };
    if (!state.settings.model && ids.length) {
      state.settings.model = ids[0];
      saveState();
    }
    updateStatusUI();
    return ids;
  }

  async function callLocalLLM(userText) {
    const base = normalizeBaseUrl(state.settings.endpoint);
    if (!base) throw new Error('No endpoint configured');
    let model = state.settings.model;
    if (!model) {
      const ids = await testAndDetectModels(base);
      model = ids[0] || '';
      if (!model) throw new Error('No models found on the local server');
    }

    const recentMsgs = state.messages
      .slice(-10)
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));

    const requestBody = {
      model,
      messages: [
        { role: 'system', content: buildSystemPrompt() },
        ...recentMsgs,
        { role: 'user', content: userText }
      ],
      temperature: 0.35
    };

    const callOnce = async (body) => {
      const res = await advikFetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(body),
        timeoutMs: 90000
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${errText.slice(0, 140)}`);
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content || '';
    };

    let rawReply = await callOnce(requestBody);
    let parsed = extractAdvikActions(rawReply);

    // One-shot automatic repair retry if the local model emitted invalid JSON
    if (parsed.parseError) {
      const retryBody = {
        ...requestBody,
        messages: [
          ...requestBody.messages,
          { role: 'assistant', content: rawReply },
          { role: 'user', content: `Your advik_action JSON had a syntax error (${parsed.parseError}). Please resend ONLY a valid \`\`\`advik_action JSON block.` }
        ],
        temperature: 0.1
      };
      const fixed = await callOnce(retryBody);
      const retryParsed = extractAdvikActions(fixed);
      if (!retryParsed.parseError && retryParsed.actions.length) {
        parsed = { cleanText: parsed.cleanText || retryParsed.cleanText, actions: retryParsed.actions, parseError: null };
      }
    }

    state.llmStatus = { ...state.llmStatus, state: 'connected', label: model };
    updateStatusUI();

    return {
      reply: parsed.cleanText || (parsed.actions.length ? 'Updated your capabilities.' : rawReply),
      actions: parsed.actions,
      source: model
    };
  }

  /* ---------------- Execute Actions ---------------- */
  function applyActions(actions) {
    const results = [];
    for (const act of (actions || [])) {
      try {
        if (act.type === 'create_capability' && act.capability) {
          const cap = normalizeCapability(act.capability, state.settings.currency);
          // Avoid ID collision
          if (state.capabilities.some((c) => c.id === cap.id)) cap.id = `${cap.id}_${Math.random().toString(36).slice(2, 5)}`;
          state.capabilities.unshift(cap);
          results.push({ type: 'created', capability: cap });
        } else if (act.type === 'update_capability' && act.capability) {
          const idx = state.capabilities.findIndex((c) => c.id === (act.capabilityId || act.capability.id));
          if (idx >= 0) {
            const existing = state.capabilities[idx];
            const updated = normalizeCapability({
              ...existing,
              ...act.capability,
              id: existing.id,
              entries: existing.entries,
              version: (existing.version || 1) + 1
            }, state.settings.currency);
            state.capabilities[idx] = updated;
            results.push({ type: 'updated', capability: updated });
          }
        } else if (act.type === 'add_entry' && act.capabilityId && act.entry) {
          const cap = state.capabilities.find((c) => c.id === act.capabilityId);
          if (cap) {
            const entry = { id: uid('e'), ...act.entry, createdAt: new Date().toISOString() };
            if (cap.kind === 'checklist' && entry.done === undefined) entry.done = false;
            cap.entries.unshift(entry);
            results.push({ type: 'logged', capability: cap, entry });
          }
        } else if (act.type === 'delete_capability' && act.capabilityId) {
          const idx = state.capabilities.findIndex((c) => c.id === act.capabilityId);
          if (idx >= 0) {
            const [removed] = state.capabilities.splice(idx, 1);
            if (activeCapId === removed.id) activeCapId = null;
            results.push({ type: 'deleted', capability: removed });
          }
        } else if (act.type === 'open_hint' && act.capabilityId) {
          const cap = state.capabilities.find((c) => c.id === act.capabilityId);
          if (cap) results.push({ type: 'hint', capability: cap });
        }
      } catch (err) {
        console.warn('Action skipped:', act, err);
      }
    }
    saveState();
    renderCapabilities();
    renderSidebarCaps();
    if (activeView === 'detail' && activeCapId) renderDetail(activeCapId);
    return results;
  }

  /* ---------------- UI Helpers ---------------- */
  const $ = (sel) => document.querySelector(sel);
  let toastTimer = null;

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function applyTheme() {
    const t = state.settings.theme || 'system';
    if (t === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
  }

  function updateStatusUI() {
    const dot = $('#llm-status-dot');
    const label = $('#llm-status-label');
    const sub = $('#header-sub');
    dot.className = 'status-dot';
    if (state.settings.mode === 'offline') {
      label.textContent = 'Offline Builder';
      sub.textContent = `${state.capabilities.length} capabilities ready`;
    } else if (state.llmStatus.state === 'connected') {
      dot.classList.add('connected');
      label.textContent = state.llmStatus.label || 'Local LLM';
      sub.textContent = 'Connected to laptop LLM';
    } else if (state.llmStatus.state === 'error') {
      dot.classList.add('error');
      label.textContent = state.settings.mode === 'local' ? 'LLM Unreachable' : 'Offline Fallback';
      sub.textContent = 'Tap status to configure LLM';
    } else {
      label.textContent = 'Offline Builder';
      sub.textContent = `${state.capabilities.length} capabilities · Local`;
    }
    const badge = $('#cap-count-badge');
    if (badge) badge.textContent = String(state.capabilities.length);
  }

  function navigate(view, capId = null) {
    activeView = view;
    if (capId !== null) activeCapId = capId;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(`#view-${view}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      const nav = btn.getAttribute('data-nav');
      btn.classList.toggle('active', nav === view || (view === 'detail' && nav === 'capabilities'));
    });

    if (view === 'capabilities') renderCapabilities();
    if (view === 'detail' && activeCapId) renderDetail(activeCapId);
    if (view === 'settings') populateSettingsForm();
  }

  function openModal(title, bodyHtml, footerButtons = []) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHtml;
    const foot = $('#modal-foot');
    foot.innerHTML = '';
    for (const b of footerButtons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${b.cls || 'btn-secondary'}`;
      btn.textContent = b.label;
      btn.onclick = b.onClick;
      foot.appendChild(btn);
    }
    $('#modal-backdrop').classList.add('open');
  }

  function closeModal() {
    $('#modal-backdrop').classList.remove('open');
  }

  /* ---------------- Chat Rendering ---------------- */
  function renderChat() {
    const box = $('#chat-messages');
    box.innerHTML = '';

    if (!state.messages.length) {
      const welcome = document.createElement('div');
      welcome.className = 'chat-welcome';
      welcome.innerHTML = `
        <h1>Hey${state.settings.userName ? ', ' + escapeHtml(state.settings.userName) : ''} — I'm Advik.</h1>
        <p>Ask me to <strong>build any capability</strong> and I'll turn it into a live mini-app right inside your phone. Powered by your laptop's local LLM or instant Offline Builder mode.</p>
        <div class="starter-grid">
          <button type="button" class="starter-chip" data-prompt="Create a habit tracker">🔥 Build a habit tracker</button>
          <button type="button" class="starter-chip" data-prompt="Build an EMI calculator">🏦 EMI calculator</button>
          <button type="button" class="starter-chip" data-prompt="Make a grocery checklist">🛒 Grocery list</button>
          <button type="button" class="starter-chip" data-prompt="Create a gym workout log">🏋️ Workout log</button>
          <button type="button" class="starter-chip" data-prompt="Build a focus pomodoro timer">⏱️ Focus timer</button>
          <button type="button" class="starter-chip" data-prompt="₹240 lunch">💸 Log ₹240 lunch</button>
        </div>
      `;
      box.appendChild(welcome);
      welcome.querySelectorAll('.starter-chip').forEach((chip) => {
        chip.addEventListener('click', () => sendMessage(chip.getAttribute('data-prompt')));
      });
      return;
    }

    for (const msg of state.messages) {
      const row = document.createElement('div');
      row.className = `msg ${msg.role}`;

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.innerHTML = formatMarkdownLight(msg.content);
      row.appendChild(bubble);

      if (Array.isArray(msg.actionResults) && msg.actionResults.length) {
        for (const r of msg.actionResults) {
          const card = document.createElement('div');
          card.className = 'cap-action-card';
          const badgeText = r.type === 'created' ? 'New Capability'
            : r.type === 'updated' ? 'Updated'
            : r.type === 'logged' ? 'Saved'
            : r.type === 'deleted' ? 'Removed'
            : 'Installed';
          const badgeCls = r.type === 'logged' ? 'cap-badge accent' : 'cap-badge';
          card.innerHTML = `
            <div class="cap-action-head">
              <div class="cap-action-title">${escapeHtml(r.capability.icon)} ${escapeHtml(r.capability.name)}</div>
              <span class="${badgeCls}">${badgeText}</span>
            </div>
            <p class="cap-action-desc">${escapeHtml(r.capability.description || '')}</p>
          `;
          if (r.type !== 'deleted') {
            const foot = document.createElement('div');
            foot.className = 'cap-action-footer';
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'btn btn-primary btn-sm';
            openBtn.textContent = `Open ${r.capability.kind}`;
            openBtn.onclick = () => navigate('detail', r.capability.id);
            foot.appendChild(openBtn);
            card.appendChild(foot);
          }
          row.appendChild(card);
        }
      }

      if (msg.meta) {
        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        meta.textContent = msg.meta;
        row.appendChild(meta);
      }

      box.appendChild(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  function showTyping() {
    const box = $('#chat-messages');
    const row = document.createElement('div');
    row.className = 'msg assistant';
    row.id = 'typing-row';
    row.innerHTML = `<div class="msg-bubble"><span class="typing-dots"><span></span><span></span><span></span></span></div>`;
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  function hideTyping() {
    const el = $('#typing-row');
    if (el) el.remove();
  }

  const ONDEVICE_CATALOG = [
    {
      name: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
      title: 'Qwen 2.5 1.5B Instruct (Q4_K_M)',
      sizeLabel: '1.04 GB · 6 GB+ RAM',
      desc: 'Fast, balanced, great starter model for most Android phones.',
      url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf'
    },
    {
      name: 'qwen2.5-3b-instruct-q4_k_m.gguf',
      title: 'Qwen 2.5 3B Instruct (Q4_K_M)',
      sizeLabel: '1.96 GB · 8 GB+ RAM',
      desc: 'Strongest capability-building JSON quality on mobile.',
      url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf'
    },
    {
      name: 'SmolLM2-1.7B-Instruct-Q4_K_M.gguf',
      title: 'SmolLM2 1.7B Instruct (Q4_K_M)',
      sizeLabel: '0.98 GB · 6 GB+ RAM',
      desc: 'Lightweight and snappy offline assistant.',
      url: 'https://huggingface.co/bartowski/SmolLM2-1.7B-Instruct-GGUF/resolve/main/SmolLM2-1.7B-Instruct-Q4_K_M.gguf'
    }
  ];

  const hasOnDeviceEngine = () =>
    typeof window !== 'undefined' &&
    window.AdvikNative &&
    typeof window.AdvikNative.hasOnDeviceEngine === 'function' &&
    Boolean(window.AdvikNative.hasOnDeviceEngine());

  function getActiveOnDeviceModel() {
    if (!hasOnDeviceEngine()) return '';
    try { return window.AdvikNative.getActiveLocalModel() || ''; } catch { return ''; }
  }

  function listOnDeviceModels() {
    if (!hasOnDeviceEngine()) return [];
    try { return JSON.parse(window.AdvikNative.listLocalModels() || '[]'); } catch { return []; }
  }

  function nativeCallPromise(invokeFn, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const reqId = `nat_${++_nativeReqSeq}_${Date.now()}`;
      const timer = setTimeout(() => {
        _pendingNativeReqs.delete(reqId);
        reject(new Error('On-device request timed out'));
      }, timeoutMs);
      _pendingNativeReqs.set(reqId, { resolve, reject, timer });
      try {
        invokeFn(reqId);
      } catch (err) {
        _pendingNativeReqs.delete(reqId);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async function callOnDeviceLLM(userText) {
    if (!hasOnDeviceEngine()) throw new Error('On-device engine not available');
    let active = getActiveOnDeviceModel();
    if (!active) {
      const installed = listOnDeviceModels();
      if (!installed.length) throw new Error('No on-device model downloaded yet');
      await loadOnDeviceModelUI(installed[0].name, true);
      active = getActiveOnDeviceModel();
      if (!active) throw new Error('Failed to load on-device model');
    }

    const recentMsgs = state.messages
      .slice(-8)
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role, content: m.content }));
    recentMsgs.push({ role: 'user', content: userText });

    const res = await nativeCallPromise(
      (reqId) => window.AdvikNative.localGenerate(reqId, buildSystemPrompt(), JSON.stringify(recentMsgs), 420, 0.35),
      180000
    );
    if (!res.ok) throw new Error(res.error || 'On-device inference failed');
    const data = await res.json();
    const rawReply = data.text || '';
    const parsed = extractAdvikActions(rawReply);

    state.llmStatus = { ...state.llmStatus, state: 'connected', label: `📱 ${active.replace(/\.gguf$/i, '').slice(0, 18)}` };
    updateStatusUI();

    return {
      reply: parsed.cleanText || (parsed.actions.length ? 'Updated your capabilities.' : rawReply),
      actions: parsed.actions,
      source: `On-device (${active})`
    };
  }

  async function loadOnDeviceModelUI(fileName, quiet = false) {
    if (!quiet) showToast(`Loading ${fileName}...`);
    const res = await nativeCallPromise((reqId) => window.AdvikNative.loadLocalModel(reqId, fileName, 2048), 90000);
    if (!res.ok) {
      if (!quiet) showToast(`Load failed: ${res.error || 'unknown error'}`);
      throw new Error(res.error || 'Failed to load model');
    }
    state.settings.onDeviceModel = fileName;
    saveState();
    state.llmStatus = { ...state.llmStatus, state: 'connected', label: `📱 ${fileName.replace(/\.gguf$/i, '').slice(0, 18)}` };
    updateStatusUI();
    renderOnDeviceManager();
    if (!quiet) showToast(`Ready on-device: ${fileName}`);
  }

  function formatBytes(b) {
    if (!Number.isFinite(b) || b <= 0) return '—';
    if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
    if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
    return `${Math.round(b / 1e3)} KB`;
  }

  function renderOnDeviceManager() {
    const card = $('#ondevice-card');
    if (!card) return;
    if (!hasOnDeviceEngine()) {
      card.style.display = 'none';
      return;
    }
    card.style.display = '';
    const installed = listOnDeviceModels();
    const active = getActiveOnDeviceModel();
    const badge = $('#ondevice-badge');
    const unloadBtn = $('#btn-unload-gguf');
    if (active) {
      badge.textContent = `Loaded: ${active.replace(/\.gguf$/i, '').slice(0, 20)}`;
      badge.className = 'cap-badge';
      if (unloadBtn) unloadBtn.style.display = '';
    } else {
      badge.textContent = installed.length ? 'Downloaded (not loaded)' : 'No model downloaded';
      badge.className = 'cap-badge accent';
      if (unloadBtn) unloadBtn.style.display = 'none';
    }

    const instEl = $('#ondevice-installed');
    instEl.innerHTML = '';
    if (installed.length) {
      installed.forEach((m) => {
        const isActive = m.name === active;
        const row = document.createElement('div');
        row.className = 'entry-item';
        row.innerHTML = `
          <div class="entry-body">
            <div class="entry-primary">${escapeHtml(m.name)}</div>
            <div class="entry-secondary">${formatBytes(m.sizeBytes)}${isActive ? ' · Active in RAM' : ''}</div>
          </div>
          <div class="row-actions">
            ${isActive ? '' : `<button type="button" class="btn btn-primary btn-sm" data-load>Load</button>`}
            <button type="button" class="btn btn-danger btn-sm" data-del>Delete</button>
          </div>`;
        const lb = row.querySelector('[data-load]');
        if (lb) lb.onclick = () => loadOnDeviceModelUI(m.name).catch(() => {});
        row.querySelector('[data-del]').onclick = () => {
          window.AdvikNative.deleteModel(m.name);
          if (state.settings.onDeviceModel === m.name) { state.settings.onDeviceModel = ''; saveState(); }
          renderOnDeviceManager();
          updateStatusUI();
          showToast('Model deleted');
        };
        instEl.appendChild(row);
      });
    }

    const catEl = $('#ondevice-catalog');
    catEl.innerHTML = '';
    const installedNames = new Set(installed.map((x) => x.name));
    ONDEVICE_CATALOG.forEach((item) => {
      const done = installedNames.has(item.name);
      const row = document.createElement('div');
      row.className = 'entry-item';
      row.innerHTML = `
        <div class="entry-body">
          <div class="entry-primary">${escapeHtml(item.title)}</div>
          <div class="entry-secondary">${escapeHtml(item.sizeLabel)} · ${escapeHtml(item.desc)}</div>
        </div>
        <button type="button" class="btn ${done ? 'btn-secondary' : 'btn-primary'} btn-sm" ${done ? 'disabled' : ''}>${done ? 'Installed' : 'Download'}</button>`;
      const btn = row.querySelector('button');
      if (!done) {
        btn.onclick = () => {
          $('#ondevice-progress-wrap').style.display = '';
          $('#ondevice-progress-label').textContent = `Starting ${item.title}...`;
          $('#ondevice-progress-bar').style.width = '2%';
          window.AdvikNative.downloadModel(item.url, item.name);
        };
      }
      catEl.appendChild(row);
    });
  }

  if (typeof window !== 'undefined') {
    window.__advikModelEvent = (ev) => {
      if (!ev) return;
      const wrap = $('#ondevice-progress-wrap');
      const label = $('#ondevice-progress-label');
      const bar = $('#ondevice-progress-bar');
      if (ev.type === 'progress') {
        if (wrap) wrap.style.display = '';
        const pct = ev.percent >= 0 ? ev.percent : 0;
        if (bar) bar.style.width = `${pct}%`;
        if (label) label.textContent = `Downloading ${ev.name}: ${formatBytes(ev.downloaded)}${ev.total > 0 ? ' / ' + formatBytes(ev.total) : ''} (${pct}%)`;
      } else if (ev.type === 'done') {
        if (wrap) wrap.style.display = 'none';
        showToast(`Downloaded ${ev.name}! Loading...`);
        renderOnDeviceManager();
        loadOnDeviceModelUI(ev.name).catch(() => {});
      } else if (ev.type === 'cancelled') {
        if (wrap) wrap.style.display = 'none';
        showToast('Download cancelled');
      } else if (ev.type === 'error') {
        if (wrap) wrap.style.display = 'none';
        showToast(`Model error: ${ev.error || 'failed'}`);
      }
    };
  }

  async function sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;

    const input = $('#chat-input');
    input.value = '';
    input.style.height = 'auto';

    state.messages.push({ id: uid('m'), role: 'user', content: text });
    saveState();
    renderChat();
    showTyping();
    $('#btn-send').disabled = true;

    let result;
    let sourceLabel = 'Offline Builder';

    try {
      const mode = state.settings.mode;
      const hasInstalledOnDevice = hasOnDeviceEngine() && (Boolean(getActiveOnDeviceModel()) || listOnDeviceModels().length > 0);
      const tryOnDevice = mode === 'ondevice' || (mode === 'auto' && hasInstalledOnDevice);
      const tryLaptop = mode === 'local' || (mode === 'auto' && !tryOnDevice && normalizeBaseUrl(state.settings.endpoint));

      if (tryOnDevice) {
        try {
          result = await callOnDeviceLLM(text);
          sourceLabel = result.source || 'On-Device LLM';
        } catch (err) {
          if (mode === 'ondevice') {
            result = {
              reply: `On-device model isn't ready yet (${err.message}).\n\nOpen **Settings → On-Device Models**, download a model once (like **Qwen 2.5 1.5B**), and Advik will run completely offline on your phone.`,
              actions: []
            };
            sourceLabel = 'On-device setup needed';
          } else {
            result = runOfflineAgent(text);
            sourceLabel = 'Offline Builder (on-device unavailable)';
          }
        }
      } else if (tryLaptop) {
        try {
          result = await callLocalLLM(text);
          sourceLabel = result.source || 'Local LLM';
        } catch (err) {
          state.llmStatus = { ...state.llmStatus, state: 'error', label: 'Offline Fallback' };
          updateStatusUI();
          if (mode === 'local') {
            result = {
              reply: `Couldn't reach your local LLM at \`${state.settings.endpoint}\` (${err.message}).\n\nMake sure Ollama/LM Studio is running on your laptop/Mac, or download an **On-Device Model** in Settings.`,
              actions: []
            };
            sourceLabel = 'Connection error';
          } else {
            result = runOfflineAgent(text);
            sourceLabel = 'Offline Builder (no LLM connected)';
          }
        }
      } else {
        result = runOfflineAgent(text);
      }

      const actionResults = applyActions(result.actions);
      state.messages.push({
        id: uid('m'),
        role: 'assistant',
        content: result.reply,
        actionResults,
        meta: sourceLabel
      });
      saveState();
    } finally {
      hideTyping();
      $('#btn-send').disabled = false;
      renderChat();
      updateStatusUI();
    }
  }

  /* ---------------- Capabilities Grid & Sidebar ---------------- */
  function computeMetric(cap) {
    if (cap.kind === 'checklist') {
      const done = cap.entries.filter((e) => e.done).length;
      return `${done}/${cap.entries.length} done`;
    }
    if (cap.kind === 'tracker' && cap.metricField) {
      const vals = cap.entries.map((e) => Number(e[cap.metricField])).filter(Number.isFinite);
      if (!vals.length) return `0 entries`;
      if (cap.metricAgg === 'sum') return formatNumber(vals.reduce((a, b) => a + b, 0), cap.metricUnit);
      if (cap.metricAgg === 'avg') return `avg ${formatNumber(vals.reduce((a, b) => a + b, 0) / vals.length, cap.metricUnit)}`;
      if (cap.metricAgg === 'latest') return formatNumber(vals[0], cap.metricUnit);
    }
    if (cap.kind === 'calculator') return `${cap.fields.length} inputs`;
    if (cap.kind === 'timer') return `${cap.defaultMinutes || 25} min`;
    return `${cap.entries.length} saved`;
  }

  function renderSidebarCaps() {
    const el = $('#sidebar-cap-items');
    if (!el) return;
    el.innerHTML = '';
    for (const cap of state.capabilities) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sidebar-cap-item';
      b.innerHTML = `<span>${escapeHtml(cap.icon)}</span> <span>${escapeHtml(cap.name)}</span>`;
      b.onclick = () => navigate('detail', cap.id);
      el.appendChild(b);
    }
  }

  function renderCapabilities() {
    const grid = $('#cap-grid');
    grid.innerHTML = '';
    updateStatusUI();
    renderSidebarCaps();

    if (!state.capabilities.length) {
      grid.innerHTML = `<div class="empty-state card" style="grid-column: 1 / -1;">No capabilities yet. Head to <strong>Chat</strong> and ask Advik to build one for you.</div>`;
      return;
    }

    for (const cap of state.capabilities) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'cap-card';
      card.innerHTML = `
        <div class="cap-card-top">
          <div class="cap-icon">${escapeHtml(cap.icon)}</div>
          <span class="cap-badge">${escapeHtml(cap.kind)}</span>
        </div>
        <div>
          <h3 class="cap-card-name">${escapeHtml(cap.name)}</h3>
          <p class="cap-card-desc">${escapeHtml(cap.description)}</p>
        </div>
        <div class="cap-card-foot">
          <span>v${cap.version || 1} &middot; ${cap.entries.length} records</span>
          <span class="cap-metric">${escapeHtml(computeMetric(cap))}</span>
        </div>
      `;
      card.onclick = () => navigate('detail', cap.id);
      grid.appendChild(card);
    }
  }

  /* ---------------- Dynamic Capability Detail Renderer ---------------- */
  function renderFieldInput(field, prefix = 'f_', value = undefined) {
    const id = `${prefix}${field.key}`;
    const defVal = value !== undefined ? value : (field.default === 'today' ? todayISO() : (field.default ?? ''));
    const unitLabel = field.unit ? ` (${escapeHtml(field.unit)})` : '';
    const req = field.required ? 'required' : '';
    if (field.type === 'select' && Array.isArray(field.options)) {
      return `
        <div class="field">
          <label for="${id}">${escapeHtml(field.label)}</label>
          <select id="${id}" name="${escapeHtml(field.key)}">
            ${field.options.map((o) => `<option value="${escapeHtml(o)}" ${String(defVal) === String(o) ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('')}
          </select>
        </div>`;
    }
    if (field.type === 'textarea') {
      return `
        <div class="field" style="grid-column: 1 / -1;">
          <label for="${id}">${escapeHtml(field.label)}</label>
          <textarea id="${id}" name="${escapeHtml(field.key)}" rows="3" ${req}>${escapeHtml(defVal)}</textarea>
        </div>`;
    }
    if (field.type === 'number') {
      return `
        <div class="field">
          <label for="${id}">${escapeHtml(field.label)}${unitLabel}</label>
          <input id="${id}" name="${escapeHtml(field.key)}" type="number" step="any" inputmode="decimal" value="${escapeHtml(defVal)}" ${req} />
        </div>`;
    }
    if (field.type === 'date') {
      return `
        <div class="field">
          <label for="${id}">${escapeHtml(field.label)}</label>
          <input id="${id}" name="${escapeHtml(field.key)}" type="date" value="${escapeHtml(defVal || todayISO())}" ${req} />
        </div>`;
    }
    if (field.type === 'boolean') {
      return `
        <div class="field">
          <label for="${id}">${escapeHtml(field.label)}</label>
          <select id="${id}" name="${escapeHtml(field.key)}">
            <option value="true" ${defVal === true ? 'selected' : ''}>Yes</option>
            <option value="false" ${defVal !== true ? 'selected' : ''}>No</option>
          </select>
        </div>`;
    }
    return `
      <div class="field">
        <label for="${id}">${escapeHtml(field.label)}</label>
        <input id="${id}" name="${escapeHtml(field.key)}" type="text" value="${escapeHtml(defVal)}" ${req} />
      </div>`;
  }

  function buildMiniChartSvg(cap) {
    if (!cap.metricField) return '';
    const pts = cap.entries.slice(0, 10).reverse().map((e) => ({
      v: Number(e[cap.metricField]) || 0,
      label: String(e[cap.primaryField] || '').slice(0, 8)
    })).filter((p) => p.v > 0);
    if (pts.length < 2) return '';
    const max = Math.max(...pts.map((p) => p.v), 1);
    const w = 320, h = 96, pad = 8;
    const bw = Math.max(12, Math.floor((w - pad * 2) / pts.length) - 6);
    const bars = pts.map((p, idx) => {
      const bh = Math.max(6, Math.round((p.v / max) * (h - 24)));
      const x = pad + idx * ((w - pad * 2) / pts.length) + 3;
      const y = h - 18 - bh;
      return `<rect x="${x.toFixed(1)}" y="${y}" width="${bw}" height="${bh}" rx="4" fill="var(--primary)" opacity="${idx === pts.length - 1 ? 1 : 0.72}"><title>${escapeHtml(p.label)}: ${p.v}</title></rect>`;
    }).join('');
    return `<svg class="mini-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-label="Trend chart">${bars}</svg>`;
  }

  function renderDetail(capId) {
    const cap = state.capabilities.find((c) => c.id === capId);
    if (!cap) { navigate('capabilities'); return; }
    $('#detail-title').textContent = `${cap.icon} ${cap.name}`;
    const host = $('#detail-content');
    host.innerHTML = '';

    // Description header
    const descP = document.createElement('p');
    descP.className = 'muted text-sm';
    descP.style.margin = '0';
    descP.textContent = cap.description;
    host.appendChild(descP);

    if (cap.kind === 'calculator') {
      renderCalculatorDetail(cap, host);
    } else if (cap.kind === 'timer') {
      renderTimerDetail(cap, host);
    } else if (cap.kind === 'checklist') {
      renderChecklistDetail(cap, host);
    } else {
      renderTrackerOrNotesDetail(cap, host);
    }
  }

  function renderCalculatorDetail(cap, host) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="form-grid cols-2" id="calc-fields">
        ${cap.fields.map((f) => renderFieldInput(f, 'calc_')).join('')}
      </div>
      <div class="calc-result mt-3">
        <div class="calc-result-label">${escapeHtml(cap.resultLabel || 'Result')}</div>
        <div class="calc-result-value" id="calc-main-out">—</div>
        <div class="calc-formula">${escapeHtml(cap.formula || '')}</div>
      </div>
      <div class="summary-row mt-3" id="calc-sec-out"></div>
      <div class="row-actions mt-3">
        <button type="button" class="btn btn-primary btn-sm" id="calc-save-btn">Save Result</button>
      </div>
    `;
    host.appendChild(card);

    const readVars = () => {
      const vars = {};
      cap.fields.forEach((f) => {
        const el = card.querySelector(`#calc_${f.key}`);
        vars[f.key] = el ? parseFloat(el.value) || 0 : 0;
      });
      return vars;
    };

    const recalc = () => {
      const vars = readVars();
      const val = safeEvalFormula(cap.formula, vars);
      card.querySelector('#calc-main-out').textContent = formatNumber(val, cap.resultUnit);
      const sec = card.querySelector('#calc-sec-out');
      sec.innerHTML = (cap.secondaryFormulas || []).map((sf) => {
        const sv = safeEvalFormula(sf.formula, vars);
        return `<div class="stat-box"><div class="stat-label">${escapeHtml(sf.label)}</div><div class="stat-value" style="font-size:17px;">${formatNumber(sv, sf.unit || '')}</div></div>`;
      }).join('');
    };

    card.querySelectorAll('input, select').forEach((el) => el.addEventListener('input', recalc));
    card.querySelector('#calc-save-btn').onclick = () => {
      const vars = readVars();
      const result = safeEvalFormula(cap.formula, vars);
      cap.entries.unshift({ id: uid('e'), ...vars, _result: result, createdAt: new Date().toISOString() });
      saveState();
      showToast('Result saved');
      renderDetail(cap.id);
    };
    recalc();

    if (cap.entries.length) {
      const hist = document.createElement('div');
      hist.className = 'card';
      hist.innerHTML = `<h3 class="card-title">Saved History</h3><div class="entry-list">${
        cap.entries.slice(0, 12).map((e) => `
          <div class="entry-item">
            <div class="entry-body">
              <div class="entry-primary">${formatNumber(e._result, cap.resultUnit)}</div>
              <div class="entry-secondary">${escapeHtml(cap.fields.map((f) => `${f.label}: ${e[f.key]}`).join(' · '))}</div>
            </div>
            <button type="button" class="icon-btn" data-del="${escapeHtml(e.id)}" aria-label="Delete">&times;</button>
          </div>`).join('')
      }</div>`;
      hist.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = () => {
          cap.entries = cap.entries.filter((e) => e.id !== b.getAttribute('data-del'));
          saveState();
          renderDetail(cap.id);
        };
      });
      host.appendChild(hist);
    }
  }

  function renderTimerDetail(cap, host) {
    if (timerRuntime.capId !== cap.id) {
      if (timerRuntime.interval) clearInterval(timerRuntime.interval);
      const mins = cap.defaultMinutes || 25;
      timerRuntime = { capId: cap.id, totalSec: mins * 60, remainingSec: mins * 60, running: false, interval: null };
    }
    const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    const card = document.createElement('div');
    card.className = 'card timer-face';
    card.innerHTML = `
      <div class="timer-presets">
        ${(cap.presets || [5, 15, 25, 45]).map((m) => `<button type="button" class="btn btn-secondary btn-sm" data-min="${m}">${m} min</button>`).join('')}
      </div>
      <div class="timer-digits" id="timer-digits">${fmt(timerRuntime.remainingSec)}</div>
      <div class="timer-controls">
        <button type="button" class="btn btn-primary" id="timer-toggle">${timerRuntime.running ? 'Pause' : 'Start'}</button>
        <button type="button" class="btn btn-secondary" id="timer-reset">Reset</button>
      </div>
    `;
    host.appendChild(card);

    const playChime = () => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(528, ctx.currentTime);
        g.gain.setValueAtTime(0.15, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(); osc.stop(ctx.currentTime + 0.85);
      } catch {}
      if (navigator.vibrate) navigator.vibrate([180, 90, 180]);
    };

    const tick = () => {
      timerRuntime.remainingSec--;
      const el = $('#timer-digits');
      if (el) el.textContent = fmt(Math.max(0, timerRuntime.remainingSec));
      if (timerRuntime.remainingSec <= 0) {
        clearInterval(timerRuntime.interval);
        timerRuntime.interval = null;
        timerRuntime.running = false;
        playChime();
        cap.entries.unshift({
          id: uid('e'),
          label: `${Math.round(timerRuntime.totalSec / 60)} min session`,
          minutes: Math.round(timerRuntime.totalSec / 60),
          createdAt: new Date().toISOString()
        });
        saveState();
        showToast('Session complete!');
        if (activeView === 'detail' && activeCapId === cap.id) renderDetail(cap.id);
      }
    };

    card.querySelectorAll('[data-min]').forEach((b) => {
      b.onclick = () => {
        if (timerRuntime.interval) clearInterval(timerRuntime.interval);
        const mins = Number(b.getAttribute('data-min'));
        timerRuntime = { capId: cap.id, totalSec: mins * 60, remainingSec: mins * 60, running: false, interval: null };
        renderDetail(cap.id);
      };
    });

    card.querySelector('#timer-toggle').onclick = () => {
      if (timerRuntime.running) {
        clearInterval(timerRuntime.interval);
        timerRuntime.interval = null;
        timerRuntime.running = false;
      } else {
        if (timerRuntime.remainingSec <= 0) timerRuntime.remainingSec = timerRuntime.totalSec;
        timerRuntime.running = true;
        timerRuntime.interval = setInterval(tick, 1000);
      }
      card.querySelector('#timer-toggle').textContent = timerRuntime.running ? 'Pause' : 'Start';
    };

    card.querySelector('#timer-reset').onclick = () => {
      if (timerRuntime.interval) clearInterval(timerRuntime.interval);
      timerRuntime.running = false;
      timerRuntime.interval = null;
      timerRuntime.remainingSec = timerRuntime.totalSec;
      card.querySelector('#timer-digits').textContent = fmt(timerRuntime.remainingSec);
      card.querySelector('#timer-toggle').textContent = 'Start';
    };

    if (cap.entries.length) {
      const log = document.createElement('div');
      log.className = 'card';
      const totalMins = cap.entries.reduce((a, b) => a + (Number(b.minutes) || 0), 0);
      log.innerHTML = `<div class="flex-between"><h3 class="card-title">Completed Sessions</h3><span class="cap-metric">${totalMins} min total</span></div>
        <div class="entry-list mt-2">${cap.entries.slice(0, 10).map((e) => `
          <div class="entry-item"><div class="entry-body"><div class="entry-primary">${escapeHtml(e.label)}</div><div class="entry-secondary">${formatRelativeDate(e.createdAt)}</div></div></div>`).join('')}</div>`;
      host.appendChild(log);
    }
  }

  function renderChecklistDetail(cap, host) {
    const done = cap.entries.filter((e) => e.done).length;
    const total = cap.entries.length;
    const pct = total ? Math.round((done / total) * 100) : 0;

    const prog = document.createElement('div');
    prog.className = 'card';
    prog.innerHTML = `
      <div class="flex-between text-sm"><strong>${done} of ${total} complete</strong><span class="cap-metric">${pct}%</span></div>
      <div class="progress-track mt-2"><div class="progress-fill" style="width:${pct}%"></div></div>
    `;
    host.appendChild(prog);

    const addCard = document.createElement('form');
    addCard.className = 'card';
    addCard.innerHTML = `
      <div class="form-grid cols-2">${cap.fields.map((f) => renderFieldInput(f, 'add_')).join('')}</div>
      <div class="row-actions mt-3">
        <button type="submit" class="btn btn-primary btn-sm">+ Add Item</button>
        ${done > 0 ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-clear-done">Clear Completed</button>` : ''}
      </div>
    `;
    addCard.onsubmit = (ev) => {
      ev.preventDefault();
      const entry = { id: uid('e'), done: false, createdAt: new Date().toISOString() };
      cap.fields.forEach((f) => {
        const el = addCard.querySelector(`#add_${f.key}`);
        entry[f.key] = f.type === 'number' ? parseFloat(el.value) || 0 : el.value.trim();
      });
      if (!entry[cap.primaryField]) return;
      cap.entries.unshift(entry);
      saveState();
      renderDetail(cap.id);
    };
    host.appendChild(addCard);

    const clearBtn = addCard.querySelector('#btn-clear-done');
    if (clearBtn) {
      clearBtn.onclick = () => {
        cap.entries = cap.entries.filter((e) => !e.done);
        saveState();
        renderDetail(cap.id);
      };
    }

    const list = document.createElement('div');
    list.className = 'entry-list';
    if (!cap.entries.length) {
      list.innerHTML = `<div class="empty-state card">Empty list — add your first item above or via Chat.</div>`;
    } else {
      cap.entries.forEach((e) => {
        const row = document.createElement('div');
        row.className = `entry-item ${e.done ? 'done' : ''}`;
        const secondary = cap.fields.filter((f) => f.key !== cap.primaryField && e[f.key]).map((f) => e[f.key]).join(' · ');
        row.innerHTML = `
          <button type="button" class="checkbox-btn ${e.done ? 'checked' : ''}" aria-label="Toggle complete">${e.done ? '✓' : ''}</button>
          <div class="entry-body">
            <div class="entry-primary">${escapeHtml(e[cap.primaryField] || '')}</div>
            ${secondary ? `<div class="entry-secondary">${escapeHtml(secondary)}</div>` : ''}
          </div>
          <button type="button" class="icon-btn" aria-label="Delete item">&times;</button>
        `;
        row.querySelector('.checkbox-btn').onclick = () => {
          e.done = !e.done;
          saveState();
          renderDetail(cap.id);
        };
        row.querySelector('.icon-btn').onclick = () => {
          cap.entries = cap.entries.filter((x) => x.id !== e.id);
          saveState();
          renderDetail(cap.id);
        };
        list.appendChild(row);
      });
    }
    host.appendChild(list);
  }

  function renderTrackerOrNotesDetail(cap, host) {
    // Summary Row
    if (cap.kind === 'tracker' && cap.metricField) {
      const vals = cap.entries.map((e) => Number(e[cap.metricField])).filter(Number.isFinite);
      const sum = vals.reduce((a, b) => a + b, 0);
      const avg = vals.length ? sum / vals.length : 0;
      const stats = document.createElement('div');
      stats.className = 'summary-row';
      stats.innerHTML = `
        <div class="stat-box"><div class="stat-label">Total</div><div class="stat-value">${formatNumber(sum, cap.metricUnit)}</div></div>
        <div class="stat-box"><div class="stat-label">Average</div><div class="stat-value">${formatNumber(avg, cap.metricUnit)}</div></div>
        <div class="stat-box"><div class="stat-label">Entries</div><div class="stat-value">${cap.entries.length}</div></div>
      `;
      host.appendChild(stats);

      const chartSvg = buildMiniChartSvg(cap);
      if (chartSvg) {
        const cCard = document.createElement('div');
        cCard.className = 'card';
        cCard.innerHTML = `<div class="text-xs muted" style="margin-bottom:4px;font-weight:600;">RECENT TREND</div>${chartSvg}`;
        host.appendChild(cCard);
      }
    }

    // Add Entry Form
    const form = document.createElement('form');
    form.className = 'card';
    form.innerHTML = `
      <h3 class="card-title" style="margin-bottom:10px;">Add Entry</h3>
      <div class="form-grid cols-2">${cap.fields.map((f) => renderFieldInput(f, 'ent_')).join('')}</div>
      <div class="row-actions mt-3">
        <button type="submit" class="btn btn-primary btn-sm">Save Entry</button>
      </div>
    `;
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const entry = { id: uid('e'), createdAt: new Date().toISOString() };
      cap.fields.forEach((f) => {
        const el = form.querySelector(`#ent_${f.key}`);
        if (!el) return;
        if (f.type === 'number') entry[f.key] = parseFloat(el.value) || 0;
        else if (f.type === 'boolean') entry[f.key] = el.value === 'true';
        else entry[f.key] = el.value.trim();
      });
      cap.entries.unshift(entry);
      saveState();
      showToast('Entry saved');
      renderDetail(cap.id);
    };
    host.appendChild(form);

    // Entries List
    const list = document.createElement('div');
    list.className = 'entry-list';
    if (!cap.entries.length) {
      list.innerHTML = `<div class="empty-state card">No entries yet. Add one above or tell Advik in Chat.</div>`;
    } else {
      cap.entries.forEach((e) => {
        const row = document.createElement('div');
        row.className = 'entry-item';
        const metaParts = cap.fields
          .filter((f) => f.key !== cap.primaryField && f.key !== cap.metricField && e[f.key] !== undefined && e[f.key] !== '')
          .map((f) => String(e[f.key]));
        const metricHtml = cap.metricField && e[cap.metricField] !== undefined
          ? `<div class="entry-num">${formatNumber(e[cap.metricField], cap.metricUnit)}</div>`
          : '';
        row.innerHTML = `
          <div class="entry-body">
            <div class="entry-primary">${escapeHtml(e[cap.primaryField] ?? 'Entry')}</div>
            <div class="entry-secondary">${escapeHtml(metaParts.join(' · ') || formatRelativeDate(e.createdAt))}</div>
          </div>
          ${metricHtml}
          <button type="button" class="icon-btn" aria-label="Delete">&times;</button>
        `;
        row.querySelector('.icon-btn').onclick = () => {
          cap.entries = cap.entries.filter((x) => x.id !== e.id);
          saveState();
          renderDetail(cap.id);
        };
        list.appendChild(row);
      });
    }
    host.appendChild(list);
  }

  /* ---------------- Capability Spec Editor / Manual Creator ---------------- */
  function openSpecModal(cap) {
    const isNew = !cap;
    const initial = cap ? structuredClone(cap) : {
      name: 'My Custom Capability',
      icon: '✨',
      description: 'Describe what this tracks or computes.',
      kind: 'tracker',
      fields: [
        { key: 'title', label: 'Item', type: 'text', required: true },
        { key: 'value', label: 'Amount', type: 'number' },
        { key: 'date', label: 'Date', type: 'date', default: 'today' }
      ]
    };
    const body = `
      <div class="field">
        <label for="spec-json">Declarative Capability Spec (JSON)</label>
        <textarea id="spec-json" class="mono" rows="16">${escapeHtml(JSON.stringify(initial, null, 2))}</textarea>
        <span class="field-hint">Supported kinds: <code>tracker</code>, <code>checklist</code>, <code>calculator</code>, <code>notes</code>, <code>timer</code></span>
      </div>
      <div id="spec-err" class="text-xs" style="color:var(--danger);margin-top:6px;"></div>
    `;
    const buttons = [];
    if (!isNew) {
      buttons.push({
        label: 'Export JSON',
        cls: 'btn-secondary btn-sm',
        onClick: () => downloadJson(cap, `${slugify(cap.name)}.advik.json`)
      });
    }
    buttons.push({ label: 'Cancel', cls: 'btn-secondary btn-sm', onClick: closeModal });
    buttons.push({
      label: isNew ? 'Create' : 'Save Spec',
      cls: 'btn-primary btn-sm',
      onClick: () => {
        try {
          const parsed = JSON.parse($('#spec-json').value);
          const norm = normalizeCapability(parsed, state.settings.currency);
          if (isNew) {
            state.capabilities.unshift(norm);
            saveState();
            closeModal();
            navigate('detail', norm.id);
            showToast(`Created ${norm.name}`);
          } else {
            const idx = state.capabilities.findIndex((c) => c.id === cap.id);
            if (idx >= 0) {
              norm.id = cap.id;
              norm.entries = cap.entries;
              norm.version = (cap.version || 1) + 1;
              state.capabilities[idx] = norm;
            }
            saveState();
            closeModal();
            renderDetail(cap.id);
            renderCapabilities();
            showToast('Spec updated');
          }
        } catch (err) {
          $('#spec-err').textContent = err.message;
        }
      }
    });
    openModal(isNew ? 'New Capability Spec' : `Inspect: ${cap.name}`, body, buttons);
  }

  function downloadJson(obj, filename) {
    const json = JSON.stringify(obj, null, 2);
    if (typeof window !== 'undefined' && window.AdvikNative && typeof window.AdvikNative.shareText === 'function') {
      window.AdvikNative.shareText(filename, json);
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ---------------- Settings ---------------- */
  function populateSettingsForm() {
    $('#set-mode').value = state.settings.mode;
    $('#set-endpoint').value = state.settings.endpoint;
    $('#set-model').value = state.settings.model;
    $('#set-apikey').value = state.settings.apiKey;
    $('#set-user-name').value = state.settings.userName;
    $('#set-currency').value = state.settings.currency;
    $('#set-memory').value = state.settings.memory;
    $('#set-theme').value = state.settings.theme;
    renderOnDeviceManager();
  }

  function saveSettingsFromForm() {
    state.settings.mode = $('#set-mode').value;
    state.settings.endpoint = normalizeBaseUrl($('#set-endpoint').value);
    state.settings.model = $('#set-model').value.trim();
    state.settings.apiKey = $('#set-apikey').value.trim();
    state.settings.userName = $('#set-user-name').value.trim();
    state.settings.currency = $('#set-currency').value.trim() || '₹';
    state.settings.memory = $('#set-memory').value.trim();
    state.settings.theme = $('#set-theme').value;
    saveState();
    applyTheme();
    updateStatusUI();
    showToast('Settings saved');
  }

  /* ---------------- Voice Input (Android Chrome Web Speech) ---------------- */
  function initVoice() {
    const btn = $('#btn-voice');
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      btn.style.display = 'none';
      return;
    }
    let rec = null;
    let listening = false;
    btn.onclick = () => {
      if (listening && rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.onstart = () => { listening = true; btn.classList.add('recording'); showToast('Listening...'); };
      rec.onend = () => { listening = false; btn.classList.remove('recording'); };
      rec.onerror = () => { listening = false; btn.classList.remove('recording'); };
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          const input = $('#chat-input');
          input.value = (input.value ? input.value + ' ' : '') + transcript;
          input.focus();
        }
      };
      rec.start();
    };
  }

  /* ---------------- Event Wiring ---------------- */
  function init() {
    applyTheme();
    renderChat();
    renderCapabilities();
    updateStatusUI();
    initVoice();

    // Navigation
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-nav')));
    });

    $('#llm-status-btn').onclick = () => navigate('settings');
    $('#btn-clear-chat').onclick = () => {
      if (!state.messages.length) return;
      state.messages = [];
      saveState();
      renderChat();
      navigate('chat');
      showToast('Started a fresh chat');
    };

    // Chat form
    const input = $('#chat-input');
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        sendMessage(input.value);
      }
    });
    $('#chat-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      sendMessage(input.value);
    });

    // Capabilities actions
    $('#btn-new-cap').onclick = () => openSpecModal(null);
    $('#btn-detail-back').onclick = () => navigate('capabilities');
    $('#btn-detail-inspect').onclick = () => {
      const cap = state.capabilities.find((c) => c.id === activeCapId);
      if (cap) openSpecModal(cap);
    };
    $('#btn-detail-delete').onclick = () => {
      const cap = state.capabilities.find((c) => c.id === activeCapId);
      if (!cap) return;
      openModal(
        `Delete ${cap.name}?`,
        `<p class="muted text-sm" style="margin:0;">This removes <strong>${escapeHtml(cap.name)}</strong> and its ${cap.entries.length} local records.</p>`,
        [
          { label: 'Cancel', cls: 'btn-secondary btn-sm', onClick: closeModal },
          {
            label: 'Delete',
            cls: 'btn-danger btn-sm',
            onClick: () => {
              state.capabilities = state.capabilities.filter((c) => c.id !== cap.id);
              saveState();
              closeModal();
              navigate('capabilities');
              showToast(`Deleted ${cap.name}`);
            }
          }
        ]
      );
    };

    // File import handling
    const fileInput = $('#hidden-file-input');
    let importMode = 'cap';
    $('#btn-import-cap').onclick = () => { importMode = 'cap'; fileInput.value = ''; fileInput.click(); };
    $('#btn-import-all').onclick = () => { importMode = 'backup'; fileInput.value = ''; fileInput.click(); };
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (importMode === 'backup') {
          if (!Array.isArray(data.capabilities)) throw new Error('Invalid backup file');
          state.capabilities = data.capabilities.map((c) => normalizeCapability(c, state.settings.currency));
          if (data.settings) state.settings = { ...state.settings, ...data.settings };
          saveState();
          applyTheme();
          renderCapabilities();
          populateSettingsForm();
          showToast('Backup restored');
        } else {
          const cap = normalizeCapability(data, state.settings.currency);
          if (state.capabilities.some((c) => c.id === cap.id)) cap.id = `${cap.id}_${uid('x')}`;
          state.capabilities.unshift(cap);
          saveState();
          renderCapabilities();
          showToast(`Imported ${cap.name}`);
        }
      } catch (err) {
        showToast(`Import failed: ${err.message}`);
      }
    };

    // Settings
    $('#btn-save-settings').onclick = saveSettingsFromForm;
    $('#set-theme').onchange = () => {
      state.settings.theme = $('#set-theme').value;
      applyTheme();
      saveState();
    };
    $('#btn-test-llm').onclick = async () => {
      saveSettingsFromForm();
      const out = $('#llm-test-result');
      out.textContent = 'Checking local LLM endpoint...';
      out.style.color = 'var(--text-muted)';
      try {
        const ids = await testAndDetectModels();
        const dl = $('#detected-models');
        dl.innerHTML = ids.map((id) => `<option value="${escapeHtml(id)}"></option>`).join('');
        if (ids.length && !$('#set-model').value) $('#set-model').value = ids[0];
        out.textContent = ids.length
          ? `Connected! Detected ${ids.length} model(s): ${ids.slice(0, 5).join(', ')}`
          : 'Connected, but no models were listed. Load a model in Ollama/LM Studio.';
        out.style.color = 'var(--success)';
      } catch (err) {
        state.llmStatus = { ...state.llmStatus, state: 'error', label: 'Offline Fallback' };
        updateStatusUI();
        out.textContent = `Could not connect: ${err.message}. Check that advik_server.py and Ollama/LM Studio are running.`;
        out.style.color = 'var(--danger)';
      }
    };

    $('#btn-export-all').onclick = () => {
      downloadJson({ settings: state.settings, capabilities: state.capabilities, exportedAt: new Date().toISOString() }, `advik-backup-${todayISO()}.json`);
      showToast('Backup exported');
    };

    $('#btn-reset-all').onclick = () => {
      openModal(
        'Reset Advik?',
        '<p class="muted text-sm" style="margin:0;">This clears all custom capabilities, entries, and chat history stored in this browser.</p>',
        [
          { label: 'Cancel', cls: 'btn-secondary btn-sm', onClick: closeModal },
          {
            label: 'Reset',
            cls: 'btn-danger btn-sm',
            onClick: () => {
              localStorage.removeItem(STORAGE_KEY);
              state = createDefaultState();
              saveState();
              closeModal();
              renderChat();
              renderCapabilities();
              populateSettingsForm();
              updateStatusUI();
              navigate('chat');
              showToast('Advik reset');
            }
          }
        ]
      );
    };

    // Modal close
    $('#modal-close').onclick = closeModal;
    $('#modal-backdrop').addEventListener('click', (ev) => {
      if (ev.target === $('#modal-backdrop')) closeModal();
    });

    // Android Back button navigation handler
    window.__advikBack = () => {
      if ($('#modal-backdrop').classList.contains('open')) {
        closeModal();
        return true;
      }
      if (activeView === 'detail') {
        navigate('capabilities');
        return true;
      }
      if (activeView !== 'chat') {
        navigate('chat');
        return true;
      }
      return false;
    };

    // On-device model manager controls
    if ($('#btn-import-gguf')) {
      $('#btn-import-gguf').onclick = () => {
        if (hasOnDeviceEngine()) window.AdvikNative.importLocalModel();
      };
    }
    if ($('#btn-unload-gguf')) {
      $('#btn-unload-gguf').onclick = () => {
        if (hasOnDeviceEngine()) {
          window.AdvikNative.unloadLocalModel();
          state.llmStatus = { ...state.llmStatus, state: 'offline', label: 'Offline Builder' };
          setTimeout(() => { renderOnDeviceManager(); updateStatusUI(); }, 200);
          showToast('Model unloaded from RAM');
        }
      };
    }
    if ($('#btn-cancel-dl')) {
      $('#btn-cancel-dl').onclick = () => {
        if (hasOnDeviceEngine()) window.AdvikNative.cancelDownload();
      };
    }

    // Auto-load saved on-device model on startup when inside standalone APK
    if (hasOnDeviceEngine() && state.settings.mode !== 'offline' && state.settings.mode !== 'local') {
      const installed = listOnDeviceModels();
      const target = state.settings.onDeviceModel && installed.some((m) => m.name === state.settings.onDeviceModel)
        ? state.settings.onDeviceModel
        : (installed[0]?.name || '');
      if (target) {
        loadOnDeviceModelUI(target, true).catch(() => {});
      }
    }

    // Background silent probe for Advik proxy when in auto mode
    if (state.settings.mode !== 'offline' && state.settings.endpoint.startsWith('/') && !isAndroidApk()) {
      testAndDetectModels().catch(() => {});
    }

    // Register service worker (only on http/https)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
