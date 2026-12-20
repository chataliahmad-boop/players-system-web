(function () {
  'use strict';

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

  const ROLE_LABELS = {
    admin: 'مدير النظام',
    editor: 'محرّر بيانات',
    viewer: 'مشاهد فقط'
  };
  const TABLE_LABELS = {
    players: 'اللاعبون',
    movements: 'الحركات'
  };
  const ACTION_LABELS = {
    INSERT: 'إضافة',
    UPDATE: 'تعديل',
    DELETE: 'حذف'
  };

  const state = {
    session: null,
    profile: null,
    settings: null,
    clubs: [],
    clubsById: new Map(),
    profilesById: new Map(),
    activeTab: 'players',
    playersPage: 1,
    playersPageSize: Number(cfg.DEFAULT_PAGE_SIZE) || 25,
    playersTotal: 0,
    playersRows: new Map(),
    movementsPage: 1,
    movementsPageSize: 25,
    movementsTotal: 0,
    movementsRows: new Map(),
    auditPage: 1,
    auditPageSize: 25,
    auditTotal: 0,
    auditRows: new Map(),
    rosterRows: [],
    rosterClubName: '',
    rosterIncludeClub: false,
    selectedMovementPlayer: null,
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
      catList.innerHTML = list
        .map((c) => `<option value="${escapeHtml(c)}"></option>`)
        .join('');
    }

    const optionsHtml =
      '<option value="">كل الفئات</option>' +
      list.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    ['player-category-filter', 'roster-category-filter'].forEach((id) => {
      const select = el(id);
      if (!select) return;
      const prev = select.value;
      select.innerHTML = optionsHtml;
      if ([...select.options].some((o) => o.value === prev)) {
        select.value = prev;
      }
    });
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

  function clubName(id) {
    if (id === null || id === undefined || id === '') return '-';
    const c = state.clubsById.get(Number(id));
    return c ? c.name : `#${id}`;
  }

  function canEdit() {
    return state.profile && (state.profile.role === 'admin' || state.profile.role === 'editor');
  }

  function isAdmin() {
    return state.profile && state.profile.role === 'admin';
  }

  function showToast(message, type = 'info') {
    const box = el('toast-container');
    const item = document.createElement('div');
    item.className = `toast toast-${type}`;
    item.textContent = message;
    box.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 4200);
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
      if (msg.includes('clubs_name')) return 'اسم النادي موجود مسبقاً.';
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

  function resetBrandingBadgesToDefault() {
    document.querySelectorAll('.brand-badge').forEach((badge) => {
      if (badge.dataset.defaultContent) {
        badge.innerHTML = badge.dataset.defaultContent;
      }
    });
    document.querySelectorAll('.letterhead-logo-img').forEach((img) => {
      img.removeAttribute('src');
      img.classList.add('hidden');
    });
    const favicon = el('site-favicon');
    if (favicon && favicon.dataset.defaultHref) {
      favicon.setAttribute('href', favicon.dataset.defaultHref);
    }
  }

  // --- تهيئة الواجهة حسب الدور ---
  function applyRoleVisibility() {
    document.querySelectorAll('.editor-only').forEach((node) => {
      node.classList.toggle('hidden', !canEdit());
    });
    document.querySelectorAll('.admin-only').forEach((node) => {
      node.classList.toggle('hidden', !isAdmin());
    });
    el('tab-btn-audit').classList.toggle('hidden', !isAdmin());
    const settingsBtn = el('tab-btn-settings');
    if (settingsBtn) settingsBtn.classList.toggle('hidden', !isAdmin());
  }

  function switchTab(tabName) {
    if ((tabName === 'audit' || tabName === 'settings') && !isAdmin()) return;
    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    if (tabName === 'players') loadPlayers();
    else if (tabName === 'movements') loadMovements();
    else if (tabName === 'clubs') renderClubs();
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
  if (initialAuthError) {
    clearAuthUrlParams();
  }

  function setAuthMessage(errorMsg = '', successMsg = '') {
    const errBox = el('auth-error');
    const okBox = el('auth-success');
    if (errBox) {
      if (errorMsg) {
        errBox.textContent = errorMsg;
        errBox.classList.remove('hidden');
      } else {
        errBox.textContent = '';
        errBox.classList.add('hidden');
      }
    }
    if (okBox) {
      if (successMsg) {
        okBox.textContent = successMsg;
        okBox.classList.remove('hidden');
      } else {
        okBox.textContent = '';
        okBox.classList.add('hidden');
      }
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
    if (el('auth-subtitle')) {
      el('auth-subtitle').textContent = subtitles[mode] || subtitles.login;
    }
    if (clearMessages) setAuthMessage('', '');
  }

  function showAuthScreen(errorMsg = '', successMsg = '', mode = 'login') {
    el('app-screen').classList.add('hidden');
    el('auth-screen').classList.remove('hidden');
    switchAuthMode(mode, false);
    setAuthMessage(errorMsg, successMsg);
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
    el('user-name').textContent = profile.full_name;
    el('user-role').textContent = ROLE_LABELS[profile.role] || profile.role;

    applyRoleVisibility();
    if (!isAdmin() && (state.activeTab === 'audit' || state.activeTab === 'settings')) {
      state.activeTab = 'players';
      document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === 'players');
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === 'tab-players');
      });
    }

    el('auth-screen').classList.add('hidden');
    el('app-screen').classList.remove('hidden');

    if (window.ADMIN_PANEL) {
      await window.ADMIN_PANEL.loadAppSettings(true);
    }
    if (isAdmin()) {
      await loadProfilesMap();
    }
    await loadClubs();
    await loadStats();
    await loadPlayers();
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
      if (table === 'clubs') {
        await loadClubs();
        renderClubs();
      }
      if (table === 'app_settings' && window.ADMIN_PANEL) {
        await window.ADMIN_PANEL.loadAppSettings(false);
        await loadClubs();
      }
      if (isAdmin() && window.ADMIN_PANEL && typeof window.ADMIN_PANEL.loadAdminNotifications === 'function') {
        window.ADMIN_PANEL.loadAdminNotifications();
      }
      if (state.activeTab === 'players') await loadPlayers();
      if (state.activeTab === 'movements') await loadMovements();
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

  // --- الإحصائيات ---
  const EXCLUDED_FROM_CLUBS_COUNT = new Set(['لاعب حر']);

  async function loadStats() {
    const [playersRes, clubsRes, pendingRes] = await Promise.all([
      db.from('players').select('id', { count: 'exact', head: true }),
      db.from('clubs').select('id, name').eq('is_active', true),
      db.from('movements').select('id', { count: 'exact', head: true }).eq('status', 'قيد المراجعة')
    ]);

    const activeClubsCount = (clubsRes.data || []).filter(
      (c) => !EXCLUDED_FROM_CLUBS_COUNT.has(normalizeArabic(c.name))
    ).length;

    el('stat-players').textContent = playersRes.count ?? 0;
    el('stat-clubs').textContent = activeClubsCount;
    el('stat-pending-movements').textContent = pendingRes.count ?? 0;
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
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td>${escapeHtml(c.division || '-')}</td>
          <td>${c.is_active ? '<span class="badge badge-success">نشط</span>' : '<span class="badge badge-neutral">معطّل</span>'}</td>
          ${isAdmin() ? `
            <td>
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
    const { error } = await db
      .from('clubs')
      .update({ is_active: !club.is_active })
      .eq('id', club.id);
    if (error) {
      showToast(formatDbError(error), 'error');
      return;
    }
    showToast(club.is_active ? 'تم تعطيل النادي' : 'تم تفعيل النادي', 'success');
    await loadClubs();
    await loadStats();
  }

  // --- اللاعبون ---
  function buildPlayersQuery(selectCols, options = {}) {
    let query = db.from('players').select(selectCols, options);
    const raw = sanitizeFilter(el('player-search').value);
    if (raw) {
      const norm = normalizeArabic(raw);
      const orParts = [`national_id.ilike.%${raw}%`, `player_code.ilike.%${raw}%`];
      if (norm) orParts.push(`normalized_name.ilike.%${norm}%`);
      query = query.or(orParts.join(','));
    }

    const clubFilter = el('player-club-filter').value;
    if (clubFilter === '__none__') query = query.is('current_club_id', null);
    else if (clubFilter) query = query.eq('current_club_id', Number(clubFilter));

    const divFilter = sanitizeFilter(el('player-division-filter').value);
    if (divFilter) query = query.ilike('division', `%${divFilter}%`);

    const catFilter = el('player-category-filter') ? el('player-category-filter').value : '';
    if (catFilter) query = query.eq('registered_category', catFilter);

    return query;
  }

  async function loadPlayers() {
    const pageSize = state.playersPageSize;
    const from = (state.playersPage - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, count, error } = await buildPlayersQuery(
      'id, player_code, national_id, full_name, birth_date, registered_category, division, current_club_id, previous_club_id, notes, row_version',
      { count: 'exact' }
    )
      .order('id', { ascending: false })
      .range(from, to);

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
    if (!data || !data.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-cell">لا توجد نتائج مطابقة</td></tr>`;
    } else {
      tbody.innerHTML = data
        .map((p, idx) => `
          <tr>
            <td>${from + idx + 1}</td>
            <td dir="ltr">${escapeHtml(p.player_code || '-')}</td>
            <td><button type="button" class="player-link-btn" data-action="view-player" data-id="${p.id}">${escapeHtml(p.full_name)}</button></td>
            <td dir="ltr">${escapeHtml(p.national_id)}</td>
            <td dir="ltr">${escapeHtml(p.birth_date || '-')}</td>
            <td>${escapeHtml(p.registered_category || '-')}</td>
            <td>${escapeHtml(p.division || '-')}</td>
            <td>${escapeHtml(clubName(p.current_club_id))}</td>
            <td>${escapeHtml(clubName(p.previous_club_id))}</td>
            ${canEdit() ? `
              <td>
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
      let q = db.from('players').select('id, full_name, national_id, current_club_id').eq('national_id', natId);
      if (editingId) q = q.neq('id', editingId);
      const { data } = await q.limit(3);
      if (data && data.length) {
        isDanger = true;
        warnings.push(`رقم الهوية مكرّر للاعب: ${data[0].full_name} (النادي: ${clubName(data[0].current_club_id)})`);
      }
    }

    if (normName.length >= 3) {
      let q = db
        .from('players')
        .select('id, full_name, national_id, current_club_id')
        .ilike('normalized_name', `%${sanitizeFilter(normName)}%`);
      if (editingId) q = q.neq('id', editingId);
      const { data } = await q.limit(5);
      if (data && data.length) {
        const list = data.map((d) => `${d.full_name} (${d.national_id} — ${clubName(d.current_club_id)})`).join(' | ');
        warnings.push(`أسماء مشابهة في السجل: ${list}`);
      }
    }

    if (warnings.length) {
      alertBox.className = `alert ${isDanger ? 'alert-danger' : 'alert-warning'}`;
      alertBox.textContent = warnings.join(' • ');
    } else {
      alertBox.className = 'alert alert-success';
      alertBox.textContent = 'لا يوجد تكرار في رقم الهوية أو تشابه واضح في الاسم.';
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

  // --- الحركات والانتقالات ---
  async function loadMovements() {
    const pageSize = state.movementsPageSize;
    const from = (state.movementsPage - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = db
      .from('movements')
      .select('id, movement_date, player_id, national_id, player_name, movement_type, from_club_id, to_club_id, status, notes', { count: 'exact' });

    const raw = sanitizeFilter(el('movement-search').value);
    if (raw) {
      query = query.or(`player_name.ilike.%${raw}%,national_id.ilike.%${raw}%`);
    }
    const typeVal = el('movement-type-filter').value;
    if (typeVal) query = query.eq('movement_type', typeVal);
    const statusVal = el('movement-status-filter').value;
    if (statusVal) query = query.eq('status', statusVal);

    const { data, count, error } = await query
      .order('movement_date', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);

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
            <td dir="ltr">${escapeHtml(m.movement_date)}</td>
            <td><strong>${escapeHtml(m.player_name)}</strong></td>
            <td dir="ltr">${escapeHtml(m.national_id)}</td>
            <td>${escapeHtml(m.movement_type)}</td>
            <td>${escapeHtml(clubName(m.from_club_id))}</td>
            <td>${escapeHtml(clubName(m.to_club_id))}</td>
            <td>${statusBadge(m.status)}</td>
            <td>${escapeHtml(m.notes || '-')}</td>
            ${canEdit() ? `
              <td>
                <div class="row-actions">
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

    const norm = normalizeArabic(raw);
    const orParts = [`national_id.ilike.%${raw}%`, `player_code.ilike.%${raw}%`];
    if (norm) orParts.push(`normalized_name.ilike.%${norm}%`);

    const { data, error } = await db
      .from('players')
      .select('id, full_name, national_id, current_club_id, row_version')
      .or(orParts.join(','))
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

  // التراجع الآمن عن أثر حركة «معتمدة» عند حذفها أو إلغاء اعتمادها
  async function maybeRevertPlayerClubFromMovement(mov) {
    if (!mov || mov.status !== 'معتمد' || !mov.player_id || mov.movement_type === 'ترفيع') {
      return;
    }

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
    const confirmed = window.confirm(
      `هذه الحركة كانت «معتمدة» للاعب «${mov.player_name}».\n` +
      `هل تريد إرجاع النادي الحالي للاعب إلى «${revertClubLabel}»؟`
    );
    if (!confirmed) return;

    const { data: latestPlayer, error: fetchErr } = await db
      .from('players')
      .select('id, row_version')
      .eq('id', mov.player_id)
      .single();

    if (fetchErr || !latestPlayer) {
      showToast('تعذّر قراءة سجل اللاعب للتراجع عن النادي.', 'warning');
      return;
    }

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

    if (updErr || !updated || !updated.length) {
      showToast('حدث تعارض أثناء إرجاع نادي اللاعب — يرجى التحقق منه يدوياً.', 'warning');
    } else {
      showToast(`تم إرجاع النادي الحالي للاعب إلى «${revertClubLabel}».`, 'success');
    }
  }

  async function saveMovement(e) {
    e.preventDefault();
    const id = el('m-id').value ? Number(el('m-id').value) : null;
    const prevMov = id ? state.movementsRows.get(id) : null;
    const playerId = el('m-player-id').value ? Number(el('m-player-id').value) : null;
    const movType = el('m-type').value;
    const movStatus = el('m-status').value;
    const fromClubId = el('m-from-club').value ? Number(el('m-from-club').value) : null;
    const toClubId = el('m-to-club').value ? Number(el('m-to-club').value) : null;
    const syncClub = el('m-sync-club').checked;

    if (syncClub && movStatus === 'معتمد' && playerId && (movType === 'تسجيل جديد' || movType === 'انتقال') && !toClubId) {
      showToast('اختر «إلى نادٍ» لتحديث نادي اللاعب تلقائياً عند اعتماد الحركة.', 'warning');
      return;
    }

    const payload = {
      movement_date: el('m-date').value,
      player_id: playerId,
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
      const res = id
        ? await db.from('movements').update(payload).eq('id', id)
        : await db.from('movements').insert(payload);
      if (res.error) throw res.error;

      if (syncClub && movStatus === 'معتمد' && playerId && movType !== 'ترفيع') {
        const { data: latest, error: fetchErr } = await db
          .from('players')
          .select('id, current_club_id, row_version')
          .eq('id', playerId)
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
      } else {
        showToast(id ? 'تم تحديث الحركة بنجاح' : 'تم تسجيل الحركة بنجاح', 'success');
      }

      closeModal('movement-modal');

      if (prevMov && prevMov.status === 'معتمد' && movStatus !== 'معتمد') {
        await maybeRevertPlayerClubFromMovement(prevMov);
      }

      await loadMovements();
      await loadStats();
      if (isAdmin() && window.ADMIN_PANEL && typeof window.ADMIN_PANEL.loadAdminNotifications === 'function') {
        window.ADMIN_PANEL.loadAdminNotifications();
      }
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
    if (mov && mov.status === 'معتمد') {
      await maybeRevertPlayerClubFromMovement(mov);
    }
    await loadMovements();
    await loadStats();
    if (isAdmin() && window.ADMIN_PANEL && typeof window.ADMIN_PANEL.loadAdminNotifications === 'function') {
      window.ADMIN_PANEL.loadAdminNotifications();
    }
    if (state.activeTab === 'players') await loadPlayers();
  }

  async function exportAllMovementsCsv() {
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
      divInput.style.backgroundColor = '#f1f5f9';
      divInput.style.cursor = 'not-allowed';
    } else {
      if (divInput.readOnly) divInput.value = '';
      divInput.readOnly = false;
      divInput.placeholder = 'تصفية بالدرجة (اختياري)...';
      divInput.style.backgroundColor = '';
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
    el('roster-tbody').innerHTML = '<tr><td colspan="8" class="empty-cell">اختر نادياً أو «كل الأندية» ثم اضغط «عرض الكشف»</td></tr>';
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

        if (isFreeAgents) {
          q = q.is('current_club_id', null);
        } else if (!isAllClubs) {
          q = q.eq('current_club_id', Number(clubVal));
        }

        if ((isAllClubs || isFreeAgents) && divFilter) {
          q = q.ilike('division', `%${divFilter}%`);
        }

        if (catFilter) {
          q = q.eq('registered_category', catFilter);
        }

        if (rawSearch) {
          const norm = normalizeArabic(rawSearch);
          const orParts = [`national_id.ilike.%${rawSearch}%`, `player_code.ilike.%${rawSearch}%`];
          if (norm) orParts.push(`normalized_name.ilike.%${norm}%`);
          q = q.or(orParts.join(','));
        }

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
          if (clubCmp !== 0) return clubCmp;
          return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'ar');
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

      const metaParts = [`تاريخ الإصدار: ${issueDate}`, `العدد الإجمالي: ${all.length} لاعب`];
      if (displayDiv) metaParts.push(`الدرجة: ${displayDiv}`);
      if (catFilter) metaParts.push(`الفئة: ${catFilter}`);
      if (rawSearch) metaParts.push(`بحث: ${rawSearch}`);

      el('roster-title').textContent = title;
      el('roster-meta').textContent = metaParts.join(' — ');

      if (el('roster-club-col-header')) {
        el('roster-club-col-header').classList.toggle('hidden', !showClubCol);
      }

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
              <td dir="ltr">${escapeHtml(p.national_id)}</td>
              <td dir="ltr">${escapeHtml(p.birth_date || '-')}</td>
              <td>${escapeHtml(p.registered_category || '-')}</td>
              ${showClubCol ? `<td>${escapeHtml(clubName(p.current_club_id))}</td>` : ''}
              <td>${escapeHtml(p.division || '-')}</td>
              <td>${escapeHtml(p.notes || '')}</td>
            </tr>
          `)
          .join('');
      }

      el('btn-print-roster').disabled = all.length === 0;
      el('btn-export-roster').disabled = all.length === 0;
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحميل الكشف'), 'error');
    }
  }

  function exportRosterCsv() {
    if (!state.rosterRows.length) return;
    const includeClub = state.rosterIncludeClub;
    const headers = includeClub
      ? ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'النادي', 'الدرجة', 'ملاحظات']
      : ['#', 'كود اللاعب', 'الاسم الكامل', 'رقم الهوية', 'تاريخ الميلاد', 'الفئة', 'الدرجة', 'ملاحظات'];

    const rows = state.rosterRows.map((p, idx) => {
      const base = [
        idx + 1,
        p.player_code || '',
        p.full_name,
        p.national_id,
        p.birth_date || '',
        p.registered_category || ''
      ];
      if (includeClub) base.push(p.current_club_id ? clubName(p.current_club_id) : 'بدون نادٍ (حر)');
      base.push(p.division || '', p.notes || '');
      return base;
    });

    const safeName = String(state.rosterClubName || 'roster').replace(/[\\/:*?"<>|]/g, '-');
    downloadCsv(`roster-${safeName}-${todayIso()}.csv`, headers, rows);
  }

  // --- سجل التعديلات (للمدير فقط) ---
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

    const { data, count, error } = await query
      .order('changed_at', { ascending: false })
      .range(from, to);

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
              <td>${escapeHtml(formatDateTime(a.changed_at))}</td>
              <td>${escapeHtml(TABLE_LABELS[a.table_name] || a.table_name)}</td>
              <td><span class="badge ${a.action === 'DELETE' ? 'badge-danger' : a.action === 'INSERT' ? 'badge-success' : 'badge-warning'}">${escapeHtml(ACTION_LABELS[a.action] || a.action)}</span></td>
              <td dir="ltr">${escapeHtml(a.record_id)}</td>
              <td>${escapeHtml(actor)}</td>
              <td><button type="button" class="btn btn-outline btn-sm" data-action="view-audit" data-id="${a.id}">عرض</button></td>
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

  // --- استيراد CSV (للمدير فقط) ---
  function parseCsvDate(raw) {
    const val = String(raw || '').trim();
    if (!val) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
    const m = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(val);
    if (m) {
      const dd = m[1].padStart(2, '0');
      const mm = m[2].padStart(2, '0');
      return `${m[3]}-${mm}-${dd}`;
    }
    return null;
  }

  function findClubByName(name) {
    const norm = normalizeArabic(name);
    if (!norm) return null;
    return state.clubs.find((c) => normalizeArabic(c.name) === norm) || null;
  }

  function openImportModal() {
    if (!isAdmin()) return;
    state.importReadyRows = [];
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
    const startIdx = lines[0].toLowerCase().includes('national_id') ? 1 : 0;
    const parsed = [];
    const seenInBatch = new Set();

    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(delimiter).map((c) => c.replace(/^"|"$/g, '').trim());
      if (cols.length < 2) continue;

      const national_id = cols[0] || '';
      const full_name = cols[1] || '';
      const birth_date = parseCsvDate(cols[2]);
      const currClubName = cols[3] || '';
      const prevClubName = cols[4] || '';
      const division = cols[5] || null;
      const registered_category = cols[6] || (birth_date ? (findCategoryByBirthDate(birth_date)?.name || null) : null);

      const currClub = findClubByName(currClubName);
      const prevClub = findClubByName(prevClubName);

      let status = 'ready';
      let note = '';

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
        if (currClubName && !currClub) {
          note = `تنبيه: النادي «${currClubName}» غير موجود في الأندية`;
        }
      }

      parsed.push({
        status,
        note,
        clubDisplay: currClub ? currClub.name : (currClubName || '-'),
        payload: {
          national_id,
          full_name,
          birth_date,
          registered_category,
          division,
          current_club_id: currClub ? currClub.id : null,
          previous_club_id: prevClub ? prevClub.id : null
        }
      });
    }

    const candidateIds = parsed.filter((r) => r.status === 'ready').map((r) => r.payload.national_id);
    const existingIds = new Set();
    for (let i = 0; i < candidateIds.length; i += 200) {
      const chunk = candidateIds.slice(i, i + 200);
      const { data, error } = await db.from('players').select('national_id').in('national_id', chunk);
      if (error) {
        showToast(formatDbError(error, 'تعذّر فحص المكررات'), 'error');
        return;
      }
      (data || []).forEach((row) => existingIds.add(row.national_id));
    }

    let readyCount = 0;
    let dupCount = 0;
    let errCount = 0;

    parsed.forEach((r) => {
      if (r.status === 'ready' && existingIds.has(r.payload.national_id)) {
        r.status = 'duplicate';
        r.note = 'مسجّل مسبقاً في النظام';
      }
      if (r.status === 'ready') {
        readyCount++;
        state.importReadyRows.push(r.payload);
      } else if (r.status === 'duplicate') {
        dupCount++;
      } else {
        errCount++;
      }
    });

    summaryBox.className = `alert ${readyCount > 0 ? 'alert-success' : 'alert-warning'}`;
    summaryBox.textContent = `إجمالي الصفوف: ${parsed.length} • جاهز للاستيراد: ${readyCount} • مكرر (سيُتجاهل): ${dupCount} • أخطاء: ${errCount}`;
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
          <td>${escapeHtml(r.clubDisplay)}</td>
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
    const btn = el('btn-import-confirm');
    btn.disabled = true;
    btn.textContent = 'جاري الاستيراد...';
    try {
      const rows = state.importReadyRows;
      let inserted = 0;
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const { error } = await db.from('players').insert(chunk);
        if (error) throw error;
        inserted += chunk.length;
      }
      showToast(`تم استيراد ${inserted} لاعباً بنجاح`, 'success');
      closeModal('import-players-modal');
      await loadPlayers();
      await loadStats();
    } catch (err) {
      showToast(formatDbError(err, 'فشل الاستيراد'), 'error');
      btn.disabled = false;
      btn.textContent = `استيراد ${state.importReadyRows.length} سجل جديد`;
    }
  }

  // --- بطاقة تفاصيل اللاعب ---
  async function openPlayerDetailModal(playerId) {
    const p = state.playersRows.get(Number(playerId));
    if (!p) return;

    el('player-detail-title').textContent = `بطاقة اللاعب: ${p.full_name}`;
    if (el('pd-print-date')) el('pd-print-date').textContent = todayIso();

    const fields = [
      ['الاسم الكامل', p.full_name],
      ['رقم الهوية', p.national_id],
      ['كود اللاعب', p.player_code || '-'],
      ['تاريخ الميلاد', p.birth_date || '-'],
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

  // --- الإحصائيات التفصيلية (عبر RPC مع رجوع تلقائي إذا لم تُنشأ الدالة بعد) ---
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
      const { data: rpcData, error: rpcErr } = await db.rpc('get_players_detailed_stats');
      if (!rpcErr && rpcData && typeof rpcData === 'object') {
        const total = Number(rpcData.total || 0);
        const toEntries = (arr) => (Array.isArray(arr) ? arr.map((r) => [r.label || 'غير محدد', Number(r.count || 0)]) : []);
        renderStatBars('stats-by-category', toEntries(rpcData.by_category), total);
        renderStatBars('stats-by-division', toEntries(rpcData.by_division), total);
        renderStatBars('stats-by-club', toEntries(rpcData.by_club), total);
        if (el('stats-meta')) {
          el('stats-meta').textContent = `إجمالي السجلات المحسوبة: ${total} لاعب — آخر تحديث: ${formatDateTime(new Date().toISOString())}`;
        }
        return;
      }

      const all = [];
      let offset = 0;
      while (true) {
        const { data, error } = await db
          .from('players')
          .select('registered_category, division, current_club_id')
          .range(offset, offset + EXPORT_BATCH_SIZE - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < EXPORT_BATCH_SIZE) break;
        offset += EXPORT_BATCH_SIZE;
      }

      const byCategory = new Map();
      const byDivision = new Map();
      const byClub = new Map();

      all.forEach((p) => {
        const cat = (p.registered_category || '').trim() || 'غير محدد';
        const div = (p.division || '').trim() || 'غير محدد';
        const club = p.current_club_id ? clubName(p.current_club_id) : 'بدون نادٍ (حر)';

        byCategory.set(cat, (byCategory.get(cat) || 0) + 1);
        byDivision.set(div, (byDivision.get(div) || 0) + 1);
        byClub.set(club, (byClub.get(club) || 0) + 1);
      });

      const sortDesc = (map) => Array.from(map.entries()).sort((a, b) => b[1] - a[1]);

      renderStatBars('stats-by-category', sortDesc(byCategory), all.length);
      renderStatBars('stats-by-division', sortDesc(byDivision), all.length);
      renderStatBars('stats-by-club', sortDesc(byClub), all.length);

      if (el('stats-meta')) {
        el('stats-meta').textContent = `إجمالي السجلات المحسوبة: ${all.length} لاعب — آخر تحديث: ${formatDateTime(new Date().toISOString())}`;
      }
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر تحميل الإحصائيات'), 'error');
    }
  }

  // --- الملف الشخصي ---
  function openProfileModal() {
    if (!state.session || !state.profile) return;
    el('prof-email').value = state.session.user.email || '';
    el('prof-role').value = ROLE_LABELS[state.profile.role] || state.profile.role;
    el('prof-full-name').value = state.profile.full_name || '';
    el('profile-password-form').reset();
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
      el('user-name').textContent = newName;
      if (state.profilesById.has(state.profile.id)) {
        state.profilesById.get(state.profile.id).full_name = newName;
      }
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
    const newPassword = el('prof-new-password').value;
    const confirmPass = el('prof-confirm-password').value;

    if (newPassword.length < 8) {
      showToast('كلمة المرور يجب أن تكون 8 أحرف على الأقل', 'error');
      return;
    }
    if (newPassword !== confirmPass) {
      showToast('كلمتا المرور غير متطابقتين', 'error');
      return;
    }

    const btn = el('prof-save-pass-btn');
    btn.disabled = true;
    try {
      const { error } = await db.auth.updateUser({ password: newPassword });
      if (error) {
        showToast(translateAuthError(error, 'تعذّر تحديث كلمة المرور'), 'error');
        return;
      }
      el('profile-password-form').reset();
      showToast('تم تحديث كلمة المرور بنجاح', 'success');
    } catch {
      showToast('تعذّر الاتصال بالخادم، تحقق من الإنترنت', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // --- ربط الأحداث ---
  function bindEvents() {
    if (cfg.SYSTEM_NAME) {
      document.title = cfg.SYSTEM_NAME;
      el('auth-system-title').textContent = cfg.SYSTEM_NAME;
      el('app-system-title').textContent = cfg.SYSTEM_NAME;
    }

    refreshCategoriesDatalist();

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
      if (!db) {
        showAuthScreen('ملف config.js غير مكتمل.', '', 'login');
        return;
      }
      const btn = el('login-btn');
      const email = el('login-email').value.trim();
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.signInWithPassword({
          email,
          password: el('login-password').value
        });
        if (error) {
          const msg = String(error.message || '').toLowerCase();
          if (msg.includes('email not confirmed') || error.code === 'email_not_confirmed') {
            if (el('resend-email')) el('resend-email').value = email;
            showAuthScreen(
              'لم يتم توثيق بريدك الإلكتروني بعد. افتح رسالة التفعيل في بريدك أو اضغط «إعادة إرسال رابط تفعيل البريد».',
              '',
              'login'
            );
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
      if (!db) {
        showAuthScreen('ملف config.js غير مكتمل.', '', 'signup');
        return;
      }
      const fullName = el('signup-name').value.trim();
      const email = el('signup-email').value.trim();
      const password = el('signup-password').value;
      const confirmPass = el('signup-password-confirm').value;

      if (!fullName || !email) {
        setAuthMessage('الاسم الكامل والبريد الإلكتروني مطلوبان.', '');
        return;
      }
      if (password.length < 8) {
        setAuthMessage('كلمة المرور يجب أن تكون 8 أحرف على الأقل.', '');
        return;
      }
      if (password !== confirmPass) {
        setAuthMessage('كلمتا المرور غير متطابقتين.', '');
        return;
      }

      const btn = el('signup-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: getAuthRedirectUrl()
          }
        });
        if (error) {
          setAuthMessage(translateAuthError(error, 'تعذّر إنشاء الحساب.'), '');
          return;
        }
        if (data && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          el('signup-form').reset();
          setAuthMessage(
            '',
            'إذا لم يكن هذا البريد مسجّلاً مسبقاً، ستصلك رسالة تأكيد خلال دقائق. وإن كان لديك حساب بالفعل فجرّب تسجيل الدخول أو استرداد كلمة المرور.'
          );
          return;
        }
        if (el('resend-email')) el('resend-email').value = email;
        el('signup-form').reset();
        if (!data || !data.session) {
          setAuthMessage(
            '',
            'تم إنشاء الحساب بنجاح! افتح بريدك الإلكتروني (أو مجلد الرسائل غير المرغوب فيها) واضغط على رابط التفعيل، ثم انتظر تفعيل مدير النظام.'
          );
        }
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('forgot-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) {
        showAuthScreen('ملف config.js غير مكتمل.', '', 'forgot');
        return;
      }
      const email = el('forgot-email').value.trim();
      const btn = el('forgot-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.resetPasswordForEmail(email, {
          redirectTo: getAuthRedirectUrl()
        });
        if (error) {
          setAuthMessage(translateAuthError(error, 'تعذّر إرسال رابط الاسترداد.'), '');
          return;
        }
        setAuthMessage(
          '',
          'إذا كان البريد الإلكتروني مسجّلاً في النظام، فستصلك رسالة تحتوي على رابط إعادة تعيين كلمة المرور خلال دقائق (تحقق أيضاً من مجلد البريد غير المرغوب فيه).'
        );
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('resend-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) {
        showAuthScreen('ملف config.js غير مكتمل.', '', 'resend');
        return;
      }
      const email = el('resend-email').value.trim();
      const btn = el('resend-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.resend({
          type: 'signup',
          email,
          options: { emailRedirectTo: getAuthRedirectUrl() }
        });
        if (error) {
          setAuthMessage(translateAuthError(error, 'تعذّر إعادة إرسال رابط التفعيل.'), '');
          return;
        }
        setAuthMessage(
          '',
          'إذا كان الحساب مسجّلاً وبانتظار التوثيق، فقد أُعيد إرسال رابط التفعيل إلى بريدك الإلكتروني.'
        );
      } catch {
        setAuthMessage('تعذّر الاتصال بالخادم، تحقق من الإنترنت.', '');
      } finally {
        btn.disabled = false;
      }
    });

    el('reset-password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!db) {
        showAuthScreen('ملف config.js غير مكتمل.', '', 'reset');
        return;
      }
      const newPassword = el('reset-new-password').value;
      const confirmPass = el('reset-confirm-password').value;
      if (newPassword.length < 8) {
        setAuthMessage('كلمة المرور يجب أن تكون 8 أحرف على الأقل.', '');
        return;
      }
      if (newPassword !== confirmPass) {
        setAuthMessage('كلمتا المرور غير متطابقتين.', '');
        return;
      }

      const btn = el('reset-btn');
      btn.disabled = true;
      setAuthMessage('', '');
      try {
        const { error } = await db.auth.updateUser({ password: newPassword });
        if (error) {
          setAuthMessage(translateAuthError(error, 'تعذّر تحديث كلمة المرور. اطلب رابط استرداد جديداً.'), '');
          return;
        }
        const okMsg = { error: '', success: 'تم تحديث كلمة المرور بنجاح. يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.' };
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

    el('btn-logout').addEventListener('click', async () => {
      if (db) await db.auth.signOut();
    });

    if (el('btn-open-profile')) {
      el('btn-open-profile').addEventListener('click', openProfileModal);
    }
    if (el('profile-info-form')) {
      el('profile-info-form').addEventListener('submit', saveProfileName);
    }
    if (el('profile-password-form')) {
      el('profile-password-form').addEventListener('submit', saveProfilePassword);
    }

    if (el('btn-import-players')) {
      el('btn-import-players').addEventListener('click', openImportModal);
    }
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
    if (el('btn-import-preview')) {
      el('btn-import-preview').addEventListener('click', previewCsvImport);
    }
    if (el('btn-import-clear')) {
      el('btn-import-clear').addEventListener('click', openImportModal);
    }
    if (el('btn-import-confirm')) {
      el('btn-import-confirm').addEventListener('click', runCsvImport);
    }

    if (el('btn-stats-refresh')) {
      el('btn-stats-refresh').addEventListener('click', loadDetailedStats);
    }

    // طباعة بطاقة اللاعب
    if (el('btn-print-player-card')) {
      el('btn-print-player-card').addEventListener('click', () => {
        document.body.classList.add('printing-player-card');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-player-card'), 500);
      });
    }
    window.addEventListener('afterprint', () => {
      document.body.classList.remove('printing-player-card');
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal').forEach((modal) => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.add('hidden');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      }
    });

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
      if (btn.dataset.action === 'view-player') {
        openPlayerDetailModal(id);
      } else if (btn.dataset.action === 'edit-player') {
        const p = state.playersRows.get(id);
        if (p) openPlayerModal(p);
      } else if (btn.dataset.action === 'delete-player') {
        deletePlayer(id);
      }
    });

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
      if (btn.dataset.action === 'edit-movement') {
        const m = state.movementsRows.get(id);
        if (m) openMovementModal(m);
      } else if (btn.dataset.action === 'delete-movement') {
        deleteMovement(id);
      }
    });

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
      } else if (btn.dataset.action === 'toggle-club') {
        toggleClubStatus(id);
      }
    });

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
    if (el('roster-search')) {
      el('roster-search').addEventListener('input', debouncedRosterLoad);
    }
    el('btn-load-roster').addEventListener('click', loadRoster);
    if (el('btn-roster-reset')) {
      el('btn-roster-reset').addEventListener('click', resetRosterView);
    }
    el('btn-print-roster').addEventListener('click', () => window.print());
    el('btn-export-roster').addEventListener('click', exportRosterCsv);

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
    loadPlayers,
    loadMovements,
    loadProfilesMap,
    downloadCsv,
    todayIso,
    normalizeAgeCategories,
    getActiveAgeCategories,
    getNationalIdLength,
    findCategoryByBirthDate,
    getBirthYear,
    refreshCategoriesDatalist,
    DEFAULT_AGE_CATEGORIES,
    DEFAULT_NATIONAL_ID_LENGTH,
    ROLE_LABELS,
    TABLE_LABELS,
    ACTION_LABELS,
    EXPORT_BATCH_SIZE,
    exportAllPlayersCsv,
    exportAllMovementsCsv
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