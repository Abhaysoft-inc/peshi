import { $, call, day, dayMonth, el, form, input, plural, shortDay, time } from './lib.js';

let state;
/** The order search open on a case page. */
let search = null;

const court = (id) => state.courts.find((c) => c.id === id);
const activeMatters = () => state.matters.filter((m) => !m.archived);
const relativeDay = (date) => {
  const days = Math.round((Date.parse(date) - Date.parse(state.today)) / 86_400_000);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `on ${dayMonth(date)}`;
};
const roomName = (room) => (!room || /court|registrar/i.test(room) ? room : `Court ${room}`);

function showProblem(message) {
  $('problem').textContent = message ?? '';
  $('problem').hidden = !message;
}

function head(title, sub = '', back = false) {
  $('headline').textContent = title;
  $('subline').textContent = sub;
  $('subline').hidden = !sub;
  $('back').hidden = !back;
  document.title = `${title} · Peshi`;
}

/** Runs an action from a button, showing any failure at the top of the page. */
const act = (work) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await work(button);
    showProblem(null);
  } catch (err) {
    showProblem(err.message);
    $('problem').scrollIntoView({ block: 'center' });
  } finally {
    button.disabled = false;
  }
};

/** Asks before something that cannot be undone. */
function ask(title, text, yes) {
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  $('ask').returnValue = 'no';
  $('ask').showModal();
  return new Promise((resolve) => {
    $('ask').addEventListener('close', () => resolve($('ask').returnValue === 'yes'), { once: true });
  });
}

/** A button that says it worked, for a moment. */
async function say(button, text) {
  const label = button.textContent;
  button.textContent = text;
  setTimeout(() => { button.textContent = label; }, 1800);
}

const panel = (title, ...content) => el('section', { class: 'panel' }, el('h2', {}, title), ...content);
const columns = (main, side) => el('div', { class: 'columns' }, el('div', { class: 'stack' }, main), el('div', { class: 'stack' }, side));
const external = (href, text, props = {}) => el('a', { href, target: '_blank', rel: 'noreferrer', ...props }, text);

// --- Listings ----------------------------------------------------------------

function hearingCard(h) {
  const matter = state.matters.find((m) => m.id === h.matter_id);
  return el('article', { class: 'listing' },
    el('div', { class: 'slot' },
      el('span', {}, 'Item'),
      el('b', { class: h.item_no.length > 3 ? 'long' : '' }, h.item_no),
      h.court_room ? el('span', { class: 'room' }, roomName(h.court_room)) : null),
    el('div', { class: 'what' },
      el('span', { class: matter ? 'tag' : 'tag name' }, matter ? 'Your case' : `Name match: ${h.names.join(', ')}`),
      el('p', { class: 'parties' }, h.parties),
      el('p', { class: 'case' }, h.case_text),
      matter?.title ? el('p', {}, matter.title) : null,
      el('p', { class: 'muted' }, [h.courtName, h.judges, h.stage].filter(Boolean).join(' · ')),
      h.remarks ? el('p', { class: 'muted' }, h.remarks) : null,
      el('p', { class: 'links' },
        matter ? el('a', { href: `#/cases/${matter.id}` }, 'Open case') : null,
        external(h.url, `${h.list_title} (PDF)`))));
}

function ownDateCard(m) {
  return el('article', { class: 'listing' },
    el('div', { class: 'slot own' }, el('span', {}, 'Your'), el('span', {}, 'next date')),
    el('div', { class: 'what' },
      el('p', { class: 'parties' }, m.title || m.caseNumber),
      m.title ? el('p', { class: 'case' }, m.caseNumber) : null,
      el('p', { class: 'muted' }, `${court(m.court).name} · Not on a list read so far`),
      el('p', { class: 'links' }, el('a', { href: `#/cases/${m.id}` }, 'Open case'))));
}

