(() => {
  const $ = (id) => document.getElementById(id);
  let program = null;
  let current = null;
  let stream = null;
  let scanning = false;

  // The card QR is a link like https://.../staff?c=CODE (older cards hold just the code).
  function cardCode(raw) {
    const text = String(raw || '').trim();
    if (!/^https?:\/\//i.test(text)) return text;
    try { return new URL(text).searchParams.get('c') || ''; } catch { return ''; }
  }

  // Opened from a phone camera: remember the card, then tidy the address bar.
  const params = new URLSearchParams(window.location.search);
  let pending = cardCode(params.get('c'));
  if (params.has('c')) window.history.replaceState(null, '', window.location.pathname);

  function view(name) {
    for (const id of ['login', 'scan', 'found']) $(id).hidden = id !== name;
  }

  async function boot() {
    const { status, data } = await QR.api('/api/staff?a=me');
    if (status === 200 && data.ok) {
      program = data.program;
      $('staff-name').textContent = data.staff.name;
      $('who').hidden = false;
      $('rule').textContent = program.stampRule === 'per_amount'
        ? `Enter what the client paid. 1 stamp for every ${QR.money(program.minAmount)} (rides only).`
        : `Enter what the client paid. Rides of ${QR.money(program.minAmount)} or more get 1 stamp.`;
      view('scan');
      if (pending) {
        const code = pending;
        pending = '';
        lookup(code);
      }
    } else {
      $('who').hidden = true;
      $('login-card').hidden = !pending;
      $('login-card').textContent = pending ? `Log in to stamp card ${pending.toUpperCase()}.` : '';
      view('login');
      $('pin').focus();
    }
  }

  // ---------- login
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    QR.show($('login-error'), '');
    const { data } = await QR.api('/api/staff?a=login', { method: 'POST', body: { pin: $('pin').value } });
    $('pin').value = '';
    if (!data.ok) return QR.show($('login-error'), data.error);
    boot();
  });

  $('logout').addEventListener('click', async () => {
    stopCamera();
    await QR.api('/api/staff?a=logout', { method: 'POST' });
    boot();
  });

  // ---------- camera scanning (jsQR)
  async function startCamera() {
    QR.show($('scan-error'), '');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch {
      QR.show($('scan-error'), 'Camera not available. Allow camera access, or type the card number below.');
      return;
    }
    const video = $('video');
    video.srcObject = stream;
    await video.play();
    $('scanner').hidden = false;
    $('start-scan').hidden = true;
    $('stop-scan').hidden = false;
    scanning = true;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!scanning) return;
      if (video.readyState === video.HAVE_ENOUGH_DATA) {
        const w = 480;
        const h = Math.round((video.videoHeight / video.videoWidth) * w) || w;
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (found && found.data) {
          if (navigator.vibrate) navigator.vibrate(80);
          stopCamera();
          lookup(cardCode(found.data));
          return;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function stopCamera() {
    scanning = false;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    $('scanner').hidden = true;
    $('start-scan').hidden = false;
    $('stop-scan').hidden = true;
  }

  $('start-scan').addEventListener('click', startCamera);
  $('stop-scan').addEventListener('click', stopCamera);
  $('manual').addEventListener('submit', (e) => {
    e.preventDefault();
    lookup(cardCode($('code').value));
  });

  // ---------- card
  function showCard(card) {
    current = card;
    $('f-count').textContent = `${card.stamps} / ${card.goal}`;
    $('f-name').textContent = card.name;
    $('f-progress').textContent = card.progress;
    QR.dots($('f-dots'), card.stamps, card.goal, card.rewardText);
    $('f-void').hidden = card.status === 'active';
    $('f-ready').hidden = !card.rewardReady;
    $('f-ready-text').textContent = `${card.rewardsAvailable > 1 ? `${card.rewardsAvailable} rewards` : 'Reward'} ready to use (${card.rewardText}). Take it off this ride's fare, then tap the button.`;
    $('stamp-form').hidden = card.status !== 'active';
  }

  async function lookup(raw) {
    const code = String(raw || '').trim();
    if (!code) return;
    QR.show($('scan-error'), '');
    const { status, data } = await QR.api(`/api/staff?a=card&code=${encodeURIComponent(code)}`);
    if (status === 401) return boot();
    if (!data.ok) return QR.show($('scan-error'), data.error);
    $('code').value = '';
    $('amount').value = '';
    $('note').value = '';
    $('earns').hidden = true;
    $('result').hidden = true;
    showCard(data.card);
    view('found');
    if (!$('stamp-form').hidden) $('amount').focus();
  }

  function report(data, okText) {
    const warn = (data.warnings || []).join(' ');
    QR.show($('result'), warn ? `${okText} ${warn}` : okText, warn ? 'warn' : 'ok');
  }

  async function stamp(force) {
    const amount = Number($('amount').value);
    const btn = $('stamp-btn');
    btn.disabled = true;
    const { status, data } = await QR.api('/api/staff?a=stamp', {
      method: 'POST',
      body: { code: current.code, amount, note: $('note').value, force },
    });
    btn.disabled = false;
    if (status === 401) return boot();
    if (data.code === 'recent_stamp') {
      if (window.confirm(`${data.error}\n\nIs this a separate ride? Tap OK to add another stamp.`)) return stamp(true);
      return;
    }
    if (!data.ok) return QR.show($('result'), data.error, 'error');
    showCard(data.card);
    $('amount').value = '';
    $('note').value = '';
    $('earns').hidden = true;
    const added = `${data.added} ${data.added === 1 ? 'stamp' : 'stamps'} added`;
    report(data, data.rewardsEarned > 0
      ? `${added}. Card complete! ${data.card.name} earned ${data.rewardsEarned > 1 ? `${data.rewardsEarned} rewards` : 'the reward'} for their next ride. New card: ${data.card.stamps} / ${data.card.goal}.`
      : `${added}. ${data.card.stamps} / ${data.card.goal}.`);
  }

  // Live preview: how many stamps this amount earns.
  $('amount').addEventListener('input', () => {
    const amount = Number($('amount').value);
    const min = program.minAmount;
    const out = $('earns');
    if (!amount) { out.hidden = true; return; }
    const n = amount < min ? 0 : program.stampRule === 'per_ride' ? 1 : Math.floor(amount / min);
    out.hidden = false;
    out.textContent = n === 0
      ? `Under ${QR.money(min)}: no stamp.`
      : `This ride earns ${n} ${n === 1 ? 'stamp' : 'stamps'}.`;
  });

  $('stamp-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number($('amount').value);
    if (!amount || amount <= 0) return QR.show($('result'), 'Enter the ride amount.', 'error');
    stamp(false);
  });

  $('redeem').addEventListener('click', async () => {
    if (!window.confirm(`Use ${current.name}'s reward (${current.rewardText}) on this ride?`)) return;
    const { status, data } = await QR.api('/api/staff?a=redeem', { method: 'POST', body: { code: current.code } });
    if (status === 401) return boot();
    if (!data.ok) return QR.show($('result'), data.error, 'error');
    showCard(data.card);
    report(data, 'Reward used. Now stamp what they paid for this ride.');
  });

  $('next').addEventListener('click', () => {
    current = null;
    view('scan');
  });

  boot();
})();
