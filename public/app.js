// Court text is only ever added as text, never as HTML.

const $ = (id) => document.getElementById(id);

/** el('p', { class: 'muted' }, 'text', child, ...) */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter((c) => c != null && c !== ''));
  return node;
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('Peshi is not running. Start it again, then reload this page.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? 'Something went wrong. Try again.');
  return data;
}

const day = (date) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDay = (date) =>
  date ? new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'No date';
const time = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

let state;
/** Order searches open on the page, by case id. Kept across redraws. */
const searches = new Map();

function showProblem(message) {
  $('problem').textContent = message ?? '';
  $('problem').hidden = !message;
}

/** Runs an action from a button, showing any failure at the top of the page. */
const act = (work) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await work();
    showProblem(null);
  } catch (err) {
    showProblem(err.message);
  } finally {
    button.disabled = false;
  }
};

function onSubmit(form, work) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    const error = form.querySelector('.error');
    button.disabled = true;
    try {
      await work(Object.fromEntries(new FormData(form)));
      error.hidden = true;
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

// --- Listed ----------------------------------------------------------------

function hearingCard(h) {
  const matter = state.matters.find((m) => m.id === h.matterId);
  const room = /court|registrar/i.test(h.courtRoom) ? h.courtRoom : h.courtRoom && `Court ${h.courtRoom}`;
  return el('article', { class: 'listing' },
    el('div', { class: 'slot' },
      el('span', {}, 'Item'),
      el('b', { class: h.itemNo.length > 3 ? 'long' : '' }, h.itemNo),
      room ? el('span', { class: 'room' }, room) : null),
    el('div', { class: 'what' },
      el('span', { class: matter ? 'tag' : 'tag name' }, matter ? 'Your case' : `Name match: ${h.names.join(', ')}`),
      el('p', { class: 'parties' }, h.parties),
      el('p', { class: 'case' }, h.caseText),
      matter?.title ? el('p', {}, matter.title) : null,
      el('p', { class: 'muted' }, [h.courtName, h.judges, h.stage].filter(Boolean).join(' · ')),
      h.remarks ? el('p', { class: 'muted' }, h.remarks) : null,
      el('p', {}, el('a', { href: h.url, target: '_blank', rel: 'noreferrer' }, `${h.listTitle} (PDF)`))));
}

const relativeDay = (date) => {
  const days = Math.round((Date.parse(date) - Date.parse(state.today)) / 86_400_000);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `on ${day(date).replace(/ \d{4}$/, '')}`;
};

function drawHearings() {
  const empty = state.matters.length + state.names.length === 0;
  const reading = state.lists.some((l) => l.reading);
  const [next] = state.hearings;
  let headline = 'Nothing listed for you.';
  let subline = 'None of your cases or names are on the lists read so far.';
  if (empty) {
    headline = 'Know before you’re called.';
    subline = 'Peshi reads the court lists every morning and evening and shows where you are listed.';
  } else if (next) {
    const count = state.hearings.filter((h) => h.date === next.date).length;
    headline = `${count} ${count === 1 ? 'matter' : 'matters'} listed ${relativeDay(next.date)}.`;
    subline = state.hearings.length > count ? `${state.hearings.length - count} more after that.` : 'Check the court’s PDF before you go. Lists can change.';
  } else if (reading) {
    headline = 'Reading the court lists…';
    subline = 'This takes a minute or two.';
  }
  $('headline').textContent = headline;
  $('subline').textContent = subline;

  const box = $('hearings');
  box.replaceChildren();
  if (!next) {
    box.append(el('div', { class: 'empty' }, ...(empty
      ? [el('h2', {}, 'Start with a case or your name'), el('p', {}, 'Add a case number to follow it, or your name to find every matter listed under it.')]
      : [el('h2', {}, reading ? 'Reading the lists' : 'All clear for now'), el('p', {}, 'Your listings appear here with the court, item number and judges.')])));
    return;
  }
  for (const [date, items] of Map.groupBy(state.hearings, (h) => h.date)) {
    box.append(el('h3', { class: 'day' }, date === state.today ? `Today, ${day(date)}` : day(date)), ...items.map(hearingCard));
  }
}

// --- Cases and orders ------------------------------------------------------

async function startSearch(matter) {
  const { searchId, captcha } = await call('POST', `/matters/${matter.id}/order-search`);
  searches.set(matter.id, { searchId, captcha, orders: null, error: null });
  drawMatters();
  $(`captcha-${matter.id}`)?.focus();
}

function captchaForm(matter, search) {
  const form = el('form', {},
    el('img', { class: 'captcha', src: search.captcha, alt: 'The court’s captcha picture' }),
    el('label', {}, 'Type the characters in the picture',
      el('input', { id: `captcha-${matter.id}`, name: 'captcha', required: true, maxlength: 10, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })),
    el('p', { class: 'error', role: 'alert', hidden: !search.error }, search.error ?? ''),
    el('div', { class: 'actions' },
      el('button', { class: 'primary' }, 'Find orders'),
      el('button', { type: 'button', class: 'link', onclick: act(async () => {
        search.captcha = (await call('POST', `/order-searches/${search.searchId}/captcha`)).captcha;
        search.error = null;
        drawMatters();
      }) }, 'New picture'),
      el('button', { type: 'button', class: 'link', onclick: () => { searches.delete(matter.id); drawMatters(); } }, 'Cancel')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    form.querySelector('button').disabled = true;
    try {
      search.orders = (await call('POST', `/order-searches/${search.searchId}`, { captcha: form.captcha.value })).orders;
      search.error = null;
    } catch (err) {
      search.error = err.message;
      // A captcha works once, so the next try needs a new picture.
      try {
        search.captcha = (await call('POST', `/order-searches/${search.searchId}/captcha`)).captcha;
      } catch (expired) {
        searches.delete(matter.id);
        showProblem(expired.message);
      }
    }
    drawMatters();
    $(`captcha-${matter.id}`)?.focus();
  });
  return form;
}

const orderLabel = (o) => el('div', {},
  el('p', { class: 'strong' }, [shortDay(o.date), o.number && `Order ${o.number}`].filter(Boolean).join(' · ')),
  o.judge ? el('p', { class: 'muted' }, o.judge) : null);

function foundOrders(matter, search) {
  const box = el('div', { class: 'orders' }, el('p', { class: 'strong' }, search.orders.length ? `${search.orders.length} ${search.orders.length === 1 ? 'order' : 'orders'} at the court` : 'The court has no orders for this case yet.'));
  box.append(el('ul', { class: 'rows scroll', tabindex: 0, 'aria-label': 'Orders at the court' }, ...search.orders.map((o) => {
    const path = `/order-searches/${search.searchId}/${o.index}`;
    return el('li', {}, orderLabel(o),
      el('span', { class: 'actions' },
        el('a', { class: 'button small', href: `/api${path}/file`, target: '_blank' }, 'Open'),
        o.saved ? el('span', { class: 'muted' }, 'Saved') : el('button', { class: 'small', type: 'button', onclick: act(async () => {
          await call('POST', `${path}/save`);
          o.saved = true;
          await load();
        }) }, 'Save')));
  })));
  box.append(el('div', { class: 'actions' }, el('button', { class: 'link', type: 'button', onclick: () => { searches.delete(matter.id); drawMatters(); } }, 'Close')));
  return box;
}

function cnrForm(matter) {
  const form = el('form', { class: 'inline' },
    el('input', { name: 'cnr', required: true, maxlength: 40, 'aria-label': 'CNR', placeholder: 'CNR, to get orders' }),
    el('button', {}, 'Add CNR'),
    el('p', { class: 'error', role: 'alert', hidden: true }));
  onSubmit(form, async (body) => { await call('PATCH', `/matters/${matter.id}`, body); await load(); });
  return form;
}

function matterCard(m) {
  const court = state.courts.find((c) => c.id === m.court);
  const search = searches.get(m.id);
  return el('article', { class: 'matter' },
    el('div', { class: 'top' }, el('span', { class: 'strong' }, m.caseNumber),
      m.orders.length === 0 ? el('button', { class: 'link', type: 'button', 'aria-label': `Remove ${m.caseNumber}`, onclick: act(async () => {
        await call('DELETE', `/matters/${m.id}`);
        searches.delete(m.id);
        await load();
      }) }, 'Remove') : null),
    m.title ? el('p', {}, m.title) : null,
    el('p', { class: 'muted' }, court.name + (m.cnr ? ` · ${m.cnr}` : '')),
    court.causeList ? null : el('p', { class: 'muted' }, 'This court’s cause list is not read yet. Orders only.'),
    m.orders.length ? el('ul', { class: 'rows', 'aria-label': 'Saved orders' }, ...m.orders.map((o) =>
      el('li', {}, orderLabel(o), el('a', { class: 'button small', href: `/api/orders/${o.id}/file`, target: '_blank' }, 'Open')))) : null,
    !court.orders ? el('p', { class: 'muted' }, 'Orders from this court are not available yet.')
      : !m.cnr ? cnrForm(m)
        : search?.orders ? foundOrders(m, search)
          : search ? captchaForm(m, search)
            : el('div', { class: 'actions' }, el('button', { type: 'button', onclick: act(() => startSearch(m)) }, 'Get orders')));
}

function drawMatters() {
  $('matters').replaceChildren(...state.matters.map(matterCard));
  if (state.matters.length === 0) $('add-case').open = true;
}

// --- Names and lists -------------------------------------------------------

function drawNames() {
  $('names').replaceChildren(...state.names.map((n) =>
    el('li', {}, n.name, el('button', { type: 'button', 'aria-label': `Remove ${n.name}`, onclick: act(async () => {
      await call('DELETE', `/names/${encodeURIComponent(n.key)}`);
      await load();
    }) }, '×'))));
}

function drawLists() {
  const busy = state.lists.some((l) => l.reading);
  $('refresh').disabled = busy;
  $('refresh').textContent = busy ? 'Checking…' : 'Check courts now';
  const open = new Set([...document.querySelectorAll('#lists details[open]')].map((d) => d.dataset.court));
  $('lists').replaceChildren(...state.lists.map((l) => el('div', { class: 'court' },
    el('div', { class: 'top' }, el('a', { class: 'strong', href: l.page, target: '_blank', rel: 'noreferrer' }, l.name),
      el('span', { class: 'muted' }, l.reading ? 'Reading…' : l.checkedAt ? `Checked ${time(l.checkedAt)}` : 'Not checked yet')),
    l.error ? el('p', { class: 'error' }, l.error) : null,
    l.lists.length === 0 ? el('p', { class: 'muted' }, l.reading ? '' : 'No current lists.') : el('details', { 'data-court': l.court, open: open.has(l.court) },
      el('summary', {}, `${l.lists.length} ${l.lists.length === 1 ? 'list' : 'lists'}, ${l.lists.reduce((n, x) => n + x.entries, 0).toLocaleString('en-IN')} items`),
      el('ul', { class: 'rows' }, ...l.lists.map((x) => el('li', {},
        el('a', { href: x.url, target: '_blank', rel: 'noreferrer' }, `${shortDay(x.date)}: ${x.title}`),
        el('span', { class: x.entries ? 'muted count' : 'muted' }, x.entries ? `${x.entries} items` : 'No items read. Open it to check.'))))))));
}

function drawCourts() {
  const select = document.querySelector('select[name=court]');
  if (select.options.length > 0) return;
  const group = (label, courts) => el('optgroup', { label }, ...courts.map((c) => el('option', { value: c.id }, c.name)));
  select.append(
    group('Cause lists', state.courts.filter((c) => c.causeList)),
    group('Orders only for now', state.courts.filter((c) => !c.causeList)));
  const hint = () => {
    const c = state.courts.find((x) => x.id === select.value);
    $('court-hint').textContent = c.causeList && c.orders ? 'Cause lists and orders.' : c.causeList ? 'Cause lists only for now.' : 'Orders only for now.';
  };
  select.addEventListener('change', hint);
  hint();
}

let timer;
async function load() {
  clearTimeout(timer);
  try {
    state = await call('GET', '/state');
    drawCourts();
    drawHearings();
    // Do not redraw under someone typing.
    if (!$('matters').contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') drawMatters();
    drawNames();
    drawLists();
  } finally {
    timer = setTimeout(() => load().catch((err) => showProblem(err.message)), state?.lists.some((l) => l.reading) ? 3_000 : 60_000);
  }
}

$('refresh').addEventListener('click', act(async () => { await call('POST', '/lists/refresh'); await load(); }));
onSubmit($('matter-form'), async (body) => {
  await call('POST', '/matters', body);
  const { court } = $('matter-form');
  const chosen = court.value;
  $('matter-form').reset();
  court.value = chosen;
  $('add-case').open = false;
  await load();
});
onSubmit($('name-form'), async (body) => {
  await call('POST', '/names', body);
  $('name-form').reset();
  await load();
});
load().catch((err) => showProblem(err.message));
