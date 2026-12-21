// Wording shown on the cards (Apple and Google use the same text).

export function money(amount) {
  return `CI$${Number(amount).toFixed(2).replace(/\.00$/, '')}`;
}

// What the card's QR code holds: a link, so a driver's phone camera opens the
// stamp page with this card ready. The card number is printed under the QR.
export function scanLink(card, cfg) {
  return cfg.baseUrl ? `${cfg.baseUrl}/staff?c=${card.code}` : card.code;
}

export function stampsLabel(card, cfg) {
  return `${card.stamps} / ${cfg.goal}`;
}

export function progressLine(card, cfg) {
  if (card.status !== 'active') return 'This card is no longer active.';
  const left = cfg.goal - card.stamps;
  return `${left} more ${left === 1 ? 'stamp' : 'stamps'} to your next reward`;
}

// "CI$6 off your next ride" -> "CI$6 off": fits the one-row field strip on the card.
export function rewardShort(cfg) {
  return cfg.rewardText.replace(/\s+(on|for)?\s*your next ride\.?$/i, '').trim() || cfg.rewardText;
}

// Front of the Apple card: '' when nothing is ready (the field is hidden),
// 'CI$6 off' for one reward, '2 × CI$6 off' for more.
export function readyValue(card, cfg) {
  const n = card.rewards_available || 0;
  if (n <= 0) return '';
  return n === 1 ? rewardShort(cfg) : `${n} × ${rewardShort(cfg)}`;
}

export function rewardDetail(card, cfg) {
  const n = card.rewards_available || 0;
  if (n === 0) return `${cfg.rewardText} when you collect ${cfg.goal} stamps.`;
  const what = n === 1 ? 'reward is' : `${n} rewards are`;
  return `Your ${what} ready to use: ${cfg.rewardText}. Show this card when you book.`;
}

export function earnLine(cfg) {
  return cfg.stampRule === 'per_ride'
    ? `1 stamp per ride of ${money(cfg.minAmount)}+`
    : `1 stamp per ${money(cfg.minAmount)} spent`;
}

// Latest-news line, worked out from the card and what changed last.
// Apple shows it on the lock screen whenever it changes (changeMessage "%@").
export function latestUpdate(card, cfg) {
  if (card.status !== 'active') return 'This card is no longer active.';
  const ready = card.rewards_available > 0;
  switch (card.last_event) {
    case 'stamp':
      if (ready && card.stamps === 0) return `Card complete! Your reward is ready: ${cfg.rewardText}.`;
      if (ready) return `Stamp added: ${stampsLabel(card, cfg)}. Your reward is ready: ${cfg.rewardText}.`;
      return `Stamp added: ${stampsLabel(card, cfg)}. ${progressLine(card, cfg)}.`;
    case 'redeem':
      return `Reward used. Thanks for riding with Quick Runs! You have ${stampsLabel(card, cfg)} stamps.`;
    case 'adjust':
    case 'status':
      return `Your card was updated: ${stampsLabel(card, cfg)} stamps.`;
    default:
      return `Welcome to ${cfg.programName}! Show this card on your next ride.`;
  }
}

export function howItWorks(cfg) {
  const earn = cfg.stampRule === 'per_ride'
    ? `Earn 1 stamp for every Quick Runs ride of ${money(cfg.minAmount)} or more.`
    : `Earn 1 stamp for every ${money(cfg.minAmount)} you spend on Quick Runs rides (a ${money(cfg.minAmount * 3)} ride = 3 stamps).`;
  return `${earn} Show this card to your driver to collect your stamps. Collect ${cfg.goal} stamps and get ${cfg.rewardText}. Your card then resets and you start again. Extra stamps from the ride that fills your card carry over.`;
}

export function termsText(cfg) {
  return [
    'One card per person. Stamps are for Quick Runs rides only. Errands, deliveries and other services do not earn stamps.',
    `Rides under ${money(cfg.minAmount)} do not earn stamps. Stamps are added by Quick Runs Cayman staff only.`,
    'Rewards are used on a ride and have no cash value. Stamps and rewards cannot be transferred.',
    'Quick Runs Cayman may change or end this program at any time.',
  ].join(' ');
}
