// Shared browser helpers.
window.QR = {
  async api(url, options = {}) {
    const opts = { credentials: 'same-origin', ...options, headers: { ...(options.headers || {}) } };
    if (opts.body && typeof opts.body !== 'string') {
      opts.body = JSON.stringify(opts.body);
      opts.headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      return { status: 0, data: { ok: false, error: 'No connection. Check your signal and try again.' } };
    }
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok && !data.error) data.error = 'Something went wrong. Please try again.';
    return { status: res.status, data };
  },

  money(n) {
    const v = Number(n);
    return `CI$${Number.isInteger(v) ? v : v.toFixed(2)}`;
  },

  el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  },

  // Renders the stamp circles.
  dots(container, stamps, goal) {
    container.replaceChildren();
    container.style.gridTemplateColumns = `repeat(${Math.ceil(goal / 2)}, 1fr)`;
    for (let i = 0; i < goal; i += 1) {
      const on = i < stamps;
      const last = i === goal - 1;
      const d = QR.el('div', { class: `dot${on ? ' on' : ''}${last ? ' goal' : ''}` });
      d.textContent = on ? '✓' : last ? 'REWARD' : '';
      container.append(d);
    }
  },

  show(el, text, kind = 'error') {
    el.className = `msg ${kind}`;
    el.textContent = text;
    el.hidden = !text;
  },

  date(iso) {
    return new Date(iso).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  },
};