function drawListings() {
  const { hearings, lists, names, today } = state;
  const listed = new Set(hearings.map((h) => `${h.matter_id} ${h.list_date}`));
  const own = activeMatters().filter((m) => m.nextDate && m.nextDate >= today && !listed.has(`${m.id} ${m.nextDate}`));
  const reading = lists.some((l) => l.reading);
  const nothingAdded = activeMatters().length + names.length === 0;
  const [next] = hearings;

  if (nothingAdded) head('Know before you’re called.', 'Add a case or your name, and Peshi watches the court lists for you.');
  else if (next) {
    const count = hearings.filter((h) => h.list_date === next.list_date).length;
    head(`${plural(count, 'matter')} listed ${relativeDay(next.list_date)}.`,
      hearings.length > count ? `${hearings.length - count} more after that.` : 'Check the court’s PDF before you go. Lists can change.');
  } else head(reading ? 'Reading the court lists…' : 'Nothing listed for you.', reading ? 'This takes a minute or two.' : 'None of your cases or names are on the lists read so far.');

  const days = Map.groupBy([
    ...hearings.map((h) => ({ date: h.list_date, card: () => hearingCard(h) })),
    ...own.map((m) => ({ date: m.nextDate, card: () => ownDateCard(m) })),
  ], (x) => x.date);
  const cards = [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => [
    el('h2', { class: 'day' }, date === today ? `Today, ${day(date)}` : day(date)), ...items.map((i) => i.card()),
  ]);
  const empty = el('div', { class: 'empty' },
    el('h2', {}, nothingAdded ? 'Start with your first case' : reading ? 'Reading the lists' : 'All clear for now'),
    el('p', {}, nothingAdded ? 'Add its number once. From then on you see it here whenever it is listed.' : 'Your listings appear here with the court, item number and judges.'),
    nothingAdded ? addButton() : null);

  return columns(cards.length ? cards : empty, [namesPanel(), listsPanel()]);
}

function namesPanel() {
  return panel('Your name on lists',
    el('p', { class: 'hint' }, 'Finds matters listed under your name, even ones you have not added. Someone else may share your name.'),
    state.names.length ? el('ul', { class: 'chips' }, state.names.map((n) =>
      el('li', {}, n.name, el('button', { type: 'button', 'aria-label': `Remove ${n.name}`, onclick: act(async () => {
        await call('DELETE', `/names/${encodeURIComponent(n.key)}`);
        await load();
      }) }, '×')))) : null,
    form({ class: 'inline' }, [
      el('input', { name: 'name', required: true, maxlength: 120, 'aria-label': 'Your name or AOR code', placeholder: 'Full name, or AOR 1234' }),
      el('button', {}, 'Add'),
    ], async (body) => { await call('POST', '/names', body); await load(true); }));
}

function listsPanel() {
  const busy = state.lists.some((l) => l.reading);
  const open = new Set([...document.querySelectorAll('details[data-court][open]')].map((d) => d.dataset.court));
  return panel('Court lists',
    state.lists.map((l) => el('div', { class: 'court' },
      el('div', { class: 'top' }, external(l.page, l.name, { class: 'strong' }),
        el('span', { class: 'muted' }, l.reading ? 'Reading…' : l.checkedAt ? `Checked ${time(l.checkedAt)}` : 'Not checked yet')),
      l.error ? el('p', { class: 'error' }, l.error) : null,
      l.lists.length === 0 ? el('p', { class: 'muted' }, l.reading ? '' : 'No current lists.') : el('details', { 'data-court': l.court, open: open.has(l.court) },
        el('summary', {}, `${plural(l.lists.length, 'list')}, ${plural(l.lists.reduce((n, x) => n + x.entry_count, 0), 'item')}`),
        el('ul', { class: 'rows' }, l.lists.map((x) => el('li', {},
          external(x.url, `${shortDay(x.list_date)}: ${x.title}`),
          el('span', { class: x.entry_count ? 'muted count' : 'muted' }, x.entry_count ? plural(x.entry_count, 'item') : 'No items read. Open it to check.'))))))),
    el('div', { class: 'actions after' }, el('button', { type: 'button', disabled: busy, onclick: act(async (button) => {
      const { started } = await call('POST', '/lists/refresh');
      if (started) await load();
      else say(button, 'Checked minutes ago');
    }) }, busy ? 'Checking…' : 'Check courts now')));
}

