const grid = document.querySelector('#listing-grid');
const resultsLabel = document.querySelector('#results-label');
const note = document.querySelector('#feed-note');
const pagination = document.querySelector('#pagination');
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const retry = document.querySelector('#retry');
const dialog = document.querySelector('#listing-dialog');
const detailContent = document.querySelector('#detail-content');
const money = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0
});
const numbers = new Intl.NumberFormat('en-US');
let currentPage = 0;
let currentListings = [];
let requestNumber = 0;
let openId = '';

function el(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text != null) item.textContent = text;
  return item;
}

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

function numeric(value) {
  return hasValue(value) && Number.isFinite(Number(value));
}

function displayPrice(listing) {
  return numeric(listing.price) && Number(listing.price) > 0 ? money.format(listing.price) : 'Price unavailable';
}

function locationLine(listing) {
  return [[listing.city, listing.state].filter(Boolean).join(', '), listing.zip].filter(Boolean).join(' ');
}

function readableType(value) {
  if (!value) return '';
  if (value === 'SFR') return 'Single-family residence';
  const words = String(value).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function facts(listing) {
  return [['Bedrooms', 'bd', listing.beds], ['Bathrooms', 'ba', listing.baths], ['Area', 'sq ft', listing.sqft]]
    .filter(([, , value]) => numeric(value) && Number(value) > 0);
}

function cardFacts(listing) {
  const row = el('div', 'facts');
  for (const [label, shortLabel, value] of facts(listing)) {
    const entry = el('span', '', numbers.format(value) + ' ' + shortLabel);
    entry.setAttribute('aria-label', numbers.format(value) + ' ' + (label === 'Area' ? 'square feet' : label.toLowerCase()));
    row.append(entry);
  }
  return row;
}

function propertyLabel(listing) {
  return [...new Set([listing.status, listing.listingType || listing.mlsType || listing.propertyType].map(readableType).filter(Boolean))].join(' · ') || 'Property listing';
}

function attribution(listing) {
  return [listing.listingAgent, listing.listingOffice].filter(Boolean).join(' · ');
}

function listingURL(page, id) {
  const url = new URL(location.href);
  if (page > 1) url.searchParams.set('page', String(page));
  else url.searchParams.delete('page');
  if (id) url.searchParams.set('listing', id);
  else url.searchParams.delete('listing');
  url.hash = 'listings';
  return url;
}

function listingLink(listing) {
  const link = el('a', 'detail-link', 'View listing');
  link.href = listingURL(currentPage, listing.id).href;
  link.setAttribute('aria-label', link.textContent + ' for ' + (listing.address || locationLine(listing)));
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState({listingOverlay: true}, '', link.href);
    showDetails(listing);
  });
  return link;
}

function makeCard(listing) {
  const card = el('article', 'listing-card');
  const priceBlock = el('div');
  priceBlock.append(el('p', 'card-label', propertyLabel(listing)), el('p', 'price', displayPrice(listing)));
  const addressBlock = el('div');
  addressBlock.append(el('h3', '', listing.address || 'Address unavailable'), el('p', 'locality', locationLine(listing)));
  const byline = attribution(listing);
  if (byline) addressBlock.append(el('p', 'credit', 'Listed by ' + byline));
  card.append(priceBlock, addressBlock, cardFacts(listing), listingLink(listing));
  return card;
}

