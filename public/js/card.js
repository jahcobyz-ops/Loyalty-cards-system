(async () => {
  const params = new URLSearchParams(window.location.search);
  const c = params.get('c');
  const t = params.get('t');
  const $ = (id) => document.getElementById(id);

  const { data } = c && t
    ? await QR.api(`/api/card?c=${encodeURIComponent(c)}&t=${encodeURIComponent(t)}`)
    : { data: { ok: false } };
  $('loading').hidden = true;
  if (!data.ok) {
    $('notfound').hidden = false;
    return;
  }

  const card = data.card;
  document.querySelectorAll('.wa').forEach((a) => { a.href = data.whatsapp; });
  $('content').hidden = false;
  $('hello').textContent = `${card.name.split(' ')[0]}, your card is ready`;
  $('count').textContent = `${card.stamps} / ${card.goal}`;
  $('name').textContent = card.name;
  $('progress').textContent = card.progress;
  $('reward').textContent = `every ${card.goal} stamps = ${card.rewardText}`;
  $('earn').textContent = `${card.earn}. Extra stamps carry over to your next card.`;
  if (card.rewardsAvailable > 0 && card.status === 'active') {
    $('ready').hidden = false;
    $('ready').textContent = card.rewardsAvailable === 1
      ? `Reward ready: ${card.rewardText}. Show this card when you book.`
      : `${card.rewardsAvailable} rewards ready: ${card.rewardText} each. Show this card when you book.`;
  }
  $('code').textContent = card.code;
  QR.dots($('dots'), card.stamps, card.goal);

  if (card.status !== 'active') {
    $('inactive').hidden = false;
    $('buttons').hidden = true;
    return;
  }

  const apple = $('apple');
  const google = $('google');
  if (data.appleUrl) { apple.href = data.appleUrl; apple.hidden = false; }
  if (data.googleUrl) { google.href = data.googleUrl; google.hidden = false; }
  if (!data.appleUrl && !data.googleUrl) $('nowallet').hidden = false;

  // Put the button for this phone first.
  if (/Android/i.test(navigator.userAgent) && data.googleUrl) $('buttons').prepend(google);
})();
