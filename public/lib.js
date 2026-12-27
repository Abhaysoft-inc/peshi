// Shared by the pages. Text from courts and people is only ever added as text, never as HTML.

export const $ = (id) => document.getElementById(id);

/** el('p', { class: 'muted' }, 'text', child, ...) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== ''));
  return node;
}

export async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Peshi cannot be reached. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith('/auth/')) location.assign('/signin');
  if (!res.ok) throw Object.assign(new Error(data?.error ?? 'Something went wrong. Try again.'), { status: res.status });
  return data;
}

export const errorLine = () => el('p', { class: 'error', role: 'alert', hidden: true });

/** A label over an input: input('Email', { name: 'email', type: 'email' }) */
export const input = (label, props) => el('label', {}, label, el('input', props));

/** A form that runs `work` with its values, and shows a failure in itself. */
export function form(props, children, work) {
  const error = errorLine();
  const node = el('form', props, children);
  // Above the button, or under a one-line form.
  node.insertBefore(error, props.class === 'inline' ? null : node.querySelector('button').closest('form > *'));
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = node.querySelector('button:not([type=button])');
    button.disabled = true;
    error.hidden = true;
    try {
      await work(Object.fromEntries(new FormData(node)), node);
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  return node;
}

const formatDay = (date, options) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { ...options, timeZone: 'UTC' });
export const day = (date) => formatDay(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const dayMonth = (date) => formatDay(date, { weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = (date) => (date ? formatDay(date, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date');
export const time = (iso) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
