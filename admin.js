(function () {
  'use strict';

  const app = window.PLAYERS_APP;
  if (!app || !app.db) return;

  const { db, state, el, escapeHtml, formatDbError, formatDateTime, showToast, openModal, closeModal, isAdmin } = app;
  const usersById = new Map();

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

  function applySettingsToUi(applyDefaultPageSize = false) {
    const s = state.settings;
    if (!s) return;

    if (s.system_name) {
      document.title = s.system_name;
      el('auth-system-title').textContent = s.system_name;
      el('app-system-title').textContent = s.system_name;
    }

    const orgEl = el('roster-org-title');
    if (orgEl) orgEl.textContent = s.roster_org_title || '';

    const sigRight = el('sig-right-label');
    if (sigRight) sigRight.textContent = s.signature_right || 'توقيع أمين السر';

    const sigLeft = el('sig-left-label');
    if (sigLeft) sigLeft.textContent = s.signature_left || 'الاعتماد والختم';

    const catList = el('categories-datalist');
    if (catList && Array.isArray(s.categories)) {
      catList.innerHTML = s.categories.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    }

    if (applyDefaultPageSize && [25, 50, 100].includes(Number(s.default_page_size))) {
      const size = Number(s.default_page_size);
      state.playersPageSize = size;
      el('player-page-size').value = String(size);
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
  }

  async function loadAppSettings(applyDefaultPageSize = false) {
    const { data, error } = await db
      .from('app_settings')
      .select('id, system_name, roster_org_title, signature_right, signature_left, default_page_size, divisions, categories, updated_at')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      // يبقي النظام يعمل بالقيم الافتراضية إذا لم يُنفّذ كود SQL الإضافي بعد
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

    const payload = {
      id: 1,
      system_name: el('s-system-name').value.trim() || 'نظام شؤون اللاعبين',
      roster_org_title: el('s-roster-org').value.trim() || 'لجنة شؤون اللاعبين',
      signature_right: el('s-sig-right').value.trim() || 'توقيع أمين السر',
      signature_left: el('s-sig-left').value.trim() || 'الاعتماد والختم',
      default_page_size: Number(el('s-default-page-size').value) || 25,
      divisions: parseList(el('s-divisions').value),
      categories: parseList(el('s-categories').value),
      updated_by: state.session ? state.session.user.id : null
    };

    const btn = el('btn-save-settings');
    btn.disabled = true;
    try {
      const { error } = await db.from('app_settings').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      showToast('تم حفظ إعدادات النظام وتطبيقها بنجاح', 'success');
      await loadAppSettings(true);
      await app.loadClubs();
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
            <td><strong>${escapeHtml(u.full_name || '—')}</strong>${isSelf ? ' <span class="badge badge-neutral">أنت</span>' : ''}</td>
            <td dir="ltr">${escapeHtml(u.email || u.id.slice(0, 8))}</td>
            <td>${escapeHtml(roleText)}</td>
            <td>${statusHtml}</td>
            <td>${escapeHtml(formatDateTime(u.created_at))}</td>
            <td>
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

    if (!fullName) {
      showToast('أدخل الاسم الكامل للمستخدم', 'warning');
      return;
    }

    const btn = el('u-save-btn');
    btn.disabled = true;
    try {
      const res = hasProfile
        ? await db.from('profiles').update({ full_name: fullName, role, is_active: isActive }).eq('id', id)
        : await db.from('profiles').insert({ id, full_name: fullName, role, is_active: isActive });

      if (res.error) throw res.error;

      if (isSelf) {
        state.profile.full_name = fullName;
        el('user-name').textContent = fullName;
      }

      closeModal('user-role-modal');
      showToast(hasProfile ? 'تم تحديث بيانات وصلاحية المستخدم' : 'تم تفعيل المستخدم ومنحه الصلاحية', 'success');
      await app.loadProfilesMap();
      await loadUsers();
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

  async function exportAuditCsv() {
    showToast('جاري تجهيز سجل التعديلات...', 'info');
    try {
      const all = [];
      let offset = 0;
      const batch = app.EXPORT_BATCH_SIZE || 500;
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
    await Promise.all([loadAppSettings(false), loadUsers()]);
  }

  function bindAdminEvents() {
    const form = el('settings-form');
    if (form) form.addEventListener('submit', saveAppSettings);

    const refreshUsersBtn = el('btn-users-refresh');
    if (refreshUsersBtn) refreshUsersBtn.addEventListener('click', loadUsers);

    const usersTbody = el('users-tbody');
    if (usersTbody) {
      usersTbody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="edit-user"]');
        if (btn) openUserRoleModal(btn.dataset.id);
      });
    }

    const userForm = el('user-role-form');
    if (userForm) userForm.addEventListener('submit', saveUserRole);

    const bPlayers = el('btn-backup-players');
    if (bPlayers) bPlayers.addEventListener('click', app.exportAllPlayersCsv);

    const bMovements = el('btn-backup-movements');
    if (bMovements) bMovements.addEventListener('click', app.exportAllMovementsCsv);

    const bClubs = el('btn-backup-clubs');
    if (bClubs) bClubs.addEventListener('click', exportClubsCsv);

    const bAudit = el('btn-backup-audit');
    if (bAudit) bAudit.addEventListener('click', exportAuditCsv);
  }

  bindAdminEvents();

  window.ADMIN_PANEL = {
    loadAppSettings,
    loadSettingsTab,
    loadUsers
  };
})();