// --- Cases -------------------------------------------------------------------

function caseRow(m) {
  const next = state.hearings.find((h) => h.matter_id === m.id);
  const when = next ? `Listed ${relativeDay(next.list_date)}` : m.nextDate && m.nextDate >= state.today ? `Next date ${shortDay(m.nextDate)}` : '';
  return el('li', {}, el('a', { class: 'case-link', href: `#/cases/${m.id}` },
    el('span', {}, el('span', { class: 'strong' }, m.title || m.caseNumber),
      el('span', { class: 'muted' }, [m.title && m.caseNumber, court(m.court).name].filter(Boolean).join(' · '))),
    when ? el('span', { class: next ? 'tag' : 'tag quiet' }, when) : null));
}

function drawCases() {
  const active = activeMatters();
  const archived = state.matters.filter((m) => m.archived);
  head(active.length ? `${plural(active.length, 'case')}.` : 'Your cases.', active.length ? '' : 'Every case you add is checked against the lists twice a day.');
  const filter = el('input', { type: 'search', 'aria-label': 'Find a case', placeholder: 'Find a case' });
  const list = el('ul', { class: 'rows cases' }, active.map(caseRow));
  filter.addEventListener('input', () => {
    const wanted = filter.value.toLowerCase();
    [...list.children].forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(wanted); });
  });
  return el('div', { class: 'stack' },
    active.length ? el('section', { class: 'panel', 'aria-label': 'Cases' }, active.length > 6 ? filter : null, list)
      : el('div', { class: 'empty' }, el('h2', {}, 'No cases yet'), el('p', {}, 'All you need is the court and the case number.'), addButton()),
    archived.length ? el('details', { class: 'panel' }, el('summary', {}, `Archive (${archived.length})`), el('ul', { class: 'rows cases' }, archived.map(caseRow))) : null);
}

// --- Adding a case, a step at a time -----------------------------------------

const addButton = () => el('button', { type: 'button', class: 'primary', onclick: addCase }, 'Add a case');
const covers = (c) => (c.causeList && c.orders ? 'Cause lists and orders' : c.causeList ? 'Cause lists' : 'Orders only for now');

