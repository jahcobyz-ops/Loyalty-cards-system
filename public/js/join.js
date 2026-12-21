(async () => {
  const form = document.getElementById('join');
  const error = document.getElementById('error');
  const submit = document.getElementById('submit');
  const $ = (id) => document.getElementById(id);

  const { data } = await QR.api('/api/join');
  if (data.ok) {
    const p = data.program;
    const min = QR.money(p.minAmount);
    const short = QR.shortReward(p.rewardText) || p.rewardText;
    $('title').textContent = p.programName;
    $('headline').replaceChildren(`${p.goal} stamps = `, QR.el('span', { text: short }), `${p.rewardText.slice(short.length)}.`);
    $('step-earn').textContent = p.stampRule === 'per_ride'
      ? `Every ride of ${min} or more gets 1 stamp.`
      : `You get 1 stamp for every ${min} you spend (a ${QR.money(p.minAmount * 3)} ride = 3 stamps).`;
    $('step-reward').textContent =
      `Fill all ${p.goal} and get ${p.rewardText}. Extra stamps carry over to your next card.`;
    $('term-earn').textContent =
      `Stamps are for Quick Runs rides only. Errands, deliveries and other services don't earn stamps. Rides under ${min} don't earn a stamp.`;
    const example = Math.min(3, p.goal - 1);
    $('hero-count').textContent = `${example} / ${p.goal}`;
    $('hero-progress').textContent = `${p.goal - example} more stamps to your next reward`;
    QR.dots($('hero-dots'), example, p.goal, p.rewardText);
    document.querySelectorAll('.wa').forEach((a) => { a.href = p.whatsapp; });
    $('wa').href = p.whatsapp;
  }

  // "program terms" link: open the folded terms before jumping to them.
  document.querySelectorAll('a[href="#terms"]').forEach((a) => a.addEventListener('click', () => { $('terms').open = true; }));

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
