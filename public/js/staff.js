(() => {
  const $ = (id) => document.getElementById(id);
  let program = null;
  let current = null;
  let stream = null;
  let scanning = false;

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
        ? `1 stamp for every ${QR.money(program.minAmount)}. Under ${QR.money(program.minAmount)} gets no stamp.`
        : `Rides of ${QR.money(program.minAmount)} or more get 1 stamp.`;
      $('f-reward').textContent = program.rewardText;
      view('scan');
    } else {
      $('who').hidden = true;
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
          lookup(found.data);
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
    lookup($('code').value);
  });

  // ---------- card
  function showCard(card) {
    current = card;
    $('f-count').textContent = `${card.stamps} / ${card.goal}`;
    $('f-name').textContent = card.name;
    $('f-progress').textContent = card.progress;
    QR.dots($('f-dots'), card.stamps, card.goal);
    $('f-void').hidden = card.status === 'active';
    $('f-ready').hidden = !card.rewardReady;
    $('stamp-form').hidden = card.status !== 'active' || card.rewardReady;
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
    report(data, data.card.rewardReady
      ? `Stamp added. ${data.card.name} unlocked the reward!`
      : `Stamp added. ${data.card.stamps} / ${data.card.goal}.`);
  }

  $('stamp-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = Number($('amount').value);
    if (!amount || amount <= 0) return QR.show($('result'), 'Enter the ride amount.', 'error');
    stamp(false);
  });

  $('redeem').addEventListener('click', async () => {
    if (!window.confirm(`Use ${current.name}'s reward now? Their card goes back to 0.`)) return;
    const { status, data } = await QR.api('/api/staff?a=redeem', { method: 'POST', body: { code: current.code } });
    if (status === 401) return boot();
    if (!data.ok) return QR.show($('result'), data.error, 'error');
    showCard(data.card);
    report(data, 'Reward used. New card started.');
  });

  $('next').addEventListener('click', () => {
    current = null;
    view('scan');
  });

  boot();
})();