function addCase() {
  const dialog = $('add');
  let draft = { court: '', caseNumber: '', cnr: '', title: '' };

  /** Shows a step. `step` is 1 to 3, or 0 once the case is added. */
  const show = (step, title, ...content) => {
    dialog.replaceChildren(
      el('div', { class: 'top' },
        step ? el('p', { class: 'muted' }, `Step ${step} of 3`) : el('p', { class: 'muted' }, 'Done'),
        el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => dialog.close() }, '×')),
      el('div', { class: 'steps', 'aria-hidden': 'true' }, [1, 2, 3].map((n) => el('i', { class: !step || n <= step ? 'on' : '' }))),
      el('h2', { id: 'add-title', tabindex: '-1' }, title), ...content);
    // On a phone, focusing a field would cover the step with the keyboard.
    const target = matchMedia('(pointer: coarse)').matches ? null : dialog.querySelector('input');
    (target ?? $('add-title')).focus();
  };
  const chosen = () => el('p', { class: 'chosen' }, el('span', { class: 'tag' }, court(draft.court).name),
    draft.caseNumber ? el('span', { class: 'tag' }, draft.caseNumber) : null);

  function chooseCourt() {
    const pick = (c) => { draft = { ...draft, court: c.id, cnr: c.orders ? draft.cnr : '' }; writeNumber(); };
    const list = el('ul', { class: 'choices' }, state.courts.toSorted((a, b) => b.causeList - a.causeList).map((c) => el('li', {},
      el('button', { type: 'button', class: c.id === draft.court ? 'on' : '', onclick: () => pick(c) },
        el('span', { class: 'strong' }, c.name), el('span', { class: 'muted' }, covers(c))))));
    const none = el('p', { class: 'muted', hidden: true }, 'No court by that name. District courts and tribunals are not covered yet.');
    const find = el('input', { type: 'search', 'aria-label': 'Find your court', placeholder: 'Find your court', autocomplete: 'off' });
    const rows = [...list.children];
    find.addEventListener('input', () => {
      const wanted = find.value.trim().toLowerCase();
      rows.forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(wanted); });
      none.hidden = rows.some((row) => !row.hidden);
    });
    find.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (find.value.trim()) rows.find((row) => !row.hidden)?.querySelector('button').click();
    });
    show(1, 'Which court is it in?', find, list, none);
  }

  function writeNumber(problem) {
    const step = form({}, [
      input('Case number', { name: 'caseNumber', required: true, maxlength: 80, value: draft.caseNumber, placeholder: 'W.P.(C) 1234/2026', autocomplete: 'off' }),
      el('p', { class: 'hint' }, 'The type, number and year, as printed on the court’s list.'),
      el('div', { class: 'actions ends' }, el('button', { type: 'button', onclick: chooseCourt }, 'Back'), el('button', { class: 'primary' }, 'Continue')),
    ], async (body) => {
      if (!/[a-z].*\d\s*(\/|-|\bof\b)\s*(19|20)\d{2}\s*$/i.test(body.caseNumber)) throw new Error('Write the type, number and year, such as W.P.(C) 1234/2026.');
      draft.caseNumber = body.caseNumber.trim();
      writeDetails();
    });
    if (problem) Object.assign(step.querySelector('.error'), { textContent: problem, hidden: false });
    draft = { ...draft, caseNumber: '' };
    show(2, 'What is the case number?', chosen(), step);
  }

  function writeDetails() {
    const step = form({}, [
      input('Client or short title (optional)', { name: 'title', maxlength: 200, value: draft.title, autocomplete: 'off' }),
      court(draft.court).orders ? input('CNR (optional)', { name: 'cnr', maxlength: 40, value: draft.cnr, placeholder: 'DLHC010123452026', autocomplete: 'off' }) : null,
      court(draft.court).orders ? el('p', { class: 'hint' }, 'The court’s 16-character number for the case. Peshi needs it to get orders, and you can add it later.') : null,
      el('div', { class: 'actions ends' }, el('button', { type: 'button', onclick: () => {
        Object.assign(draft, Object.fromEntries(new FormData(step)));
        writeNumber();
      } }, 'Back'), el('button', { class: 'primary' }, 'Add case')),
    ], async (body) => {
      Object.assign(draft, body);
      let id;
      try {
        ({ id } = await call('POST', '/matters', draft));
      } catch (err) {
        const aboutNumber = err.status === 409 || (err.status === 400 && !/CNR/.test(err.message));
        if (!aboutNumber) throw err;
        writeNumber(err.message);
        return;
      }
      await load(true);
      added(id);
    });
    show(3, 'Anything to add?', chosen(), step);
  }

  function added(id) {
    const next = state.hearings.find((h) => h.matter_id === id);
    const text = next ? `It is listed ${relativeDay(next.list_date)}: ${[roomName(next.court_room), `Item ${next.item_no}`].filter(Boolean).join(', ')}.`
      : court(draft.court).causeList ? 'It is not on the lists read so far. Peshi checks twice a day and shows it here when it is.'
        : 'This court’s cause list is not read yet. You can keep notes, a next date and orders in the case.';
    show(0, 'Case added.', chosen(), el('p', {}, text),
      el('div', { class: 'actions ends' },
        el('button', { type: 'button', onclick: () => { draft = { court: '', caseNumber: '', cnr: '', title: '' }; chooseCourt(); } }, 'Add another'),
        el('button', { type: 'button', class: 'primary', onclick: () => { dialog.close(); location.hash = `#/cases/${id}`; } }, 'Open case')));
  }

  dialog.addEventListener('close', () => { dialog.replaceChildren(); void route(); }, { once: true });
  dialog.showModal();
  chooseCourt();
}
$('add-case').addEventListener('click', addCase);

