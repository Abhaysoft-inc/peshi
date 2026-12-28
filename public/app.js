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
/** Gujarat gives its list only through a form, so its link opens the court's page. */
const isFile = (url) => /\.pdf$/i.test(url);

const roomName = (room) => (!room || /court|registrar|chamber|bench|^[ds]b\b/i.test(room) ? room : `Court ${room}`);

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
        external(h.url, isFile(h.url) ? `${h.list_title} (PDF)` : 'Check on the court’s page'))));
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
      hearings.length > count ? `${hearings.length - count} more after that.` : 'Check the court’s own list before you go. Lists can change.');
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
  const open = new Set([...document.querySelectorAll('details[data-court][open]')].map((d) => d.dataset.court));
  const followed = new Set(activeMatters().map((m) => m.court));
  const [mine, others] = [state.lists.filter((l) => followed.has(l.court)), state.lists.filter((l) => !followed.has(l.court))];
  const row = (l) => el('div', { class: 'court' },
      el('div', { class: 'top' }, external(l.page, l.name, { class: 'strong' }),
        el('span', { class: 'muted' }, l.reading ? 'Reading…' : l.checkedAt ? `Checked ${time(l.checkedAt)}` : 'Not checked yet')),
      l.error ? el('p', { class: 'error' }, l.error) : null,
      l.lists.length === 0 ? el('p', { class: 'muted' }, l.reading ? '' : 'No current lists.') : el('details', { 'data-court': l.court, open: open.has(l.court) },
        el('summary', {}, `${plural(l.lists.length, 'list')}, ${plural(l.lists.reduce((n, x) => n + x.entry_count, 0), 'item')}`),
        el('ul', { class: 'rows' }, l.lists.map((x) => el('li', {},
          external(x.url, `${shortDay(x.list_date)}: ${x.title}`),
          el('span', { class: x.entry_count ? 'muted count' : 'muted' }, x.entry_count ? plural(x.entry_count, 'item') : 'No items read. Open it to check.'))))),
      unreadNote(court(l.court)));
  const busy = mine.some((l) => l.reading);
  return panel('Court lists',
    el('p', { class: 'hint' }, 'Read every morning and evening, or whenever you ask.'),
    mine.map(row),
    mine.length ? el('div', { class: 'actions after' }, el('button', { type: 'button', disabled: busy, onclick: act(async (button) => {
      const answers = await Promise.all(mine.map((l) => call('POST', '/lists/refresh', { court: l.court })));
      if (answers.some((a) => a.started)) await load(true);
      else say(button, 'Checked minutes ago');
    }) }, busy ? 'Checking…' : 'Check my courts now')) : null,
    el('details', { class: 'more', 'data-court': 'others', open: open.has('others') }, el('summary', {}, mine.length ? `${others.length} other courts` : `All ${others.length} courts`), others.map(row)));
}

/** Says which of a court's lists Peshi cannot read, and where to look instead. */
const unreadNote = ({ unread }) => (unread ? el('p', { class: 'note' }, `${unread.why}. `, external(unread.page, 'Open the court’s page')) : null);

/** Reads a court's lists now, and waits for the result. False if they were read minutes ago. */
async function readNow(id) {
  const { started } = await call('POST', '/lists/refresh', { court: id });
  if (!started) return false;
  do {
    await new Promise((resolve) => { setTimeout(resolve, 3_000); });
    await load(true);
  } while (state.lists.find((l) => l.court === id).reading);
  const { error } = state.lists.find((l) => l.court === id);
  if (error) throw new Error(error);
  return true;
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
      : el('div', { class: 'empty' }, el('h2', {}, 'No cases yet'), el('p', {}, 'All you need is its CNR or its case number.'), addButton()),
    archived.length ? el('details', { class: 'panel' }, el('summary', {}, `Archive (${archived.length})`), el('ul', { class: 'rows cases' }, archived.map(caseRow))) : null);
}

// --- Adding a case, a step at a time -----------------------------------------

const addButton = () => el('button', { type: 'button', class: 'primary', onclick: addCase }, 'Add a case');
const covers = (c) => (!c.causeList ? 'Orders only' : c.unread ? `Cause lists and orders. ${c.unread.seat}: captcha needed` : c.orders ? 'Cause lists and orders' : 'Cause lists');

