// Narrows the crate tree to crates whose name matches the filter, with the crates above and under them
const filter = document.getElementById('crate-filter');
const tree = document.getElementById('crates');
// Kept across the page's own refreshes
const FILTER_KEY = 'admin-crate-filter';
const OPENED_KEY = 'admin-opened-crates';
const TICKED_KEY = 'admin-ticked-crates';

const kept = (key) => new Set(JSON.parse(sessionStorage.getItem(key) ?? '[]'));

const keep = (key, ids, id, wanted) => {
  ids[wanted ? 'add' : 'delete'](id);
  sessionStorage.setItem(key, JSON.stringify([...ids]));
};

const opened = kept(OPENED_KEY);
const ticked = kept(TICKED_KEY);

/** Shows `item` if it, a crate above it (`shown`) or one under it matches, and returns whether it or one under it does */
const narrow = (item, words, shown) => {
  const name = item.dataset.name.toLowerCase();
  const named = words.every((word) => name.includes(word));
  const under = item.querySelector(':scope > details');
  const matchesUnder = under ? [...under.querySelector(':scope > ul').children].map((child) => narrow(child, words, shown || named)).includes(true) : false;
  item.hidden = !(shown || named || matchesUnder);
  if (under) {
    under.open = (words.length > 0 && matchesUnder) || opened.has(item.dataset.id);
  }
  return named || matchesUnder;
};

const apply = () => {
  sessionStorage.setItem(FILTER_KEY, filter.value);
  const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const item of tree.querySelectorAll(':scope > ul > li')) {
    narrow(item, words, false);
  }
};

if (filter && tree) {
  filter.value = sessionStorage.getItem(FILTER_KEY) ?? '';
  apply();
  filter.addEventListener('input', apply);
  tree.addEventListener('click', (event) => {
    const under = event.target.closest('summary')?.parentElement;
    if (under) {
      // A click comes before the toggle it causes
      keep(OPENED_KEY, opened, under.parentElement.dataset.id, !under.open);
    }
  });
}

for (const form of document.querySelectorAll('.action-form')) {
  const { crateId, under } = form.elements;
  if (under) {
    under.checked = ticked.has(crateId.value);
    under.addEventListener('change', () => keep(TICKED_KEY, ticked, crateId.value, under.checked));
  }
  form.addEventListener('submit', (event) => {
    const { confirm: alone, confirmUnder } = event.submitter.dataset;
    const question = under?.checked ? confirmUnder : alone;
    if (question && !confirm(question)) {
      event.preventDefault();
    } else if (under) {
      keep(TICKED_KEY, ticked, crateId.value, false);
    }
  });
}