// --- One case ----------------------------------------------------------------

const orderLabel = (o) => el('div', {},
  el('p', { class: 'strong' }, [shortDay(o.date), o.number && `Order ${o.number}`].filter(Boolean).join(' · ')),
  o.judge ? el('p', { class: 'muted' }, o.judge) : null);

function captchaForm(redraw) {
  const newPicture = async () => { search.captcha = (await call('POST', `/order-searches/${search.searchId}/captcha`)).captcha; };
  return form({}, [
    el('img', { class: 'captcha', src: search.captcha, alt: 'The court’s captcha picture' }),
    input('Type the characters in the picture', { id: 'captcha', name: 'captcha', required: true, maxlength: 10, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    search.error ? el('p', { class: 'error', role: 'alert' }, search.error) : null,
    el('div', { class: 'actions' },
      el('button', { class: 'primary' }, 'Find orders'),
      el('button', { type: 'button', class: 'link', onclick: act(async () => { await newPicture(); search.error = null; redraw(); }) }, 'New picture'),
      el('button', { type: 'button', class: 'link', onclick: () => { search = null; redraw(); } }, 'Cancel')),
  ], async (body) => {
    try {
      search.orders = (await call('POST', `/order-searches/${search.searchId}`, body)).orders;
    } catch (err) {
      search.error = err.message;
      // A captcha works once, so the next try needs a new picture.
      try {
        await newPicture();
      } catch (expired) {
        search = null;
        showProblem(expired.message);
      }
    }
    redraw();
    $('captcha')?.focus();
  });
}

function foundOrders(redraw, reload) {
  return el('div', {},
    el('p', { class: 'strong' }, search.orders.length ? `${plural(search.orders.length, 'order')} at the court` : 'The court has no orders for this case yet.'),
    el('ul', { class: 'rows scroll', tabindex: 0, 'aria-label': 'Orders at the court' }, search.orders.map((o) => {
      const path = `/order-searches/${search.searchId}/${o.index}`;
      return el('li', {}, orderLabel(o), el('span', { class: 'actions' },
        el('a', { class: 'button small', href: `/api${path}/file`, target: '_blank' }, 'Open'),
        o.saved ? el('span', { class: 'muted' }, 'Saved') : el('button', { class: 'small', type: 'button', onclick: act(async () => {
          await call('POST', `${path}/save`);
          o.saved = true;
          await reload();
        }) }, 'Save')));
    })),
    el('div', { class: 'actions' }, el('button', { class: 'link', type: 'button', onclick: () => { search = null; redraw(); } }, 'Close')));
}

function ordersPanel(m, reload) {
  const node = el('section', { class: 'panel' });
  const draw = () => {
    const mine = search?.matterId === m.id ? search : null;
    let action;
    if (!court(m.court).orders) action = el('p', { class: 'muted' }, 'Orders from this court are not available yet.');
    else if (!m.cnr) action = el('p', { class: 'muted' }, 'Add the CNR under Details to get orders from the court.');
    else if (mine?.orders) action = foundOrders(draw, async () => { m = await reload(); draw(); });
    else if (mine) action = captchaForm(draw);
    else action = el('div', { class: 'actions after' }, el('button', { type: 'button', onclick: act(async () => {
      search = { matterId: m.id, orders: null, error: null, ...(await call('POST', `/matters/${m.id}/order-search`)) };
      draw();
      $('captcha').focus();
    }) }, 'Get orders from the court'));
    node.replaceChildren(el('h2', {}, 'Orders'),
      ...(m.orders.length ? [el('ul', { class: 'rows saved', 'aria-label': 'Saved orders' }, m.orders.map((o) =>
        el('li', {}, orderLabel(o), el('a', { class: 'button small', href: `/api/orders/${o.id}/file`, target: '_blank' }, 'Open'))))] : []),
      action);
  };
  draw();
  return node;
}

function historyPanel(m) {
  return panel('Listings',
    m.history.length ? el('ul', { class: 'rows' }, m.history.map((h) => el('li', {},
      el('div', {},
        el('p', { class: 'strong' }, [shortDay(h.list_date), roomName(h.court_room), `Item ${h.item_no}`].filter(Boolean).join(' · ')),
        el('p', { class: 'muted' }, [h.judges, h.stage, h.list_title].filter(Boolean).join(' · '))),
      h.list_date >= state.today ? external(h.url, 'PDF', { class: 'button small' }) : null)))
      : el('p', { class: 'muted' }, court(m.court).causeList ? 'Not on a list since you added it. Listings are kept here from now on.' : 'This court’s cause list is not read yet.'));
}

function detailsPanel(m, reload) {
  return panel('Details', form({}, [
    input('Client or short title', { name: 'title', maxlength: 200, value: m.title }),
    input('Next date', { name: 'nextDate', type: 'date', value: m.nextDate ?? '' }),
    input('CNR', { name: 'cnr', maxlength: 40, value: m.cnr ?? '', placeholder: 'DLHC010123452026' }),
    el('label', {}, 'Notes', el('textarea', { name: 'notes', rows: 6, maxlength: 10000 }, m.notes)),
    el('button', { class: 'primary' }, 'Save'),
  ], async (body, node) => {
    await call('PATCH', `/matters/${m.id}`, body);
    await reload();
    await load(true);
    const button = document.querySelector('.details-of-case button.primary') ?? node.querySelector('button');
    say(button, 'Saved');
  }));
}

async function drawCase(id) {
  let m = await call('GET', `/matters/${id}`);
  const title = () => head(m.title || m.caseNumber, [m.title && m.caseNumber, court(m.court).name, m.archived && 'Archived'].filter(Boolean).join(' · '), true);
  title();
  const view = $('view');
  const reload = async () => { m = await call('GET', `/matters/${id}`); title(); return m; };
  const manage = panel('Manage',
    el('p', { class: 'hint' }, m.archived ? 'Archived cases are not checked against the lists.' : 'Archive a finished case to stop checking it. Nothing is lost.'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: act(async () => {
        await call('PATCH', `/matters/${id}`, { archived: !m.archived });
        await load(true);
        await route();
      }) }, m.archived ? 'Bring back' : 'Archive'),
      el('button', { type: 'button', class: 'link danger', onclick: act(async () => {
        const lost = ['its notes', 'its listings', m.orders.length && plural(m.orders.length, 'saved order')].filter(Boolean).join(', ');
        if (!await ask('Delete this case?', `${m.caseNumber}, with ${lost}, will be gone for good.`, 'Delete case')) return;
        await call('DELETE', `/matters/${id}`);
        await load(true);
        location.hash = '#/cases';
      }) }, 'Delete')));
  const details = detailsPanel(m, reload);
  details.classList.add('details-of-case');
  view.replaceChildren(columns([ordersPanel(m, reload), historyPanel(m)], [details, manage]));
}

