(async () => {
  const form = document.getElementById('join');
  const error = document.getElementById('error');
  const submit = document.getElementById('submit');
  const $ = (id) => document.getElementById(id);

  const { data } = await QR.api('/api/join');
  if (data.ok) {
    const p = data.program;
    const min = QR.money(p.minAmount);
    $('title').textContent = p.programName;
    $('lead').textContent =
      `${p.goal} stamps = ${p.rewardText}. Your free stamp card lives in Apple Wallet or Google Wallet, so you never lose it.`;
    $('step-earn').textContent = p.stampRule === 'per_ride'
      ? `Show it to your driver on every ride of ${min} or more. That's 1 stamp.`
      : `Show it to your driver on every ride. You get 1 stamp for every ${min} you spend (a ${QR.money(p.minAmount * 3)} ride = 3 stamps).`;
    $('step-reward').textContent =
      `Fill all ${p.goal} circles and get ${p.rewardText}. Your card then starts again, and any extra stamps carry over.`;
    $('term-earn').textContent =
      `Stamps are for Quick Runs rides only. Errands, deliveries and other services don't earn stamps. Rides under ${min} don't earn a stamp.`;
    $('wa').href = p.whatsapp;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    QR.show(error, '');
    if (!$('consent').checked) {
      QR.show(error, 'Please tick the box to accept the program terms.');
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Creating your card…';
    const { data: r } = await QR.api('/api/join', {
      method: 'POST',
      body: {
        name: form.name.value,
        phone: form.phone.value,
        email: form.email.value,
        website: form.website.value,
        consent: true,
      },
    });
    if (r.ok && r.cardUrl) {
      window.location.href = r.cardUrl;
      return;
    }
    QR.show(error, r.error || 'Something went wrong. Please try again.');
    submit.disabled = false;
    submit.textContent = 'Get my card';
  });
})();
