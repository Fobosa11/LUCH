// Простые модальные окна и уведомления.
import { icon } from './icons.js';

let openCount = 0;

export function openModal(options = {}) {
  const root = document.getElementById('modal-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const modal = document.createElement('div');
  modal.className = `modal${options.wide ? ' wide' : ''}`;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const head = document.createElement('div');
  head.className = 'modal-head';
  head.innerHTML = `<h3>${options.title || ''}</h3>`;
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-close';
  closeBtn.innerHTML = icon('close', 16);
  closeBtn.title = 'Закрыть';
  head.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body';
  if (options.body instanceof Node) body.appendChild(options.body);
  else body.innerHTML = options.body || '';

  const foot = document.createElement('div');
  foot.className = 'modal-foot';

  modal.append(head, body);
  if (options.buttons?.length) {
    modal.appendChild(foot);
    for (const button of options.buttons) {
      const el = document.createElement('button');
      el.className = `btn${button.kind === 'accent' ? ' accent' : button.kind === 'danger' ? ' danger' : ' ghost'}`;
      el.textContent = button.label;
      el.addEventListener('click', async () => {
        if (button.onClick) {
          const result = await button.onClick({ close, modal, body });
          if (result === false) return;
        }
        close();
      });
      foot.appendChild(el);
    }
  }
  backdrop.appendChild(modal);
  root.appendChild(backdrop);
  openCount++;

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    openCount--;
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    options.onClose?.();
  }
  function onKey(event) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop && options.dismissible !== false) close();
  });
  document.addEventListener('keydown', onKey, true);
  options.onMount?.({ close, modal, body, footer: foot });

  if (options.focus) {
    setTimeout(() => body.querySelector(options.focus)?.focus(), 30);
  }
  return { close, modal, body, footer: foot };
}

export function confirmDialog({ title = 'Подтвердите действие', message = '', confirmLabel = 'Продолжить', cancelLabel = 'Отмена', danger = false } = {}) {
  return new Promise((resolve) => {
    openModal({
      title,
      body: `<p style="margin:0">${message}</p>`,
      buttons: [
        { label: cancelLabel, kind: 'ghost', onClick: () => resolve(false) },
        { label: confirmLabel, kind: danger ? 'danger' : 'accent', onClick: () => resolve(true) },
      ],
      onClose: () => resolve(false),
    });
  });
}

export function toast(message, type = 'info', detail = '') {
  const container = document.getElementById('toasts');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<div>${escapeHtml(message)}</div>${detail ? `<small>${escapeHtml(detail)}</small>` : ''}`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(4px)';
    el.style.transition = 'opacity .25s, transform .25s';
    setTimeout(() => el.remove(), 260);
  }, type === 'error' ? 6500 : 3800);
  while (container.children.length > 4) container.firstElementChild.remove();
}

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function anyModalOpen() {
  return openCount > 0;
}