function showDetails(listing) {
  const info = el('section', 'detail-info');
  const heading = el('h2', '', listing.address || 'Address unavailable');
  heading.id = 'detail-title';
  info.append(el('p', 'detail-label', propertyLabel(listing)), heading,
    el('p', 'locality', locationLine(listing)), el('p', 'price', displayPrice(listing)));
  const details = el('dl', 'detail-facts');
  const entries = facts(listing).map(([label, , value]) => [label, numbers.format(value) + (label === 'Area' ? ' sq ft' : '')]);
  if (listing.propertyType) entries.push(['Property type', readableType(listing.propertyType)]);
  if (numeric(listing.yearBuilt) && Number(listing.yearBuilt) > 0) entries.push(['Year built', listing.yearBuilt]);
  if (numeric(listing.lotSqft) && Number(listing.lotSqft) > 0) entries.push(['Parcel size', numbers.format(listing.lotSqft) + ' sq ft']);
  if (listing.neighborhood) entries.push(['Neighborhood', listing.neighborhood]);
  if (listing.listDate) {
    const date = new Date(String(listing.listDate).slice(0, 10) + 'T12:00:00');
    if (!Number.isNaN(date.getTime())) entries.push(['Listed on', date.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'})]);
  }
  for (const [label, value] of entries) {
    const item = el('div');
    item.append(el('dt', '', label), el('dd', '', value));
    details.append(item);
  }
  if (entries.length) info.append(details);
  if (listing.description) info.append(el('p', 'detail-description', listing.description));
  if (attribution(listing)) info.append(el('p', 'credit', 'Listed by ' + attribution(listing)));
  if (listing.source) info.append(el('p', 'detail-fineprint', 'Listing data from ' + listing.source + ', updated weekly.'));
  detailContent.replaceChildren(info);
  openId = String(listing.id);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function syncDetails() {
  const id = new URL(location.href).searchParams.get('listing');
  if (id && id !== openId) {
    const listing = currentListings.find(item => String(item.id) === id);
    if (listing) showDetails(listing);
    else if (currentListings.length) {
      if (dialog.open) dialog.close();
      note.textContent = 'This listing is no longer on this page. Browse the current results below.';
      note.hidden = false;
    }
  } else if (!id && dialog.open) dialog.close();
}

function requestedPage() {
  const page = Number(new URL(location.href).searchParams.get('page'));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

async function loadListings(page) {
  const request = ++requestNumber;
  resultsLabel.textContent = 'Loading listings…';
  grid.setAttribute('aria-busy', 'true');
  previous.disabled = next.disabled = retry.disabled = true;
  note.hidden = true;
  let result;
  let outOfRange = false;
  try {
    const response = await fetch('/api/listings?page=' + page, {headers: {Accept: 'application/json'}});
    outOfRange = page > 1 && (response.status === 404 || response.status === 400);
    if (!response.ok) throw new Error('Listing page unavailable');
    const data = await response.json();
    if (!Array.isArray(data.listings)) throw new Error('Invalid listing data');
    result = data;
  } catch {
    // Present a retry for temporary errors and a way home for an expired page.
  }
  if (request !== requestNumber) return;
  currentPage = page;
  currentListings = result?.listings || [];
  grid.replaceChildren(...currentListings.map(makeCard));
  grid.setAttribute('aria-busy', 'false');
  pagination.hidden = !result || (page === 1 && !result.hasMore);
  previous.disabled = page === 1;
  next.disabled = !result?.hasMore;
  retry.hidden = Boolean(result) || outOfRange;
  retry.disabled = false;
  document.querySelector('#first-page').hidden = !outOfRange;
  document.querySelector('#page-number').textContent = 'Page ' + numbers.format(page);
  note.hidden = false;

  if (!result) {
    resultsLabel.textContent = outOfRange ? 'Page unavailable' : 'Listings unavailable';
    note.textContent = outOfRange
      ? 'This page is outside the current listing results.'
      : 'We couldn’t load the Charleston-area listings. Please try again.';
    return;
  }
  resultsLabel.textContent = numbers.format(result.total) + (Number(result.total) === 1 ? ' property' : ' properties');
  note.textContent = currentListings.length
    ? 'Property data from RealEstateAPI, updated weekly.'
    : Number(result.total) === 0
      ? 'The feed currently reports no active listings in these three counties.'
      : 'There are no current listings on this page.';
  syncDetails();
}

function changePage(page) {
  history.pushState(null, '', listingURL(page));
  loadListings(page);
  document.querySelector('#listings').scrollIntoView({block: 'start', behavior: 'instant'});
}

previous.onclick = () => changePage(currentPage - 1);
next.onclick = () => changePage(currentPage + 1);
retry.onclick = () => loadListings(currentPage);
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
dialog.addEventListener('close', () => {
  const id = new URL(location.href).searchParams.get('listing');
  if (id && id === openId) {
    if (history.state?.listingOverlay) history.back();
    else history.replaceState(null, '', listingURL(currentPage));
  }
  openId = '';
});
window.addEventListener('popstate', () => {
  if (requestedPage() === currentPage) syncDetails();
  else loadListings(requestedPage());
});
loadListings(requestedPage());
