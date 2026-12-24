(function () {
  'use strict';

  const app = window.PLAYERS_APP;
  if (!app || !app.db) return;

  const {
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
    loadPlayers,
    loadAcademyPlayers,
    normalizeAgeCategories,
    getActiveAgeCategories,
    getActiveAcademyAgeCategories,
    getNationalIdLength,
    findCategoryByBirthDate,
    findAcademyCategoryByBirthDate,
    refreshCategoriesDatalist,
    DEFAULT_AGE_CATEGORIES,
    DEFAULT_ACADEMY_AGE_CATEGORIES,
    EXPORT_BATCH_SIZE
  } = app;

  const usersById = new Map();
  const MAX_LOGO_DATA_URL_BYTES = 250 * 1024;
  const BRANDING_CACHE_KEY = 'pfa_cached_branding_v1';

  // --- تبويبات الإعدادات الفرعية الـ 5 ---
  function switchSettingsSubtab(tabName = 'users') {
    const formTabs = new Set(['general', 'clubs-age', 'academies-age']);
    document.querySelectorAll('.settings-subtab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.settingsTab === tabName);
    });
    document.querySelectorAll('.settings-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `settings-pane-${tabName}`);
    });
    const form = el('settings-form');
    if (form) {
      form.classList.toggle('hidden', !formTabs.has(tabName));
    }
  }

  function parseList(text) {
    return Array.from(
      new Set(
        String(text || '')
          .split(/[\n,،]+/)
          .map((item) => item.trim())
          .filter(Boolean)
      )
    );
  }

  function isSafeLogoUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return false;
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|x-icon);base64,[a-z0-9+/=\s]+$/i.test(clean)) {
      return clean.length <= MAX_LOGO_DATA_URL_BYTES * 1.4;
    }
    if (/^(\.\/|\/)[a-z0-9_\-./?=&%]+$/i.test(clean)) return true;
    try {
      const parsed = new URL(clean);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function cacheBrandingToStorage(systemName, logoUrl) {
    try {
      const validLogo = logoUrl && isSafeLogoUrl(logoUrl) ? String(logoUrl).trim() : '';
      localStorage.setItem(
        BRANDING_CACHE_KEY,
        JSON.stringify({
          system_name: String(systemName || 'نظام شؤون اللاعبين').trim() || 'نظام شؤون اللاعبين',
          logo_url: validLogo
        })
      );
    } catch {}
  }

  function updateLogoPreview(val) {
    const preview = el('s-logo-preview');
    if (!preview) return;
    const clean = String(val || '').trim();
    if (clean && isSafeLogoUrl(clean)) {
      preview.src = clean;
      preview.classList.remove('hidden');
    } else {
      preview.removeAttribute('src');
      preview.classList.add('hidden');
    }
  }

  function applyBrandingLogo(logoUrl) {
    const clean = String(logoUrl || '').trim();
    const valid = clean && isSafeLogoUrl(clean);
    const favicon = el('site-favicon');

    if (favicon) {
      if (valid) {
        favicon.setAttribute('href', clean);
      } else if (favicon.dataset.defaultHref) {
        favicon.setAttribute('href', favicon.dataset.defaultHref);
      }
    }

    document.querySelectorAll('.brand-badge').forEach((badge) => {
      if (!badge.dataset.defaultContent) {
        badge.dataset.defaultContent = badge.innerHTML;
      }
      if (valid) {
        badge.innerHTML = `<img src="${escapeHtml(clean)}" alt="شعار النظام" style="width:100%; height:100%; object-fit:contain; border-radius:inherit;" />`;
      } else {
        badge.innerHTML = badge.dataset.defaultContent;
      }
    });

    document.querySelectorAll('.letterhead-logo-img').forEach((img) => {
      if (valid) {
        img.src = clean;
        img.classList.remove('hidden');
      } else {
        img.removeAttribute('src');
        img.classList.add('hidden');
      }
    });
  }

  // --- إشعارات مدير النظام ---
  function renderAdminNotifications(pendingUsers, pendingMovements) {
    const badge = el('admin-notif-badge');
    const usersItem = el('notif-item-users');
    const usersCountEl = el('notif-users-count');
    const movItem = el('notif-item-movements');
    const movCountEl = el('notif-movements-count');
    const emptyMsg = el('notif-empty-msg');

    const total = pendingUsers + pendingMovements;

    if (badge) {
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.classList.toggle('hidden', total === 0);
    }

    if (usersItem && usersCountEl) {
      usersCountEl.textContent = String(pendingUsers);
      usersItem.classList.toggle('hidden', pendingUsers === 0);
    }

    if (movItem && movCountEl) {
      movCountEl.textContent = String(pendingMovements);
      movItem.classList.toggle('hidden', pendingMovements === 0);
    }

    if (emptyMsg) {
      emptyMsg.classList.toggle('hidden', total > 0);
    }
  }

  async function loadAdminNotifications() {
    if (!isAdmin()) return;
    try {
      const [usersRes, pendingMovRes] = await Promise.all([
        db.rpc('admin_list_users'),
        db.from('movements').select('id', { count: 'exact', head: true }).eq('status', 'قيد المراجعة')
      ]);

      const pendingUsers = !usersRes.error && Array.isArray(usersRes.data)
        ? usersRes.data.filter((u) => !u.has_profile).length
        : 0;
      const pendingMovements = !pendingMovRes.error ? (pendingMovRes.count ?? 0) : 0;

      renderAdminNotifications(pendingUsers, pendingMovements);
    } catch (err) {
      console.warn('loadAdminNotifications failed:', err);
    }
  }

  function closeNotifDropdown() {
    const dropdown = el('admin-notif-dropdown');
    if (dropdown) dropdown.classList.add('hidden');
  }

  // --- جدول الفئات العمرية (الأندية + الأكاديميات) ---
  function renderAgeCategoriesRows(rows, tbodyId = 'age-categories-tbody', removeAction = 'remove-age-cat') {
    const tbody = el(tbodyId);
    if (!tbody) return;
    if (!rows || !rows.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">لا توجد فئات عمرية — اضغط «+ إضافة فئة»</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map((row, idx) => `
        <tr data-age-idx="${idx}">
          <td><input type="text" class="age-cat-name" value="${escapeHtml(row.name ?? '')}" placeholder="مثال: شباب" style="width:100%; min-width:110px;" /></td>
          <td><input type="number" class="age-cat-from" value="${escapeHtml(row.from_year ?? '')}" dir="ltr" placeholder="2007" style="width:100%; min-width:85px;" /></td>
          <td><input type="number" class="age-cat-to" value="${escapeHtml(row.to_year ?? '')}" dir="ltr" placeholder="2008" style="width:100%; min-width:85px;" /></td>
          <td><button type="button" class="btn btn-danger-outline btn-sm" data-action="${removeAction}" data-idx="${idx}">حذف</button></td>
        </tr>
      `)
      .join('');
  }

  function readAgeCategoriesFromDom(tbodyId = 'age-categories-tbody') {
    const tbody = el(tbodyId);
    if (!tbody) return [];
    const trs = Array.from(tbody.querySelectorAll('tr[data-age-idx]'));
    return trs.map((tr) => ({
      name: tr.querySelector('.age-cat-name').value.trim(),
      from_year: tr.querySelector('.age-cat-from').value.trim(),
      to_year: tr.querySelector('.age-cat-to').value.trim()
    }));
  }

  function validateAgeCategories(rawRows) {
    const parsed = [];
    for (let i = 0; i < rawRows.length; i++) {
      const r = rawRows[i];
      if (!r.name && !r.from_year && !r.to_year) continue;
      const fromY = Number(r.from_year);
      const toY = Number(r.to_year);
      if (!r.name) return { error: `أدخل اسم الفئة في الصف رقم ${i + 1}.` };
      if (!Number.isInteger(fromY) || !Number.isInteger(toY) || fromY < 1900 || toY > 2100) {
        return { error: `تحقق من سنوات الفئة «${r.name}» (أرقام صحيحة بين 1900 و2100).` };
      }
      if (fromY > toY) return { error: `في الفئة «${r.name}»، يجب أن تكون «من سنة» أصغر من أو تساوي «إلى سنة».` };
      parsed.push({ name: r.name, from_year: fromY, to_year: toY });
    }

    const sorted = [...parsed].sort((a, b) => a.from_year - b.from_year || a.to_year - b.to_year);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (curr.from_year <= prev.to_year) {
        return {
          error: `يوجد تداخل في سنوات الميلاد بين «${prev.name}» (${prev.from_year}–${prev.to_year}) و«${curr.name}» (${curr.from_year}–${curr.to_year}).`
        };
      }
    }
    return { value: parsed };
  }

  function shiftSeasonYears(tbodyId = 'age-categories-tbody', removeAction = 'remove-age-cat') {
    const { value, error } = validateAgeCategories(readAgeCategoriesFromDom(tbodyId));
    if (error) return showToast(error, 'warning');
    if (!value.length) return showToast('لا توجد فئات عمرية لترحيلها.', 'warning');

    const minFrom = Math.min(...value.map((r) => r.from_year));
    const maxTo = Math.max(...value.map((r) => r.to_year));
    const shifted = value.map((r) => ({
      name: r.name,
      from_year: r.from_year === minFrom ? r.from_year : r.from_year + 1,
      to_year: r.to_year === maxTo ? r.to_year : r.to_year + 1
    }));

    if (shifted.some((r) => r.from_year > r.to_year)) {
      return showToast(`لا يمكن ترحيل السنوات أكثر لأن الفئة الأخيرة وصلت إلى الحد الأعلى (${maxTo}).`, 'warning');
    }

    renderAgeCategoriesRows(shifted, tbodyId, removeAction);
    showToast('تم ترحيل الفئات +1 سنة. اضغط «حفظ الإعدادات» لتثبيتها.', 'info');
  }

  async function recalculateAllCategories() {
    if (!isAdmin()) return;

    const domCheck = validateAgeCategories(readAgeCategoriesFromDom('age-categories-tbody'));
    if (domCheck.error) return showToast(`صحّح جدول الفئات واحفظ الإعدادات أولاً: ${domCheck.error}`, 'warning');

    const saved = normalizeAgeCategories(
      state.settings && Array.isArray(state.settings.age_categories)
        ? state.settings.age_categories
        : DEFAULT_AGE_CATEGORIES
    );
    if (JSON.stringify(domCheck.value) !== JSON.stringify(saved)) {
      return showToast('لديك تعديلات غير محفوظة في جدول الفئات — اضغط «حفظ الإعدادات» أولاً.', 'warning');
    }
    if (!saved.length) return showToast('جدول الفئات العمرية فارغ.', 'warning');

    if (!window.confirm('سيتم تحديث حقل «الفئة» لجميع لاعبي الأندية ذوي تاريخ الميلاد المطابق. هل تريد المتابعة؟')) return;

    const btn = el('btn-recalc-categories');
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'جاري إعادة الحساب...';
    try {
      const all = [];
      let offset = 0;
      const batch = EXPORT_BATCH_SIZE || 500;
      while (true) {
        const { data, error } = await db
          .from('players')
          .select('id, birth_date, registered_category, row_version')
          .order('id', { ascending: true })
          .range(offset, offset + batch - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < batch) break;
        offset += batch;
      }

      const toUpdate = [];
      for (const p of all) {
        const matched = p.birth_date ? findCategoryByBirthDate(p.birth_date, saved) : null;
        if (!matched || (p.registered_category || '').trim() === matched.name) continue;
        toUpdate.push({ id: p.id, row_version: p.row_version, newCategory: matched.name });
      }

      let updated = 0;
      for (let i = 0; i < toUpdate.length; i += 15) {
        const chunk = toUpdate.slice(i, i + 15);
        const results = await Promise.all(
          chunk.map((item) =>
            db
              .from('players')
              .update({ registered_category: item.newCategory })
              .eq('id', item.id)
              .eq('row_version', item.row_version)
              .select('id')
          )
        );
        results.forEach((r) => {
          if (!r.error && r.data && r.data.length) updated++;
        });
      }

      showToast(`تم تحديث فئة ${updated} لاعباً`, 'success');
      if (typeof loadPlayers === 'function') await loadPlayers();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّرت إعادة حساب فئات اللاعبين'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  async function recalculateAcademyCategories() {
    if (!isAdmin()) return;

    const domCheck = validateAgeCategories(readAgeCategoriesFromDom('academy-age-categories-tbody'));
    if (domCheck.error) return showToast(`صحّح جدول فئات الأكاديميات واحفظ الإعدادات أولاً: ${domCheck.error}`, 'warning');

    const saved = normalizeAgeCategories(
      state.settings && Array.isArray(state.settings.academy_age_categories)
        ? state.settings.academy_age_categories
        : DEFAULT_ACADEMY_AGE_CATEGORIES
    );
    if (JSON.stringify(domCheck.value) !== JSON.stringify(saved)) {
      return showToast('لديك تعديلات غير محفوظة في فئات الأكاديميات — اضغط «حفظ الإعدادات» أولاً.', 'warning');
    }

    if (!window.confirm('سيتم تحديث الفئة العمرية لجميع لاعبي الأكاديميات حسب الجدول المحفوظ. هل تريد المتابعة؟')) return;

    const btn = el('btn-recalc-academy-categories');
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'جاري إعادة الحساب...';
    try {
      const all = [];
      let offset = 0;
      const batch = EXPORT_BATCH_SIZE || 500;
      while (true) {
        const { data, error } = await db
          .from('academy_players')
          .select('id, birth_date, registered_category, row_version')
          .order('id', { ascending: true })
          .range(offset, offset + batch - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < batch) break;
        offset += batch;
      }

      const toUpdate = [];
      for (const p of all) {
        const matched = p.birth_date ? findAcademyCategoryByBirthDate(p.birth_date, saved) : null;
        if (!matched || (p.registered_category || '').trim() === matched.name) continue;
        toUpdate.push({ id: p.id, row_version: p.row_version, newCategory: matched.name });
      }

      let updated = 0;
      for (let i = 0; i < toUpdate.length; i += 15) {
        const chunk = toUpdate.slice(i, i + 15);
        const results = await Promise.all(
          chunk.map((item) =>
            db
              .from('academy_players')
              .update({ registered_category: item.newCategory })
              .eq('id', item.id)
              .eq('row_version', item.row_version)
              .select('id')
          )
        );
        results.forEach((r) => {
          if (!r.error && r.data && r.data.length) updated++;
        });
      }

      showToast(`تم تحديث فئة ${updated} لاعب أكاديمية`, 'success');
      if (typeof loadAcademyPlayers === 'function') await loadAcademyPlayers();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّرت إعادة حساب فئات الأكاديميات'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  function applySettingsToUi(applyDefaultPageSize = false) {
    const s = state.settings;
    if (!s) return;

    if (s.system_name) {
      document.title = s.system_name;
      if (el('auth-system-title')) el('auth-system-title').textContent = s.system_name;
      if (el('app-system-title')) el('app-system-title').textContent = s.system_name;
    }

    const orgEl = el('roster-org-title');
    if (orgEl) orgEl.textContent = s.roster_org_title || '';
    const acOrgEl = el('academy-roster-org-title');
    if (acOrgEl) acOrgEl.textContent = s.roster_org_title || '';

    const seasonText = s.season_start_date ? `تاريخ بداية الموسم: ${s.season_start_date}` : '';
    const seasonLabel = el('roster-season-label');
    if (seasonLabel) seasonLabel.textContent = seasonText;
    const acSeasonLabel = el('academy-roster-season-label');
    if (acSeasonLabel) acSeasonLabel.textContent = seasonText;
    if (el('sidebar-season-label')) {
      el('sidebar-season-label').textContent = s.season_start_date ? `موسم يبدأ: ${s.season_start_date}` : 'الموسم الحالي';
    }
    if (el('home-season-badge')) {
      el('home-season-badge').textContent = s.season_start_date ? `موسم يبدأ: ${s.season_start_date}` : 'الموسم الحالي';
    }

    const sigRightText = s.signature_right || 'توقيع أمين السر';
    const sigLeftText = s.signature_left || 'الاعتماد والختم';

    document.querySelectorAll('.sig-right-text').forEach((node) => { node.textContent = sigRightText; });
    document.querySelectorAll('.sig-left-text').forEach((node) => { node.textContent = sigLeftText; });

    const n = getNationalIdLength();
    const natHint = el('p-national-id-hint');
    if (natHint) natHint.textContent = `(${n === 2 ? 'خانتان' : formatIdLengthLabel(n)})`;
    const acNatHint = el('ap-national-id-hint');
    if (acNatHint) acNatHint.textContent = `(${n === 2 ? 'خانتان' : formatIdLengthLabel(n)})`;

    if (el('academy-roster-doc-type') && s.academy_roster_title) {
      el('academy-roster-doc-type').textContent = s.academy_roster_title;
    }

    applyBrandingLogo(s.logo_url);
    cacheBrandingToStorage(s.system_name, s.logo_url);
    refreshCategoriesDatalist();

    if (applyDefaultPageSize && [25, 50, 100].includes(Number(s.default_page_size))) {
      const size = Number(s.default_page_size);
      state.playersPageSize = size;
      state.academyPlayersPageSize = size;
      if (el('player-page-size')) el('player-page-size').value = String(size);
      if (el('academy-player-page-size')) el('academy-player-page-size').value = String(size);
    }
  }

  function fillSettingsForm() {
    const s = state.settings;
    if (!s || !el('s-system-name')) return;
    el('s-system-name').value = s.system_name || '';
    el('s-roster-org').value = s.roster_org_title || '';
    el('s-sig-right').value = s.signature_right || '';
    el('s-sig-left').value = s.signature_left || '';
    el('s-default-page-size').value = String(s.default_page_size || 25);
    el('s-divisions').value = Array.isArray(s.divisions) ? s.divisions.join('\n') : '';
    el('s-categories').value = Array.isArray(s.categories) ? s.categories.join('\n') : '';
    if (el('s-season-start')) el('s-season-start').value = s.season_start_date || '';
    if (el('s-national-id-length')) el('s-national-id-length').value = String(getNationalIdLength());
    if (el('s-academy-roster-title')) el('s-academy-roster-title').value = s.academy_roster_title || 'كشف لاعبي أكاديمية رسمي';
    if (el('s-academy-strict-id')) el('s-academy-strict-id').checked = s.academy_strict_id_length !== false;

    if (el('s-logo-url')) {
      el('s-logo-url').value = s.logo_url || '';
      updateLogoPreview(s.logo_url || '');
    }
    if (el('s-logo-file')) el('s-logo-file').value = '';
    renderAgeCategoriesRows(getActiveAgeCategories(), 'age-categories-tbody', 'remove-age-cat');
    renderAgeCategoriesRows(getActiveAcademyAgeCategories(), 'academy-age-categories-tbody', 'remove-academy-age-cat');
  }

  async function loadAppSettings(applyDefaultPageSize = false) {
    const { data, error } = await db
      .from('app_settings')
      .select('id, system_name, roster_org_title, signature_right, signature_left, default_page_size, divisions, categories, season_start_date, national_id_length, age_categories, academy_age_categories, academy_roster_title, academy_strict_id_length, logo_url, updated_at')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      console.warn('app_settings not ready:', error.message);
      return;
    }

    if (data) {
      state.settings = data;
      applySettingsToUi(applyDefaultPageSize);
      fillSettingsForm();
    }
  }

  async function saveAppSettings(e) {
    e.preventDefault();
    if (!isAdmin()) return;

    const rawIdLen = Number(el('s-national-id-length').value);
    if (!Number.isInteger(rawIdLen) || rawIdLen < 1 || rawIdLen > 30) {
      switchSettingsSubtab('general');
      showToast('طول رقم الهوية يجب أن يكون رقماً صحيحاً بين 1 و30.', 'warning');
      el('s-national-id-length').focus();
      return;
    }

    const ageCheck = validateAgeCategories(readAgeCategoriesFromDom('age-categories-tbody'));
    if (ageCheck.error) {
      switchSettingsSubtab('clubs-age');
      return showToast(ageCheck.error, 'warning');
    }

    const academyAgeCheck = validateAgeCategories(readAgeCategoriesFromDom('academy-age-categories-tbody'));
    if (academyAgeCheck.error) {
      switchSettingsSubtab('academies-age');
      return showToast(academyAgeCheck.error, 'warning');
    }

    const logoUrl = el('s-logo-url') ? el('s-logo-url').value.trim() : '';
    if (logoUrl && !isSafeLogoUrl(logoUrl)) {
      switchSettingsSubtab('general');
      showToast('رابط الشعار غير صالح أو حجم الصورة المضمّنة يتجاوز الحد المسموح (250KB).', 'warning');
      el('s-logo-url').focus();
      return;
    }

    const payload = {
      id: 1,
      system_name: el('s-system-name').value.trim() || 'نظام شؤون اللاعبين',
      roster_org_title: el('s-roster-org').value.trim() || 'لجنة شؤون اللاعبين',
      signature_right: el('s-sig-right').value.trim() || 'توقيع أمين السر',
      signature_left: el('s-sig-left').value.trim() || 'الاعتماد والختم',
      default_page_size: Number(el('s-default-page-size').value) || 25,
      divisions: parseList(el('s-divisions').value),
      categories: parseList(el('s-categories').value),
      season_start_date: el('s-season-start').value || null,
      national_id_length: rawIdLen,
      age_categories: ageCheck.value,
      academy_age_categories: academyAgeCheck.value.length ? academyAgeCheck.value : DEFAULT_ACADEMY_AGE_CATEGORIES,
      academy_roster_title: (el('s-academy-roster-title') && el('s-academy-roster-title').value.trim()) || 'كشف لاعبي أكاديمية رسمي',
      academy_strict_id_length: el('s-academy-strict-id') ? el('s-academy-strict-id').checked : true,
      logo_url: logoUrl || null,
      updated_by: state.session ? state.session.user.id : null
    };

    const btn = el('btn-save-settings');
    btn.disabled = true;
    try {
      const { error } = await db.from('app_settings').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      cacheBrandingToStorage(payload.system_name, payload.logo_url);
      showToast('تم حفظ إعدادات النظام والأكاديميات بنجاح', 'success');
      await loadAppSettings(true);
      await Promise.all([app.loadClubs(), app.loadAcademies()]);
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ الإعدادات'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function loadUsers() {
    if (!isAdmin()) return;
    const tbody = el('users-tbody');
    if (!tbody) return;

    const { data, error } = await db.rpc('admin_list_users');
    if (error) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-cell">تعذّر تحميل المستخدمين: ${escapeHtml(formatDbError(error))}</td></tr>`;
      return;
    }

    usersById.clear();
    const rows = data || [];
    rows.forEach((u) => usersById.set(u.id, u));

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">لا توجد حسابات مسجلة</td></tr>';
      return;
    }

    const currentUid = state.session ? state.session.user.id : null;
    tbody.innerHTML = rows
      .map((u) => {
        const isSelf = u.id === currentUid;
        const statusHtml = !u.has_profile
          ? '<span class="badge badge-warning">غير مفعّل في النظام</span>'
          : u.is_active
            ? '<span class="badge badge-success">نشط</span>'
            : '<span class="badge badge-danger">معطّل</span>';
        const roleText = u.has_profile ? (app.ROLE_LABELS[u.role] || u.role) : '-';
        return `
          <tr>
            <td class="cell-primary"><strong>${escapeHtml(u.full_name || '—')}</strong>${isSelf ? ' <span class="badge badge-neutral">أنت</span>' : ''}</td>
            <td data-label="البريد الإلكتروني" dir="ltr">${escapeHtml(u.email || u.id.slice(0, 8))}</td>
            <td data-label="الدور">${escapeHtml(roleText)}</td>
            <td data-label="الحالة">${statusHtml}</td>
            <td data-label="تاريخ الإنشاء">${escapeHtml(formatDateTime(u.created_at))}</td>
            <td data-label="إجراء">
              <button type="button" class="btn btn-outline btn-sm" data-action="edit-user" data-id="${escapeHtml(u.id)}">
                ${u.has_profile ? 'تعديل الصلاحية' : 'تفعيل وتعيين دور'}
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function openUserRoleModal(userId) {
    const u = usersById.get(userId);
    if (!u) return;

    const isSelf = state.session && u.id === state.session.user.id;
    el('u-id').value = u.id;
    el('u-has-profile').value = u.has_profile ? '1' : '0';
    el('u-email-display').textContent = u.email || u.id;
    el('u-full-name').value = u.full_name || '';
    el('u-role').value = u.has_profile ? u.role : 'editor';
    el('u-is-active').checked = u.has_profile ? !!u.is_active : true;

    el('u-role').disabled = isSelf;
    el('u-is-active').disabled = isSelf;
    el('u-self-warning').classList.toggle('hidden', !isSelf);
    el('user-role-modal-title').textContent = u.has_profile ? 'تعديل صلاحية مستخدم' : 'تفعيل مستخدم جديد';

    openModal('user-role-modal');
  }

  async function saveUserRole(e) {
    e.preventDefault();
    if (!isAdmin()) return;

    const id = el('u-id').value;
    const hasProfile = el('u-has-profile').value === '1';
    const isSelf = state.session && id === state.session.user.id;
    const fullName = el('u-full-name').value.trim();
    const role = isSelf ? 'admin' : el('u-role').value;
    const isActive = isSelf ? true : el('u-is-active').checked;

    if (!fullName) return showToast('أدخل الاسم الكامل للمستخدم', 'warning');

    const btn = el('u-save-btn');
    btn.disabled = true;
    try {
      const res = hasProfile
        ? await db.from('profiles').update({ full_name: fullName, role, is_active: isActive }).eq('id', id)
        : await db.from('profiles').insert({ id, full_name: fullName, role, is_active: isActive });
      if (res.error) throw res.error;

      if (isSelf) {
        state.profile.full_name = fullName;
        if (el('user-name')) el('user-name').textContent = fullName;
        if (el('profile-menu-name')) el('profile-menu-name').textContent = fullName;
        if (el('avatar-initial')) el('avatar-initial').textContent = fullName.trim().charAt(0) || 'م';
      }

      closeModal('user-role-modal');
      showToast(hasProfile ? 'تم تحديث بيانات وصلاحية المستخدم' : 'تم تفعيل المستخدم ومنحه الصلاحية', 'success');
      await app.loadProfilesMap();
      await loadUsers();
      await loadAdminNotifications();
    } catch (err) {
      showToast(formatDbError(err, 'تعذّر حفظ صلاحية المستخدم'), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function exportClubsCsv() {
    try {
      const { data, error } = await db
        .from('clubs')
        .select('id, name, division, is_active, created_at')
        .order('id', { ascending: true });
      if (error) throw error;
      app.downloadCsv(
        `clubs-backup-${app.todayIso()}.csv`,
        ['ID', 'اسم النادي', 'الدرجة', 'الحالة', 'تاريخ الإنشاء'],
        (data || []).map((c) => [c.id, c.name, c.division || '', c.is_active ? 'نشط' : 'معطّل', c.created_at || ''])
      );
      showToast(`تم تصدير ${(data || []).length} نادٍ`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير الأندية'), 'error');
    }
  }

  async function exportAcademiesCsv() {
    try {
      const { data, error } = await db
        .from('academies')
        .select('id, name, phone, notes, is_active, created_at')
        .order('id', { ascending: true });
      if (error) throw error;
      app.downloadCsv(
        `academies-backup-${app.todayIso()}.csv`,
        ['ID', 'اسم الأكاديمية', 'رقم التواصل', 'ملاحظات', 'الحالة', 'تاريخ الإنشاء'],
        (data || []).map((a) => [a.id, a.name, a.phone || '', a.notes || '', a.is_active ? 'نشطة' : 'معطّلة', a.created_at || ''])
      );
      showToast(`تم تصدير ${(data || []).length} أكاديمية`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير الأكاديميات'), 'error');
    }
  }

  async function exportAuditCsv() {
    showToast('جاري تجهيز سجل التعديلات...', 'info');
    try {
      const all = [];
      let offset = 0;
      const batch = EXPORT_BATCH_SIZE || 500;
      while (true) {
        const { data, error } = await db
          .from('audit_logs')
          .select('id, table_name, record_id, action, changed_by, changed_at, old_data, new_data')
          .order('changed_at', { ascending: false })
          .range(offset, offset + batch - 1);
        if (error) throw error;
        if (!data || !data.length) break;
        all.push(...data);
        if (data.length < batch) break;
        offset += batch;
      }

      app.downloadCsv(
        `audit-logs-backup-${app.todayIso()}.csv`,
        ['ID', 'الوقت', 'الجدول', 'رقم السجل', 'العملية', 'بواسطة', 'قبل', 'بعد'],
        all.map((a) => {
          const p = a.changed_by ? state.profilesById.get(a.changed_by) : null;
          return [
            a.id,
            a.changed_at,
            app.TABLE_LABELS[a.table_name] || a.table_name,
            a.record_id,
            app.ACTION_LABELS[a.action] || a.action,
            p ? p.full_name : (a.changed_by || 'النظام'),
            a.old_data ? JSON.stringify(a.old_data) : '',
            a.new_data ? JSON.stringify(a.new_data) : ''
          ];
        })
      );
      showToast(`تم تصدير ${all.length} سجل تعديل`, 'success');
    } catch (err) {
      showToast(formatDbError(err, 'فشل تصدير سجل التعديلات'), 'error');
    }
  }

  async function loadSettingsTab() {
    if (!isAdmin()) return;
    await Promise.all([loadAppSettings(false), loadUsers(), loadAdminNotifications()]);
  }

  function bindAdminEvents() {
    const favicon = el('site-favicon');
    if (favicon && !favicon.dataset.defaultHref) {
      favicon.dataset.defaultHref = favicon.getAttribute('href') || './favicon.ico';
    }

    document.querySelectorAll('.settings-subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchSettingsSubtab(btn.dataset.settingsTab));
    });

    const notifBtn = el('btn-admin-notif');
    const notifDropdown = el('admin-notif-dropdown');
    if (notifBtn && notifDropdown) {
      notifBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = notifDropdown.classList.contains('hidden');
        notifDropdown.classList.toggle('hidden', !willOpen);
        if (willOpen) loadAdminNotifications();
      });

      document.addEventListener('click', (e) => {
        if (!e.target.closest('.notif-wrap')) closeNotifDropdown();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeNotifDropdown();
      });
    }

    if (el('btn-notif-refresh')) el('btn-notif-refresh').addEventListener('click', () => loadAdminNotifications());
    if (el('notif-item-users')) {
      el('notif-item-users').addEventListener('click', () => {
        closeNotifDropdown();
        if (typeof app.switchTab === 'function') app.switchTab('settings');
        switchSettingsSubtab('users');
      });
    }
    if (el('notif-item-movements')) {
      el('notif-item-movements').addEventListener('click', () => {
        closeNotifDropdown();
        if (el('movement-status-filter')) el('movement-status-filter').value = 'قيد المراجعة';
        state.movementsPage = 1;
        if (typeof app.switchTab === 'function') app.switchTab('movements');
      });
    }

    const logoUrlInput = el('s-logo-url');
    const logoFileInput = el('s-logo-file');
    if (logoUrlInput) logoUrlInput.addEventListener('input', () => updateLogoPreview(logoUrlInput.value));
    if (logoFileInput) {
      logoFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (file.size > MAX_LOGO_DATA_URL_BYTES) {
          showToast('حجم الملف كبير؛ اختر صورة أصغر من 250KB.', 'warning');
          logoFileInput.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          if (logoUrlInput) logoUrlInput.value = result;
          updateLogoPreview(result);
        };
        reader.readAsDataURL(file);
      });
    }
    if (el('btn-clear-logo')) {
      el('btn-clear-logo').addEventListener('click', () => {
        if (logoUrlInput) logoUrlInput.value = '';
        if (logoFileInput) logoFileInput.value = '';
        updateLogoPreview('');
      });
    }

    if (el('settings-form')) el('settings-form').addEventListener('submit', saveAppSettings);

    // فئات الأندية
    if (el('btn-add-age-cat')) {
      el('btn-add-age-cat').addEventListener('click', () => {
        const rows = readAgeCategoriesFromDom('age-categories-tbody');
        rows.push({ name: '', from_year: '', to_year: '' });
        renderAgeCategoriesRows(rows, 'age-categories-tbody', 'remove-age-cat');
      });
    }
    if (el('age-categories-tbody')) {
      el('age-categories-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="remove-age-cat"]');
        if (!btn) return;
        const rows = readAgeCategoriesFromDom('age-categories-tbody');
        rows.splice(Number(btn.dataset.idx), 1);
        renderAgeCategoriesRows(rows, 'age-categories-tbody', 'remove-age-cat');
      });
    }
    if (el('btn-shift-season-years')) {
      el('btn-shift-season-years').addEventListener('click', () => shiftSeasonYears('age-categories-tbody', 'remove-age-cat'));
    }
    if (el('btn-recalc-categories')) el('btn-recalc-categories').addEventListener('click', recalculateAllCategories);

    // فئات الأكاديميات
    if (el('btn-add-academy-age-cat')) {
      el('btn-add-academy-age-cat').addEventListener('click', () => {
        const rows = readAgeCategoriesFromDom('academy-age-categories-tbody');
        rows.push({ name: '', from_year: '', to_year: '' });
        renderAgeCategoriesRows(rows, 'academy-age-categories-tbody', 'remove-academy-age-cat');
      });
    }
    if (el('academy-age-categories-tbody')) {
      el('academy-age-categories-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="remove-academy-age-cat"]');
        if (!btn) return;
        const rows = readAgeCategoriesFromDom('academy-age-categories-tbody');
        rows.splice(Number(btn.dataset.idx), 1);
        renderAgeCategoriesRows(rows, 'academy-age-categories-tbody', 'remove-academy-age-cat');
      });
    }
    if (el('btn-shift-academy-years')) {
      el('btn-shift-academy-years').addEventListener('click', () => shiftSeasonYears('academy-age-categories-tbody', 'remove-academy-age-cat'));
    }
    if (el('btn-recalc-academy-categories')) {
      el('btn-recalc-academy-categories').addEventListener('click', recalculateAcademyCategories);
    }

    // المستخدمون
    if (el('btn-users-refresh')) {
      el('btn-users-refresh').addEventListener('click', async () => {
        await loadUsers();
        await loadAdminNotifications();
      });
    }
    if (el('users-tbody')) {
      el('users-tbody').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="edit-user"]');
        if (btn) openUserRoleModal(btn.dataset.id);
      });
    }
    if (el('user-role-form')) el('user-role-form').addEventListener('submit', saveUserRole);

    // النسخ الاحتياطي CSV
    if (el('btn-backup-players')) el('btn-backup-players').addEventListener('click', app.exportAllPlayersCsv);
    if (el('btn-backup-movements')) el('btn-backup-movements').addEventListener('click', app.exportAllMovementsCsv);
    if (el('btn-backup-clubs')) el('btn-backup-clubs').addEventListener('click', exportClubsCsv);
    if (el('btn-backup-academies')) el('btn-backup-academies').addEventListener('click', exportAcademiesCsv);
    if (el('btn-backup-academy-players')) el('btn-backup-academy-players').addEventListener('click', app.exportAllAcademyPlayersCsv);
    if (el('btn-backup-academy-movements')) el('btn-backup-academy-movements').addEventListener('click', app.exportAllAcademyMovementsCsv);
    if (el('btn-backup-audit')) el('btn-backup-audit').addEventListener('click', exportAuditCsv);
  }

  bindAdminEvents();

  window.ADMIN_PANEL = {
    loadAppSettings,
    loadSettingsTab,
    loadUsers,
    loadAdminNotifications,
    applyBrandingLogo,
    switchSettingsSubtab
  };
})();