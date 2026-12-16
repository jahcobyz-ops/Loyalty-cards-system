(async () => {
  const form = document.getElementById('join');
  const error = document.getElementById('error');
  const submit = document.getElementById('submit');

  const { data } = await QR.api('/api/join');
  if (data.ok) {
    const p = data.program;
    const min = QR.money(p.minAmount);
    document.getElementById('title').textContent = p.programName;
    document.getElementById('lead').textContent =
      `${p.goal} rides. 1 reward. Your free stamp card lives in Apple Wallet or Google Wallet, so you never lose it.`;
    document.getElementById('step-earn').textContent = p.stampRule === 'per_amount'
      ? `Show it to your driver. You get 1 stamp for every ${min} you spend on a ride.`
      : `Show it to your driver on every ride of ${min} or more. That's 1 stamp.`;
    document.getElementById('step-reward').textContent = `Fill all ${p.goal} circles and unlock your reward: ${p.rewardText}.`;
    document.getElementById('term-earn').textContent =
      `Only rides of ${min} or more earn stamps. Stamps are added by Quick Runs Cayman staff only.`;
    document.getElementById('wa').href = p.whatsapp;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    QR.show(error, '');
    if (!document.getElementById('consent').checked) {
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