function addCase() {
  const dialog = $('add');
  const blank = () => ({ court: '', type: '', number: '', year: state.today.slice(0, 4), seat: '', caseNumber: '', cnr: '', title: '', orders: null, searchId: null });
  let draft = blank();

  /** Shows a step: 1 to 3, null before the first, or 0 once the case is added. */
  const show = (step, title, ...content) => {
    dialog.replaceChildren(
      el('div', { class: 'top' },
        el('p', { class: 'muted' }, step ? `Step ${step} of 3` : step === 0 ? 'Done' : ''),
        el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => dialog.close() }, '×')),
      step === null ? '' : el('div', { class: 'steps', 'aria-hidden': 'true' }, [1, 2, 3].map((n) => el('i', { class: !step || n <= step ? 'on' : '' }))),
      el('h2', { id: 'add-title', tabindex: '-1' }, title), ...content.filter(Boolean));
    // On a phone, focusing a field would cover the step with the keyboard.
    const target = matchMedia('(pointer: coarse)').matches ? null : dialog.querySelector('[data-first], input, select');
    (target ?? $('add-title')).focus();
  };
  const chosen = () => el('p', { class: 'chosen' }, draft.court ? el('span', { class: 'tag' }, court(draft.court).name) : null,
    draft.caseNumber ? el('span', { class: 'tag' }, [draft.caseNumber, draft.seat].filter(Boolean).join(', ')) : null);
  /** Seats of some courts use the same numbers for different cases. */
  const seatField = () => {
    const { seats, unread } = court(draft.court);
    if (!seats.length) return null;
    const note = el('p', { class: 'note' }, unread ? `${unread.why}.` : '');
    const select = el('select', { name: 'seat', required: true }, el('option', { value: '' }, 'Choose'), seats.map((s) => el('option', { value: s, selected: s === draft.seat }, s === unread?.seat ? `${s} (captcha needed)` : s)));
    const sync = () => { note.hidden = !unread || select.value !== unread.seat; };
    select.addEventListener('change', sync);
    sync();
    return [el('label', {}, 'Where is it heard?', select), note];
  };
  const ends = (back, label) => el('div', { class: 'actions ends' }, el('button', { type: 'button', onclick: back }, 'Back'), el('button', { class: 'primary' }, label));
  const withError = (step, problem) => {
    if (problem) Object.assign(step.querySelector('.error'), { textContent: problem, hidden: false });
    return step;
  };

  function chooseWay() {
    draft = blank();
    const way = (title, text, go) => el('li', {}, el('button', { type: 'button', onclick: go }, el('span', {}, el('span', { class: 'strong' }, title), el('span', { class: 'muted' }, text))));
    show(null, 'Add a case', el('ul', { class: 'choices ways' },
      way('I have the CNR', 'High Court cases. You type one captcha, and Peshi finds the case and its orders.', () => writeCnr()),
      way('I have the case number', 'Pick the court and type, then write the number and year.', chooseCourt)));
  }

  // By CNR: the CNR, the court's captcha, then a check that it is the right case.

  function writeCnr(problem) {
    show(1, 'What is the CNR?', withError(form({}, [
      input('CNR', { name: 'cnr', required: true, maxlength: 40, value: draft.cnr, placeholder: 'DLHC010123452026', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' }),
      el('p', { class: 'hint' }, 'The 16 letters and digits on the court’s case page or an order. For High Court cases.'),
      ends(chooseWay, 'Continue'),
    ], async ({ cnr }) => {
      draft.cnr = cnr.replace(/[\s-]/g, '').toUpperCase();
      const known = state.matters.find((m) => m.cnr === draft.cnr);
      if (known) throw new Error(`You already follow this case: ${known.title || known.caseNumber}.`);
      const { searchId, captcha } = await call('POST', '/cnr-search', { cnr: draft.cnr });
      draft.searchId = searchId;
      typeCaptcha(captcha);
    }), problem));
  }

  function typeCaptcha(picture, problem) {
    const image = el('img', { class: 'captcha', src: picture, alt: 'The court’s captcha picture' });
    const another = async () => (await call('POST', `/order-searches/${draft.searchId}/captcha`)).captcha;
    show(2, 'Type what you see', el('p', { class: 'muted' }, 'The court asks this to show you are a person.'), withError(form({}, [
      image,
      input('Characters in the picture', { name: 'captcha', required: true, maxlength: 10, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
      ends(() => writeCnr(), 'Find the case'),
    ], async (body) => {
      let result;
      try {
        result = await call('POST', `/order-searches/${draft.searchId}`, body);
      } catch (err) {
        if (err.status === 404 || err.status === 410) return writeCnr(err.message);
        // A captcha works once, so the next try needs a new picture.
        return typeCaptcha(await another(), err.message);
      }
      const { orders, found } = result;
      Object.assign(draft, { orders, court: found.court ?? '', caseNumber: found.caseNumber ?? '', title: found.parties });
      return checkFound();
    }), problem), el('button', { type: 'button', class: 'link', onclick: act(async () => { image.src = await another(); }) }, 'Show another picture'));
  }

  function checkFound() {
    if (!draft.caseNumber || !draft.court) {
      show(3, 'Found it. One thing is missing.', el('p', {}, 'Peshi could not read the case number on the court’s page. Write it yourself, and the CNR stays with the case.'),
        el('div', { class: 'actions ends after' }, el('button', { type: 'button', onclick: chooseWay }, 'Start again'),
          el('button', { type: 'button', class: 'primary', onclick: () => (draft.court ? writeNumber() : chooseCourt()) }, 'Write the number')));
      return;
    }
    show(3, 'Is this your case?', chosen(), form({}, [
      seatField(),
      input('Client or short title', { name: 'title', maxlength: 200, value: draft.title, autocomplete: 'off' }),
      ends(chooseWay, 'Yes, add it'),
    ], async (body) => { Object.assign(draft, body); await save(); }));
  }

  // By number: the court, the number, then anything else.

  function chooseCourt() {
    const pick = (c) => {
      if (c.id !== draft.court) Object.assign(draft, { type: '', seat: '' });
      if (!c.orders) Object.assign(draft, { cnr: '', orders: null, searchId: null });
      draft.court = c.id;
      writeNumber();
    };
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
    show(1, 'Which court is it in?', find, list, none, el('div', { class: 'actions ends' }, el('button', { type: 'button', onclick: chooseWay }, 'Back')));
  }

  function writeNumber(problem) {
    draft.caseNumber = '';
    const { types } = court(draft.court);
    const letters = (text) => text.toUpperCase().replace(/^\s*R\s*\//, '').replace(/[^A-Z]/g, '');
    const listed = types.some(([printed]) => printed === draft.type);
    const select = types.length ? el('select', { name: 'type', 'data-first': true },
      types.map(([printed, meaning]) => el('option', { value: printed, selected: printed === draft.type }, meaning ? `${printed} · ${meaning}` : printed)),
      el('option', { value: '', selected: Boolean(draft.type) && !listed }, 'Another type')) : null;
    const other = input('Case type, as the court prints it', { name: 'other', maxlength: 40, value: listed ? '' : draft.type, placeholder: 'W.P.(C)', autocomplete: 'off', 'data-first': !select });
    const typed = other.querySelector('input');
    const sync = () => {
      other.hidden = Boolean(select?.value);
      typed.required = !other.hidden;
    };
    select?.addEventListener('change', () => { sync(); if (!other.hidden) typed.focus(); });
    const number = el('input', { name: 'number', required: true, maxlength: 60, value: draft.number, placeholder: '1234', autocomplete: 'off' });
    const year = el('input', { name: 'year', required: true, maxlength: 4, pattern: '(19|20)[0-9]{2}', title: 'Four digits, such as 2026', inputmode: 'numeric', value: draft.year, autocomplete: 'off' });
    // A whole case number pasted here goes to its right places.
    number.addEventListener('input', () => {
      const m = /^(.*?)[\s.-]*(?:\bNos?\b\.?)?\s*(\d{1,7})\s*(?:\/|-|\bof\b)\s*((?:19|20)\d{2})\s*$/i.exec(number.value);
      if (!m) return;
      const [, type, n, y] = m;
      number.value = n;
      year.value = y;
      if (!letters(type)) return;
      const same = types.find(([printed, meaning]) => [letters(printed), letters(meaning)].includes(letters(type)));
      if (select) select.value = same?.[0] ?? '';
      typed.value = same ? '' : type.trim();
      sync();
    });
    const step = form({}, [
      seatField(), select ? el('label', {}, 'Case type', select) : null, other,
      el('div', { class: 'pair' }, el('label', {}, 'Number', number), el('label', {}, 'Year', year)),
      el('p', { class: 'hint' }, 'You can also paste the whole number, such as W.P.(C) No. 445 / 2026.'),
      ends(chooseCourt, 'Continue'),
    ], async ({ seat = '' }) => {
      Object.assign(draft, { seat, type: select?.value || typed.value.trim(), number: number.value.trim(), year: year.value.trim() });
      if (!/^\d{1,7}$/.test(draft.number)) throw new Error('Write just the digits of the number, such as 1234.');
      if (!letters(draft.type)) throw new Error('Write the case type, such as W.P.(C).');
      draft.caseNumber = `${draft.type} ${Number(draft.number)}/${draft.year}`;
      writeDetails();
    });
    sync();
    show(2, 'What is the case number?', chosen(), withError(step, problem));
  }

  function writeDetails() {
    const { orders } = court(draft.court);
    const step = form({}, [
      input('Client or short title (optional)', { name: 'title', maxlength: 200, value: draft.title, autocomplete: 'off' }),
      orders ? input('CNR (optional)', { name: 'cnr', maxlength: 40, value: draft.cnr, placeholder: 'DLHC010123452026', autocomplete: 'off' }) : null,
      orders ? el('p', { class: 'hint' }, 'The court’s 16-character number for the case. Peshi needs it to get orders, and you can add it later.') : null,
      ends(() => { Object.assign(draft, Object.fromEntries(new FormData(step))); writeNumber(); }, 'Add case'),
    ], async (body) => { Object.assign(draft, body); await save(); });
    show(3, 'Anything to add?', chosen(), step);
  }

  // Both ways end here.

  async function save() {
    let id;
    try {
      const { caseNumber, seat, cnr, title, searchId } = draft;
      ({ id } = await call('POST', '/matters', { court: draft.court, caseNumber, seat, cnr, title, ...(searchId ? { searchId } : {}) }));
    } catch (err) {
      const aboutNumber = err.status === 409 || (err.status === 400 && !/CNR/.test(err.message));
      if (!aboutNumber || !draft.number) throw err;
      return writeNumber(err.message);
    }
    // The court has already answered for this case, so its orders need no second captcha.
    if (draft.orders) search = { matterId: id, searchId: draft.searchId, orders: draft.orders, error: null };
    await load(true);
    return added(id);
  }

  function added(id) {
    const next = state.hearings.find((h) => h.matter_id === id);
    const text = next ? `It is listed ${relativeDay(next.list_date)}: ${[roomName(next.court_room), `Item ${next.item_no}`].filter(Boolean).join(', ')}.`
      : court(draft.court).causeList ? 'It is not on the lists read so far. Peshi checks twice a day and shows it here when it is.'
        : 'Peshi cannot read this court’s cause lists. You can keep notes, a next date and orders in the case.';
    const { unread } = court(draft.court);
    show(0, 'Case added.', chosen(), el('p', {}, text), unread && (!unread.seat || unread.seat === draft.seat) ? unreadNote(court(draft.court)) : null,
      draft.orders?.length ? el('p', { class: 'after' }, `The court has ${plural(draft.orders.length, 'order')}. Open the case to read or save them.`) : null,
      el('div', { class: 'actions ends' },
        el('button', { type: 'button', onclick: chooseWay }, 'Add another'),
        el('button', { type: 'button', class: 'primary', onclick: () => { dialog.close(); location.hash = `#/cases/${id}`; } }, 'Open case')));
  }

  dialog.addEventListener('close', () => { dialog.replaceChildren(); void route(); }, { once: true });
  dialog.showModal();
  chooseWay();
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
  const { causeList, unread } = court(m.court);
  const last = state.lists.find((l) => l.court === m.court)?.checkedAt;
  const covered = causeList && !(unread && m.caseNumber.endsWith(unread.seat));
  return panel('Listings',
    m.history.length ? el('ul', { class: 'rows' }, m.history.map((h) => el('li', {},
      el('div', {},
        el('p', { class: 'strong' }, [shortDay(h.list_date), roomName(h.court_room), `Item ${h.item_no}`].filter(Boolean).join(' · ')),
        el('p', { class: 'muted' }, [h.judges, h.stage, h.list_title].filter(Boolean).join(' · '))),
      h.list_date >= state.today ? external(h.url, isFile(h.url) ? 'PDF' : 'Court’s page', { class: 'button small' }) : null)))
      : el('p', { class: 'muted' }, covered ? 'Not on a list since you added it. Listings are kept here from now on.' : 'Peshi cannot watch the lists for this case.'),
    covered ? null : unreadNote(court(m.court)),
    covered && !m.archived ? el('div', { class: 'actions after' }, el('button', { type: 'button', onclick: act(async (button) => {
      button.textContent = 'Reading the court’s lists…';
      const here = location.hash;
      const read = await readNow(m.court).finally(() => { button.textContent = 'Check now'; });
      if (!read) say(button, 'Checked minutes ago');
      else if (location.hash === here) await route();
    }) }, 'Check now'), el('span', { class: 'muted' }, last ? `Checked ${time(last)}` : '')) : null);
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
  $('add').close();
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