// --- Settings ----------------------------------------------------------------

function drawSettings() {
  const { user } = state;
  head('Settings.', user.email);
  const alerts = el('input', { type: 'checkbox', checked: user.emailAlerts });
  alerts.addEventListener('change', async () => {
    try {
      await call('PATCH', '/account', { emailAlerts: alerts.checked });
      user.emailAlerts = alerts.checked;
    } catch (err) {
      alerts.checked = !alerts.checked;
      showProblem(err.message);
    }
  });
  const link = el('input', { value: user.calendarUrl, readonly: true, 'aria-label': 'Calendar link' });
  return columns([
    panel('Email alerts',
      el('label', { class: 'check' }, alerts, el('span', {}, 'Email me when a matter of mine is listed, or its item number or court changes')),
      state.alertsWork ? null : el('p', { class: 'muted' }, 'Emails are not switched on for this copy of Peshi yet.')),
    panel('Calendar',
      el('p', { class: 'hint' }, 'Subscribe to this link in Google Calendar (Other calendars, From URL), Outlook or your phone. Anyone with the link can see your hearings, so keep it to yourself.'),
      el('div', { class: 'inline-row' }, link, el('button', { type: 'button', onclick: act(async (button) => {
        await navigator.clipboard.writeText(link.value);
        say(button, 'Copied');
      }) }, 'Copy')),
      el('button', { type: 'button', class: 'link', onclick: act(async () => {
        if (!await ask('Make a new calendar link?', 'The current link stops working everywhere you have added it.', 'Make new link')) return;
        await call('PATCH', '/account', { newCalendarLink: true });
        await load(true);
        await route();
      }) }, 'Make a new link')),
  ], [
    panel('You',
      form({}, [input('Your name', { name: 'name', maxlength: 120, value: user.name, autocomplete: 'name' }), el('button', {}, 'Save')], async (body, node) => {
        await call('PATCH', '/account', body);
        user.name = body.name;
        say(node.querySelector('button'), 'Saved');
      }),
      el('div', { class: 'actions after' }, el('button', { type: 'button', onclick: act(async () => { await call('POST', '/auth/signout'); location.assign('/'); }) }, 'Sign out'))),
    panel('Password', form({}, [
      input('Current password', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' }),
      input('New password', { name: 'password', type: 'password', required: true, minlength: 10, maxlength: 72, autocomplete: 'new-password' }),
      el('p', { class: 'hint' }, 'At least 10 characters. Your other devices are signed out.'),
      el('button', {}, 'Change password'),
    ], async (body, node) => { await call('POST', '/account/password', body); node.reset(); say(node.querySelector('button'), 'Changed'); })),
    el('details', { class: 'panel' }, el('summary', {}, 'Delete my account'),
      el('p', { class: 'hint after' }, 'Your cases, notes, listings and saved orders are deleted at once, for good.'),
      form({}, [
        input('Your password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
        el('button', { class: 'danger' }, 'Delete my account'),
      ], async (body) => {
        if (!await ask('Delete your account?', 'Everything in it goes with it. This cannot be undone.', 'Delete account')) return;
        await call('DELETE', '/account', body);
        location.assign('/');
      })),
  ]);
}

// --- Moving around -------------------------------------------------------------

const views = { '': drawListings, cases: drawCases, settings: drawSettings };

async function route() {
  const [, name = '', id] = location.hash.split('/');
  document.querySelectorAll('nav a').forEach((a) => {
    if (a.hash === `#/${name}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  showProblem(null);
  $('add-case').hidden = name === 'settings' || Boolean(id) || state.matters.length === 0;
  try {
    if (name === 'cases' && id) await drawCase(Number(id));
    else $('view').replaceChildren((views[name] ?? drawListings)());
  } catch (err) {
    head('Not found.', '', true);
    $('view').replaceChildren();
    showProblem(err.message);
  }
}

let timer;
/** Fetches everything again. The listings page is redrawn, unless someone is typing in it. */
async function load(quiet = false) {
  clearTimeout(timer);
  try {
    state = await call('GET', '/state');
    const onListings = !/^#\/./.test(location.hash);
    if (onListings && (quiet || document.activeElement?.tagName !== 'INPUT')) $('view').replaceChildren(drawListings());
  } finally {
    const soon = state?.lists.some((l) => l.reading);
    timer = setTimeout(() => load().then(() => showProblem(null), (err) => showProblem(err.message)), soon ? 4_000 : 120_000);
  }
}

addEventListener('hashchange', async () => {
  await route();
  scrollTo(0, 0);
  $('headline').focus({ preventScroll: true });
});
try {
  await load();
  await route();
} catch (err) {
  showProblem(err.message);
}
