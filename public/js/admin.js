(() => {
  const $ = (id) => document.getElementById(id);
  const { el } = QR;
  let me = null;
  let goal = 10;
  let selected = null;

  const KIND = { stamp: 'Stamp', redeem: 'Reward used', adjust: 'Admin fix', void: 'Status change' };

  function view(name) {
    $('login').hidden = name !== 'login';
    $('dash').hidden = name !== 'dash';
    $('not-admin').hidden = name !== 'not-admin';
  }

  async function boot() {
    const { status, data } = await QR.api('/api/staff?a=me');
    if (status !== 200 || !data.ok) {
      $('who').hidden = true;
      view('login');
      return;
    }
    me = data.staff;
    goal = data.program.goal;
    $('staff-name').textContent = me.name;
    $('who').hidden = false;
    if (me.role !== 'admin') return view('not-admin');
    view('dash');
    $('a-stamps').max = goal - 1;
    loadStats();
    loadCards();
    loadStaff();
    loadSetup();
  }

  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data } = await QR.api('/api/staff?a=login', { method: 'POST', body: { pin: $('pin').value } });
    $('pin').value = '';
    if (!data.ok) return QR.show($('login-error'), data.error);
    QR.show($('login-error'), '');
    boot();
  });

  $('logout').addEventListener('click', async () => {
    await QR.api('/api/staff?a=logout', { method: 'POST' });
    boot();
  });

  async function loadStats() {
    const { data } = await QR.api('/api/admin?a=stats');
    if (!data.ok) return;
    $('s-cards').textContent = data.stats.cards;
    $('s-stamps').textContent = data.stats.stamps_30d;
    $('s-rewards').textContent = data.stats.rewards_30d;
    $('s-ready').textContent = data.stats.rewards_ready;
    $('s-earned').textContent = data.stats.rewards_earned_30d;
  }

  async function loadCards() {
    const q = $('q').value.trim();
    const { data } = await QR.api(`/api/admin?a=cards&q=${encodeURIComponent(q)}`);
    if (!data.ok) return;
    const body = $('cards');
    body.replaceChildren();
    for (const c of data.cards) {
      const stamps = el('span', {}, el('span', { class: 'pill', text: `${c.stamps}/${data.goal}` }),
        c.rewards_available > 0 ? el('span', { class: 'pill gold', text: ` ${c.rewards_available} reward${c.rewards_available > 1 ? 's' : ''}` }) : null);
      const row = el('tr', { class: 'click', onclick: () => openCard(c.code) },
        el('td', {}, el('b', { text: c.name }), c.status !== 'active' ? el('span', { class: 'pill red', text: ' cancelled' }) : null),
        el('td', { class: 'hide-sm', text: c.phone_display }),
        el('td', {}, stamps),
        el('td', { class: 'hide-sm muted', text: QR.date(c.last_activity) }));
      body.append(row);
    }
    $('cards-empty').hidden = data.cards.length > 0;
  }

  $('search').addEventListener('submit', (e) => {
    e.preventDefault();
    loadCards();
  });

  async function openCard(code) {
    const { data } = await QR.api(`/api/admin?a=card&code=${encodeURIComponent(code)}`);
    if (!data.ok) return;
    const c = data.card;
    selected = c;
    $('detail-empty').hidden = true;
    $('detail').hidden = false;
    $('d-msg').hidden = true;
    $('d-name').textContent = c.name;
    $('d-phone').textContent = c.phone;
    $('d-email').textContent = c.email || 'no email';
    $('d-code').textContent = c.code;
    $('d-joined').textContent = QR.date(c.created_at);
    $('d-stamps').textContent = `${c.stamps}/${c.goal} stamps`;
    $('d-ready').hidden = !c.rewardReady;
    $('d-ready').textContent = `${c.rewardsAvailable} reward${c.rewardsAvailable === 1 ? '' : 's'} ready`;
    $('d-void').hidden = c.status === 'active';
    $('d-redeemed').textContent = `${c.rewardsRedeemed} reward${c.rewardsRedeemed === 1 ? '' : 's'} used`;
    $('d-wa').href = c.whatsappLink;
    $('d-toggle').textContent = c.status === 'active' ? 'Cancel card' : 'Reactivate card';
    $('a-stamps').value = c.stamps;
    $('a-rewards').value = c.rewardsAvailable;
    $('a-note').value = '';

    const body = $('history');
    body.replaceChildren();
    for (const h of data.history) {
      const sign = (n) => (n > 0 ? `+${n}` : `${n}`);
      const parts = [KIND[h.kind] || h.kind];
      if (h.stamps_delta) parts.push(`${sign(h.stamps_delta)} stamps`);
      parts.push(`→ ${h.stamps_after}/${goal}`);
      if (h.kind === 'stamp' && h.rewards_delta > 0) parts.push(`· card complete, ${h.rewards_delta} reward${h.rewards_delta > 1 ? 's' : ''} earned`);
      if (h.kind === 'adjust' && h.rewards_delta) parts.push(`· rewards ${sign(h.rewards_delta)}`);
      if (h.note) parts.push(`· ${h.note}`);
      const what = parts.join(' ');
      body.append(el('tr', {},
        el('td', { class: 'muted', text: QR.date(h.created_at) }),
        el('td', { text: what }),
        el('td', { text: h.amount_ci != null ? QR.money(h.amount_ci) : '' }),
        el('td', { class: 'hide-sm', text: h.staff || '' })));
    }
    if (!data.history.length) body.append(el('tr', {}, el('td', { class: 'muted', text: 'No activity yet.' })));
  }

  function result(data, okText) {
    if (!data.ok) return QR.show($('d-msg'), data.error, 'error');
    const warn = (data.warnings || []).join(' ');
    QR.show($('d-msg'), warn ? `${okText} ${warn}` : okText, warn ? 'warn' : 'ok');
    return true;
  }

  $('d-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(selected.link);
      QR.show($('d-msg'), 'Card link copied. Only send it to the card owner.', 'ok');
    } catch {
      window.prompt('Copy this link:', selected.link);
    }
  });

  $('d-toggle').addEventListener('click', async () => {
    const cancel = selected.status === 'active';
    const note = window.prompt(cancel ? 'Reason for cancelling this card:' : 'Reason for reactivating:');
    if (note === null) return;
    const { data } = await QR.api('/api/admin?a=status', {
      method: 'POST', body: { code: selected.code, status: cancel ? 'void' : 'active', note },
    });
    const code = selected.code;
    if (result(data, cancel ? 'Card cancelled.' : 'Card reactivated.')) {
      await openCard(code);
      result(data, cancel ? 'Card cancelled.' : 'Card reactivated.');
      loadCards();
      loadStats();
    }
  });

  $('adjust').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data } = await QR.api('/api/admin?a=adjust', {
      method: 'POST',
      body: { code: selected.code, stamps: $('a-stamps').value, rewards: $('a-rewards').value, note: $('a-note').value },
    });
    if (result(data, 'Stamps updated.')) {
      await openCard(selected.code);
      result(data, 'Stamps updated.');
      loadCards();
      loadStats();
    }
  });

  async function loadStaff() {
    const { data } = await QR.api('/api/admin?a=staff');
    if (!data.ok) return;
    const body = $('staff');
    body.replaceChildren();
    for (const s of data.staff) {
      const btn = s.id === me.id ? null : el('button', {
        class: 'secondary',
        type: 'button',
        text: s.active ? 'Deactivate' : 'Reactivate',
        onclick: async () => {
          const r = await QR.api('/api/admin?a=staff-active', { method: 'POST', body: { id: s.id, active: !s.active } });
          if (!r.data.ok) return QR.show($('staff-msg'), r.data.error, 'error');
          loadStaff();
        },
      });
      body.append(el('tr', {},
        el('td', { text: s.name }),
        el('td', { text: s.role === 'admin' ? 'Admin' : 'Driver' }),
        el('td', { text: s.active ? 'Active' : 'Deactivated' }),
        el('td', {}, btn)));
    }
  }

  $('add-staff').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { data } = await QR.api('/api/admin?a=staff-create', {
      method: 'POST', body: { name: $('n-name').value, pin: $('n-pin').value, role: $('n-role').value },
    });
    if (!data.ok) return QR.show($('staff-msg'), data.error, 'error');
    QR.show($('staff-msg'), `${data.staff.name} added. Give them their PIN in person.`, 'ok');
    $('n-name').value = '';
    $('n-pin').value = '';
    loadStaff();
  });

  const MARK = { ok: '✓', bad: '✗', warn: '!' };

  function setupGroup(title, items, enabled) {
    const head = el('h3', { text: enabled === undefined ? title : `${title}: ${enabled ? 'ON' : 'OFF'}` });
    const list = el('ul', { class: 'checklist' });
    for (const it of items) {
      list.append(el('li', { class: it.status },
        el('span', { class: 'mark', text: MARK[it.status] || '' }),
        el('span', {}, el('b', { text: it.item }), ' ', el('span', { class: 'muted', text: it.detail }))));
    }
    return [head, list];
  }

  async function loadSetup() {
    const { data } = await QR.api('/api/admin?a=setup');
    if (!data.ok) return QR.show($('setup-msg'), data.error, 'error');
    const s = data.setup;
    $('setup-list').replaceChildren(
      ...setupGroup('Basics', s.general),
      ...setupGroup('Google Wallet', s.google.items, s.google.enabled),
      ...setupGroup('Apple Wallet', s.apple.items, s.apple.enabled));
  }

  $('setup-refresh').addEventListener('click', () => {
    $('setup-msg').hidden = true;
    loadSetup();
  });

  $('setup-google').addEventListener('click', async () => {
    QR.show($('setup-msg'), 'Testing…', 'warn');
    const { data } = await QR.api('/api/admin?a=setup-test', { method: 'POST' });
    if (!data.ok) return QR.show($('setup-msg'), data.error, 'error');
    QR.show($('setup-msg'), data.google.detail, data.google.ok ? 'ok' : 'error');
  });

  boot();
})();
