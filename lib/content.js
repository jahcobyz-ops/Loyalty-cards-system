// Wording shown on the cards (Apple and Google use the same text).

export function stampsLabel(card, cfg) {
  return `${Math.min(card.stamps, cfg.goal)} / ${cfg.goal}`;
}

export function progressLine(card, cfg) {
  if (card.status !== 'active') return 'This card is no longer active.';
  const left = cfg.goal - card.stamps;
  if (left <= 0) return 'Reward ready! Show this card on your next booking.';
  return `${left} more ${left === 1 ? 'stamp' : 'stamps'} to your reward`;
}

// Text for the lock-screen message after a change.
export function updateMessage(card, cfg, event) {
  if (event === 'redeem') return 'Reward used. Thank you! Your new card has started.';
  if (card.stamps >= cfg.goal) return 'Reward unlocked! Show this card on your next booking.';
  if (event === 'stamp') return `Stamp added: ${stampsLabel(card, cfg)}. ${progressLine(card, cfg)}.`;
  return `Your card was updated: ${stampsLabel(card, cfg)}.`;
}

export function howItWorks(cfg) {
  const money = `CI$${Number(cfg.minAmount).toFixed(2).replace(/\.00$/, '')}`;
  const earn = cfg.stampRule === 'per_amount'
    ? `Earn 1 stamp for every ${money} you spend on a Quick Runs ride.`
    : `Earn 1 stamp for every Quick Runs ride of ${money} or more.`;
  return `${earn} Show this card to your driver to collect your stamp. Collect ${cfg.goal} stamps to unlock your reward: ${cfg.rewardText}.`;
}

export function termsText(cfg) {
  return [
    'One card per person. Stamps and rewards have no cash value and cannot be transferred or exchanged.',
    `Only rides that qualify (CI$${cfg.minAmount} minimum) earn stamps. Stamps are added by Quick Runs Cayman staff only.`,
    'Quick Runs Cayman may change or end this program at any time.',
  ].join(' ');
}
