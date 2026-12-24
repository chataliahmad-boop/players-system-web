(function () {
  'use strict';

  const BRANDING_CACHE_KEY = 'pfa_cached_branding_v1';
  const THEME_STORAGE_KEY = 'pfa_theme_v1';

  const initialHashParams = new URLSearchParams(
    window.location.hash ? window.location.hash.slice(1) : ''
  );
  const initialSearchParams = new URLSearchParams(window.location.search || '');
  const initialAuthType = initialHashParams.get('type') || initialSearchParams.get('type') || '';
  const initialAuthError =
    initialHashParams.get('error_description') ||
    initialSearchParams.get('error_description') ||
    initialHashParams.get('error') ||
    initialSearchParams.get('error') ||
    '';

  const cfg = window.APP_CONFIG || {};
  const EXPORT_BATCH_SIZE = 500;
  const DEFAULT_NATIONAL_ID_LENGTH = 9;
  const DEFAULT_AGE_CATEGORIES = [
    { name: 'مصنف', from_year: 1960, to_year: 2006 },
    { name: 'شباب', from_year: 2007, to_year: 2008 },
    { name: 'فتيان', from_year: 2009, to_year: 2010 },
    { name: 'ناشئين', from_year: 2011, to_year: 2012 },
    { name: 'أشبال', from_year: 2013, to_year: 2014 },
    { name: 'براعم', from_year: 2015, to_year: 2030 }
  ];
  const DEFAULT_ACADEMY_AGE_CATEGORIES = [
    { name: 'ناشئين', from_year: 2010, to_year: 2011 },
    { name: 'أشبال', from_year: 2012, to_year: 2014 },
    { name: 'براعم', from_year: 2015, to_year: 2030 }
  ];

  const ROLE_LABELS = {
    admin: 'مدير النظام',
    editor: 'محرّر بيانات',
    viewer: 'مشاهد فقط'
  };
  const TABLE_LABELS = {
    players: 'اللاعبون',
    movements: 'الحركات',
    academies: 'الأكاديميات',
    academy_players: 'لاعبو الأكاديميات',
    academy_movements: 'حركات الأكاديميات'
  };
  const ACTION_LABELS = {
    INSERT: 'إضافة',
    UPDATE: 'تعديل',
    DELETE: 'حذف'
  };
  const TAB_TITLES = {
    home: 'الرئيسية',
    players: 'سجل اللاعبين',
    movements: 'الحركات والانتقالات',
    clubs: 'الأندية',
    roster: 'كشف نادي للطباعة',
    academies: 'الأكاديميات',
    'academy-players': 'لاعبو الأكاديميات',
    'academy-movements': 'حركات الأكاديميات',
    'academy-roster': 'كشف أكاديمية للطباعة',
    stats: 'الإحصائيات التفصيلية',
    audit: 'سجل التعديلات',
    settings: 'إعدادات النظام'
  };

  const ALLOWED_SORT_COLS = {
    players: new Set(['id', 'player_code', 'full_name', 'national_id', 'birth_date', 'registered_category', 'division', 'current_club_id']),
    movements: new Set(['id', 'movement_date', 'player_name', 'movement_type', 'status']),
    'academy-players': new Set(['id', 'player_code', 'full_name', 'national_id', 'birth_date', 'registered_category', 'current_academy_id']),
    'academy-movements': new Set(['id', 'movement_date', 'player_name', 'movement_type', 'status'])
  };

  const state = {
    session: null,
    profile: null,
    settings: null,
    clubs: [],
    clubsById: new Map(),
    academies: [],
    academiesById: new Map(),
    profilesById: new Map(),
    activeTab: 'home',
    homeActivityTrack: 'clubs',
    playersPage: 1,
    playersPageSize: Number(cfg.DEFAULT_PAGE_SIZE) || 25,
    playersTotal: 0,
    playersRows: new Map(),
    movementsPage: 1,
    movementsPageSize: 25,
    movementsTotal: 0,
    movementsRows: new Map(),
    academyPlayersPage: 1,
    academyPlayersPageSize: Number(cfg.DEFAULT_PAGE_SIZE) || 25,
    academyPlayersTotal: 0,
    academyPlayersRows: new Map(),
    academyMovementsPage: 1,
    academyMovementsPageSize: 25,
    academyMovementsTotal: 0,
    academyMovementsRows: new Map(),
    auditPage: 1,
    auditPageSize: 25,
    auditTotal: 0,
    auditRows: new Map(),
    sort: {
      players: { col: 'id', asc: false },
      movements: { col: 'movement_date', asc: false },
      'academy-players': { col: 'id', asc: false },
      'academy-movements': { col: 'movement_date', asc: false }
    },
    rosterRows: [],
    rosterClubName: '',
    rosterIncludeClub: false,
    academyRosterRows: [],
    academyRosterName: '',
    academyRosterIncludeName: false,
    selectedMovementPlayer: null,
    selectedAcademyMovementPlayer: null,
    currentDetailAcademyPlayerId: null,
    importTrack: 'clubs',
    importReadyRows: [],
    realtimeChannel: null,
    refreshTimer: null,
    isPasswordRecovery: !initialAuthError && initialAuthType === 'recovery',
    emailVerifiedRedirect: !initialAuthError && (initialAuthType === 'signup' || initialAuthType === 'email'),
    nextAuthBanner: null
  };

  const el = (id) => document.getElementById(id);

  const isConfigured =
    cfg.SUPABASE_URL &&
    cfg.SUPABASE_KEY &&
    !cfg.SUPABASE_KEY.includes('ضع_هنا');

  const db = isConfigured
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY)
    : null;

  // --- أدوات مساعدة ---
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeArabic(input) {
    if (!input) return '';
    const map = {
      'أ': 'ا',
      'إ': 'ا',
      'آ': 'ا',
      'ٱ': 'ا',
      'ؤ': 'و',
      'ئ': 'ي',
      'ى': 'ي',
      'ة': 'ه'
    };
    return String(input)
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱؤئىة]/g, (ch) => map[ch] || ch)
      .replace(/\s+/g, ' ')
      .trim();
  }

  function sanitizeFilter(val) {
    return String(val || '')
      .replace(/[,()%*\\"]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function buildSmartSearchOr(raw) {
    const clean = sanitizeFilter(raw);
    if (!clean) return '';
    const orParts = canEdit()
      ? [`national_id.ilike.%${clean}%`, `player_code.ilike.%${clean}%`]
      : [`player_code.ilike.%${clean}%`];
    const norm = normalizeArabic(clean);
    if (norm) {
      const tokens = norm.split(' ').filter(Boolean);
      if (tokens.length > 1) {
        orParts.push(`and(${tokens.map((t) => `normalized_name.ilike.%${t}%`).join(',')})`);
      } else {
        orParts.push(`normalized_name.ilike.%${norm}%`);
      }
    }
    return orParts.join(',');
  }

  function buildMovementSearchOr(raw) {
    const clean = sanitizeFilter(raw);
    if (!clean) return '';
    const tokens = clean.split(' ').filter(Boolean);
    const nameExpr =
      tokens.length > 1
        ? `and(${tokens.map((t) => `player_name.ilike.%${t}%`).join(',')})`
        : `player_name.ilike.%${clean}%`;
    return canEdit() ? `${nameExpr},national_id.ilike.%${clean}%` : nameExpr;
  }

  function applyCombinedOrFilter(query, searchOr, extraOr) {
    if (searchOr && extraOr) {
      return query.or(`and(or(${searchOr}),or(${extraOr}))`);
    }
    if (searchOr) return query.or(searchOr);
    if (extraOr) return query.or(extraOr);
    return query;
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDateTime(iso) {
    if (!iso) return '-';
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  }

  function formatIdLengthLabel(n) {
    if (n === 1) return 'خانة واحدة';
    if (n === 2) return 'خانتين';
    if (n >= 3 && n <= 10) return `${n} خانات`;
    return `${n} خانة`;
  }

  function getNationalIdLength() {
    const n = Number(state.settings && state.settings.national_id_length);
    return Number.isInteger(n) && n >= 1 && n <= 30 ? n : DEFAULT_NATIONAL_ID_LENGTH;
  }

  function normalizeAgeCategories(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => ({
        name: String(item && item.name != null ? item.name : '').trim(),
        from_year: Number(item && item.from_year),
        to_year: Number(item && item.to_year)
      }))
      .filter((item) => item.name && Number.isInteger(item.from_year) && Number.isInteger(item.to_year));
  }

  function getActiveAgeCategories() {
    if (state.settings && Array.isArray(state.settings.age_categories)) {
      return normalizeAgeCategories(state.settings.age_categories);
    }
    return DEFAULT_AGE_CATEGORIES;
  }

  function getActiveAcademyAgeCategories() {
    if (state.settings && Array.isArray(state.settings.academy_age_categories)) {
      const normalized = normalizeAgeCategories(state.settings.academy_age_categories);
      if (normalized.length) return normalized;
    }
    return DEFAULT_ACADEMY_AGE_CATEGORIES;
  }

  function getBirthYear(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
    if (!m) return null;
    const y = Number(m[1]);
    return y >= 1900 && y <= 2100 ? y : null;
  }

  function findCategoryByBirthDate(dateStr, categories = null) {
    const year = getBirthYear(dateStr);
    if (!year) return null;
    const list = Array.isArray(categories) ? categories : getActiveAgeCategories();
    return list.find((cat) => year >= cat.from_year && year <= cat.to_year) || null;
  }

  function findAcademyCategoryByBirthDate(dateStr, categories = null) {
    const year = getBirthYear(dateStr);
    if (!year) return null;
    const list = Array.isArray(categories) ? categories : getActiveAcademyAgeCategories();
    return list.find((cat) => year >= cat.from_year && year <= cat.to_year) || null;
  }

  function syncAcademyLabelsFromSettings() {
    const cats = getActiveAcademyAgeCategories();
    const minYear = cats.length ? Math.min(...cats.map((c) => c.from_year)) : null;
    const badgeLabel = minYear ? `${minYear}+ بدون درجات` : 'بدون درجات';

    if (el('home-academy-badge')) el('home-academy-badge').textContent = badgeLabel;

    const acCatFilter = el('academy-player-category-filter');
    if (acCatFilter && acCatFilter.options.length) {
      acCatFilter.options[0].textContent = minYear ? `كل الفئات (${minYear}+)` : 'كل الفئات';
    }

    const acRosterCatFilter = el('academy-roster-category-filter');
    if (acRosterCatFilter && acRosterCatFilter.options.length) {
      acRosterCatFilter.options[0].textContent = minYear ? `كل الفئات (${minYear}+)` : 'كل الفئات';
    }

    const birthInput = el('ap-birth-date');
    if (birthInput) {
      birthInput.placeholder = minYear ? `مواليد ${minYear} فما فوق` : 'تاريخ الميلاد';
    }
  }

  function refreshCategoriesDatalist() {
    const names = new Set();
    getActiveAgeCategories().forEach((c) => {
      if (c.name) names.add(c.name);
    });
    if (state.settings && Array.isArray(state.settings.categories)) {
      state.settings.categories.forEach((c) => {
        const trimmed = String(c || '').trim();
        if (trimmed) names.add(trimmed);
      });
    }
    const list = Array.from(names);

    const catList = el('categories-datalist');
    if (catList) {
      catList.innerHTML = list.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    }

    const optionsHtml =
      '<option value="">كل الفئات</option>' +
      list.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    ['player-category-filter', 'roster-category-filter'].forEach((id) => {
      const select = el(id);
      if (!select) return;
      const prev = select.value;
      select.innerHTML = optionsHtml;
      if ([...select.options].some((o) => o.value === prev)) select.value = prev;
    });

    const academyCats = getActiveAcademyAgeCategories();
    const academyNames = Array.from(new Set(academyCats.map((c) => c.name).filter(Boolean)));
    const acList = el('academy-categories-datalist');
    if (acList) {
      acList.innerHTML = academyNames.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    }
    const academyOptionsHtml =
      '<option value="">كل الفئات</option>' +
      academyNames.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    ['academy-player-category-filter', 'academy-roster-category-filter'].forEach((id) => {
      const select = el(id);
      if (!select) return;
      const prev = select.value;
      select.innerHTML = academyOptionsHtml;
      if ([...select.options].some((o) => o.value === prev)) select.value = prev;
    });

    syncAcademyLabelsFromSettings();
  }

  function applyBirthDateCategoryAutoFill() {
    const birthDate = el('p-birth-date').value;
    const hint = el('p-category-hint');
    if (!birthDate) {
      if (hint) hint.textContent = '';
      return;
    }
    const year = getBirthYear(birthDate);
    if (!year) {
      if (hint) hint.textContent = '';
      return;
    }
    const matched = findCategoryByBirthDate(birthDate);
    if (matched) {
      el('p-category').value = matched.name;
      if (hint) hint.textContent = `تلقائياً حسب سنة الميلاد ${year} (${matched.from_year}–${matched.to_year}).`;
    } else if (hint) {
      hint.textContent = `لا توجد فئة مطابقة لسنة ${year} في الإعدادات — يمكنك كتابتها يدوياً.`;
    }
  }

  function applyAcademyBirthDateCategoryAutoFill() {
    const birthDate = el('ap-birth-date').value;
    const hint = el('ap-category-hint');
    if (!birthDate) {
      if (hint) hint.textContent = '';
      return;
    }
    const year = getBirthYear(birthDate);
    if (!year) {
      if (hint) hint.textContent = '';
      return;
    }
    const cats = getActiveAcademyAgeCategories();
    const minYear = cats.length ? Math.min(...cats.map((c) => c.from_year)) : null;
    const matched = findAcademyCategoryByBirthDate(birthDate, cats);
    if (matched) {
      el('ap-category').value = matched.name;
      if (hint) hint.textContent = `تلقائياً حسب سنة الميلاد ${year} (${matched.from_year}–${matched.to_year}).`;
    } else if (hint) {
      hint.textContent = minYear && year < minYear
        ? `تنبيه: مواليد ${year} أقل من الحد المعتمد للأكاديميات (${minYear}+) — يمكنك إدخال الفئة يدوياً.`
        : `لا توجد فئة مطابقة لسنة ${year} في إعدادات الأكاديميات.`;
    }
  }

  function clubName(id) {
    if (id === null || id === undefined || id === '') return '-';
    const c = state.clubsById.get(Number(id));
    return c ? c.name : `#${id}`;
  }

  function academyName(id) {
    if (id === null || id === undefined || id === '') return '-';
    const a = state.academiesById.get(Number(id));
    return a ? a.name : `#${id}`;
  }

  function canEdit() {
    return state.profile && (state.profile.role === 'admin' || state.profile.role === 'editor');
  }

  function isAdmin() {
    return state.profile && state.profile.role === 'admin';
  }

  function formatNationalIdForDisplay(nationalId) {
    const val = String(nationalId ?? '').trim();
    if (!val) return '-';
    if (canEdit()) return val;
    return '•••••••••';
  }

  function formatBirthDateForDisplay(birthDate) {
    const val = String(birthDate ?? '').trim();
    if (!val) return '-';
    if (canEdit()) return val;
    const year = getBirthYear(val);
    if (year) return String(year);
    const match = /\b(19|20)\d{2}\b/.exec(val);
    return match ? match[0] : '-';
  }

  function evaluatePasswordStrength(pw) {
    const val = String(pw || '');
    if (!val) return { level: 0, label: '' };
    let score = 0;
    if (val.length >= 8) score++;
    if (val.length >= 12) score++;
    if (/[a-z]/.test(val) && /[A-Z]/.test(val)) score++;
    if (/\d/.test(val) && /[^A-Za-z0-9]/.test(val)) score++;
    const level = Math.max(1, Math.min(4, score));
    const labels = ['', 'قوة كلمة المرور: ضعيفة', 'قوة كلمة المرور: متوسطة', 'قوة كلمة المرور: جيدة', 'قوة كلمة المرور: قوية'];
    return { level, label: labels[level] };
  }

  function bindPasswordStrength(inputId, meterId) {
    const input = el(inputId);
    const meter = el(meterId);
    if (!input || !meter) return;
    const update = () => {
      const { level, label } = evaluatePasswordStrength(input.value);
      meter.dataset.level = String(level);
      meter.classList.toggle('hidden', level === 0);
      const txt = meter.querySelector('.pw-strength-text');
      if (txt) txt.textContent = label;
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  // --- الوضع الداكن / الفاتح اليدوي ---
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    if (isDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {}
    const iconUse = el('theme-toggle-icon') && el('theme-toggle-icon').querySelector('use');
    if (iconUse) {
      iconUse.setAttribute('href', isDark ? '#i-sun' : '#i-moon');
    }
    const btn = el('btn-theme-toggle');
    if (btn) {
      btn.title = isDark ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن';
      btn.setAttribute('aria-label', btn.title);
    }
  }

  function initTheme() {
    let saved = 'light';
    try {
      if (localStorage.getItem(THEME_STORAGE_KEY) === 'dark') saved = 'dark';
    } catch {}
    applyTheme(saved);
  }

  function toggleTheme() {
    const currentlyDark = document.documentElement.getAttribute('data-theme') === 'dark';
    applyTheme(currentlyDark ? 'light' : 'dark');
  }

  // --- توليد كود لاعب تلقائياً (PFA-YYYY-XXXX) ---
  async function generateUniquePlayerCode(inputId, btnId) {
    const input = el(inputId);
    if (!input) return;
    const btn = btnId ? el(btnId) : null;
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '...';
    }

    try {
      const year = new Date().getFullYear();
      const prefix = `PFA-${year}-`;
      let nextNum = 1;

      if (db) {
        const [clubRes, acRes] = await Promise.all([
          db.from('players').select('player_code').like('player_code', `${prefix}%`).order('player_code', { ascending: false }).limit(25),
          db.from('academy_players').select('player_code').like('player_code', `${prefix}%`).order('player_code', { ascending: false }).limit(25)
        ]);

        const allCodes = [
          ...((clubRes.data || []).map((r) => r.player_code)),
          ...((acRes.data || []).map((r) => r.player_code))
        ];

        const re = new RegExp(`^PFA-${year}-(\\d+)$`);
        let maxNum = 0;
        allCodes.forEach((code) => {
          const m = re.exec(String(code || '').trim());
          if (m) {
            const n = Number(m[1]);
            if (n > maxNum) maxNum = n;
          }
        });
        nextNum = maxNum + 1;

        for (let attempt = 0; attempt < 10; attempt++) {
          const candidate = `${prefix}${String(nextNum).padStart(4, '0')}`;
          const [c1, c2] = await Promise.all([
            db.from('players').select('id').eq('player_code', candidate).maybeSingle(),
            db.from('academy_players').select('id').eq('player_code', candidate).maybeSingle()
          ]);
          if (!c1.data && !c2.data) {
            input.value = candidate;
            showToast(`تم توليد كود اللاعب: ${candidate}`, 'success');
            return;
          }
          nextNum = Math.floor(1000 + Math.random() * 9000);
        }
      }

      const fallback = `${prefix}${String(Math.floor(1000 + Math.random() * 9000))}`;
      input.value = fallback;
      showToast(`تم توليد كود اللاعب: ${fallback}`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر توليد كود اللاعب'), 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || 'توليد';
      }
    }
  }

  // --- الترتيب التفاعلي لأعمدة الجداول ---
  function updateSortHeaders(tableKey) {
    const s = state.sort[tableKey];
    if (!s) return;
    document.querySelectorAll(`th.sortable-th[data-sort-table="${tableKey}"]`).forEach((th) => {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.dataset.sortCol === s.col) {
        th.classList.add(s.asc ? 'sort-asc' : 'sort-desc');
      }
    });
  }

  function toggleTableSort(tableKey, col) {
    if (!ALLOWED_SORT_COLS[tableKey] || !ALLOWED_SORT_COLS[tableKey].has(col)) return;
    if (col === 'national_id' && !canEdit()) return;

    const current = state.sort[tableKey];
    if (current.col === col) {
      current.asc = !current.asc;
    } else {
      current.col = col;
      current.asc = !(col === 'movement_date' || col === 'birth_date');
    }
    updateSortHeaders(tableKey);

    if (tableKey === 'players') {
      state.playersPage = 1;
      loadPlayers();
    } else if (tableKey === 'movements') {
      state.movementsPage = 1;
      loadMovements();
    } else if (tableKey === 'academy-players') {
      state.academyPlayersPage = 1;
      loadAcademyPlayers();
    } else if (tableKey === 'academy-movements') {
      state.academyMovementsPage = 1;
      loadAcademyMovements();
    }
  }

  function showToast(message, type = 'info') {
    const box = el('toast-container');
    const item = document.createElement('div');
    item.className = `toast toast-${type}`;
    item.textContent = message;
    box.appendChild(item);
    setTimeout(() => item.remove(), 4200);
  }

  function debounce(fn, wait = 400) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function formatDbError(err, fallback = 'حدث خطأ أثناء تنفيذ العملية') {
    if (!err) return fallback;
    if (err.code === '23505') {
      const msg = `${err.message || ''} ${err.details || ''}`.toLowerCase();
      if (msg.includes('national_id')) return 'رقم الهوية مسجّل مسبقاً للاعب آخر.';
      if (msg.includes('player_code')) return 'كود اللاعب مسجّل مسبقاً للاعب آخر.';
      if (msg.includes('clubs_name') || msg.includes('academies_name')) return 'هذا الاسم موجود مسبقاً.';
      return 'هذه القيمة مسجّلة مسبقاً ولا يمكن تكرارها.';
    }
    if (err.code === '23503') {
      return 'لا يمكن حذف هذا السجل لأنه مرتبط بسجلات أخرى (مثل حركات انتقال).';
    }
    if (err.code === '42501') {
      return 'ليست لديك صلاحية لتنفيذ هذه العملية.';
    }
    return err.message || fallback;
  }

  function csvCell(value) {
    let str = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  function downloadCsv(filename, headers, rows) {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    const lines = [headers.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push(row.map(csvCell).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // --- دالة تصدير PDF الأصلية 100% بدون أي تغيير ---
  async function exportElementToPdf(elementId, filename, btnId) {
    const target = el(elementId);
    if (!target) return;
    if (typeof window.html2pdf !== 'function') {
      showToast('مكتبة PDF لم تُحمّل بعد، تحقق من اتصال الإنترنت أو استخدم زر الطباعة.', 'warning');
      return;
    }

    const btn = btnId ? el(btnId) : null;
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'جاري التجهيز...';
    }

    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      const letterheadEl = target.querySelector('.official-letterhead');
      const docMetaEl = target.querySelector('.print-doc-meta');
      const headerEl = target.querySelector('.roster-header');
      const tableEl = target.querySelector('.roster-table');
      const signaturesEl = target.querySelector('.print-signatures');
      const footerEl = target.querySelector('.official-print-footer');

      if (!tableEl) return;

      const headerCells = Array.from(tableEl.querySelectorAll('thead tr th'))
        .filter((th) => !th.classList.contains('hidden'))
        .map((th) => th.textContent.trim());

      const allRows = Array.from(tableEl.querySelectorAll('tbody tr'))
        .filter((tr) => !tr.querySelector('th'));

      const firstPageLimit = 15;
      const nextPageLimit = 18;

      const pagesRows = [];
      if (allRows.length <= firstPageLimit) {
        pagesRows.push(allRows);
      } else {
        pagesRows.push(allRows.slice(0, firstPageLimit));
        for (let i = firstPageLimit; i < allRows.length; i += nextPageLimit) {
          pagesRows.push(allRows.slice(i, i + nextPageLimit));
        }
      }

      const root = document.createElement('div');
      root.className = 'pdf-render-root';
      root.setAttribute('dir', 'rtl');

      pagesRows.forEach((rowsChunk, pageIdx) => {
        const isFirst = pageIdx === 0;
        const isLast = pageIdx === pagesRows.length - 1;

        const pageDiv = document.createElement('div');
        pageDiv.className = 'pdf-page';

        const topSection = document.createElement('div');
        topSection.className = 'pdf-page-body';

        if (letterheadEl) {
          const lh = letterheadEl.cloneNode(true);
          lh.classList.remove('print-only');
          topSection.appendChild(lh);
        }

        if (isFirst && docMetaEl) {
          const dm = docMetaEl.cloneNode(true);
          dm.classList.remove('print-only');
          topSection.appendChild(dm);
        }

        if (isFirst && headerEl) {
          const hd = headerEl.cloneNode(true);
          hd.querySelectorAll('.no-print').forEach((n) => n.remove());
          topSection.appendChild(hd);
        }

        const pageTable = document.createElement('table');
        pageTable.className = 'data-table roster-table';
        const tbody = document.createElement('tbody');

        if (headerCells.length) {
          const headTr = document.createElement('tr');
          headerCells.forEach((text) => {
            const td = document.createElement('td');
            td.textContent = text;
            td.style.background = '#f8fafc';
            td.style.fontWeight = '700';
            td.style.textAlign = 'center';
            headTr.appendChild(td);
          });
          tbody.appendChild(headTr);
        }

        rowsChunk.forEach((tr) => tbody.appendChild(tr.cloneNode(true)));
        pageTable.appendChild(tbody);
        topSection.appendChild(pageTable);

        if (isLast && signaturesEl) {
          const sig = signaturesEl.cloneNode(true);
          sig.classList.remove('print-only');
          topSection.appendChild(sig);
        }

        pageDiv.appendChild(topSection);

        if (footerEl) {
          const ft = footerEl.cloneNode(true);
          ft.classList.remove('print-only');
          pageDiv.appendChild(ft);
        }

        root.appendChild(pageDiv);
      });

      const safeFilename = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
      const opt = {
        margin: 0,
        filename: safeFilename,
        image: { type: 'jpeg', quality: 0.96 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          backgroundColor: '#ffffff',
          scrollX: 0,
          scrollY: 0
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css'] }
      };

      await window.html2pdf().set(opt).from(root).save();
      showToast('تم تنزيل ملف PDF بنجاح', 'success');
    } catch (err) {
      console.error('PDF export error:', err);
      showToast('تعذّر إنشاء ملف PDF، جرّب زر الطباعة أو تصدير CSV.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || 'تنزيل PDF';
      }
    }
  }

  function openModal(id) {
    el(id).classList.remove('hidden');
  }

  function closeModal(id) {
    el(id).classList.add('hidden');
  }

  function statusBadge(status) {
    if (status === 'معتمد') return '<span class="badge badge-success">معتمد</span>';
    if (status === 'مرفوض') return '<span class="badge badge-danger">مرفوض</span>';
    return '<span class="badge badge-warning">قيد المراجعة</span>';
  }

  function isSafeCachedLogo(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return false;
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|x-icon);base64,[a-z0-9+/=\s]+$/i.test(clean)) {
      return clean.length <= 360 * 1024;
    }
    if (/^(\.\/|\/)[a-z0-9_\-./?=&%]+$/i.test(clean)) return true;
    try {
      const parsed = new URL(clean);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function applyCachedBrandingOnBoot() {
    try {
      const raw = localStorage.getItem(BRANDING_CACHE_KEY);
      if (!raw) return;
      const cached = JSON.parse(raw);
      if (cached && cached.system_name) {
        document.title = cached.system_name;
        if (el('auth-system-title')) el('auth-system-title').textContent = cached.system_name;
        if (el('app-system-title')) el('app-system-title').textContent = cached.system_name;
      }
      if (cached && cached.logo_url && isSafeCachedLogo(cached.logo_url)) {
        const favicon = el('site-favicon');
        if (favicon) favicon.setAttribute('href', cached.logo_url);
        document.querySelectorAll('.brand-badge').forEach((badge) => {
          if (!badge.dataset.defaultContent) badge.dataset.defaultContent = badge.innerHTML;
          badge.innerHTML = `<img src="${escapeHtml(cached.logo_url)}" alt="شعار النظام" style="width:100%;height:100%;object-fit:contain;border-radius:inherit;" />`;
        });
        document.querySelectorAll('.letterhead-logo-img').forEach((img) => {
          img.src = cached.logo_url;
          img.classList.remove('hidden');
        });
      }
    } catch {}
  }

  function resetBrandingBadgesToDefault() {
    document.querySelectorAll('.brand-badge').forEach((badge) => {
      if (badge.dataset.defaultContent) badge.innerHTML = badge.dataset.defaultContent;
    });
    document.querySelectorAll('.letterhead-logo-img').forEach((img) => {
      img.removeAttribute('src');
      img.classList.add('hidden');
    });
    const favicon = el('site-favicon');
    if (favicon && favicon.dataset.defaultHref) {
      favicon.setAttribute('href', favicon.dataset.defaultHref);
    }
    applyCachedBrandingOnBoot();
  }

  // --- قائمة «المزيد» وقائمة الحساب ---
  function populateMoreSheet() {
    const sidebarNav = document.querySelector('.sidebar-nav');
    const target = el('more-sheet-nav');
    if (!sidebarNav || !target) return;
    const clone = sidebarNav.cloneNode(true);
    clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    target.innerHTML = clone.innerHTML;
  }

  function setMoreSheetOpen(open) {
    if (el('more-sheet')) el('more-sheet').classList.toggle('open', open);
    if (el('more-sheet-scrim')) el('more-sheet-scrim').classList.toggle('open', open);
  }

  function closeProfileDropdown() {
    if (el('profile-dropdown')) el('profile-dropdown').classList.add('hidden');
    if (el('btn-profile-menu')) el('btn-profile-menu').setAttribute('aria-expanded', 'false');
  }

  // --- تهيئة الواجهة حسب الدور ---
  function applyRoleVisibility() {
    const isEditor = canEdit();
    document.querySelectorAll('.editor-only').forEach((node) => {
      node.classList.toggle('hidden', !isEditor);
    });
    document.querySelectorAll('.admin-only').forEach((node) => {
      node.classList.toggle('hidden', !isAdmin());
    });
    [
      'btn-export-players',
      'btn-export-movements',
      'btn-export-roster',
      'btn-export-academy-players',
      'btn-export-academy-movements',
      'btn-export-academy-roster'
    ].forEach((id) => {
      const btn = el(id);
      if (btn) btn.classList.toggle('hidden', !isEditor);
    });
    if (el('topbar-search-input')) {
      el('topbar-search-input').placeholder = isEditor
        ? 'بحث سريع في اللاعبين (اسم، هوية، كود)...'
        : 'بحث سريع في اللاعبين (اسم أو كود)...';
    }
    if (el('home-search-input')) {
      el('home-search-input').placeholder = isEditor ? 'بحث سريع بالاسم أو الهوية أو الكود...' : 'بحث سريع بالاسم أو الكود...';
    }
    if (el('player-search')) {
      el('player-search').placeholder = isEditor ? 'بحث ذكي بالاسم أو رقم الهوية أو الكود...' : 'بحث ذكي بالاسم أو الكود...';
    }
    if (el('movement-search')) {
      el('movement-search').placeholder = isEditor ? 'بحث باسم اللاعب أو رقم الهوية...' : 'بحث باسم اللاعب...';
    }
    if (el('roster-search')) {
      el('roster-search').placeholder = isEditor ? 'بحث بالاسم أو الهوية أو الكود (اختياري)...' : 'بحث بالاسم أو الكود (اختياري)...';
    }
    if (el('academy-player-search')) {
      el('academy-player-search').placeholder = isEditor ? 'بحث بالاسم أو رقم الهوية أو الكود...' : 'بحث بالاسم أو الكود...';
    }
    if (el('academy-movement-search')) {
      el('academy-movement-search').placeholder = isEditor ? 'بحث باسم اللاعب أو رقم الهوية...' : 'بحث باسم اللاعب...';
    }
    if (el('academy-roster-search')) {
      el('academy-roster-search').placeholder = isEditor ? 'بحث بالاسم أو الهوية أو الكود (اختياري)...' : 'بحث بالاسم أو الكود (اختياري)...';
    }
    if (el('tab-btn-audit')) el('tab-btn-audit').classList.toggle('hidden', !isAdmin());
    if (el('tab-btn-settings')) el('tab-btn-settings').classList.toggle('hidden', !isAdmin());
  }

  function syncNavActive(tabName) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    const bottomDirect = new Set(['home', 'players', 'clubs', 'academies']);
    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      const key = btn.dataset.bnav;
      const isOn = key === tabName || (key === 'more' && !bottomDirect.has(tabName));
      btn.classList.toggle('active', isOn);
    });
    if (el('topbar-page-title')) {
      el('topbar-page-title').textContent = TAB_TITLES[tabName] || 'النظام';
    }
  }

  function switchTab(tabName) {
    if ((tabName === 'audit' || tabName === 'settings') && !isAdmin()) return;
    state.activeTab = tabName;
    syncNavActive(tabName);
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    setMoreSheetOpen(false);
    closeProfileDropdown();
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (tabName === 'home') loadHomeDashboard();
    else if (tabName === 'players') loadPlayers();
    else if (tabName === 'movements') loadMovements();
    else if (tabName === 'clubs') renderClubs();
    else if (tabName === 'academies') renderAcademies();
    else if (tabName === 'academy-players') loadAcademyPlayers();
    else if (tabName === 'academy-movements') loadAcademyMovements();
    else if (tabName === 'stats') loadDetailedStats();
    else if (tabName === 'audit') loadAuditLogs();
    else if (tabName === 'settings' && window.ADMIN_PANEL) window.ADMIN_PANEL.loadSettingsTab();
  }

  // --- المصادقة ---
  function clearAuthUrlParams() {
    if (window.location.hash || window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  function getAuthRedirectUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  function translateAuthLinkError(msg) {
    const lower = String(msg || '').toLowerCase();
    if (lower.includes('expired') || lower.includes('invalid')) {
      return 'رابط التأكيد أو استرداد كلمة المرور غير صالح أو منتهي الصلاحية. اطلب رابطاً جديداً.';
    }
    return `تعذّر إكمال التحقق عبر الرابط: ${msg}`;
  }

  function translateAuthError(error, fallback = 'تعذّر تنفيذ الطلب، حاول مجدداً.') {
    const msg = String((error && error.message) || '').toLowerCase();
    const code = String((error && error.code) || '').toLowerCase();
    if (code === 'over_email_send_rate_limit' || msg.includes('rate limit')) {
      return 'تم تجاوز حد إرسال الرسائل المؤقت. انتظر قليلاً ثم أعد المحاولة.';
    }
    if (code === 'user_already_exists' || msg.includes('already registered')) {
      return 'هذا البريد الإلكتروني مسجّل مسبقاً. جرّب تسجيل الدخول أو استرداد كلمة المرور.';
    }
    if (code === 'weak_password' || msg.includes('password should be')) {
      return 'كلمة المرور ضعيفة أو أقصر من الحد المطلوب (استخدم 8 أحرف على الأقل).';
    }
    if (code === 'same_password' || msg.includes('different from the old password')) {
      return 'اختر كلمة مرور جديدة مختلفة عن كلمة المرور السابقة.';
    }
    if (code === 'email_address_invalid' || msg.includes('invalid email')) {
      return 'صيغة البريد الإلكتروني غير صحيحة.';
    }
    if (code === 'signup_disabled' || msg.includes('signups not allowed')) {
      return 'إنشاء الحسابات الجديدة موقوف حالياً من إعدادات Supabase.';
    }
    return (error && error.message) || fallback;
  }

  let pendingAuthLinkError = initialAuthError ? translateAuthLinkError(initialAuthError) : '';
  if (initialAuthError) clearAuthUrlParams();

  function setAuthMessage(errorMsg = '', successMsg = '') {
    const errBox = el('auth-error');
    const okBox = el('auth-success');
    if (errBox) {
      errBox.textContent = errorMsg || '';
      errBox.classList.toggle('hidden', !errorMsg);
    }
    if (okBox) {
      okBox.textContent = successMsg || '';
      okBox.classList.toggle('hidden', !successMsg);
    }
  }

  function switchAuthMode(mode = 'login', clearMessages = true) {
    const forms = {
      login: 'login-form',
      signup: 'signup-form',
      forgot: 'forgot-form',
      resend: 'resend-form',
      reset: 'reset-password-form'
    };
    const titles = {
      login: 'تسجيل الدخول',
      signup: 'إنشاء حساب جديد',
      forgot: 'استرداد كلمة المرور',
      resend: 'إعادة إرسال رابط التفعيل',
      reset: 'تعيين كلمة مرور جديدة'
    };
    const subtitles = {
      login: 'تسجيل الدخول مخصص للمستخدمين المصرح لهم فقط',
      signup: 'إنشاء حساب جديد (يتطلب توثيق البريد وتفعيل المدير)',
      forgot: 'أدخل بريدك الإلكتروني لإرسال رابط إعادة تعيين كلمة المرور',
      resend: 'أعد إرسال رسالة تأكيد البريد الإلكتروني',
      reset: 'أدخل كلمة المرور الجديدة لحسابك'
    };
    Object.entries(forms).forEach(([key, id]) => {
      const form = el(id);
      if (form) form.classList.toggle('hidden', key !== mode);
    });
    if (el('auth-main-title')) el('auth-main-title').textContent = titles[mode] || titles.login;
    if (el('auth-subtitle')) el('auth-subtitle').textContent = subtitles[mode] || subtitles.login;
    if (clearMessages) setAuthMessage('', '');
  }

  function showAuthScreen(errorMsg = '', successMsg = '', mode = 'login') {
    el('app-screen').classList.add('hidden');
    el('auth-screen').classList.remove('hidden');
    switchAuthMode(mode, false);
    setAuthMessage(errorMsg, successMsg);
    applyCachedBrandingOnBoot();
  }

  async function initSession(session, event = '') {
    if (event === 'PASSWORD_RECOVERY' || (state.isPasswordRecovery && session)) {
      state.isPasswordRecovery = true;
      state.session = session;
      clearAuthUrlParams();
      showAuthScreen('', 'تم التحقق من الرابط. أدخل كلمة المرور الجديدة الآن.', 'reset');
      return;
    }

    if (!session) {
      stopRealtime();
      state.session = null;
      state.profile = null;
      state.settings = null;
      resetBrandingBadgesToDefault();
      const banner = state.nextAuthBanner;
      state.nextAuthBanner = null;
      if (banner) {
        showAuthScreen(banner.error || '', banner.success || '', 'login');
      } else if (pendingAuthLinkError) {
        const msg = pendingAuthLinkError;
        pendingAuthLinkError = '';
        showAuthScreen(msg, '', 'login');
      } else {
        showAuthScreen('', '', 'login');
      }
      return;
    }

    const { data: profile, error } = await db
      .from('profiles')
      .select('id, full_name, role, is_active')
      .eq('id', session.user.id)
      .single();

    if (error || !profile) {
      const msg = state.emailVerifiedRedirect
        ? { error: '', success: 'تم توثيق بريدك الإلكتروني بنجاح! حسابك الآن بانتظار تفعيل مدير النظام وتحديد صلاحيتك.' }
        : { error: 'هذا الحساب غير مفعّل بعد في جدول الصلاحيات (profiles). تواصل مع مدير النظام لتفعيله وتحديد دورك.', success: '' };
      state.emailVerifiedRedirect = false;
      clearAuthUrlParams();
      state.nextAuthBanner = msg;
      await db.auth.signOut();
      showAuthScreen(msg.error, msg.success, 'login');
      return;
    }

    if (!profile.is_active) {
      const msg = { error: 'تم تعطيل هذا الحساب. تواصل مع مدير النظام.', success: '' };
      state.emailVerifiedRedirect = false;
      clearAuthUrlParams();
      state.nextAuthBanner = msg;
      await db.auth.signOut();
      showAuthScreen(msg.error, '', 'login');
      return;
    }

    if (state.emailVerifiedRedirect) {
      state.emailVerifiedRedirect = false;
      clearAuthUrlParams();
      showToast('تم توثيق بريدك الإلكتروني بنجاح', 'success');
    }

    state.session = session;
    state.profile = profile;

    if (el('user-name')) el('user-name').textContent = profile.full_name;
    if (el('profile-menu-name')) el('profile-menu-name').textContent = profile.full_name;
    if (el('profile-menu-email')) el('profile-menu-email').textContent = session.user.email || '';
    if (el('avatar-initial')) el('avatar-initial').textContent = (profile.full_name || 'م').trim().charAt(0) || 'م';
    if (el('user-role')) el('user-role').textContent = ROLE_LABELS[profile.role] || profile.role;

    applyRoleVisibility();
    if (!isAdmin() && (state.activeTab === 'audit' || state.activeTab === 'settings')) {
      state.activeTab = 'home';
    }
    syncNavActive(state.activeTab);
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${state.activeTab}`);
    });

    el('auth-screen').classList.add('hidden');
    el('app-screen').classList.remove('hidden');

    if (window.ADMIN_PANEL) {
      await window.ADMIN_PANEL.loadAppSettings(true);
    }
    if (isAdmin()) {
      await loadProfilesMap();
    }
    await Promise.all([loadClubs(), loadAcademies()]);
    await loadStats();
    await loadHomeDashboard();
    if (state.activeTab !== 'home') {
      switchTab(state.activeTab);
    }
    if (isAdmin() && window.ADMIN_PANEL && typeof window.ADMIN_PANEL.loadAdminNotifications === 'function') {
      window.ADMIN_PANEL.loadAdminNotifications();
    }
    startRealtime();
  }

  async function loadProfilesMap() {
    const { data } = await db.from('profiles').select('id, full_name, role');
    state.profilesById.clear();
    (data || []).forEach((p) => state.profilesById.set(p.id, p));
  }

  // --- التحديث اللحظي (Realtime) ---
  function setRealtimeStatus(status) {
    const pill = el('realtime-status');
    if (!pill) return;
    pill.className = 'status-pill';
    if (status === 'SUBSCRIBED') {
      pill.classList.add('status-online');
      pill.textContent = 'متصل لحظياً';
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      pill.classList.add('status-offline');
      pill.textContent = 'مزامنة متوقفة';
    } else {
      pill.classList.add('status-connecting');
      pill.textContent = 'جاري الاتصال...';
    }
  }

  function scheduleRealtimeRefresh(table) {
    clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(async () => {
      await loadStats();
      if (state.activeTab === 'home') await loadHomeDashboard();
      if (table === 'clubs') {
        await loadClubs();
        renderClubs();
      }
      if (table === 'academies') {
        await loadAcademies();
        renderAcademies();
      }
      if (table === 'app_settings' && window.ADMIN_PANEL) {
        await window.ADMIN_PANEL.loadAppSettings(false);
        await Promise.all([loadClubs(), loadAcademies()]);
      }
      if (isAdmin() && window.ADMIN_PANEL && typeof window.ADMIN_PANEL.loadAdminNotifications === 'function') {
        window.ADMIN_PANEL.loadAdminNotifications();
      }
      if (state.activeTab === 'players') await loadPlayers();
      if (state.activeTab === 'movements') await loadMovements();
      if (state.activeTab === 'academy-players') await loadAcademyPlayers();
      if (state.activeTab === 'academy-movements') await loadAcademyMovements();
      if (state.activeTab === 'stats') await loadDetailedStats();
      if (state.activeTab === 'audit' && isAdmin()) await loadAuditLogs();
    }, 450);
  }

  function startRealtime() {
    stopRealtime();
    setRealtimeStatus('CONNECTING');
    state.realtimeChannel = db
      .channel('players-system-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, () => scheduleRealtimeRefresh('players'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'movements' }, () => scheduleRealtimeRefresh('movements'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clubs' }, () => scheduleRealtimeRefresh('clubs'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'academies' }, () => scheduleRealtimeRefresh('academies'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'academy_players' }, () => scheduleRealtimeRefresh('academy_players'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'academy_movements' }, () => scheduleRealtimeRefresh('academy_movements'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, () => scheduleRealtimeRefresh('app_settings'))
      .subscribe((status) => setRealtimeStatus(status));
  }

  function stopRealtime() {
    clearTimeout(state.refreshTimer);
    if (state.realtimeChannel && db) {
      db.removeChannel(state.realtimeChannel);
      state.realtimeChannel = null;
    }
  }

  // --- الإحصائيات والصفحة الرئيسية ---
  const EXCLUDED_FROM_CLUBS_COUNT = new Set(['لاعب حر']);

  async function loadStats() {
    const [playersRes, clubsRes, pendingRes, academyPlayersRes] = await Promise.all([
      db.from('players').select('id', { count: 'exact', head: true }),
      db.from('clubs').select('id, name').eq('is_active', true),
      db.from('movements').select('id', { count: 'exact', head: true }).eq('status', 'قيد المراجعة'),
      db.from('academy_players').select('id', { count: 'exact', head: true })
    ]);

    const activeClubsCount = (clubsRes.data || []).filter(
      (c) => !EXCLUDED_FROM_CLUBS_COUNT.has(normalizeArabic(c.name))
    ).length;

    if (el('stat-players')) el('stat-players').textContent = playersRes.error ? '0' : (playersRes.count ?? 0);
    if (el('stat-clubs')) el('stat-clubs').textContent = clubsRes.error ? '0' : activeClubsCount;
    if (el('stat-pending-movements')) el('stat-pending-movements').textContent = pendingRes.error ? '0' : (pendingRes.count ?? 0);
    if (el('stat-academy-players')) {
      el('stat-academy-players').textContent = academyPlayersRes.error ? '0' : (academyPlayersRes.count ?? 0);
    }
  }

  async function loadHomeMissingStats() {
    if (!canEdit()) return;
    try {
      const [birthRes, catRes, codeRes, clubRes] = await Promise.all([
        db.from('players').select('id', { count: 'exact', head: true }).is('birth_date', null),
        db.from('players').select('id', { count: 'exact', head: true }).or('registered_category.is.null,registered_category.eq.""'),
        db.from('players').select('id', { count: 'exact', head: true }).or('player_code.is.null,player_code.eq.""'),
        db.from('players').select('id', { count: 'exact', head: true }).is('current_club_id', null)
      ]);

      const missBirth = birthRes.error ? 0 : (birthRes.count ?? 0);
      const missCat = catRes.error ? 0 : (catRes.count ?? 0);
      const missCode = codeRes.error ? 0 : (codeRes.count ?? 0);
      const missClub = clubRes.error ? 0 : (clubRes.count ?? 0);

      if (el('miss-birth-count')) el('miss-birth-count').textContent = String(missBirth);
      if (el('miss-cat-count')) el('miss-cat-count').textContent = String(missCat);
      if (el('miss-code-count')) el('miss-code-count').textContent = String(missCode);
      if (el('miss-club-count')) el('miss-club-count').textContent = String(missClub);

      const summary = el('home-missing-summary');
      if (summary) {
        const totalIssues = missBirth + missCat + missCode + missClub;
        summary.textContent = totalIssues === 0
          ? 'ممتاز! جميع بيانات لاعبي الأندية مكتملة.'
          : 'اضغط على أي تصنيف للانتقال مباشرةً للسجلات الناقصة واستكمالها.';
      }
    } catch (err) {
      console.warn('loadHomeMissingStats failed:', err);
    }
  }

  async function loadHomeDashboard() {
    const [acCountRes, acMovCountRes, recentRes] = await Promise.all([
      db.from('academies').select('id', { count: 'exact', head: true }).eq('is_active', true),
      db.from('academy_movements').select('id', { count: 'exact', head: true }),
      state.homeActivityTrack === 'academies'
        ? db.from('academy_movements').select('movement_date, player_name, movement_type, status').order('id', { ascending: false }).limit(5)
        : db.from('movements').select('movement_date, player_name, movement_type, status').order('id', { ascending: false }).limit(5)
    ]);

    if (el('home-clubs-players')) el('home-clubs-players').textContent = (el('stat-players') && el('stat-players').textContent) || '0';
    if (el('home-clubs-count')) el('home-clubs-count').textContent = (el('stat-clubs') && el('stat-clubs').textContent) || '0';
    if (el('home-clubs-pending')) el('home-clubs-pending').textContent = (el('stat-pending-movements') && el('stat-pending-movements').textContent) || '0';
    if (el('home-academy-players')) el('home-academy-players').textContent = (el('stat-academy-players') && el('stat-academy-players').textContent) || '0';
    if (el('home-academies-count')) {
      el('home-academies-count').textContent = acCountRes.error ? '0' : String(acCountRes.count ?? 0);
    }
    if (el('home-academy-movements')) {
      el('home-academy-movements').textContent = acMovCountRes.error ? '0' : String(acMovCountRes.count ?? 0);
    }

    const start = state.settings && state.settings.season_start_date;
    const seasonText = start ? `موسم يبدأ: ${start}` : 'الموسم الحالي';
    if (el('home-season-badge')) el('home-season-badge').textContent = seasonText;
    if (el('sidebar-season-label')) el('sidebar-season-label').textContent = seasonText;

    if (canEdit()) loadHomeMissingStats();

    const tbody = el('home-recent-tbody');
    if (!tbody) return;
    if (recentRes.error) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">لا توجد صلاحية لعرض حركات هذا المسار</td></tr>';
      return;
    }
    const rows = recentRes.data || [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">لا توجد حركات حديثة</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map((m) => `
        <tr>
          <td data-label="التاريخ" dir="ltr">${escapeHtml(m.movement_date)}</td>
          <td class="cell-primary"><strong>${escapeHtml(m.player_name)}</strong></td>
          <td data-label="النوع">${escapeHtml(m.movement_type)}</td>
          <td data-label="الحالة">${statusBadge(m.status)}</td>
        </tr>
      `)
      .join('');
  }

  // --- الأندية ---
  async function loadClubs() {
    const { data, error } = await db
      .from('clubs')
      .select('id, name, division, is_active')
      .order('name', { ascending: true });
    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل الأندية'), 'error');
      return;
    }
    state.clubs = data || [];
    state.clubsById.clear();
    const divisions = new Set(
      state.settings && Array.isArray(state.settings.divisions)
        ? state.settings.divisions
        : []
    );
    state.clubs.forEach((c) => {
      state.clubsById.set(c.id, c);
      if (c.division && c.division.trim()) divisions.add(c.division.trim());
    });

    el('divisions-datalist').innerHTML = Array.from(divisions)
      .sort()
      .map((d) => `<option value="${escapeHtml(d)}"></option>`)
      .join('');

    refreshCategoriesDatalist();
    populateClubSelects();
    renderClubs();
  }

  function populateClubSelects() {
    const activeOptions = state.clubs
      .filter((c) => c.is_active)
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`)
      .join('');

    const allOptions = state.clubs
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name)}${c.is_active ? '' : ' (معطّل)'}</option>`)
      .join('');

    const keepVal = (id, html) => {
      const select = el(id);
      if (!select) return;
      const prev = select.value;
      select.innerHTML = html;
      if ([...select.options].some((o) => o.value === prev)) select.value = prev;
    };

    keepVal('player-club-filter', `<option value="">كل الأندية</option><option value="__none__">بدون نادٍ (حر)</option>${allOptions}`);
    keepVal('roster-club-select', `<option value="">— اختر النادي —</option><option value="__all__">كل الأندية</option><option value="__none__">بدون نادٍ (حر)</option>${allOptions}`);
    keepVal('p-current-club', `<option value="">بدون نادٍ (حر)</option>${activeOptions}`);
    keepVal('p-previous-club', `<option value="">لا يوجد</option>${allOptions}`);
    keepVal('m-from-club', `<option value="">لا يوجد</option>${allOptions}`);
    keepVal('m-to-club', `<option value="">لا يوجد</option>${activeOptions}`);
    keepVal('pr-club', `<option value="">— اختر النادي —</option>${activeOptions}`);

    syncRosterDivisionFromClub();
  }

  function renderClubs() {
    const q = normalizeArabic(el('club-search').value);
    const filtered = state.clubs.filter((c) => {
      if (!q) return true;
      return normalizeArabic(c.name).includes(q) || normalizeArabic(c.division || '').includes(q);
    });

    const tbody = el('clubs-tbody');
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="${isAdmin() ? 5 : 4}" class="empty-cell">لا توجد أندية مطابقة</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((c, idx) => `
        <tr>
          <td data-label="#">${idx + 1}</td>
          <td class="cell-primary"><strong>${escapeHtml(c.name)}</strong></td>
          <td data-label="الدرجة">${escapeHtml(c.division || '-')}</td>
          <td data-label="الحالة">${c.is_active ? '<span class="badge badge-success">نشط</span>' : '<span class="badge badge-neutral">معطّل</span>'}</td>
          ${isAdmin() ? `
            <td data-label="إجراءات">
              <div class="row-actions">
                <button type="button" class="btn btn-outline btn-sm" data-action="edit-club" data-id="${c.id}">تعديل</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="toggle-club" data-id="${c.id}">${c.is_active ? 'تعطيل' : 'تفعيل'}</button>
              </div>
            </td>` : ''}
        </tr>
      `)
      .join('');
  }

  function openClubModal(club = null) {
    el('club-form').reset();
    if (club) {
      el('club-modal-title').textContent = 'تعديل نادٍ';
      el('c-id').value = club.id;
      el('c-name').value = club.name;
      el('c-division').value = club.division || '';
      el('c-is-active').checked = !!club.is_active;
    } else {
      el('club-modal-title').textContent = 'إضافة نادٍ';
      el('c-id').value = '';
      el('c-is-active').checked = true;
    }
    openModal('club-modal');
  }

  async function saveClub(e) {
    e.preventDefault();
    const id = el('c-id').value;
    const payload = {
      name: el('c-name').value.trim(),
      division: el('c-division').value.trim() || null,
      is_active: el('c-is-active').checked
    };
    if (!payload.name) return;

    const btn = el('club-save-btn');
    btn.disabled = true;
    try {
      const res = id
        ? await db.from('clubs').update(payload).eq('id', Number(id))
        : await db.from('clubs').insert(payload);
      if (res.error) throw res.error;
      closeModal('club-modal');
      showToast(id ? 'تم تحديث بيانات النادي' : 'تمت إضافة النادي بنجاح', 'success');
      await loadClubs();
      await loadStats();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ النادي'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function toggleClubStatus(clubId) {
    const club = state.clubsById.get(Number(clubId));
    if (!club) return;
    const { error } = await db.from('clubs').update({ is_active: !club.is_active }).eq('id', club.id);
    if (error) {
      showToast(formatDbError(error), 'error');
      return;
    }
    showToast(club.is_active ? 'تم تعطيل النادي' : 'تم تفعيل النادي', 'success');
    await loadClubs();
    await loadStats();
  }

  // --- الأكاديميات (منفصلة عن الأندية — بدون درجة) ---
  async function loadAcademies() {
    const { data, error } = await db
      .from('academies')
      .select('id, name, phone, notes, is_active')
      .order('name', { ascending: true });
    if (error) {
      if (error.code !== '42501') showToast(formatDbError(error, 'تعذّر تحميل الأكاديميات'), 'error');
      return;
    }
    state.academies = data || [];
    state.academiesById.clear();
    state.academies.forEach((a) => state.academiesById.set(a.id, a));
    populateAcademySelects();
    renderAcademies();
  }

  function populateAcademySelects() {
    const activeOptions = state.academies
      .filter((a) => a.is_active)
      .map((a) => `<option value="${a.id}">${escapeHtml(a.name)}</option>`)
      .join('');

    const allOptions = state.academies
      .map((a) => `<option value="${a.id}">${escapeHtml(a.name)}${a.is_active ? '' : ' (معطّلة)'}</option>`)
      .join('');

    const keepVal = (id, html) => {
      const select = el(id);
      if (!select) return;
      const prev = select.value;
      select.innerHTML = html;
      if ([...select.options].some((o) => o.value === prev)) select.value = prev;
    };

    keepVal('academy-player-filter', `<option value="">كل الأكاديميات</option><option value="__none__">بدون أكاديمية</option>${allOptions}`);
    keepVal('academy-roster-select', `<option value="">— اختر الأكاديمية —</option><option value="__all__">كل الأكاديميات</option><option value="__none__">بدون أكاديمية</option>${allOptions}`);
    keepVal('ap-current-academy', `<option value="">بدون أكاديمية</option>${activeOptions}`);
    keepVal('ap-previous-academy', `<option value="">لا يوجد</option>${allOptions}`);
    keepVal('am-from-academy', `<option value="">لا يوجد</option>${allOptions}`);
    keepVal('am-to-academy', `<option value="">لا يوجد</option>${activeOptions}`);
  }

  function renderAcademies() {
    const q = normalizeArabic(el('academy-search') ? el('academy-search').value : '');
    const filtered = state.academies.filter((a) => {
      if (!q) return true;
      return (
        normalizeArabic(a.name).includes(q) ||
        normalizeArabic(a.phone || '').includes(q) ||
        normalizeArabic(a.notes || '').includes(q)
      );
    });

    const tbody = el('academies-tbody');
    if (!tbody) return;
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="${isAdmin() ? 6 : 5}" class="empty-cell">لا توجد أكاديميات مطابقة</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((a, idx) => `
        <tr>
          <td data-label="#">${idx + 1}</td>
          <td class="cell-primary"><strong>${escapeHtml(a.name)}</strong></td>
          <td data-label="رقم التواصل" dir="ltr">${escapeHtml(a.phone || '-')}</td>
          <td data-label="ملاحظات">${escapeHtml(a.notes || '-')}</td>
          <td data-label="الحالة">${a.is_active ? '<span class="badge badge-success">نشطة</span>' : '<span class="badge badge-neutral">معطّلة</span>'}</td>
          ${isAdmin() ? `
            <td data-label="إجراءات">
              <div class="row-actions">
                <button type="button" class="btn btn-outline btn-sm" data-action="edit-academy" data-id="${a.id}">تعديل</button>
                <button type="button" class="btn btn-outline btn-sm" data-action="toggle-academy" data-id="${a.id}">${a.is_active ? 'تعطيل' : 'تفعيل'}</button>
              </div>
            </td>` : ''}
        </tr>
      `)
      .join('');
  }

  function openAcademyModal(academy = null) {
    el('academy-form').reset();
    if (academy) {
      el('academy-modal-title').textContent = 'تعديل أكاديمية';
      el('ac-id').value = academy.id;
      el('ac-name').value = academy.name;
      el('ac-phone').value = academy.phone || '';
      el('ac-notes').value = academy.notes || '';
      el('ac-is-active').checked = !!academy.is_active;
    } else {
      el('academy-modal-title').textContent = 'إضافة أكاديمية';
      el('ac-id').value = '';
      el('ac-is-active').checked = true;
    }
    openModal('academy-modal');
  }

  async function saveAcademy(e) {
    e.preventDefault();
    const id = el('ac-id').value;
    const payload = {
      name: el('ac-name').value.trim(),
      phone: el('ac-phone').value.trim() || null,
      notes: el('ac-notes').value.trim() || null,
      is_active: el('ac-is-active').checked
    };
    if (!payload.name) return;

    const btn = el('academy-save-btn');
    btn.disabled = true;
    try {
      const res = id
        ? await db.from('academies').update(payload).eq('id', Number(id))
        : await db.from('academies').insert(payload);
      if (res.error) throw res.error;
      closeModal('academy-modal');
      showToast(id ? 'تم تحديث بيانات الأكاديمية' : 'تمت إضافة الأكاديمية بنجاح', 'success');
      await loadAcademies();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ الأكاديمية'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function toggleAcademyStatus(academyId) {
    const academy = state.academiesById.get(Number(academyId));
    if (!academy) return;
    const { error } = await db.from('academies').update({ is_active: !academy.is_active }).eq('id', academy.id);
    if (error) {
      showToast(formatDbError(error), 'error');
      return;
    }
    showToast(academy.is_active ? 'تم تعطيل الأكاديمية' : 'تم تفعيل الأكاديمية', 'success');
    await loadAcademies();
  }

  // --- لاعبوا الأكاديميات ---
  function buildAcademyPlayersQuery(selectCols, options = {}) {
    let query = db.from('academy_players').select(selectCols, options);
    const orExpr = buildSmartSearchOr(el('academy-player-search').value);

    const acFilter = el('academy-player-filter').value;
    if (acFilter === '__none__') query = query.is('current_academy_id', null);
    else if (acFilter) query = query.eq('current_academy_id', Number(acFilter));

    const catFilter = el('academy-player-category-filter') ? el('academy-player-category-filter').value : '';
    if (catFilter) query = query.eq('registered_category', catFilter);

    const missFilter = canEdit() && el('academy-player-missing-filter') ? el('academy-player-missing-filter').value : '';
    let missingOr = '';
    if (missFilter === 'birth_date') {
      query = query.is('birth_date', null);
    } else if (missFilter === 'current_academy_id') {
      query = query.is('current_academy_id', null);
    } else if (missFilter === 'registered_category') {
      missingOr = 'registered_category.is.null,registered_category.eq.""';
    } else if (missFilter === 'player_code') {
      missingOr = 'player_code.is.null,player_code.eq.""';
    } else if (missFilter === 'any') {
      missingOr = 'birth_date.is.null,registered_category.is.null,registered_category.eq."",player_code.is.null,player_code.eq."",current_academy_id.is.null';
    }

    query = applyCombinedOrFilter(query, orExpr, missingOr);
    return query;
  }

  async function loadAcademyPlayers() {
    const pageSize = state.academyPlayersPageSize;
    const from = (state.academyPlayersPage - 1) * pageSize;
    const to = from + pageSize - 1;
    const sortCfg = state.sort['academy-players'];

    let q = buildAcademyPlayersQuery(
      'id, player_code, national_id, full_name, birth_date, registered_category, current_academy_id, previous_academy_id, notes, row_version',
      { count: 'exact' }
    ).order(sortCfg.col, { ascending: sortCfg.asc, nullsFirst: false });

    if (sortCfg.col !== 'id') {
      q = q.order('id', { ascending: false });
    }

    const { data, count, error } = await q.range(from, to);

    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل لاعبي الأكاديميات'), 'error');
      return;
    }

    state.academyPlayersTotal = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(state.academyPlayersTotal / pageSize));
    if (state.academyPlayersPage > totalPages) {
      state.academyPlayersPage = totalPages;
      return loadAcademyPlayers();
    }

    state.academyPlayersRows.clear();
    (data || []).forEach((p) => state.academyPlayersRows.set(p.id, p));

    const tbody = el('academy-players-tbody');
    const colSpan = canEdit() ? 9 : 8;
    const birthLabel = canEdit() ? 'تاريخ الميلاد' : 'سنة الميلاد';
    if (!data || !data.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا توجد نتائج مطابقة</td></tr>`;
    } else {
      tbody.innerHTML = data
        .map((p, idx) => `
          <tr>
            <td data-label="#">${from + idx + 1}</td>
            <td data-label="الكود" dir="ltr">${escapeHtml(p.player_code || '-')}</td>
            <td class="cell-primary"><button type="button" class="player-link-btn" data-action="view-academy-player" data-id="${p.id}">${escapeHtml(p.full_name)}</button></td>
            <td data-label="رقم الهوية" dir="ltr">${escapeHtml(formatNationalIdForDisplay(p.national_id))}</td>
            <td data-label="${birthLabel}" dir="ltr">${escapeHtml(formatBirthDateForDisplay(p.birth_date))}</td>
            <td data-label="الفئة">${escapeHtml(p.registered_category || '-')}</td>
            <td data-label="الأكاديمية الحالية">${escapeHtml(academyName(p.current_academy_id))}</td>
            <td data-label="الأكاديمية السابقة">${escapeHtml(academyName(p.previous_academy_id))}</td>
            ${canEdit() ? `
              <td data-label="إجراءات">
                <div class="row-actions">
                  <button type="button" class="btn btn-promote btn-sm" data-action="promote-academy-player" data-id="${p.id}">ترفيع لنادٍ</button>
                  <button type="button" class="btn btn-outline btn-sm" data-action="edit-academy-player" data-id="${p.id}">تعديل</button>
                  ${isAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="delete-academy-player" data-id="${p.id}">حذف</button>` : ''}
                </div>
              </td>` : ''}
          </tr>
        `)
        .join('');
    }

    el('academy-players-summary').textContent = `إجمالي النتائج: ${state.academyPlayersTotal} لاعب`;
    el('academy-players-page-info').textContent = `صفحة ${state.academyPlayersPage} من ${totalPages}`;
    el('academy-players-prev').disabled = state.academyPlayersPage <= 1;
    el('academy-players-next').disabled = state.academyPlayersPage >= totalPages;
  }

  function openAcademyPlayerModal(player = null) {
    el('academy-player-form').reset();
    if (el('academy-duplicate-alert')) el('academy-duplicate-alert').classList.add('hidden');
    if (el('ap-category-hint')) el('ap-category-hint').textContent = '';

    const expectedLen = getNationalIdLength();
    if (el('ap-national-id-hint')) {
      el('ap-national-id-hint').textContent = `(${expectedLen === 2 ? 'خانتان' : formatIdLengthLabel(expectedLen)})`;
    }

    if (player) {
      el('academy-player-modal-title').textContent = 'تعديل لاعب أكاديمية';
      el('ap-id').value = player.id;
      el('ap-row-version').value = player.row_version;
      el('ap-national-id').value = player.national_id || '';
      el('ap-player-code').value = player.player_code || '';
      el('ap-full-name').value = player.full_name || '';
      el('ap-birth-date').value = player.birth_date || '';
      el('ap-category').value = player.registered_category || '';
      if (player.current_academy_id && !el('ap-current-academy').querySelector(`option[value="${player.current_academy_id}"]`)) {
        const opt = document.createElement('option');
        opt.value = player.current_academy_id;
        opt.textContent = `${academyName(player.current_academy_id)} (معطّلة)`;
        el('ap-current-academy').appendChild(opt);
      }
      el('ap-current-academy').value = player.current_academy_id || '';
      el('ap-previous-academy').value = player.previous_academy_id || '';
      el('ap-notes').value = player.notes || '';
    } else {
      el('academy-player-modal-title').textContent = 'إضافة لاعب أكاديمية';
      el('ap-id').value = '';
      el('ap-row-version').value = '';
    }
    openModal('academy-player-modal');
  }

  async function checkDuplicateAcademyPlayer() {
    const editingId = el('ap-id').value ? Number(el('ap-id').value) : null;
    const natId = el('ap-national-id').value.trim();
    const normName = normalizeArabic(el('ap-full-name').value);
    const alertBox = el('academy-duplicate-alert');
    if (!alertBox) return;
    const expectedLen = getNationalIdLength();
    const strictId = state.settings ? state.settings.academy_strict_id_length !== false : true;

    if (!natId && normName.length < 3) {
      alertBox.className = 'alert alert-warning';
      alertBox.textContent = 'أدخل رقم الهوية أو 3 أحرف من الاسم على الأقل لإجراء الفحص.';
      alertBox.classList.remove('hidden');
      return;
    }

    const warnings = [];
    let isDanger = false;

    if (natId) {
      if (strictId && natId.length !== expectedLen) {
        warnings.push(`تنبيه: طول رقم الهوية (${natId.length}) لا يطابق الطول المعتمد في الإعدادات (${formatIdLengthLabel(expectedLen)}).`);
      }
      let qAc = db.from('academy_players').select('id, full_name, national_id, current_academy_id').eq('national_id', natId);
      if (editingId) qAc = qAc.neq('id', editingId);

      const [acRes, clubRes] = await Promise.all([
        qAc.limit(3),
        db.from('players').select('id, full_name, national_id, current_club_id').eq('national_id', natId).limit(3)
      ]);

      if (acRes.data && acRes.data.length) {
        isDanger = true;
        warnings.push(`رقم الهوية مكرّر في الأكاديميات للاعب: ${acRes.data[0].full_name} (${academyName(acRes.data[0].current_academy_id)})`);
      }
      if (clubRes.data && clubRes.data.length) {
        warnings.push(`تكرار متقاطع: رقم الهوية مسجّل أيضاً في مسار الأندية للاعب ${clubRes.data[0].full_name} (${clubName(clubRes.data[0].current_club_id)})`);
      }
    }

    if (normName.length >= 3) {
      const cleanNorm = sanitizeFilter(normName);
      let qAcName = db
        .from('academy_players')
        .select('id, full_name, national_id, current_academy_id')
        .ilike('normalized_name', `%${cleanNorm}%`);
      if (editingId) qAcName = qAcName.neq('id', editingId);

      const [acNameRes, clubNameRes] = await Promise.all([
        qAcName.limit(5),
        db.from('players').select('id, full_name, national_id, current_club_id').ilike('normalized_name', `%${cleanNorm}%`).limit(3)
      ]);

      if (acNameRes.data && acNameRes.data.length) {
        const list = acNameRes.data.map((d) => `${d.full_name} (${d.national_id} — ${academyName(d.current_academy_id)})`).join(' | ');
        warnings.push(`أسماء مشابهة في الأكاديميات: ${list}`);
      }
      if (clubNameRes.data && clubNameRes.data.length) {
        const list = clubNameRes.data.map((d) => `${d.full_name} (${d.national_id} — ${clubName(d.current_club_id)})`).join(' | ');
        warnings.push(`أسماء مشابهة في مسار الأندية: ${list}`);
      }
    }

    if (warnings.length) {
      alertBox.className = `alert ${isDanger ? 'alert-danger' : 'alert-warning'}`;
      alertBox.textContent = warnings.join(' • ');
    } else {
      alertBox.className = 'alert alert-success';
      alertBox.textContent = 'لا يوجد تكرار في رقم الهوية أو تشابه واضح في مساري الأكاديميات والأندية.';
    }
    alertBox.classList.remove('hidden');
  }

  async function saveAcademyPlayer(e) {
    e.preventDefault();
    const id = el('ap-id').value ? Number(el('ap-id').value) : null;
    const expectedVersion = el('ap-row-version').value ? Number(el('ap-row-version').value) : null;

    const payload = {
      national_id: el('ap-national-id').value.trim(),
      player_code: el('ap-player-code').value.trim() || null,
      full_name: el('ap-full-name').value.trim(),
      birth_date: el('ap-birth-date').value || null,
      registered_category: el('ap-category').value.trim() || null,
      current_academy_id: el('ap-current-academy').value ? Number(el('ap-current-academy').value) : null,
      previous_academy_id: el('ap-previous-academy').value ? Number(el('ap-previous-academy').value) : null,
      notes: el('ap-notes').value.trim() || null
    };

    if (!payload.national_id || !payload.full_name) {
      showToast('رقم الهوية والاسم الكامل حقلان مطلوبان', 'error');
      return;
    }

    const strictId = state.settings ? state.settings.academy_strict_id_length !== false : true;
    const expectedLen = getNationalIdLength();
    if (strictId && payload.national_id.length !== expectedLen) {
      showToast(`رقم الهوية يجب أن يتكوّن من ${formatIdLengthLabel(expectedLen)} بالضبط`, 'error');
      el('ap-national-id').focus();
      return;
    }

    const btn = el('academy-player-save-btn');
    btn.disabled = true;
    try {
      if (id) {
        const { data, error } = await db
          .from('academy_players')
          .update(payload)
          .eq('id', id)
          .eq('row_version', expectedVersion)
          .select('id, row_version');
        if (error) throw error;
        if (!data || !data.length) {
          showToast('تم تعديل سجل هذا اللاعب من جهاز آخر قبل حفظك!', 'warning');
          await loadAcademyPlayers();
          closeModal('academy-player-modal');
          return;
        }
        showToast('تم تحديث بيانات لاعب الأكاديمية', 'success');
      } else {
        const { error } = await db.from('academy_players').insert(payload);
        if (error) throw error;
        showToast('تمت إضافة لاعب الأكاديمية بنجاح', 'success');
      }
      closeModal('academy-player-modal');
      await loadAcademyPlayers();
      await loadStats();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ بيانات لاعب الأكاديمية'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteAcademyPlayer(playerId) {
    const p = state.academyPlayersRows.get(Number(playerId));
    if (!p) return;
    if (!window.confirm(`هل أنت متأكد من حذف لاعب الأكاديمية «${p.full_name}» (${p.national_id})؟`)) return;
    const { error } = await db.from('academy_players').delete().eq('id', p.id);
    if (error) {
      showToast(formatDbError(error, 'تعذّر حذف اللاعب'), 'error');
      return;
    }
    showToast('تم حذف لاعب الأكاديمية', 'success');
    await loadAcademyPlayers();
    await loadStats();
  }

  // --- ترفيع لاعب من أكاديمية إلى نادٍ ---
  async function openPromoteModal(academyPlayerId) {
    if (!canEdit()) return;
    const p = state.academyPlayersRows.get(Number(academyPlayerId));
    if (!p) return;

    el('promote-player-form').reset();
    el('pr-academy-player-id').value = p.id;
    el('pr-date').value = todayIso();
    el('pr-record-club-mov').checked = true;
    el('pr-release-academy').checked = Boolean(p.current_academy_id);

    const fromAcLabel = p.current_academy_id ? academyName(p.current_academy_id) : 'بدون أكاديمية';
    el('pr-player-summary').textContent = `اللاعب: ${p.full_name} • الهوية: ${p.national_id} • الميلاد: ${p.birth_date || 'غير محدد'} • الأكاديمية الحالية: ${fromAcLabel}`;
    el('pr-notes').value = p.current_academy_id ? `ترفيع من أكاديمية: ${fromAcLabel}` : 'ترفيع من مسار الأكاديميات';

    const matchedCat = p.birth_date ? findCategoryByBirthDate(p.birth_date) : null;
    if (matchedCat) {
      el('pr-category').value = matchedCat.name;
      el('pr-category-hint').textContent = `تلقائياً حسب فئات الأندية (${matchedCat.from_year}–${matchedCat.to_year}).`;
    } else {
      el('pr-category').value = p.registered_category || '';
      el('pr-category-hint').textContent = 'يمكنك تعديل فئة النادي يدوياً إذا لزم الأمر.';
    }

    el('pr-player-code').value = p.player_code || '';
    const dupBox = el('pr-duplicate-alert');
    dupBox.classList.add('hidden');
    el('pr-save-btn').disabled = false;

    openModal('promote-player-modal');

    const { data: existingClubPlayer } = await db
      .from('players')
      .select('id, full_name, current_club_id')
      .eq('national_id', p.national_id)
      .maybeSingle();

    if (existingClubPlayer) {
      dupBox.textContent = `تنبيه: رقم الهوية (${p.national_id}) مسجّل مسبقاً في مسار الأندية للاعب «${existingClubPlayer.full_name}» (${clubName(existingClubPlayer.current_club_id)}). لا يمكن إنشاء سجل مكرر.`;
      dupBox.classList.remove('hidden');
      el('pr-save-btn').disabled = true;
    }
  }

  async function submitPromotePlayer(e) {
    e.preventDefault();
    if (!canEdit()) return;

    const acPlayerId = Number(el('pr-academy-player-id').value);
    const p = state.academyPlayersRows.get(acPlayerId);
    if (!p) return;

    const clubId = el('pr-club').value ? Number(el('pr-club').value) : null;
    if (!clubId) {
      showToast('اختر النادي الجديد أولاً', 'warning');
      el('pr-club').focus();
      return;
    }

    const expectedLen = getNationalIdLength();
    if (String(p.national_id || '').trim().length !== expectedLen) {
      showToast(`رقم هوية اللاعب لا يطابق الطول المعتمد للأندية (${formatIdLengthLabel(expectedLen)}) — عدّل بياناته أولاً.`, 'error');
      return;
    }

    const promoteDate = el('pr-date').value || todayIso();
    const division = el('pr-division').value.trim() || null;
    const category = el('pr-category').value.trim() || null;
    const playerCode = el('pr-player-code').value.trim() || null;
    const notes = el('pr-notes').value.trim() || null;
    const recordClubMov = el('pr-record-club-mov').checked;
    const releaseAcademy = el('pr-release-academy').checked;

    const btn = el('pr-save-btn');
    btn.disabled = true;
    try {
      const { data: insertedClubPlayer, error: insErr } = await db
        .from('players')
        .insert({
          national_id: p.national_id,
          player_code: playerCode,
          full_name: p.full_name,
          birth_date: p.birth_date || null,
          registered_category: category,
          division,
          current_club_id: clubId,
          previous_club_id: null,
          notes
        })
        .select('id')
        .single();

      if (insErr) throw insErr;

      if (recordClubMov) {
        const { error: movErr } = await db.from('movements').insert({
          movement_date: promoteDate,
          player_id: insertedClubPlayer.id,
          national_id: p.national_id,
          player_name: p.full_name,
          movement_type: 'تسجيل جديد',
          from_club_id: null,
          to_club_id: clubId,
          status: 'معتمد',
          notes
        });
        if (movErr) console.warn('Promote club movement warning:', movErr);
      }

      if (releaseAcademy) {
        const prevAcId = p.current_academy_id || null;
        const { error: relErr } = await db
          .from('academy_players')
          .update({
            previous_academy_id: prevAcId,
            current_academy_id: null
          })
          .eq('id', p.id)
          .eq('row_version', p.row_version);

        if (relErr) console.warn('Release academy player warning:', relErr);

        const { error: acMovErr } = await db.from('academy_movements').insert({
          movement_date: promoteDate,
          player_id: p.id,
          national_id: p.national_id,
          player_name: p.full_name,
          movement_type: 'تحرير',
          from_academy_id: prevAcId,
          to_academy_id: null,
          status: 'معتمد',
          notes: `تم الترفيع إلى نادي: ${clubName(clubId)}`
        });
        if (acMovErr) console.warn('Promote academy release movement warning:', acMovErr);
      }

      closeModal('promote-player-modal');
      showToast(`تم ترفيع «${p.full_name}» إلى نادي «${clubName(clubId)}» بنجاح`, 'success');
      await Promise.all([loadAcademyPlayers(), loadStats()]);
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر إتمام الترفيع'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function openAcademyPlayerDetailModal(playerId) {
    const p = state.academyPlayersRows.get(Number(playerId));
    if (!p) return;
    state.currentDetailAcademyPlayerId = p.id;

    el('academy-player-detail-title').textContent = `بطاقة لاعب أكاديمية: ${p.full_name}`;
    if (el('apd-print-date')) el('apd-print-date').textContent = todayIso();

    const fields = [
      ['الاسم الكامل', p.full_name],
      ['رقم الهوية', formatNationalIdForDisplay(p.national_id)],
      ['كود اللاعب', p.player_code || '-'],
      [canEdit() ? 'تاريخ الميلاد' : 'سنة الميلاد', formatBirthDateForDisplay(p.birth_date)],
      ['الفئة العمرية', p.registered_category || '-'],
      ['الأكاديمية الحالية', academyName(p.current_academy_id)],
      ['الأكاديمية السابقة', academyName(p.previous_academy_id)],
      ['ملاحظات', p.notes || '-']
    ];

    el('apd-info-grid').innerHTML = fields
      .map(([label, val]) => `
        <div class="detail-item">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(val)}</strong>
        </div>
      `)
      .join('');

    const tbody = el('apd-movements-tbody');
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">جاري تحميل الحركات...</td></tr>';
    openModal('academy-player-detail-modal');

    const { data, error } = await db
      .from('academy_movements')
      .select('movement_date, movement_type, from_academy_id, to_academy_id, status, notes')
      .or(`player_id.eq.${p.id},national_id.eq.${sanitizeFilter(p.national_id)}`)
      .order('movement_date', { ascending: false })
      .order('id', { ascending: false });

    if (error) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">تعذّر تحميل سجل الحركات</td></tr>';
      return;
    }

    if (!data || !data.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">لا توجد حركات مسجّلة لهذا اللاعب</td></tr>';
      return;
    }

    tbody.innerHTML = data
      .map((m) => `
        <tr>
          <td dir="ltr">${escapeHtml(m.movement_date)}</td>
          <td>${escapeHtml(m.movement_type)}</td>
          <td>${escapeHtml(academyName(m.from_academy_id))}</td>
          <td>${escapeHtml(academyName(m.to_academy_id))}</td>
          <td>${statusBadge(m.status)}</td>
          <td>${escapeHtml(m.notes || '-')}</td>
        </tr>
      `)
      .join('');
  }

  async function exportAllAcademyPlayersCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    showToast('جاري تجهيز تصدير لاعبي الأكاديميات...', 'info');
    try {
      const all = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('academy_players')
          .select('id, player_code, national_id, full_name, birth_date, registered_category, current_academy_id, previous_academy_id, notes, updated_at')
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      downloadCsv(
        `academy-players-backup-${todayIso()}.csv`,
        ['ID', 'كود اللاعب', 'رقم الهوية', 'الاسم الكامل', 'تاريخ الميلاد', 'الفئة', 'الأكاديمية الحالية', 'الأكاديمية السابقة', 'ملاحظات', 'آخر تحديث'],
        all.map((p) => [
          p.id,
          p.player_code || '',
          p.national_id,
          p.full_name,
          p.birth_date || '',
          p.registered_category || '',
          p.current_academy_id ? academyName(p.current_academy_id) : '',
          p.previous_academy_id ? academyName(p.previous_academy_id) : '',
          p.notes || '',
          p.updated_at || ''
        ])
      );
      showToast(`تم تصدير ${all.length} لاعب أكاديمية بنجاح`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير لاعبي الأكاديميات'), 'error');
    }
  }

  // --- إشعار الحركة الرسمي للطباعة (الأندية والأكاديميات) ---
  function openMovementNoticeModal(track, movId) {
    const m = track === 'academies'
      ? state.academyMovementsRows.get(Number(movId))
      : state.movementsRows.get(Number(movId));
    if (!m) return;

    const isAcad = track === 'academies';
    const entityLabel = isAcad ? 'الأكاديمية' : 'النادي';
    const fromLabel = isAcad ? academyName(m.from_academy_id) : clubName(m.from_club_id);
    const toLabel = isAcad ? academyName(m.to_academy_id) : clubName(m.to_club_id);

    if (el('mn-print-date')) el('mn-print-date').textContent = todayIso();
    if (el('mn-doc-type')) {
      el('mn-doc-type').textContent = isAcad
        ? `إشعار ${m.movement_type} رسمي — مسار الأكاديميات`
        : `إشعار ${m.movement_type} رسمي`;
    }
    if (el('mn-modal-title')) el('mn-modal-title').textContent = `إشعار ${m.movement_type} لاعب`;
    if (el('mn-body-text')) {
      el('mn-body-text').textContent = `تشهد دائرة شؤون اللاعبين في الاتحاد الفلسطيني لكرة القدم – غزة بأنه تم تسجيل واعتماد حركة «${m.movement_type}» للاعب ${m.player_name} بتاريخ ${m.movement_date}، وذلك وفق البيانات الرسمية المعتمدة أدناه:`;
    }

    const fields = [
      ['الاسم الكامل للاعب', m.player_name],
      ['رقم الهوية', formatNationalIdForDisplay(m.national_id)],
      ['رقم الحركة المرجعي', `#${m.id}`],
      ['نوع الحركة', m.movement_type],
      ['تاريخ الحركة', m.movement_date],
      ['حالة الحركة', m.status],
      [`من ${entityLabel}`, fromLabel],
      [`إلى ${entityLabel}`, toLabel],
      ['ملاحظات', m.notes || '-']
    ];

    if (el('mn-info-grid')) {
      el('mn-info-grid').innerHTML = fields
        .map(([label, val]) => `
          <div class="detail-item">
            <span>${escapeHtml(label)}</span>
            <strong>${escapeHtml(val)}</strong>
          </div>
        `)
        .join('');
    }

    openModal('movement-notice-modal');
  }

  // --- حركات الأكاديميات ---
  async function loadAcademyMovements() {
    const pageSize = state.academyMovementsPageSize;
    const from = (state.academyMovementsPage - 1) * pageSize;
    const to = from + pageSize - 1;
    const sortCfg = state.sort['academy-movements'];

    let query = db
      .from('academy_movements')
      .select('id, movement_date, player_id, national_id, player_name, movement_type, from_academy_id, to_academy_id, status, notes', { count: 'exact' });

    const orExpr = buildMovementSearchOr(el('academy-movement-search').value);
    if (orExpr) query = query.or(orExpr);
    const typeVal = el('academy-movement-type-filter').value;
    if (typeVal) query = query.eq('movement_type', typeVal);
    const statusVal = el('academy-movement-status-filter').value;
    if (statusVal) query = query.eq('status', statusVal);

    query = query.order(sortCfg.col, { ascending: sortCfg.asc, nullsFirst: false });
    if (sortCfg.col !== 'id') query = query.order('id', { ascending: false });

    const { data, count, error } = await query.range(from, to);

    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل حركات الأكاديميات'), 'error');
      return;
    }

    state.academyMovementsTotal = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(state.academyMovementsTotal / pageSize));
    if (state.academyMovementsPage > totalPages) {
      state.academyMovementsPage = totalPages;
      return loadAcademyMovements();
    }

    state.academyMovementsRows.clear();
    (data || []).forEach((m) => state.academyMovementsRows.set(m.id, m));

    const tbody = el('academy-movements-tbody');
    const colSpan = canEdit() ? 9 : 8;
    if (!data || !data.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا توجد حركات مطابقة</td></tr>`;
    } else {
      tbody.innerHTML = data
        .map((m) => `
          <tr>
            <td data-label="التاريخ" dir="ltr">${escapeHtml(m.movement_date)}</td>
            <td class="cell-primary"><strong>${escapeHtml(m.player_name)}</strong></td>
            <td data-label="رقم الهوية" dir="ltr">${escapeHtml(formatNationalIdForDisplay(m.national_id))}</td>
            <td data-label="نوع الحركة">${escapeHtml(m.movement_type)}</td>
            <td data-label="من أكاديمية">${escapeHtml(academyName(m.from_academy_id))}</td>
            <td data-label="إلى أكاديمية">${escapeHtml(academyName(m.to_academy_id))}</td>
            <td data-label="الحالة">${statusBadge(m.status)}</td>
            <td data-label="ملاحظات">${escapeHtml(m.notes || '-')}</td>
            ${canEdit() ? `
              <td data-label="إجراءات">
                <div class="row-actions">
                  ${m.status === 'معتمد' ? `<button type="button" class="btn btn-outline btn-sm" data-action="print-academy-notice" data-id="${m.id}">إشعار</button>` : ''}
                  <button type="button" class="btn btn-outline btn-sm" data-action="edit-academy-movement" data-id="${m.id}">تعديل</button>
                  ${isAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="delete-academy-movement" data-id="${m.id}">حذف</button>` : ''}
                </div>
              </td>` : ''}
          </tr>
        `)
        .join('');
    }

    el('academy-movements-summary').textContent = `إجمالي الحركات: ${state.academyMovementsTotal}`;
    el('academy-movements-page-info').textContent = `صفحة ${state.academyMovementsPage} من ${totalPages}`;
    el('academy-movements-prev').disabled = state.academyMovementsPage <= 1;
    el('academy-movements-next').disabled = state.academyMovementsPage >= totalPages;
  }

  function openAcademyMovementModal(mov = null) {
    el('academy-movement-form').reset();
    el('am-lookup-results').classList.add('hidden');
    el('am-lookup-results').innerHTML = '';
    state.selectedAcademyMovementPlayer = null;

    if (mov) {
      el('academy-movement-modal-title').textContent = 'تعديل حركة أكاديمية';
      el('am-id').value = mov.id;
      el('am-player-id').value = mov.player_id || '';
      el('am-national-id').value = mov.national_id || '';
      el('am-player-name').value = mov.player_name || '';
      el('am-date').value = mov.movement_date || todayIso();
      el('am-type').value = mov.movement_type;
      el('am-from-academy').value = mov.from_academy_id || '';
      el('am-to-academy').value = mov.to_academy_id || '';
      el('am-status').value = mov.status;
      el('am-notes').value = mov.notes || '';
      el('am-sync-academy').checked = false;

      if (mov.player_id) {
        el('am-selected-player-info').textContent = `مرتبط باللاعب رقم #${mov.player_id}: ${mov.player_name}`;
        el('am-selected-player-info').classList.remove('hidden');
      } else {
        el('am-selected-player-info').classList.add('hidden');
      }
    } else {
      el('academy-movement-modal-title').textContent = 'تسجيل حركة أكاديمية';
      el('am-id').value = '';
      el('am-player-id').value = '';
      el('am-date').value = todayIso();
      el('am-status').value = 'قيد المراجعة';
      el('am-sync-academy').checked = true;
      el('am-selected-player-info').classList.add('hidden');
    }
    openModal('academy-movement-modal');
  }

  const lookupAcademyMovementPlayer = debounce(async () => {
    const raw = sanitizeFilter(el('am-player-lookup').value);
    const box = el('am-lookup-results');
    if (raw.length < 2) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    const orExpr = buildSmartSearchOr(raw);
    const { data, error } = await db
      .from('academy_players')
      .select('id, full_name, national_id, current_academy_id, row_version')
      .or(orExpr)
      .limit(8);

    if (error) return;
    if (!data || !data.length) {
      box.innerHTML = '<div class="muted">لا يوجد لاعبون مطابقون</div>';
      box.classList.remove('hidden');
      return;
    }

    box.innerHTML = data
      .map((p) => `
        <button type="button" class="lookup-item" data-pick-academy-player='${escapeHtml(JSON.stringify(p))}'>
          <strong>${escapeHtml(p.full_name)}</strong> — <span dir="ltr">${escapeHtml(p.national_id)}</span> (${escapeHtml(academyName(p.current_academy_id))})
        </button>
      `)
      .join('');
    box.classList.remove('hidden');
  }, 300);

  async function saveAcademyMovement(e) {
    e.preventDefault();
    const id = el('am-id').value ? Number(el('am-id').value) : null;
    let targetPlayerId = el('am-player-id').value ? Number(el('am-player-id').value) : null;
    const movType = el('am-type').value;
    const movStatus = el('am-status').value;
    const fromAcademyId = el('am-from-academy').value ? Number(el('am-from-academy').value) : null;
    const toAcademyId = el('am-to-academy').value ? Number(el('am-to-academy').value) : null;
    const syncAcademy = el('am-sync-academy').checked;

    if (syncAcademy && movStatus === 'معتمد' && (movType === 'تسجيل جديد' || movType === 'انتقال') && !toAcademyId) {
      showToast('اختر «إلى أكاديمية» لتحديث أكاديمية اللاعب تلقائياً عند اعتماد الحركة.', 'warning');
      return;
    }

    const payload = {
      movement_date: el('am-date').value,
      player_id: targetPlayerId,
      national_id: el('am-national-id').value.trim(),
      player_name: el('am-player-name').value.trim(),
      movement_type: movType,
      from_academy_id: fromAcademyId,
      to_academy_id: toAcademyId,
      status: movStatus,
      notes: el('am-notes').value.trim() || null
    };

    const btn = el('academy-movement-save-btn');
    btn.disabled = true;
    try {
      if (syncAcademy && movStatus === 'معتمد' && !targetPlayerId && payload.national_id) {
        const { data: matched } = await db
          .from('academy_players')
          .select('id')
          .eq('national_id', payload.national_id)
          .maybeSingle();
        if (matched) {
          targetPlayerId = matched.id;
          payload.player_id = targetPlayerId;
        }
      }

      const res = id
        ? await db.from('academy_movements').update(payload).eq('id', id)
        : await db.from('academy_movements').insert(payload);
      if (res.error) throw res.error;

      if (syncAcademy && movStatus === 'معتمد') {
        if (!targetPlayerId) {
          showToast('تم حفظ الحركة، لكن لم يتم العثور على اللاعب في سجل لاعبي الأكاديميات لتحديث أكاديميته تلقائياً.', 'warning');
        } else {
          const { data: latest, error: fetchErr } = await db
            .from('academy_players')
            .select('id, current_academy_id, row_version')
            .eq('id', targetPlayerId)
            .single();

          if (fetchErr || !latest) {
            showToast('تم حفظ الحركة، لكن تعذّر قراءة سجل اللاعب لتحديث أكاديميته تلقائياً.', 'warning');
          } else {
            const playerUpdate =
              movType === 'تحرير'
                ? { previous_academy_id: fromAcademyId ?? latest.current_academy_id, current_academy_id: null }
                : { previous_academy_id: fromAcademyId ?? latest.current_academy_id, current_academy_id: toAcademyId };

            const { data: updated, error: updErr } = await db
              .from('academy_players')
              .update(playerUpdate)
              .eq('id', latest.id)
              .eq('row_version', latest.row_version)
              .select('id');

            if (updErr || !updated || !updated.length) {
              showToast('تم حفظ الحركة، لكن حدث تعارض أثناء تحديث أكاديمية اللاعب — يرجى التحديث يدوياً.', 'warning');
            } else {
              showToast('تم حفظ الحركة وتحديث أكاديمية اللاعب بنجاح', 'success');
            }
          }
        }
      } else {
        showToast(id ? 'تم تحديث حركة الأكاديمية' : 'تم تسجيل حركة الأكاديمية', 'success');
      }

      closeModal('academy-movement-modal');
      await loadAcademyMovements();
      await loadStats();
      if (state.activeTab === 'academy-players') await loadAcademyPlayers();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ حركة الأكاديمية'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteAcademyMovement(movId) {
    if (!window.confirm('هل أنت متأكد من حذف هذه الحركة؟')) return;
    const { error } = await db.from('academy_movements').delete().eq('id', Number(movId));
    if (error) {
      showToast(formatDbError(error, 'تعذّر حذف الحركة'), 'error');
      return;
    }
    showToast('تم حذف الحركة', 'success');
    await loadAcademyMovements();
    await loadStats();
  }

  async function exportAllAcademyMovementsCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    showToast('جاري تجهيز تصدير حركات الأكاديميات...', 'info');
    try {
      const all = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('academy_movements')
          .select('id, movement_date, player_name, national_id, movement_type, from_academy_id, to_academy_id, status, notes')
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      downloadCsv(
        `academy-movements-backup-${todayIso()}.csv`,
        ['ID', 'التاريخ', 'اسم اللاعب', 'رقم الهوية', 'نوع الحركة', 'من أكاديمية', 'إلى أكاديمية', 'الحالة', 'ملاحظات'],
        all.map((m) => [
          m.id,
          m.movement_date,
          m.player_name,
          m.national_id,
          m.movement_type,
          m.from_academy_id ? academyName(m.from_academy_id) : '',
          m.to_academy_id ? academyName(m.to_academy_id) : '',
          m.status,
          m.notes || ''
        ])
      );
      showToast(`تم تصدير ${all.length} حركة أكاديمية بنجاح`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير حركات الأكاديميات'), 'error');
    }
  }

  // --- كشف أكاديمية للطباعة (بدون درجة) ---
  function clearAcademyRosterTable() {
    state.academyRosterRows = [];
    state.academyRosterName = '';
    state.academyRosterIncludeName = false;
    if (el('academy-roster-col-header')) el('academy-roster-col-header').classList.add('hidden');
    if (el('academy-roster-print-date')) el('academy-roster-print-date').textContent = '-';
    el('academy-roster-title').textContent = 'اختر أكاديمية أو «كل الأكاديميات» لعرض الكشف';
    el('academy-roster-meta').textContent = '';
    el('academy-roster-tbody').innerHTML = '<tr><td colspan="8" class="empty-cell">اختر أكاديمية أو «كل الأكاديميات» ثم اضغط «عرض الكشف»</td></tr>';
    if (el('btn-pdf-academy-roster')) el('btn-pdf-academy-roster').disabled = true;
    el('btn-print-academy-roster').disabled = true;
    el('btn-export-academy-roster').disabled = true;
  }

  async function loadAcademyRoster() {
    const acVal = el('academy-roster-select').value;
    if (!acVal) {
      showToast('اختر أكاديمية أو «كل الأكاديميات» أولاً', 'warning');
      return;
    }

    const isAll = acVal === '__all__';
    const isNone = acVal === '__none__';
    const catFilter = el('academy-roster-category-filter') ? el('academy-roster-category-filter').value : '';
    const rawSearch = el('academy-roster-search') ? sanitizeFilter(el('academy-roster-search').value) : '';
    const searchOrExpr = buildSmartSearchOr(rawSearch);

    const all = [];
    let offset = 0;
    try {
      while (true) {
        let q = db
          .from('academy_players')
          .select('id, player_code, full_name, national_id, birth_date, registered_category, current_academy_id, notes')
          .order('full_name', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);

        if (isNone) q = q.is('current_academy_id', null);
        else if (!isAll) q = q.eq('current_academy_id', Number(acVal));

        if (catFilter) q = q.eq('registered_category', catFilter);
        if (searchOrExpr) q = q.or(searchOrExpr);

        const { data, error } = await q;
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      if (isAll) {
        all.sort((a, b) => {
          const c = academyName(a.current_academy_id).localeCompare(academyName(b.current_academy_id), 'ar');
          return c !== 0 ? c : String(a.full_name || '').localeCompare(String(b.full_name || ''), 'ar');
        });
      }

      state.academyRosterRows = all;
      state.academyRosterIncludeName = isAll;

      let title = '';
      let fileLabel = '';
      if (isAll) {
        title = catFilter ? `كشف جميع لاعبي الأكاديميات — فئة: ${catFilter}` : 'كشف جميع لاعبي الأكاديميات';
        fileLabel = catFilter ? `كل-الأكاديميات-${catFilter}` : 'كل-الأكاديميات';
      } else if (isNone) {
        title = catFilter ? `كشف لاعبي الأكاديميات (بدون أكاديمية) — فئة: ${catFilter}` : 'كشف لاعبي الأكاديميات (بدون أكاديمية)';
        fileLabel = 'بدون-أكاديمية';
      } else {
        const aName = academyName(acVal);
        title = `كشف لاعبي أكاديمية: ${aName}`;
        fileLabel = catFilter ? `${aName}-${catFilter}` : aName;
      }

      state.academyRosterName = fileLabel;
      const issueDate = todayIso();
      if (el('academy-roster-print-date')) el('academy-roster-print-date').textContent = issueDate;
      if (el('academy-roster-doc-type') && state.settings && state.settings.academy_roster_title) {
        el('academy-roster-doc-type').textContent = state.settings.academy_roster_title;
      }

      const metaParts = [`تاريخ الإصدار: ${issueDate}`, `العدد الإجمالي: ${all.length} لاعب`];
      if (catFilter) metaParts.push(`الفئة: ${catFilter}`);
      if (rawSearch) metaParts.push(`بحث: ${rawSearch}`);

      el('academy-roster-title').textContent = title;
      el('academy-roster-meta').textContent = metaParts.join(' — ');

      if (el('academy-roster-col-header')) {
        el('academy-roster-col-header').classList.toggle('hidden', !isAll);
      }

      const tbody = el('academy-roster-tbody');
      const colSpan = isAll ? 8 : 7;
      if (!all.length) {
        tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا يوجد لاعبون مطابقون للخيارات المحددة</td></tr>`;
      } else {
        tbody.innerHTML = all
          .map((p, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td dir="ltr">${escapeHtml(p.player_code || '-')}</td>
              <td><strong>${escapeHtml(p.full_name)}</strong></td>
              <td dir="ltr">${escapeHtml(formatNationalIdForDisplay(p.national_id))}</td>
              <td dir="ltr">${escapeHtml(formatBirthDateForDisplay(p.birth_date))}</td>
              <td>${escapeHtml(p.registered_category || '-')}</td>
              ${isAll ? `<td>${escapeHtml(academyName(p.current_academy_id))}</td>` : ''}
              <td>${escapeHtml(p.notes || '')}</td>
            </tr>
          `)
          .join('');
      }

      if (el('btn-pdf-academy-roster')) el('btn-pdf-academy-roster').disabled = all.length === 0;
      el('btn-print-academy-roster').disabled = all.length === 0;
      el('btn-export-academy-roster').disabled = all.length === 0;
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحميل كشف الأكاديمية'), 'error');
    }
  }

  function exportAcademyRosterCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    if (!state.academyRosterRows.length) return;
    const includeName = state.academyRosterIncludeName;
    const headers = includeName
      ? ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'الأكاديمية', 'ملاحظات']
      : ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'ملاحظات'];

    const rows = state.academyRosterRows.map((p, idx) => {
      const base = [idx + 1, p.player_code || '', p.full_name, p.national_id, p.birth_date || '', p.registered_category || ''];
      if (includeName) base.push(p.current_academy_id ? academyName(p.current_academy_id) : 'بدون أكاديمية');
      base.push(p.notes || '');
      return base;
    });

    const safeName = String(state.academyRosterName || 'academy-roster').replace(/[\\/:*?"<>|]/g, '-');
    downloadCsv(`academy-roster-${safeName}-${todayIso()}.csv`, headers, rows);
  }

  // --- اللاعبون (الأندية) ---
  function buildPlayersQuery(selectCols, options = {}) {
    let query = db.from('players').select(selectCols, options);
    const orExpr = buildSmartSearchOr(el('player-search').value);

    const clubFilter = el('player-club-filter').value;
    if (clubFilter === '__none__') query = query.is('current_club_id', null);
    else if (clubFilter) query = query.eq('current_club_id', Number(clubFilter));

    const divFilter = sanitizeFilter(el('player-division-filter').value);
    if (divFilter) query = query.ilike('division', `%${divFilter}%`);

    const catFilter = el('player-category-filter') ? el('player-category-filter').value : '';
    if (catFilter) query = query.eq('registered_category', catFilter);

    const missFilter = canEdit() && el('player-missing-filter') ? el('player-missing-filter').value : '';
    let missingOr = '';
    if (missFilter === 'birth_date') {
      query = query.is('birth_date', null);
    } else if (missFilter === 'current_club_id') {
      query = query.is('current_club_id', null);
    } else if (missFilter === 'registered_category') {
      missingOr = 'registered_category.is.null,registered_category.eq.""';
    } else if (missFilter === 'player_code') {
      missingOr = 'player_code.is.null,player_code.eq.""';
    } else if (missFilter === 'any') {
      missingOr = 'birth_date.is.null,registered_category.is.null,registered_category.eq."",player_code.is.null,player_code.eq."",current_club_id.is.null';
    }

    query = applyCombinedOrFilter(query, orExpr, missingOr);
    return query;
  }

  async function loadPlayers() {
    const pageSize = state.playersPageSize;
    const from = (state.playersPage - 1) * pageSize;
    const to = from + pageSize - 1;
    const sortCfg = state.sort.players;

    let q = buildPlayersQuery(
      'id, player_code, national_id, full_name, birth_date, registered_category, division, current_club_id, previous_club_id, notes, row_version',
      { count: 'exact' }
    ).order(sortCfg.col, { ascending: sortCfg.asc, nullsFirst: false });

    if (sortCfg.col !== 'id') {
      q = q.order('id', { ascending: false });
    }

    const { data, count, error } = await q.range(from, to);

    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل اللاعبين'), 'error');
      return;
    }

    state.playersTotal = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(state.playersTotal / pageSize));
    if (state.playersPage > totalPages) {
      state.playersPage = totalPages;
      return loadPlayers();
    }

    state.playersRows.clear();
    (data || []).forEach((p) => state.playersRows.set(p.id, p));

    const tbody = el('players-tbody');
    const colSpan = canEdit() ? 10 : 9;
    const birthLabel = canEdit() ? 'تاريخ الميلاد' : 'سنة الميلاد';
    if (!data || !data.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا توجد نتائج مطابقة</td></tr>`;
    } else {
      tbody.innerHTML = data
        .map((p, idx) => `
          <tr>
            <td data-label="#">${from + idx + 1}</td>
            <td data-label="الكود" dir="ltr">${escapeHtml(p.player_code || '-')}</td>
            <td class="cell-primary"><button type="button" class="player-link-btn" data-action="view-player" data-id="${p.id}">${escapeHtml(p.full_name)}</button></td>
            <td data-label="رقم الهوية" dir="ltr">${escapeHtml(formatNationalIdForDisplay(p.national_id))}</td>
            <td data-label="${birthLabel}" dir="ltr">${escapeHtml(formatBirthDateForDisplay(p.birth_date))}</td>
            <td data-label="الفئة">${escapeHtml(p.registered_category || '-')}</td>
            <td data-label="الدرجة">${escapeHtml(p.division || '-')}</td>
            <td data-label="النادي الحالي">${escapeHtml(clubName(p.current_club_id))}</td>
            <td data-label="النادي السابق">${escapeHtml(clubName(p.previous_club_id))}</td>
            ${canEdit() ? `
              <td data-label="إجراءات">
                <div class="row-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-action="edit-player" data-id="${p.id}">تعديل</button>
                  ${isAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="delete-player" data-id="${p.id}">حذف</button>` : ''}
                </div>
              </td>` : ''}
          </tr>
        `)
        .join('');
    }

    el('players-summary').textContent = `إجمالي النتائج: ${state.playersTotal} لاعب`;
    el('players-page-info').textContent = `صفحة ${state.playersPage} من ${totalPages}`;
    el('players-prev').disabled = state.playersPage <= 1;
    el('players-next').disabled = state.playersPage >= totalPages;
  }

  function openPlayerModal(player = null) {
    el('player-form').reset();
    el('duplicate-alert').classList.add('hidden');
    if (el('p-category-hint')) el('p-category-hint').textContent = '';

    const expectedLen = getNationalIdLength();
    if (el('p-national-id-hint')) {
      el('p-national-id-hint').textContent = `(${expectedLen === 2 ? 'خانتان' : formatIdLengthLabel(expectedLen)})`;
    }

    if (player) {
      el('player-modal-title').textContent = 'تعديل بيانات لاعب';
      el('p-id').value = player.id;
      el('p-row-version').value = player.row_version;
      el('p-national-id').value = player.national_id || '';
      el('p-player-code').value = player.player_code || '';
      el('p-full-name').value = player.full_name || '';
      el('p-birth-date').value = player.birth_date || '';
      el('p-category').value = player.registered_category || '';
      el('p-division').value = player.division || '';
      if (player.current_club_id && !el('p-current-club').querySelector(`option[value="${player.current_club_id}"]`)) {
        const opt = document.createElement('option');
        opt.value = player.current_club_id;
        opt.textContent = `${clubName(player.current_club_id)} (معطّل)`;
        el('p-current-club').appendChild(opt);
      }
      el('p-current-club').value = player.current_club_id || '';
      el('p-previous-club').value = player.previous_club_id || '';
      el('p-notes').value = player.notes || '';
    } else {
      el('player-modal-title').textContent = 'إضافة لاعب جديد';
      el('p-id').value = '';
      el('p-row-version').value = '';
    }
    openModal('player-modal');
  }

  async function checkDuplicatePlayer() {
    const editingId = el('p-id').value ? Number(el('p-id').value) : null;
    const natId = el('p-national-id').value.trim();
    const normName = normalizeArabic(el('p-full-name').value);
    const alertBox = el('duplicate-alert');
    const expectedLen = getNationalIdLength();

    if (!natId && normName.length < 3) {
      alertBox.className = 'alert alert-warning';
      alertBox.textContent = 'أدخل رقم الهوية أو 3 أحرف من الاسم على الأقل لإجراء الفحص.';
      alertBox.classList.remove('hidden');
      return;
    }

    const warnings = [];
    let isDanger = false;

    if (natId) {
      if (natId.length !== expectedLen) {
        warnings.push(`تنبيه: طول رقم الهوية (${natId.length}) لا يطابق الطول المعتمد في الإعدادات (${formatIdLengthLabel(expectedLen)}).`);
      }
      let qClub = db.from('players').select('id, full_name, national_id, current_club_id').eq('national_id', natId);
      if (editingId) qClub = qClub.neq('id', editingId);

      const [clubRes, acRes] = await Promise.all([
        qClub.limit(3),
        db.from('academy_players').select('id, full_name, national_id, current_academy_id').eq('national_id', natId).limit(3)
      ]);

      if (clubRes.data && clubRes.data.length) {
        isDanger = true;
        warnings.push(`رقم الهوية مكرّر في الأندية للاعب: ${clubRes.data[0].full_name} (النادي: ${clubName(clubRes.data[0].current_club_id)})`);
      }
      if (acRes.data && acRes.data.length) {
        warnings.push(`تكرار متقاطع: رقم الهوية مسجّل أيضاً في مسار الأكاديميات للاعب ${acRes.data[0].full_name} (${academyName(acRes.data[0].current_academy_id)}) — يمكنك ترفيعه مباشرة من قسم لاعبي الأكاديميات`);
      }
    }

    if (normName.length >= 3) {
      const cleanNorm = sanitizeFilter(normName);
      let qClubName = db
        .from('players')
        .select('id, full_name, national_id, current_club_id')
        .ilike('normalized_name', `%${cleanNorm}%`);
      if (editingId) qClubName = qClubName.neq('id', editingId);

      const [clubNameRes, acNameRes] = await Promise.all([
        qClubName.limit(5),
        db.from('academy_players').select('id, full_name, national_id, current_academy_id').ilike('normalized_name', `%${cleanNorm}%`).limit(3)
      ]);

      if (clubNameRes.data && clubNameRes.data.length) {
        const list = clubNameRes.data.map((d) => `${d.full_name} (${d.national_id} — ${clubName(d.current_club_id)})`).join(' | ');
        warnings.push(`أسماء مشابهة في الأندية: ${list}`);
      }
      if (acNameRes.data && acNameRes.data.length) {
        const list = acNameRes.data.map((d) => `${d.full_name} (${d.national_id} — ${academyName(d.current_academy_id)})`).join(' | ');
        warnings.push(`أسماء مشابهة في الأكاديميات: ${list}`);
      }
    }

    if (warnings.length) {
      alertBox.className = `alert ${isDanger ? 'alert-danger' : 'alert-warning'}`;
      alertBox.textContent = warnings.join(' • ');
    } else {
      alertBox.className = 'alert alert-success';
      alertBox.textContent = 'لا يوجد تكرار في رقم الهوية أو تشابه واضح في مساري الأندية والأكاديميات.';
    }
    alertBox.classList.remove('hidden');
  }

  async function savePlayer(e) {
    e.preventDefault();
    const id = el('p-id').value ? Number(el('p-id').value) : null;
    const expectedVersion = el('p-row-version').value ? Number(el('p-row-version').value) : null;

    const payload = {
      national_id: el('p-national-id').value.trim(),
      player_code: el('p-player-code').value.trim() || null,
      full_name: el('p-full-name').value.trim(),
      birth_date: el('p-birth-date').value || null,
      registered_category: el('p-category').value.trim() || null,
      division: el('p-division').value.trim() || null,
      current_club_id: el('p-current-club').value ? Number(el('p-current-club').value) : null,
      previous_club_id: el('p-previous-club').value ? Number(el('p-previous-club').value) : null,
      notes: el('p-notes').value.trim() || null
    };

    if (!payload.national_id || !payload.full_name) {
      showToast('رقم الهوية والاسم الكامل حقلان مطلوبان', 'error');
      return;
    }

    const expectedLen = getNationalIdLength();
    if (payload.national_id.length !== expectedLen) {
      showToast(`رقم الهوية يجب أن يتكوّن من ${formatIdLengthLabel(expectedLen)} بالضبط (الحالي: ${payload.national_id.length})`, 'error');
      el('p-national-id').focus();
      return;
    }

    const btn = el('player-save-btn');
    btn.disabled = true;
    try {
      if (id) {
        const { data, error } = await db
          .from('players')
          .update(payload)
          .eq('id', id)
          .eq('row_version', expectedVersion)
          .select('id, row_version');
        if (error) throw error;
        if (!data || !data.length) {
          showToast('تم تعديل سجل هذا اللاعب من جهاز آخر قبل حفظك! أعد فتح السجل لمراجعة النسخة الأحدث.', 'warning');
          await loadPlayers();
          closeModal('player-modal');
          return;
        }
        showToast('تم تحديث بيانات اللاعب بنجاح', 'success');
      } else {
        const { error } = await db.from('players').insert(payload);
        if (error) throw error;
        showToast('تمت إضافة اللاعب بنجاح', 'success');
      }
      closeModal('player-modal');
      await loadPlayers();
      await loadStats();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ بيانات اللاعب'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function deletePlayer(playerId) {
    const p = state.playersRows.get(Number(playerId));
    if (!p) return;
    if (!window.confirm(`هل أنت متأكد من حذف اللاعب «${p.full_name}» (${p.national_id})؟`)) return;
    const { error } = await db.from('players').delete().eq('id', p.id);
    if (error) {
      showToast(formatDbError(error, 'تعذّر حذف اللاعب'), 'error');
      return;
    }
    showToast('تم حذف اللاعب', 'success');
    await loadPlayers();
    await loadStats();
  }

  async function exportAllPlayersCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    showToast('جاري تجهيز ملف التصدير...', 'info');
    try {
      const all = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('players')
          .select('id, player_code, national_id, full_name, birth_date, registered_category, division, current_club_id, previous_club_id, notes, updated_at')
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      downloadCsv(
        `players-backup-${todayIso()}.csv`,
        ['ID', 'كود اللاعب', 'رقم الهوية', 'الاسم الكامل', 'تاريخ الميلاد', 'الفئة', 'الدرجة', 'النادي الحالي', 'النادي السابق', 'ملاحظات', 'آخر تحديث'],
        all.map((p) => [
          p.id,
          p.player_code || '',
          p.national_id,
          p.full_name,
          p.birth_date || '',
          p.registered_category || '',
          p.division || '',
          p.current_club_id ? clubName(p.current_club_id) : '',
          p.previous_club_id ? clubName(p.previous_club_id) : '',
          p.notes || '',
          p.updated_at || ''
        ])
      );
      showToast(`تم تصدير ${all.length} لاعباً بنجاح`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير اللاعبين'), 'error');
    }
  }

  // --- الحركات والانتقالات (الأندية) ---
  async function loadMovements() {
    const pageSize = state.movementsPageSize;
    const from = (state.movementsPage - 1) * pageSize;
    const to = from + pageSize - 1;
    const sortCfg = state.sort.movements;

    let query = db
      .from('movements')
      .select('id, movement_date, player_id, national_id, player_name, movement_type, from_club_id, to_club_id, status, notes', { count: 'exact' });

    const orExpr = buildMovementSearchOr(el('movement-search').value);
    if (orExpr) query = query.or(orExpr);
    const typeVal = el('movement-type-filter').value;
    if (typeVal) query = query.eq('movement_type', typeVal);
    const statusVal = el('movement-status-filter').value;
    if (statusVal) query = query.eq('status', statusVal);

    query = query.order(sortCfg.col, { ascending: sortCfg.asc, nullsFirst: false });
    if (sortCfg.col !== 'id') query = query.order('id', { ascending: false });

    const { data, count, error } = await query.range(from, to);

    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل الحركات'), 'error');
      return;
    }

    state.movementsTotal = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(state.movementsTotal / pageSize));
    if (state.movementsPage > totalPages) {
      state.movementsPage = totalPages;
      return loadMovements();
    }

    state.movementsRows.clear();
    (data || []).forEach((m) => state.movementsRows.set(m.id, m));

    const tbody = el('movements-tbody');
    const colSpan = canEdit() ? 9 : 8;
    if (!data || !data.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا توجد حركات مطابقة</td></tr>`;
    } else {
      tbody.innerHTML = data
        .map((m) => `
          <tr>
            <td data-label="التاريخ" dir="ltr">${escapeHtml(m.movement_date)}</td>
            <td class="cell-primary"><strong>${escapeHtml(m.player_name)}</strong></td>
            <td data-label="رقم الهوية" dir="ltr">${escapeHtml(formatNationalIdForDisplay(m.national_id))}</td>
            <td data-label="نوع الحركة">${escapeHtml(m.movement_type)}</td>
            <td data-label="من نادٍ">${escapeHtml(clubName(m.from_club_id))}</td>
            <td data-label="إلى نادٍ">${escapeHtml(clubName(m.to_club_id))}</td>
            <td data-label="الحالة">${statusBadge(m.status)}</td>
            <td data-label="ملاحظات">${escapeHtml(m.notes || '-')}</td>
            ${canEdit() ? `
              <td data-label="إجراءات">
                <div class="row-actions">
                  ${m.status === 'معتمد' ? `<button type="button" class="btn btn-outline btn-sm" data-action="print-movement-notice" data-id="${m.id}">إشعار</button>` : ''}
                  <button type="button" class="btn btn-outline btn-sm" data-action="edit-movement" data-id="${m.id}">تعديل</button>
                  ${isAdmin() ? `<button type="button" class="btn btn-danger-outline btn-sm" data-action="delete-movement" data-id="${m.id}">حذف</button>` : ''}
                </div>
              </td>` : ''}
          </tr>
        `)
        .join('');
    }

    el('movements-summary').textContent = `إجمالي الحركات: ${state.movementsTotal}`;
    el('movements-page-info').textContent = `صفحة ${state.movementsPage} من ${totalPages}`;
    el('movements-prev').disabled = state.movementsPage <= 1;
    el('movements-next').disabled = state.movementsPage >= totalPages;
  }

  function openMovementModal(mov = null) {
    el('movement-form').reset();
    el('m-lookup-results').classList.add('hidden');
    el('m-lookup-results').innerHTML = '';
    state.selectedMovementPlayer = null;

    if (mov) {
      el('movement-modal-title').textContent = 'تعديل حركة';
      el('m-id').value = mov.id;
      el('m-player-id').value = mov.player_id || '';
      el('m-national-id').value = mov.national_id || '';
      el('m-player-name').value = mov.player_name || '';
      el('m-date').value = mov.movement_date || todayIso();
      el('m-type').value = mov.movement_type;
      el('m-from-club').value = mov.from_club_id || '';
      el('m-to-club').value = mov.to_club_id || '';
      el('m-status').value = mov.status;
      el('m-notes').value = mov.notes || '';
      el('m-sync-club').checked = false;

      if (mov.player_id) {
        el('m-selected-player-info').textContent = `مرتبط باللاعب رقم #${mov.player_id}: ${mov.player_name}`;
        el('m-selected-player-info').classList.remove('hidden');
      } else {
        el('m-selected-player-info').classList.add('hidden');
      }
    } else {
      el('movement-modal-title').textContent = 'تسجيل حركة جديدة';
      el('m-id').value = '';
      el('m-player-id').value = '';
      el('m-date').value = todayIso();
      el('m-status').value = 'قيد المراجعة';
      el('m-sync-club').checked = true;
      el('m-selected-player-info').classList.add('hidden');
    }
    openModal('movement-modal');
  }

  const lookupMovementPlayer = debounce(async () => {
    const raw = sanitizeFilter(el('m-player-lookup').value);
    const box = el('m-lookup-results');
    if (raw.length < 2) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    const orExpr = buildSmartSearchOr(raw);
    const { data, error } = await db
      .from('players')
      .select('id, full_name, national_id, current_club_id, row_version')
      .or(orExpr)
      .limit(8);

    if (error) return;
    if (!data || !data.length) {
      box.innerHTML = '<div class="muted">لا يوجد لاعبون مطابقون</div>';
      box.classList.remove('hidden');
      return;
    }

    box.innerHTML = data
      .map((p) => `
        <button type="button" class="lookup-item" data-pick-player='${escapeHtml(JSON.stringify(p))}'>
          <strong>${escapeHtml(p.full_name)}</strong> — <span dir="ltr">${escapeHtml(p.national_id)}</span> (${escapeHtml(clubName(p.current_club_id))})
        </button>
      `)
      .join('');
    box.classList.remove('hidden');
  }, 300);

  async function maybeRevertPlayerClubFromMovement(mov) {
    if (!mov || mov.status !== 'معتمد' || !mov.player_id || mov.movement_type === 'ترفيع') return;

    const { data: newerList, error: checkErr } = await db
      .from('movements')
      .select('id, movement_date')
      .eq('player_id', mov.player_id)
      .eq('status', 'معتمد')
      .neq('id', mov.id)
      .order('movement_date', { ascending: false })
      .order('id', { ascending: false })
      .limit(1);

    if (checkErr) return;
    if (newerList && newerList.length) {
      const latestOther = newerList[0];
      if (
        String(latestOther.movement_date || '') > String(mov.movement_date || '') ||
        (String(latestOther.movement_date || '') === String(mov.movement_date || '') && latestOther.id > mov.id)
      ) {
        showToast('توجد حركة معتمدة أحدث لهذا اللاعب؛ لم يتم تعديل ناديه الحالي تلقائياً.', 'info');
        return;
      }
    }

    const revertClubLabel = mov.from_club_id ? clubName(mov.from_club_id) : 'بدون نادٍ (حر)';
    if (!window.confirm(`هذه الحركة كانت «معتمدة» للاعب «${mov.player_name}».\nهل تريد إرجاع النادي الحالي للاعب إلى «${revertClubLabel}»؟`)) return;

    const { data: latestPlayer, error: fetchErr } = await db.from('players').select('id, row_version').eq('id', mov.player_id).single();
    if (fetchErr || !latestPlayer) return;

    const fromClub = mov.from_club_id ? state.clubsById.get(Number(mov.from_club_id)) : null;
    const revertPayload = {
      current_club_id: mov.from_club_id || null,
      ...(fromClub && fromClub.division ? { division: fromClub.division } : {})
    };

    const { data: updated, error: updErr } = await db
      .from('players')
      .update(revertPayload)
      .eq('id', latestPlayer.id)
      .eq('row_version', latestPlayer.row_version)
      .select('id');

    if (!updErr && updated && updated.length) {
      showToast(`تم إرجاع النادي الحالي للاعب إلى «${revertClubLabel}».`, 'success');
    }
  }

  async function saveMovement(e) {
    e.preventDefault();
    const id = el('m-id').value ? Number(el('m-id').value) : null;
    const prevMov = id ? state.movementsRows.get(id) : null;
    let targetPlayerId = el('m-player-id').value ? Number(el('m-player-id').value) : null;
    const movType = el('m-type').value;
    const movStatus = el('m-status').value;
    const fromClubId = el('m-from-club').value ? Number(el('m-from-club').value) : null;
    const toClubId = el('m-to-club').value ? Number(el('m-to-club').value) : null;
    const syncClub = el('m-sync-club').checked;

    if (syncClub && movStatus === 'معتمد' && (movType === 'تسجيل جديد' || movType === 'انتقال') && !toClubId) {
      showToast('اختر «إلى نادٍ» لتحديث نادي اللاعب تلقائياً عند اعتماد الحركة.', 'warning');
      return;
    }

    const payload = {
      movement_date: el('m-date').value,
      player_id: targetPlayerId,
      national_id: el('m-national-id').value.trim(),
      player_name: el('m-player-name').value.trim(),
      movement_type: movType,
      from_club_id: fromClubId,
      to_club_id: toClubId,
      status: movStatus,
      notes: el('m-notes').value.trim() || null
    };

    const btn = el('movement-save-btn');
    btn.disabled = true;
    try {
      if (syncClub && movStatus === 'معتمد' && movType !== 'ترفيع' && !targetPlayerId && payload.national_id) {
        const { data: matchedPlayer } = await db
          .from('players')
          .select('id')
          .eq('national_id', payload.national_id)
          .maybeSingle();
        if (matchedPlayer) {
          targetPlayerId = matchedPlayer.id;
          payload.player_id = targetPlayerId;
        }
      }

      const res = id ? await db.from('movements').update(payload).eq('id', id) : await db.from('movements').insert(payload);
      if (res.error) throw res.error;

      if (syncClub && movStatus === 'معتمد' && movType !== 'ترفيع') {
        if (!targetPlayerId) {
          showToast('تم حفظ الحركة، لكن لم يتم العثور على اللاعب في سجل اللاعبين لتحديث ناديه تلقائياً.', 'warning');
        } else {
          const { data: latest, error: fetchErr } = await db
            .from('players')
            .select('id, current_club_id, row_version')
            .eq('id', targetPlayerId)
            .single();

          if (fetchErr || !latest) {
            showToast('تم حفظ الحركة، لكن تعذّر قراءة سجل اللاعب لتحديث ناديه تلقائياً.', 'warning');
          } else {
            const toClub = toClubId ? state.clubsById.get(Number(toClubId)) : null;
            const playerUpdate =
              movType === 'تحرير'
                ? { previous_club_id: fromClubId ?? latest.current_club_id, current_club_id: null }
                : {
                    previous_club_id: fromClubId ?? latest.current_club_id,
                    current_club_id: toClubId,
                    ...(toClub && toClub.division ? { division: toClub.division } : {})
                  };

            const { data: updated, error: updErr } = await db
              .from('players')
              .update(playerUpdate)
              .eq('id', latest.id)
              .eq('row_version', latest.row_version)
              .select('id');

            if (updErr || !updated || !updated.length) {
              showToast('تم حفظ الحركة، لكن حدث تعارض أثناء تحديث نادي اللاعب — يرجى تحديث النادي يدوياً.', 'warning');
            } else {
              showToast('تم حفظ الحركة وتحديث النادي والدرجة للاعب بنجاح', 'success');
            }
          }
        }
      } else {
        showToast(id ? 'تم تحديث الحركة بنجاح' : 'تم تسجيل الحركة بنجاح', 'success');
      }

      closeModal('movement-modal');
      if (prevMov && prevMov.status === 'معتمد' && movStatus !== 'معتمد') {
        await maybeRevertPlayerClubFromMovement(prevMov);
      }
      await loadMovements();
      await loadStats();
      if (state.activeTab === 'players') await loadPlayers();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ الحركة'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteMovement(movId) {
    const mov = state.movementsRows.get(Number(movId));
    if (!window.confirm('هل أنت متأكد من حذف هذه الحركة؟')) return;
    const { error } = await db.from('movements').delete().eq('id', Number(movId));
    if (error) {
      showToast(formatDbError(error, 'تعذّر حذف الحركة'), 'error');
      return;
    }
    showToast('تم حذف الحركة', 'success');
    if (mov && mov.status === 'معتمد') await maybeRevertPlayerClubFromMovement(mov);
    await loadMovements();
    await loadStats();
  }

  async function exportAllMovementsCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    showToast('جاري تجهيز تصدير الحركات...', 'info');
    try {
      const all = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('movements')
          .select('id, movement_date, player_name, national_id, movement_type, from_club_id, to_club_id, status, notes')
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      downloadCsv(
        `movements-backup-${todayIso()}.csv`,
        ['ID', 'التاريخ', 'اسم اللاعب', 'رقم الهوية', 'نوع الحركة', 'من نادٍ', 'إلى نادٍ', 'الحالة', 'ملاحظات'],
        all.map((m) => [
          m.id,
          m.movement_date,
          m.player_name,
          m.national_id,
          m.movement_type,
          m.from_club_id ? clubName(m.from_club_id) : '',
          m.to_club_id ? clubName(m.to_club_id) : '',
          m.status,
          m.notes || ''
        ])
      );
      showToast(`تم تصدير ${all.length} حركة بنجاح`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير الحركات'), 'error');
    }
  }

  // --- كشف نادي للطباعة ---
  function syncRosterDivisionFromClub() {
    const clubSelect = el('roster-club-select');
    const divInput = el('roster-division-filter');
    if (!clubSelect || !divInput) return;

    const clubVal = clubSelect.value;
    if (clubVal && clubVal !== '__all__' && clubVal !== '__none__') {
      const club = state.clubsById.get(Number(clubVal));
      divInput.value = club && club.division ? club.division : '';
      divInput.readOnly = true;
      divInput.placeholder = 'غير محددة في النادي';
      divInput.style.cursor = 'not-allowed';
    } else {
      if (divInput.readOnly) divInput.value = '';
      divInput.readOnly = false;
      divInput.placeholder = 'تصفية بالدرجة (اختياري)...';
      divInput.style.cursor = '';
    }
  }

  function clearRosterTable() {
    state.rosterRows = [];
    state.rosterClubName = '';
    state.rosterIncludeClub = false;
    if (el('roster-club-col-header')) el('roster-club-col-header').classList.add('hidden');
    if (el('roster-print-date')) el('roster-print-date').textContent = '-';
    el('roster-title').textContent = 'اختر نادياً أو «كل الأندية» لعرض الكشف';
    el('roster-meta').textContent = '';
    el('roster-tbody').innerHTML = '<tr><td colspan="9" class="empty-cell">اختر نادياً أو «كل الأندية» ثم اضغط «عرض الكشف»</td></tr>';
    if (el('btn-pdf-roster')) el('btn-pdf-roster').disabled = true;
    el('btn-print-roster').disabled = true;
    el('btn-export-roster').disabled = true;
  }

  function resetRosterView() {
    el('roster-club-select').value = '';
    if (el('roster-category-filter')) el('roster-category-filter').value = '';
    if (el('roster-search')) el('roster-search').value = '';
    syncRosterDivisionFromClub();
    el('roster-division-filter').value = '';
    clearRosterTable();
  }

  async function loadRoster() {
    const clubVal = el('roster-club-select').value;
    if (!clubVal) {
      showToast('اختر نادياً أو «كل الأندية» أولاً', 'warning');
      return;
    }

    const isAllClubs = clubVal === '__all__';
    const isFreeAgents = clubVal === '__none__';
    const selectedClub = !isAllClubs && !isFreeAgents ? state.clubsById.get(Number(clubVal)) : null;

    const divFilter = isAllClubs || isFreeAgents ? sanitizeFilter(el('roster-division-filter').value) : '';
    const catFilter = el('roster-category-filter') ? el('roster-category-filter').value : '';
    const rawSearch = el('roster-search') ? sanitizeFilter(el('roster-search').value) : '';
    const searchOrExpr = buildSmartSearchOr(rawSearch);

    const all = [];
    let offset = 0;
    try {
      while (true) {
        let q = db
          .from('players')
          .select('id, player_code, full_name, national_id, birth_date, registered_category, division, current_club_id, notes')
          .order('full_name', { ascending: true })
          .order('id', { ascending: true })
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);

        if (isFreeAgents) q = q.is('current_club_id', null);
        else if (!isAllClubs) q = q.eq('current_club_id', Number(clubVal));

        if ((isAllClubs || isFreeAgents) && divFilter) q = q.ilike('division', `%${divFilter}%`);
        if (catFilter) q = q.eq('registered_category', catFilter);
        if (searchOrExpr) q = q.or(searchOrExpr);

        const { data, error } = await q;
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      if (isAllClubs) {
        all.sort((a, b) => {
          const hasClubA = a.current_club_id !== null && a.current_club_id !== undefined;
          const hasClubB = b.current_club_id !== null && b.current_club_id !== undefined;
          if (hasClubA !== hasClubB) return hasClubA ? -1 : 1;
          const clubCmp = clubName(a.current_club_id).localeCompare(clubName(b.current_club_id), 'ar');
          return clubCmp !== 0 ? clubCmp : String(a.full_name || '').localeCompare(String(b.full_name || ''), 'ar');
        });
      }

      const showClubCol = isAllClubs;
      state.rosterRows = all;
      state.rosterIncludeClub = showClubCol;

      let title = '';
      let fileLabel = '';
      let displayDiv = divFilter;

      if (isAllClubs) {
        title = catFilter ? `كشف جميع اللاعبين — فئة: ${catFilter}` : 'كشف جميع اللاعبين';
        fileLabel = catFilter ? `كل-الأندية-${catFilter}` : 'كل-الأندية';
      } else if (isFreeAgents) {
        title = catFilter ? `كشف اللاعبين الأحرار — فئة: ${catFilter}` : 'كشف اللاعبين الأحرار (بدون نادٍ)';
        fileLabel = catFilter ? `لاعبون-أحرار-${catFilter}` : 'لاعبون-أحرار';
      } else {
        const cName = clubName(clubVal);
        title = `كشف لاعبي نادي: ${cName}`;
        fileLabel = catFilter ? `${cName}-${catFilter}` : cName;
        displayDiv = selectedClub && selectedClub.division ? selectedClub.division : '';
      }

      state.rosterClubName = fileLabel;

      const seasonStart = state.settings && state.settings.season_start_date ? state.settings.season_start_date : '';
      if (el('roster-season-label')) {
        el('roster-season-label').textContent = seasonStart ? `تاريخ بداية الموسم: ${seasonStart}` : '';
      }

      const issueDate = todayIso();
      if (el('roster-print-date')) el('roster-print-date').textContent = issueDate;

      const metaParts = [`العدد الإجمالي: ${all.length} لاعب`];
      if (displayDiv) metaParts.push(`الدرجة: ${displayDiv}`);
      if (catFilter) metaParts.push(`الفئة: ${catFilter}`);
      if (rawSearch) metaParts.push(`بحث: ${rawSearch}`);

      el('roster-title').textContent = title;
      el('roster-meta').textContent = metaParts.join(' — ');

      if (el('roster-club-col-header')) el('roster-club-col-header').classList.toggle('hidden', !showClubCol);

      const tbody = el('roster-tbody');
      const colSpan = showClubCol ? 9 : 8;
      if (!all.length) {
        tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا يوجد لاعبون مطابقون للخيارات المحددة</td></tr>`;
      } else {
        tbody.innerHTML = all
          .map((p, idx) => `
            <tr>
              <td>${idx + 1}</td>
              <td dir="ltr">${escapeHtml(p.player_code || '-')}</td>
              <td><strong>${escapeHtml(p.full_name)}</strong></td>
              <td dir="ltr">${escapeHtml(formatNationalIdForDisplay(p.national_id))}</td>
              <td dir="ltr">${escapeHtml(formatBirthDateForDisplay(p.birth_date))}</td>
              <td>${escapeHtml(p.registered_category || '-')}</td>
              ${showClubCol ? `<td>${escapeHtml(clubName(p.current_club_id))}</td>` : ''}
              <td>${escapeHtml(p.division || '-')}</td>
              <td>${escapeHtml(p.notes || '')}</td>
            </tr>
          `)
          .join('');
      }

      if (el('btn-pdf-roster')) el('btn-pdf-roster').disabled = all.length === 0;
      el('btn-print-roster').disabled = all.length === 0;
      el('btn-export-roster').disabled = all.length === 0;
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحميل الكشف'), 'error');
    }
  }

  function exportRosterCsv() {
    if (!canEdit()) {
      showToast('ليست لديك صلاحية لتصدير ملفات CSV', 'error');
      return;
    }
    if (!state.rosterRows.length) return;
    const includeClub = state.rosterIncludeClub;
    const headers = includeClub
      ? ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'النادي', 'الدرجة', 'ملاحظات']
      : ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'الدرجة', 'ملاحظات'];

    const rows = state.rosterRows.map((p, idx) => {
      const base = [idx + 1, p.player_code || '', p.full_name, p.national_id, p.birth_date || '', p.registered_category || ''];
      if (includeClub) base.push(p.current_club_id ? clubName(p.current_club_id) : 'بدون نادٍ (حر)');
      base.push(p.division || '', p.notes || '');
      return base;
    });

    const safeName = String(state.rosterClubName || 'roster').replace(/[\\/:*?"<>|]/g, '-');
    downloadCsv(`roster-${safeName}-${todayIso()}.csv`, headers, rows);
  }

  // --- سجل التعديلات ---
  async function loadAuditLogs() {
    if (!isAdmin()) return;
    const pageSize = state.auditPageSize;
    const from = (state.auditPage - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = db
      .from('audit_logs')
      .select('id, table_name, record_id, action, old_data, new_data, changed_by, changed_at', { count: 'exact' });

    const tbl = el('audit-table-filter').value;
    if (tbl) query = query.eq('table_name', tbl);
    const act = el('audit-action-filter').value;
    if (act) query = query.eq('action', act);

    const { data, count, error } = await query.order('changed_at', { ascending: false }).range(from, to);
    if (error) {
      showToast(formatDbError(error, 'تعذّر تحميل سجل التعديلات'), 'error');
      return;
    }

    state.auditTotal = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(state.auditTotal / pageSize));
    if (state.auditPage > totalPages) {
      state.auditPage = totalPages;
      return loadAuditLogs();
    }

    state.auditRows.clear();
    (data || []).forEach((a) => state.auditRows.set(a.id, a));

    const tbody = el('audit-tbody');
    if (!data || !data.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">لا توجد سجلات مطابقة</td></tr>';
    } else {
      tbody.innerHTML = data
        .map((a) => {
          const userProfile = a.changed_by ? state.profilesById.get(a.changed_by) : null;
          const actor = userProfile ? userProfile.full_name : (a.changed_by ? a.changed_by.slice(0, 8) : 'النظام');
          return `
            <tr>
              <td data-label="الوقت">${escapeHtml(formatDateTime(a.changed_at))}</td>
              <td class="cell-primary"><strong>${escapeHtml(TABLE_LABELS[a.table_name] || a.table_name)}</strong></td>
              <td data-label="العملية"><span class="badge ${a.action === 'DELETE' ? 'badge-danger' : a.action === 'INSERT' ? 'badge-success' : 'badge-warning'}">${escapeHtml(ACTION_LABELS[a.action] || a.action)}</span></td>
              <td data-label="رقم السجل" dir="ltr">${escapeHtml(a.record_id)}</td>
              <td data-label="بواسطة">${escapeHtml(actor)}</td>
              <td data-label="التفاصيل"><button type="button" class="btn btn-outline btn-sm" data-action="view-audit" data-id="${a.id}">عرض</button></td>
            </tr>
          `;
        })
        .join('');
    }

    el('audit-summary').textContent = `إجمالي السجلات: ${state.auditTotal}`;
    el('audit-page-info').textContent = `صفحة ${state.auditPage} من ${totalPages}`;
    el('audit-prev').disabled = state.auditPage <= 1;
    el('audit-next').disabled = state.auditPage >= totalPages;
  }

  function showAuditDetail(auditId) {
    const a = state.auditRows.get(Number(auditId));
    if (!a) return;
    const userProfile = a.changed_by ? state.profilesById.get(a.changed_by) : null;
    const actor = userProfile ? userProfile.full_name : (a.changed_by || 'النظام');
    el('audit-detail-meta').textContent = `${TABLE_LABELS[a.table_name] || a.table_name} — ${ACTION_LABELS[a.action] || a.action} — سجل #${a.record_id} — بواسطة: ${actor} — ${formatDateTime(a.changed_at)}`;
    el('audit-old-json').textContent = a.old_data ? JSON.stringify(a.old_data, null, 2) : '(لا يوجد)';
    el('audit-new-json').textContent = a.new_data ? JSON.stringify(a.new_data, null, 2) : '(لا يوجد)';
    openModal('audit-detail-modal');
  }

  // --- استيراد CSV (مسار الأندية + مسار الأكاديميات مع فحص التكرار المتقاطع) ---
  function parseCsvDate(raw) {
    const val = String(raw || '').trim();
    if (!val) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
    const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(val);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  }

  function findClubByName(name) {
    const norm = normalizeArabic(name);
    if (!norm) return null;
    return state.clubs.find((c) => normalizeArabic(c.name) === norm) || null;
  }

  function findAcademyByName(name) {
    const norm = normalizeArabic(name);
    if (!norm) return null;
    return state.academies.find((a) => normalizeArabic(a.name) === norm) || null;
  }

  function openImportModal(track = 'clubs') {
    if (!isAdmin()) return;
    state.importTrack = track === 'academies' ? 'academies' : 'clubs';
    state.importReadyRows = [];

    const isAcad = state.importTrack === 'academies';
    if (el('import-modal-title')) {
      el('import-modal-title').textContent = isAcad
        ? 'استيراد لاعبي الأكاديميات من ملف CSV'
        : 'استيراد لاعبي الأندية من ملف CSV';
    }
    if (el('import-csv-text')) {
      el('import-csv-text').placeholder = isAcad
        ? 'national_id;full_name;birth_date;current_academy;previous_academy;registered_category;player_code'
        : 'national_id;full_name;birth_date;current_club;previous_club;division;registered_category';
    }
    if (el('import-entity-col-header')) {
      el('import-entity-col-header').textContent = isAcad ? 'الأكاديمية' : 'النادي';
    }

    el('import-csv-file').value = '';
    el('import-csv-text').value = '';
    el('import-summary-box').classList.add('hidden');
    el('import-preview-wrap').classList.add('hidden');
    el('import-preview-tbody').innerHTML = '';
    el('btn-import-confirm').disabled = true;
    el('btn-import-confirm').textContent = 'استيراد السجلات الجديدة';
    openModal('import-players-modal');
  }

  async function previewCsvImport() {
    const rawText = el('import-csv-text').value.trim();
    const summaryBox = el('import-summary-box');
    const previewWrap = el('import-preview-wrap');
    const tbody = el('import-preview-tbody');
    const confirmBtn = el('btn-import-confirm');
    const isAcad = state.importTrack === 'academies';

    state.importReadyRows = [];
    confirmBtn.disabled = true;

    if (!rawText) {
      summaryBox.className = 'alert alert-warning';
      summaryBox.textContent = 'اختر ملف CSV أو الصق البيانات أولاً.';
      summaryBox.classList.remove('hidden');
      previewWrap.classList.add('hidden');
      return;
    }

    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      summaryBox.className = 'alert alert-warning';
      summaryBox.textContent = 'يجب أن يحتوي النص على سطر العناوين وصف بيانات واحد على الأقل.';
      summaryBox.classList.remove('hidden');
      return;
    }

    const delimiter = lines[0].includes(';') ? ';' : ',';
    const expectedLen = getNationalIdLength();
    const strictId = isAcad ? (state.settings ? state.settings.academy_strict_id_length !== false : true) : true;
    const startIdx = lines[0].toLowerCase().includes('national_id') ? 1 : 0;
    const parsed = [];
    const seenInBatch = new Set();

    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(delimiter).map((c) => c.replace(/^"|"$/g, '').trim());
      if (cols.length < 2) continue;

      const national_id = cols[0] || '';
      const full_name = cols[1] || '';
      const birth_date = parseCsvDate(cols[2]);

      let status = 'ready';
      let note = '';
      let entityDisplay = '-';
      let payload = null;

      if (isAcad) {
        const currAcName = cols[3] || '';
        const prevAcName = cols[4] || '';
        const currAc = findAcademyByName(currAcName);
        const prevAc = findAcademyByName(prevAcName);
        const registered_category = cols[5] || (birth_date ? (findAcademyCategoryByBirthDate(birth_date)?.name || null) : null);
        const player_code = cols[6] || null;
        entityDisplay = currAc ? currAc.name : (currAcName || '-');

        if (!national_id || !full_name) {
          status = 'error';
          note = 'رقم الهوية أو الاسم فارغ';
        } else if (strictId && national_id.length !== expectedLen) {
          status = 'error';
          note = `طول الهوية (${national_id.length}) لا يطابق ${expectedLen}`;
        } else if (seenInBatch.has(national_id)) {
          status = 'duplicate';
          note = 'مكرر داخل نفس الملف';
        } else {
          seenInBatch.add(national_id);
          if (currAcName && !currAc) note = `تنبيه: الأكاديمية «${currAcName}» غير موجودة`;
        }

        payload = {
          national_id,
          full_name,
          birth_date,
          registered_category,
          player_code,
          current_academy_id: currAc ? currAc.id : null,
          previous_academy_id: prevAc ? prevAc.id : null
        };
      } else {
        const currClubName = cols[3] || '';
        const prevClubName = cols[4] || '';
        const currClub = findClubByName(currClubName);
        const prevClub = findClubByName(prevClubName);
        const division = cols[5] || (currClub && currClub.division ? currClub.division : null);
        const registered_category = cols[6] || (birth_date ? (findCategoryByBirthDate(birth_date)?.name || null) : null);
        entityDisplay = currClub ? currClub.name : (currClubName || '-');

        if (!national_id || !full_name) {
          status = 'error';
          note = 'رقم الهوية أو الاسم فارغ';
        } else if (national_id.length !== expectedLen) {
          status = 'error';
          note = `طول الهوية (${national_id.length}) لا يطابق ${expectedLen}`;
        } else if (seenInBatch.has(national_id)) {
          status = 'duplicate';
          note = 'مكرر داخل نفس الملف';
        } else {
          seenInBatch.add(national_id);
          if (currClubName && !currClub) note = `تنبيه: النادي «${currClubName}» غير موجود في الأندية`;
        }

        payload = {
          national_id,
          full_name,
          birth_date,
          registered_category,
          division,
          current_club_id: currClub ? currClub.id : null,
          previous_club_id: prevClub ? prevClub.id : null
        };
      }

      parsed.push({ status, note, entityDisplay, payload });
    }

    const candidateIds = parsed.filter((r) => r.status === 'ready').map((r) => r.payload.national_id);
    const sameTable = isAcad ? 'academy_players' : 'players';
    const otherTable = isAcad ? 'players' : 'academy_players';
    const otherLabel = isAcad ? 'مسار الأندية' : 'مسار الأكاديميات';

    const existingSameIds = new Set();
    const existingOtherIds = new Set();

    for (let i = 0; i < candidateIds.length; i += 200) {
      const chunk = candidateIds.slice(i, i + 200);
      const [sameRes, otherRes] = await Promise.all([
        db.from(sameTable).select('national_id').in('national_id', chunk),
        db.from(otherTable).select('national_id').in('national_id', chunk)
      ]);
      if (sameRes.error) {
        showToast(formatDbError(sameRes.error, 'تعذّر فحص المكررات'), 'error');
        return;
      }
      (sameRes.data || []).forEach((row) => existingSameIds.add(row.national_id));
      (otherRes.data || []).forEach((row) => existingOtherIds.add(row.national_id));
    }

    let readyCount = 0;
    let dupCount = 0;
    let errCount = 0;
    let crossCount = 0;

    parsed.forEach((r) => {
      if (r.status === 'ready' && existingSameIds.has(r.payload.national_id)) {
        r.status = 'duplicate';
        r.note = 'مسجّل مسبقاً في نفس المسار';
      } else if (r.status === 'ready' && existingOtherIds.has(r.payload.national_id)) {
        crossCount++;
        const crossNote = `تنبيه: مسجّل أيضاً في ${otherLabel}`;
        r.note = r.note ? `${r.note} | ${crossNote}` : crossNote;
      }

      if (r.status === 'ready') {
        readyCount++;
        state.importReadyRows.push(r.payload);
      } else if (r.status === 'duplicate') dupCount++;
      else errCount++;
    });

    summaryBox.className = `alert ${readyCount > 0 ? 'alert-success' : 'alert-warning'}`;
    summaryBox.textContent = `إجمالي الصفوف: ${parsed.length} • جاهز للاستيراد: ${readyCount} • مكرر (سيُتجاهل): ${dupCount} • أخطاء: ${errCount}` + (crossCount > 0 ? ` • تنبيه تقاطع مع ${otherLabel}: ${crossCount}` : '');
    summaryBox.classList.remove('hidden');

    tbody.innerHTML = parsed.slice(0, 150).map((r) => {
      const badge =
        r.status === 'ready'
          ? '<span class="badge badge-success">جديد</span>'
          : r.status === 'duplicate'
          ? '<span class="badge badge-warning">مكرر</span>'
          : '<span class="badge badge-danger">خطأ</span>';
      return `
        <tr>
          <td>${badge}</td>
          <td dir="ltr">${escapeHtml(r.payload.national_id)}</td>
          <td>${escapeHtml(r.payload.full_name)}</td>
          <td dir="ltr">${escapeHtml(r.payload.birth_date || '-')}</td>
          <td>${escapeHtml(r.entityDisplay)}</td>
          <td>${escapeHtml(r.note || '-')}</td>
        </tr>
      `;
    }).join('');

    previewWrap.classList.remove('hidden');
    confirmBtn.disabled = readyCount === 0;
    confirmBtn.textContent = `استيراد ${readyCount} سجل جديد`;
  }

  async function runCsvImport() {
    if (!isAdmin() || !state.importReadyRows.length) return;
    const isAcad = state.importTrack === 'academies';
    const targetTable = isAcad ? 'academy_players' : 'players';
    const btn = el('btn-import-confirm');
    btn.disabled = true;
    btn.textContent = 'جاري الاستيراد...';
    try {
      const rows = state.importReadyRows;
      let inserted = 0;
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error } = await db.from(targetTable).insert(chunk);
        if (error) throw error;
        inserted += chunk.length;
      }
      showToast(`تم استيراد ${inserted} ${isAcad ? 'لاعب أكاديمية' : 'لاعباً'} بنجاح`, 'success');
      closeModal('import-players-modal');
      if (isAcad) await loadAcademyPlayers();
      else await loadPlayers();
      await loadStats();
    } catch (err) {
      showToast(formatDbError(err, 'فشل الاستيراد'), 'error');
      btn.disabled = false;
      btn.textContent = `استيراد ${state.importReadyRows.length} سجل جديد`;
    }
  }

  // --- بطاقة تفاصيل لاعب نادٍ ---
  async function openPlayerDetailModal(playerId) {
    const p = state.playersRows.get(Number(playerId));
    if (!p) return;

    el('player-detail-title').textContent = `بطاقة اللاعب: ${p.full_name}`;
    if (el('pd-print-date')) el('pd-print-date').textContent = todayIso();

    const fields = [
      ['الاسم الكامل', p.full_name],
      ['رقم الهوية', formatNationalIdForDisplay(p.national_id)],
      ['كود اللاعب', p.player_code || '-'],
      [canEdit() ? 'تاريخ الميلاد' : 'سنة الميلاد', formatBirthDateForDisplay(p.birth_date)],
      ['الفئة', p.registered_category || '-'],
      ['الدرجة', p.division || '-'],
      ['النادي الحالي', clubName(p.current_club_id)],
      ['النادي السابق', clubName(p.previous_club_id)],
      ['ملاحظات', p.notes || '-']
    ];

    el('pd-info-grid').innerHTML = fields
      .map(([label, val]) => `
        <div class="detail-item">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(val)}</strong>
        </div>
      `)
      .join('');

    const tbody = el('pd-movements-tbody');
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">جاري تحميل الحركات...</td></tr>';
    openModal('player-detail-modal');

    const { data, error } = await db
      .from('movements')
      .select('movement_date, movement_type, from_club_id, to_club_id, status, notes')
      .or(`player_id.eq.${p.id},national_id.eq.${sanitizeFilter(p.national_id)}`)
      .order('movement_date', { ascending: false })
      .order('id', { ascending: false });

    if (error) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">تعذّر تحميل سجل الحركات</td></tr>';
      return;
    }

    if (!data || !data.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">لا توجد حركات أو انتقالات مسجّلة لهذا اللاعب</td></tr>';
      return;
    }

    tbody.innerHTML = data
      .map((m) => `
        <tr>
          <td dir="ltr">${escapeHtml(m.movement_date)}</td>
          <td>${escapeHtml(m.movement_type)}</td>
          <td>${escapeHtml(clubName(m.from_club_id))}</td>
          <td>${escapeHtml(clubName(m.to_club_id))}</td>
          <td>${statusBadge(m.status)}</td>
          <td>${escapeHtml(m.notes || '-')}</td>
        </tr>
      `)
      .join('');
  }

  // --- الإحصائيات التفصيلية (الأندية + الأكاديميات) ---
  function renderStatBars(containerId, entries, total) {
    const box = el(containerId);
    if (!box) return;
    if (!entries.length) {
      box.innerHTML = '<div class="muted">لا توجد بيانات</div>';
      return;
    }
    const maxVal = Math.max(...entries.map(([, count]) => count), 1);
    box.innerHTML = entries
      .map(([label, count]) => {
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        const width = Math.max(4, Math.round((count / maxVal) * 100));
        return `
          <div class="stat-bar-row">
            <div class="stat-bar-head">
              <span>${escapeHtml(label)}</span>
              <span>${count} (${pct}%)</span>
            </div>
            <div class="stat-bar-track">
              <div class="stat-bar-fill" style="width:${width}%"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadDetailedStats() {
    if (el('stats-meta')) el('stats-meta').textContent = 'جاري حساب الإحصائيات...';
    try {
      const allClubsPlayers = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('players')
          .select('registered_category, division, current_club_id')
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        allClubsPlayers.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }
      const byCategory = new Map();
      const byDivision = new Map();
      const byClub = new Map();
      allClubsPlayers.forEach((p) => {
        const cat = (p.registered_category || '').trim() || 'غير محدد';
        const div = (p.division || '').trim() || 'غير محدد';
        const club = p.current_club_id ? clubName(p.current_club_id) : 'بدون نادٍ (حر)';
        byCategory.set(cat, (byCategory.get(cat) || 0) + 1);
        byDivision.set(div, (byDivision.get(div) || 0) + 1);
        byClub.set(club, (byClub.get(club) || 0) + 1);
      });

      const sortDesc = (map) => Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
      renderStatBars('stats-by-category', sortDesc(byCategory), allClubsPlayers.length);
      renderStatBars('stats-by-division', sortDesc(byDivision), allClubsPlayers.length);
      renderStatBars('stats-by-club', sortDesc(byClub), allClubsPlayers.length);

      const allAcademyPlayers = [];
      offset = 0;
      while (true) {
        const { data, error } = await db
          .from('academy_players')
          .select('registered_category, current_academy_id')
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        allAcademyPlayers.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      const acByCategory = new Map();
      const acByName = new Map();
      allAcademyPlayers.forEach((p) => {
        const cat = (p.registered_category || '').trim() || 'غير محدد';
        const ac = p.current_academy_id ? academyName(p.current_academy_id) : 'بدون أكاديمية';
        acByCategory.set(cat, (acByCategory.get(cat) || 0) + 1);
        acByName.set(ac, (acByName.get(ac) || 0) + 1);
      });

      renderStatBars('stats-academy-by-category', sortDesc(acByCategory), allAcademyPlayers.length);
      renderStatBars('stats-academy-by-name', sortDesc(acByName), allAcademyPlayers.length);

      if (el('stats-meta')) {
        el('stats-meta').textContent = `لاعبو الأندية: ${allClubsPlayers.length} • لاعبو الأكاديميات: ${allAcademyPlayers.length} — آخر تحديث: ${formatDateTime(new Date().toISOString())}`;
      }
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحميل الإحصائيات'), 'error');
    }
  }

  // --- الملف الشخصي والأمان ---
  function openProfileModal() {
    if (!state.session || !state.profile) return;
    closeProfileDropdown();
    el('prof-email').value = state.session.user.email || '';
    el('prof-role').value = ROLE_LABELS[state.profile.role] || state.profile.role;
    el('prof-full-name').value = state.profile.full_name || '';
    el('profile-password-form').reset();
    if (el('prof-password-strength')) el('prof-password-strength').classList.add('hidden');
    openModal('profile-modal');
  }

  async function saveProfileName(e) {
    e.preventDefault();
    const newName = el('prof-full-name').value.trim();
    if (newName.length < 2) {
      showToast('الاسم الكامل يجب أن يكون حرفين على الأقل', 'error');
      return;
    }

    const btn = el('prof-save-name-btn');
    btn.disabled = true;
    try {
      const { error } = await db.rpc('update_my_profile', { p_full_name: newName });
      if (error) throw error;
      state.profile.full_name = newName;
      if (el('user-name')) el('user-name').textContent = newName;
      if (el('profile-menu-name')) el('profile-menu-name').textContent = newName;
      if (el('avatar-initial')) el('avatar-initial').textContent = newName.charAt(0) || 'م';
      if (state.profilesById.has(state.profile.id)) state.profilesById.get(state.profile.id).full_name = newName;
      await db.auth.updateUser({ data: { full_name: newName } });
      showToast('تم تحديث الاسم بنجاح', 'success');
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحديث الاسم'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function saveProfilePassword(e) {
    e.preventDefault();
    const currentPassword = el('prof-current-password') ? el('prof-current-password').value : '';
    const newPassword = el('prof-new-password').value;
    const confirmPass = el('prof-confirm-password').value;
    const userEmail = state.session && state.session.user ? state.session.user.email : '';

    if (!currentPassword) {
      showToast('أدخل كلمة المرور الحالية أولاً للتحقق من هويتك', 'error');
      if (el('prof-current-password')) el('prof-current-password').focus();
      return;
    }
    if (newPassword.length < 8) {
      showToast('كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل', 'error');
      return;
    }
    if (newPassword === currentPassword) {
      showToast('اختر كلمة مرور جديدة مختلفة عن كلمة المرور الحالية', 'warning');
      return;
    }
    if (newPassword !== confirmPass) {
      showToast('كلمتا المرور الجديدتان غير متطابقتين', 'error');
      return;
    }

    const btn = el('prof-save-pass-btn');
    btn.disabled = true;
    try {
      const verifyClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        }
      });
      const { error: verifyErr } = await verifyClient.auth.signInWithPassword({
        email: userEmail,
        password: currentPassword
      });
      if (verifyErr) {
        showToast('كلمة المرور الحالية غير صحيحة. يمكنك استخدام «نسيت كلمة المرور الحالية؟» لإعادة تعيينها.', 'error');
        if (el('prof-current-password')) el('prof-current-password').focus();
        return;
      }

      const { error } = await db.auth.updateUser({ password: newPassword });
      if (error) {
        showToast(translateAuthError(error, 'تعذّر تحديث كلمة المرور'), 'error');
        return;
      }
      el('profile-password-form').reset();
      if (el('prof-password-strength')) el('prof-password-strength').classList.add('hidden');
      showToast('تم التحقق وتحديث كلمة المرور بنجاح', 'success');
    } catch {
      showToast('تعذّر الاتصال بالخادم، تحقق من الإنترنت', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function sendProfilePasswordReset() {
    const email = state.session && state.session.user ? state.session.user.email : '';
    if (!email || !db) return;
    if (!window.confirm(`هل تريد إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني:\n${email}؟`)) return;

    const btn = el('btn-prof-forgot-password');
    if (btn) btn.disabled = true;
    try {
      const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: getAuthRedirectUrl() });
      if (error) {
        showToast(translateAuthError(error, 'تعذّر إرسال رابط إعادة التعيين'), 'error');
        return;
      }
      showToast('تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.', 'success');
    } catch {
      showToast('تعذّر الاتصال بالخادم، تحقق من الإنترنت', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function logoutAllDevices() {
    if (!db) return;
    if (!window.confirm('سيتم إنهاء جلسة الدخول على هذا الجهاز وجميع الأجهزة والمتصفحات الأخرى فوراً. هل تريد المتابعة؟')) return;
    const btn = el('btn-logout-all');
    if (btn) btn.disabled = true;
    try {
      const { error } = await db.auth.signOut({ scope: 'global' });
      if (error) throw error;
      closeModal('profile-modal');
    } catch (err) {
      showToast(translateAuthError(err, 'تعذّر تسجيل الخروج من جميع الأجهزة'), 'error');
      if (btn) btn.disabled = false;
    }
  }

  // --- ربط الأحداث ---
  function bindEvents() {
    if (cfg.SYSTEM_NAME) {
      document.title = cfg.SYSTEM_NAME;
      if (el('auth-system-title')) el('auth-system-title').textContent = cfg.SYSTEM_NAME;
      if (el('app-system-title')) el('app-system-title').textContent = cfg.SYSTEM_NAME;
    }

    initTheme();
    if (el('btn-theme-toggle')) el('btn-theme-toggle').addEventListener('click', toggleTheme);

    populateMoreSheet();
    applyCachedBrandingOnBoot();
    refreshCategoriesDatalist();

    // تهيئة أسهم الترتيب على الجداول
    Object.keys(state.sort).forEach((tbl) => updateSortHeaders(tbl));
    document.querySelectorAll('th.sortable-th').forEach((th) => {
      th.addEventListener('click', () => toggleTableSort(th.dataset.sortTable, th.dataset.sortCol));
    });

    // أزرار إظهار/إخفاء كلمة المرور ومؤشرات القوة
    document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = el(btn.dataset.togglePw);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        const useEl = btn.querySelector('use');
        if (useEl) useEl.setAttribute('href', showing ? '#i-eye' : '#i-eyeoff');
      });
    });
    bindPasswordStrength('signup-password', 'signup-password-strength');
    bindPasswordStrength('reset-new-password', 'reset-password-strength');
    bindPasswordStrength('prof-new-password', 'prof-password-strength');

    switchAuthMode('login', false);
    document.querySelectorAll('[data-auth-switch]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = btn.dataset.authSwitch;
        if (target === 'login' && state.isPasswordRecovery) {
          state.isPasswordRecovery = false;
          clearAuthUrlParams();
          if (db) await db.auth.signOut();
        }
        if (target === 'resend' && el('login-email').value.trim() && !el('resend-email').value.trim()) {
          el('resend-email').value = el('login-email').value.trim();
        }
        switchAuthMode(target, true);
      });
    });

    el('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) return showAuthScreen('ملف config.js غير مكتمل.', '', 'login');
      const btn = el('login-btn');
      const email = el('login-email').value.trim();
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.signInWithPassword({ email, password: el('login-password').value });
        if (error) {
          const msg = String(error.message || '').toLowerCase();
          if (msg.includes('email not confirmed') || error.code === 'email_not_confirmed') {
            if (el('resend-email')) el('resend-email').value = email;
            showAuthScreen('لم يتم توثيق بريدك الإلكتروني بعد. افتح رسالة التفعيل أو أعد إرسالها.', '', 'login');
          } else {
            showAuthScreen('البريد الإلكتروني أو كلمة المرور غير صحيحة.', '', 'login');
          }
        }
      } catch {
        showAuthScreen('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '', 'login');
      } finally {
        btn.disabled = false;
      }
    });

    el('signup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) return showAuthScreen('ملف config.js غير مكتمل.', '', 'signup');
      const fullName = el('signup-name').value.trim();
      const email = el('signup-email').value.trim();
      const password = el('signup-password').value;
      const confirmPass = el('signup-password-confirm').value;
      if (!fullName || !email) return setAuthMessage('الاسم الكامل والبريد الإلكتروني مطلوبان.', '');
      if (password.length < 8) return setAuthMessage('كلمة المرور يجب أن تكون 8 أحرف على الأقل.', '');
      if (password !== confirmPass) return setAuthMessage('كلمتا المرور غير متطابقتين.', '');

      const btn = el('signup-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName }, emailRedirectTo: getAuthRedirectUrl() }
        });
        if (error) return setAuthMessage(translateAuthError(error, 'تعذّر إنشاء الحساب.'), '');
        if (el('resend-email')) el('resend-email').value = email;
        el('signup-form').reset();
        if (el('signup-password-strength')) el('signup-password-strength').classList.add('hidden');
        if (!data || !data.session) {
          setAuthMessage('', 'تم إنشاء الحساب بنجاح! افتح بريدك الإلكتروني واضغط على رابط التفعيل.');
        }
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('forgot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) return showAuthScreen('ملف config.js غير مكتمل.', '', 'forgot');
      const btn = el('forgot-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.resetPasswordForEmail(el('forgot-email').value.trim(), { redirectTo: getAuthRedirectUrl() });
        if (error) return setAuthMessage(translateAuthError(error, 'تعذّر إرسال رابط الاسترداد.'), '');
        setAuthMessage('', 'إذا كان البريد الإلكتروني مسجّلاً، فستصلك رسالة إعادة التعيين خلال دقائق.');
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('resend-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) return showAuthScreen('ملف config.js غير مكتمل.', '', 'resend');
      const btn = el('resend-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.resend({
          type: 'signup',
          email: el('resend-email').value.trim(),
          options: { emailRedirectTo: getAuthRedirectUrl() }
        });
        if (error) return setAuthMessage(translateAuthError(error, 'تعذّر إعادة إرسال رابط التفعيل.'), '');
        setAuthMessage('', 'تمت إعادة إرسال رابط التفعيل إلى بريدك الإلكتروني.');
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('reset-password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) return showAuthScreen('ملف config.js غير مكتمل.', '', 'reset');
      const newPassword = el('reset-new-password').value;
      const confirmPass = el('reset-confirm-password').value;
      if (newPassword.length < 8) return setAuthMessage('كلمة المرور يجب أن تكون 8 أحرف على الأقل.', '');
      if (newPassword !== confirmPass) return setAuthMessage('كلمتا المرور غير متطابقتين.', '');

      const btn = el('reset-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.updateUser({ password: newPassword });
        if (error) return setAuthMessage(translateAuthError(error, 'تعذّر تحديث كلمة المرور.'), '');
        const okMsg = { error: '', success: 'تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول.' };
        state.isPasswordRecovery = false;
        state.nextAuthBanner = okMsg;
        clearAuthUrlParams();
        el('reset-password-form').reset();
        await db.auth.signOut();
        showAuthScreen('', okMsg.success, 'login');
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    // قائمة الحساب المنسدلة
    if (el('btn-profile-menu') && el('profile-dropdown')) {
      el('btn-profile-menu').addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = el('profile-dropdown').classList.contains('hidden');
        el('profile-dropdown').classList.toggle('hidden', !willOpen);
        el('btn-profile-menu').setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.profile-menu-wrap')) closeProfileDropdown();
      });
    }

    el('btn-logout').addEventListener('click', async () => {
      closeProfileDropdown();
      if (!window.confirm('هل تريد تسجيل الخروج من النظام؟')) return;
      if (db) await db.auth.signOut();
    });

    if (el('btn-open-profile')) el('btn-open-profile').addEventListener('click', openProfileModal);
    if (el('profile-info-form')) el('profile-info-form').addEventListener('submit', saveProfileName);
    if (el('profile-password-form')) el('profile-password-form').addEventListener('submit', saveProfilePassword);
    if (el('btn-prof-forgot-password')) el('btn-prof-forgot-password').addEventListener('click', sendProfilePasswordReset);
    if (el('btn-logout-all')) el('btn-logout-all').addEventListener('click', logoutAllDevices);

    // البحث السريع في الترويسة العلوية
    if (el('topbar-search-input')) {
      el('topbar-search-input').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        const q = el('topbar-search-input').value.trim();
        if (state.activeTab.startsWith('academy')) {
          if (el('academy-player-search')) el('academy-player-search').value = q;
          state.academyPlayersPage = 1;
          switchTab('academy-players');
        } else {
          if (el('player-search')) el('player-search').value = q;
          state.playersPage = 1;
          switchTab('players');
        }
      });
    }

    // أحداث الصفحة الرئيسية وبطاقة البيانات الناقصة
    document.querySelectorAll('[data-home-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.homeTab));
    });

    document.querySelectorAll('[data-missing-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filterVal = btn.dataset.missingFilter;
        if (el('player-search')) el('player-search').value = '';
        if (el('player-club-filter')) el('player-club-filter').value = '';
        if (el('player-division-filter')) el('player-division-filter').value = '';
        if (el('player-category-filter')) el('player-category-filter').value = '';
        if (el('player-missing-filter')) el('player-missing-filter').value = filterVal;
        state.playersPage = 1;
        switchTab('players');
      });
    });

    document.querySelectorAll('[data-activity-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.homeActivityTrack = btn.dataset.activityTrack;
        document.querySelectorAll('[data-activity-track]').forEach((b) => b.classList.toggle('active', b === btn));
        loadHomeDashboard();
      });
    });

    if (el('btn-home-search')) {
      el('btn-home-search').addEventListener('click', () => {
        const q = (el('home-search-input').value || '').trim();
        const track = el('home-search-track').value;
        if (track === 'academies') {
          if (el('academy-player-search')) el('academy-player-search').value = q;
          state.academyPlayersPage = 1;
          switchTab('academy-players');
        } else {
          if (el('player-search')) el('player-search').value = q;
          state.playersPage = 1;
          switchTab('players');
        }
      });
    }

    if (el('home-search-input')) {
      el('home-search-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && el('btn-home-search')) el('btn-home-search').click();
      });
    }

    // التنقل: الشريط الجانبي + قائمة المزيد + الشريط السفلي للهاتف
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.bnav;
        if (target === 'more') setMoreSheetOpen(true);
        else switchTab(target);
      });
    });

    if (el('more-sheet-scrim')) {
      el('more-sheet-scrim').addEventListener('click', () => setMoreSheetOpen(false));
    }

    // استيراد CSV للأندية والأكاديميات
    if (el('btn-import-players')) el('btn-import-players').addEventListener('click', () => openImportModal('clubs'));
    if (el('btn-import-academy-players')) el('btn-import-academy-players').addEventListener('click', () => openImportModal('academies'));
    if (el('import-csv-file')) {
      el('import-csv-file').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          el('import-csv-text').value = String(reader.result || '');
          previewCsvImport();
        };
        reader.readAsText(file, 'UTF-8');
      });
    }
    if (el('btn-import-preview')) el('btn-import-preview').addEventListener('click', previewCsvImport);
    if (el('btn-import-clear')) el('btn-import-clear').addEventListener('click', () => openImportModal(state.importTrack));
    if (el('btn-import-confirm')) el('btn-import-confirm').addEventListener('click', runCsvImport);

    if (el('btn-stats-refresh')) el('btn-stats-refresh').addEventListener('click', loadDetailedStats);

    // طباعة بطاقات اللاعبين وإشعارات الحركة والكشوف
    if (el('btn-print-player-card')) {
      el('btn-print-player-card').addEventListener('click', () => {
        document.body.classList.add('printing-player-card');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-player-card'), 500);
      });
    }
    if (el('btn-print-academy-player-card')) {
      el('btn-print-academy-player-card').addEventListener('click', () => {
        document.body.classList.add('printing-academy-player-card');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-academy-player-card'), 500);
      });
    }
    if (el('btn-print-academy-roster')) {
      el('btn-print-academy-roster').addEventListener('click', () => {
        document.body.classList.add('printing-academy-roster');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-academy-roster'), 500);
      });
    }
    if (el('btn-print-movement-notice')) {
      el('btn-print-movement-notice').addEventListener('click', () => {
        document.body.classList.add('printing-movement-notice');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-movement-notice'), 500);
      });
    }
    window.addEventListener('afterprint', () => {
      document.body.classList.remove('printing-player-card');
      document.body.classList.remove('printing-academy-player-card');
      document.body.classList.remove('printing-academy-roster');
      document.body.classList.remove('printing-movement-notice');
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal').forEach((modal) => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.add('hidden');
      });
    });

    // اختصارات لوحة المفاتيح: Escape للإغلاق و / للبحث السريع
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
        setMoreSheetOpen(false);
        closeProfileDropdown();
        return;
      }

      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target && e.target.tagName) || '';
        const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
        const appVisible = el('app-screen') && !el('app-screen').classList.contains('hidden');
        const hasOpenModal = Boolean(document.querySelector('.modal:not(.hidden)'));
        if (isTyping || !appVisible || hasOpenModal) return;

        const searchEl = el('topbar-search-input');
        if (searchEl && searchEl.offsetParent !== null) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        } else if (el('home-search-input') && el('home-search-input').offsetParent !== null) {
          e.preventDefault();
          el('home-search-input').focus();
        }
      }
    });

    // أحداث لاعبي الأندية
    const debouncedPlayerSearch = debounce(() => {
      state.playersPage = 1;
      loadPlayers();
    }, 400);
    el('player-search').addEventListener('input', debouncedPlayerSearch);
    el('player-division-filter').addEventListener('input', debouncedPlayerSearch);
    el('player-club-filter').addEventListener('change', () => {
      state.playersPage = 1;
      loadPlayers();
    });
    if (el('player-category-filter')) {
      el('player-category-filter').addEventListener('change', () => {
        state.playersPage = 1;
        loadPlayers();
      });
    }
    if (el('player-missing-filter')) {
      el('player-missing-filter').addEventListener('change', () => {
        state.playersPage = 1;
        loadPlayers();
      });
    }
    el('player-page-size').addEventListener('change', () => {
      state.playersPageSize = Number(el('player-page-size').value) || 25;
      state.playersPage = 1;
      loadPlayers();
    });
    el('btn-player-search').addEventListener('click', () => {
      state.playersPage = 1;
      loadPlayers();
    });
    el('btn-player-reset').addEventListener('click', () => {
      el('player-search').value = '';
      el('player-club-filter').value = '';
      el('player-division-filter').value = '';
      if (el('player-category-filter')) el('player-category-filter').value = '';
      if (el('player-missing-filter')) el('player-missing-filter').value = '';
      state.playersPage = 1;
      loadPlayers();
    });
    el('players-prev').addEventListener('click', () => {
      if (state.playersPage > 1) {
        state.playersPage--;
        loadPlayers();
      }
    });
    el('players-next').addEventListener('click', () => {
      state.playersPage++;
      loadPlayers();
    });
    el('btn-add-player').addEventListener('click', () => openPlayerModal());
    el('btn-export-players').addEventListener('click', exportAllPlayersCsv);
    el('player-form').addEventListener('submit', savePlayer);
    el('btn-check-duplicate').addEventListener('click', checkDuplicatePlayer);
    if (el('btn-gen-player-code')) {
      el('btn-gen-player-code').addEventListener('click', () => generateUniquePlayerCode('p-player-code', 'btn-gen-player-code'));
    }
    el('p-national-id').addEventListener('blur', () => {
      if (el('p-national-id').value.trim()) checkDuplicatePlayer();
    });
    el('p-current-club').addEventListener('change', () => {
      const clubId = el('p-current-club').value;
      const club = clubId ? state.clubsById.get(Number(clubId)) : null;
      el('p-division').value = club && club.division ? club.division : '';
    });
    el('p-birth-date').addEventListener('change', applyBirthDateCategoryAutoFill);
    el('p-birth-date').addEventListener('input', applyBirthDateCategoryAutoFill);

    el('players-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === 'view-player') openPlayerDetailModal(id);
      else if (btn.dataset.action === 'edit-player') {
        const p = state.playersRows.get(id);
        if (p) openPlayerModal(p);
      } else if (btn.dataset.action === 'delete-player') deletePlayer(id);
    });

    // أحداث حركات الأندية
    const debouncedMovementSearch = debounce(() => {
      state.movementsPage = 1;
      loadMovements();
    }, 400);
    el('movement-search').addEventListener('input', debouncedMovementSearch);
    el('movement-type-filter').addEventListener('change', () => {
      state.movementsPage = 1;
      loadMovements();
    });
    el('movement-status-filter').addEventListener('change', () => {
      state.movementsPage = 1;
      loadMovements();
    });
    el('btn-movement-search').addEventListener('click', () => {
      state.movementsPage = 1;
      loadMovements();
    });
    el('btn-movement-reset').addEventListener('click', () => {
      el('movement-search').value = '';
      el('movement-type-filter').value = '';
      el('movement-status-filter').value = '';
      state.movementsPage = 1;
      loadMovements();
    });
    el('movements-prev').addEventListener('click', () => {
      if (state.movementsPage > 1) {
        state.movementsPage--;
        loadMovements();
      }
    });
    el('movements-next').addEventListener('click', () => {
      state.movementsPage++;
      loadMovements();
    });
    el('btn-add-movement').addEventListener('click', () => openMovementModal());
    el('btn-export-movements').addEventListener('click', exportAllMovementsCsv);
    el('movement-form').addEventListener('submit', saveMovement);
    el('m-player-lookup').addEventListener('input', lookupMovementPlayer);
    el('m-lookup-results').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pick-player]');
      if (!btn) return;
      const p = JSON.parse(btn.dataset.pickPlayer);
      state.selectedMovementPlayer = p;
      el('m-player-id').value = p.id;
      el('m-national-id').value = p.national_id;
      el('m-player-name').value = p.full_name;
      el('m-from-club').value = p.current_club_id || '';
      el('m-selected-player-info').textContent = `تم اختيار اللاعب: ${p.full_name} (${p.national_id})`;
      el('m-selected-player-info').classList.remove('hidden');
      el('m-lookup-results').classList.add('hidden');
      el('m-player-lookup').value = '';
    });
    el('movements-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === 'print-movement-notice') {
        openMovementNoticeModal('clubs', id);
      } else if (btn.dataset.action === 'edit-movement') {
        const m = state.movementsRows.get(id);
        if (m) openMovementModal(m);
      } else if (btn.dataset.action === 'delete-movement') {
        deleteMovement(id);
      }
    });

    // أحداث الأندية
    el('club-search').addEventListener('input', renderClubs);
    el('btn-add-club').addEventListener('click', () => openClubModal());
    el('club-form').addEventListener('submit', saveClub);
    el('clubs-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.dataset.action === 'edit-club') {
        const c = state.clubsById.get(id);
        if (c) openClubModal(c);
      } else if (btn.dataset.action === 'toggle-club') toggleClubStatus(id);
    });

    // أحداث كشف النادي
    const debouncedRosterLoad = debounce(() => {
      if (el('roster-club-select').value) loadRoster();
    }, 350);
    el('roster-club-select').addEventListener('change', () => {
      syncRosterDivisionFromClub();
      if (el('roster-club-select').value) loadRoster();
      else clearRosterTable();
    });
    if (el('roster-category-filter')) {
      el('roster-category-filter').addEventListener('change', () => {
        if (el('roster-club-select').value) loadRoster();
      });
    }
    el('roster-division-filter').addEventListener('input', () => {
      if (!el('roster-division-filter').readOnly) debouncedRosterLoad();
    });
    if (el('roster-search')) el('roster-search').addEventListener('input', debouncedRosterLoad);
    el('btn-load-roster').addEventListener('click', loadRoster);
    if (el('btn-roster-reset')) el('btn-roster-reset').addEventListener('click', resetRosterView);
    if (el('btn-pdf-roster')) {
      el('btn-pdf-roster').addEventListener('click', () => {
        const safeName = String(state.rosterClubName || 'roster').replace(/[\\/:*?"<>|]/g, '-');
        exportElementToPdf('roster-print-area', `roster-${safeName}-${todayIso()}.pdf`, 'btn-pdf-roster');
      });
    }
    el('btn-print-roster').addEventListener('click', () => window.print());
    el('btn-export-roster').addEventListener('click', exportRosterCsv);

    // أحداث الأكاديميات
    if (el('academy-search')) el('academy-search').addEventListener('input', renderAcademies);
    if (el('btn-add-academy')) el('btn-add-academy').addEventListener('click', () => openAcademyModal());
    if (el('academy-form')) el('academy-form').addEventListener('submit', saveAcademy);
    if (el('academies-tbody')) {
      el('academies-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        if (btn.dataset.action === 'edit-academy') {
          const a = state.academiesById.get(id);
          if (a) openAcademyModal(a);
        } else if (btn.dataset.action === 'toggle-academy') toggleAcademyStatus(id);
      });
    }

    // أحداث لاعبي الأكاديميات + الترفيع للنادي
    const debouncedAcademyPlayerSearch = debounce(() => {
      state.academyPlayersPage = 1;
      loadAcademyPlayers();
    }, 400);
    if (el('academy-player-search')) el('academy-player-search').addEventListener('input', debouncedAcademyPlayerSearch);
    if (el('academy-player-filter')) {
      el('academy-player-filter').addEventListener('change', () => {
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('academy-player-category-filter')) {
      el('academy-player-category-filter').addEventListener('change', () => {
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('academy-player-missing-filter')) {
      el('academy-player-missing-filter').addEventListener('change', () => {
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('academy-player-page-size')) {
      el('academy-player-page-size').addEventListener('change', () => {
        state.academyPlayersPageSize = Number(el('academy-player-page-size').value) || 25;
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('btn-academy-player-search')) {
      el('btn-academy-player-search').addEventListener('click', () => {
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('btn-academy-player-reset')) {
      el('btn-academy-player-reset').addEventListener('click', () => {
        el('academy-player-search').value = '';
        el('academy-player-filter').value = '';
        el('academy-player-category-filter').value = '';
        if (el('academy-player-missing-filter')) el('academy-player-missing-filter').value = '';
        state.academyPlayersPage = 1;
        loadAcademyPlayers();
      });
    }
    if (el('academy-players-prev')) {
      el('academy-players-prev').addEventListener('click', () => {
        if (state.academyPlayersPage > 1) {
          state.academyPlayersPage--;
          loadAcademyPlayers();
        }
      });
    }
    if (el('academy-players-next')) {
      el('academy-players-next').addEventListener('click', () => {
        state.academyPlayersPage++;
        loadAcademyPlayers();
      });
    }
    if (el('btn-add-academy-player')) el('btn-add-academy-player').addEventListener('click', () => openAcademyPlayerModal());
    if (el('btn-export-academy-players')) el('btn-export-academy-players').addEventListener('click', exportAllAcademyPlayersCsv);
    if (el('academy-player-form')) el('academy-player-form').addEventListener('submit', saveAcademyPlayer);
    if (el('btn-check-academy-duplicate')) el('btn-check-academy-duplicate').addEventListener('click', checkDuplicateAcademyPlayer);
    if (el('btn-gen-academy-code')) {
      el('btn-gen-academy-code').addEventListener('click', () => generateUniquePlayerCode('ap-player-code', 'btn-gen-academy-code'));
    }
    if (el('ap-national-id')) {
      el('ap-national-id').addEventListener('blur', () => {
        if (el('ap-national-id').value.trim()) checkDuplicateAcademyPlayer();
      });
    }
    if (el('ap-birth-date')) {
      el('ap-birth-date').addEventListener('change', applyAcademyBirthDateCategoryAutoFill);
      el('ap-birth-date').addEventListener('input', applyAcademyBirthDateCategoryAutoFill);
    }
    if (el('academy-players-tbody')) {
      el('academy-players-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        if (btn.dataset.action === 'view-academy-player') openAcademyPlayerDetailModal(id);
        else if (btn.dataset.action === 'promote-academy-player') openPromoteModal(id);
        else if (btn.dataset.action === 'edit-academy-player') {
          const p = state.academyPlayersRows.get(id);
          if (p) openAcademyPlayerModal(p);
        } else if (btn.dataset.action === 'delete-academy-player') deleteAcademyPlayer(id);
      });
    }

    if (el('btn-promote-from-detail')) {
      el('btn-promote-from-detail').addEventListener('click', () => {
        if (!state.currentDetailAcademyPlayerId) return;
        closeModal('academy-player-detail-modal');
        openPromoteModal(state.currentDetailAcademyPlayerId);
      });
    }
    if (el('pr-club')) {
      el('pr-club').addEventListener('change', () => {
        const clubId = el('pr-club').value;
        const club = clubId ? state.clubsById.get(Number(clubId)) : null;
        if (el('pr-division')) el('pr-division').value = club && club.division ? club.division : '';
      });
    }
    if (el('btn-gen-promote-code')) {
      el('btn-gen-promote-code').addEventListener('click', () => generateUniquePlayerCode('pr-player-code', 'btn-gen-promote-code'));
    }
    if (el('promote-player-form')) el('promote-player-form').addEventListener('submit', submitPromotePlayer);

    // أحداث حركات الأكاديميات
    const debouncedAcademyMovSearch = debounce(() => {
      state.academyMovementsPage = 1;
      loadAcademyMovements();
    }, 400);
    if (el('academy-movement-search')) el('academy-movement-search').addEventListener('input', debouncedAcademyMovSearch);
    if (el('academy-movement-type-filter')) {
      el('academy-movement-type-filter').addEventListener('change', () => {
        state.academyMovementsPage = 1;
        loadAcademyMovements();
      });
    }
    if (el('academy-movement-status-filter')) {
      el('academy-movement-status-filter').addEventListener('change', () => {
        state.academyMovementsPage = 1;
        loadAcademyMovements();
      });
    }
    if (el('btn-academy-movement-search')) {
      el('btn-academy-movement-search').addEventListener('click', () => {
        state.academyMovementsPage = 1;
        loadAcademyMovements();
      });
    }
    if (el('btn-academy-movement-reset')) {
      el('btn-academy-movement-reset').addEventListener('click', () => {
        el('academy-movement-search').value = '';
        el('academy-movement-type-filter').value = '';
        el('academy-movement-status-filter').value = '';
        state.academyMovementsPage = 1;
        loadAcademyMovements();
      });
    }
    if (el('academy-movements-prev')) {
      el('academy-movements-prev').addEventListener('click', () => {
        if (state.academyMovementsPage > 1) {
          state.academyMovementsPage--;
          loadAcademyMovements();
        }
      });
    }
    if (el('academy-movements-next')) {
      el('academy-movements-next').addEventListener('click', () => {
        state.academyMovementsPage++;
        loadAcademyMovements();
      });
    }
    if (el('btn-add-academy-movement')) el('btn-add-academy-movement').addEventListener('click', () => openAcademyMovementModal());
    if (el('btn-export-academy-movements')) el('btn-export-academy-movements').addEventListener('click', exportAllAcademyMovementsCsv);
    if (el('academy-movement-form')) el('academy-movement-form').addEventListener('submit', saveAcademyMovement);
    if (el('am-player-lookup')) el('am-player-lookup').addEventListener('input', lookupAcademyMovementPlayer);
    if (el('am-lookup-results')) {
      el('am-lookup-results').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-pick-academy-player]');
        if (!btn) return;
        const p = JSON.parse(btn.dataset.pickAcademyPlayer);
        state.selectedAcademyMovementPlayer = p;
        el('am-player-id').value = p.id;
        el('am-national-id').value = p.national_id;
        el('am-player-name').value = p.full_name;
        el('am-from-academy').value = p.current_academy_id || '';
        el('am-selected-player-info').textContent = `تم اختيار اللاعب: ${p.full_name} (${p.national_id})`;
        el('am-selected-player-info').classList.remove('hidden');
        el('am-lookup-results').classList.add('hidden');
        el('am-player-lookup').value = '';
      });
    }
    if (el('academy-movements-tbody')) {
      el('academy-movements-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        if (btn.dataset.action === 'print-academy-notice') {
          openMovementNoticeModal('academies', id);
        } else if (btn.dataset.action === 'edit-academy-movement') {
          const m = state.academyMovementsRows.get(id);
          if (m) openAcademyMovementModal(m);
        } else if (btn.dataset.action === 'delete-academy-movement') {
          deleteAcademyMovement(id);
        }
      });
    }

    // أحداث كشف الأكاديمية
    const debouncedAcademyRosterLoad = debounce(() => {
      if (el('academy-roster-select').value) loadAcademyRoster();
    }, 350);
    if (el('academy-roster-select')) {
      el('academy-roster-select').addEventListener('change', () => {
        if (el('academy-roster-select').value) loadAcademyRoster();
        else clearAcademyRosterTable();
      });
    }
    if (el('academy-roster-category-filter')) {
      el('academy-roster-category-filter').addEventListener('change', () => {
        if (el('academy-roster-select').value) loadAcademyRoster();
      });
    }
    if (el('academy-roster-search')) el('academy-roster-search').addEventListener('input', debouncedAcademyRosterLoad);
    if (el('btn-load-academy-roster')) el('btn-load-academy-roster').addEventListener('click', loadAcademyRoster);
    if (el('btn-academy-roster-reset')) {
      el('btn-academy-roster-reset').addEventListener('click', () => {
        el('academy-roster-select').value = '';
        el('academy-roster-category-filter').value = '';
        el('academy-roster-search').value = '';
        clearAcademyRosterTable();
      });
    }
    if (el('btn-pdf-academy-roster')) {
      el('btn-pdf-academy-roster').addEventListener('click', () => {
        const safeName = String(state.academyRosterName || 'academy-roster').replace(/[\\/:*?"<>|]/g, '-');
        exportElementToPdf('academy-roster-print-area', `academy-roster-${safeName}-${todayIso()}.pdf`, 'btn-pdf-academy-roster');
      });
    }
    if (el('btn-export-academy-roster')) el('btn-export-academy-roster').addEventListener('click', exportAcademyRosterCsv);

    // أحداث سجل التعديلات
    el('audit-table-filter').addEventListener('change', () => {
      state.auditPage = 1;
      loadAuditLogs();
    });
    el('audit-action-filter').addEventListener('change', () => {
      state.auditPage = 1;
      loadAuditLogs();
    });
    el('btn-audit-refresh').addEventListener('click', loadAuditLogs);
    el('audit-prev').addEventListener('click', () => {
      if (state.auditPage > 1) {
        state.auditPage--;
        loadAuditLogs();
      }
    });
    el('audit-next').addEventListener('click', () => {
      state.auditPage++;
      loadAuditLogs();
    });
    el('audit-tbody').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="view-audit"]');
      if (btn) showAuditDetail(btn.dataset.id);
    });
  }

  window.PLAYERS_APP = {
    db,
    state,
    el,
    escapeHtml,
    formatDbError,
    formatDateTime,
    formatIdLengthLabel,
    showToast,
    openModal,
    closeModal,
    isAdmin,
    switchTab,
    loadClubs,
    loadAcademies,
    loadPlayers,
    loadAcademyPlayers,
    loadMovements,
    loadAcademyMovements,
    loadHomeDashboard,
    loadProfilesMap,
    downloadCsv,
    todayIso,
    normalizeAgeCategories,
    getActiveAgeCategories,
    getActiveAcademyAgeCategories,
    getNationalIdLength,
    findCategoryByBirthDate,
    findAcademyCategoryByBirthDate,
    getBirthYear,
    refreshCategoriesDatalist,
    DEFAULT_AGE_CATEGORIES,
    DEFAULT_ACADEMY_AGE_CATEGORIES,
    DEFAULT_NATIONAL_ID_LENGTH,
    ROLE_LABELS,
    TABLE_LABELS,
    ACTION_LABELS,
    EXPORT_BATCH_SIZE,
    exportAllPlayersCsv,
    exportAllMovementsCsv,
    exportAllAcademyPlayersCsv,
    exportAllAcademyMovementsCsv
  };

  bindEvents();

  if (!isConfigured) {
    el('config-warning').classList.remove('hidden');
    ['login-btn', 'signup-btn', 'forgot-btn', 'resend-btn', 'reset-btn'].forEach((id) => {
      if (el(id)) el(id).disabled = true;
    });
  } else {
    db.auth.onAuthStateChange((event, session) => {
      setTimeout(() => initSession(session, event), 0);
    });
  }
})();