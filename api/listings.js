const PAGE_SIZE = 12;
const CACHE_SECONDS = 6 * 60 * 60;
const COUNTIES = ['Charleston', 'Berkeley', 'Dorchester'];
const SCOPE = 'Charleston, Berkeley, and Dorchester counties, SC';
const ENDPOINT = 'https://api.realestateapi.com/v2/PropertySearch';
const pending = new Map();
let inventory = { total: 0, expiresAt: 0 };

function text(value) {
  return typeof value === 'string' ? value.trim() || null : null;
}

function number(value) {
  if (typeof value !== 'number' && !text(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function enabled(value) {
  return value === true || text(value)?.toLowerCase() === 'true';
}

function publicListing(record) {
  const address = record?.address;
  const county = text(address?.county)?.toLowerCase().replace(/ county$/, '');
  if (text(address?.state)?.toUpperCase() !== 'SC' ||
      !COUNTIES.some(name => name.toLowerCase() === county) ||
      !enabled(record.mlsActive)) return null;

  const id = record.id ?? record.propertyId;
  if (!(text(id) || Number.isSafeInteger(id))) return null;

  // PropertySearch also includes owner identities, mortgages, and mailing addresses.
  // Build the public response explicitly, including only the property listing fields.
  return {
    id: String(id),
    address: text(address.street),
    city: text(address.city),
    state: 'SC',
    zip: text(address.zip),
    price: number(record.mlsListingPrice) || null,
    beds: number(record.bedrooms),
    baths: number(record.bathrooms),
    sqft: number(record.squareFeet) || null,
    propertyType: text(record.propertyUse) || text(record.propertyType),
    status: text(record.mlsStatus) || 'Active',
    description: null,
    photos: [],
    listDate: text(record.mlsListingDate),
    source: 'RealEstateAPI',
    listingAgent: null,
    listingOffice: null,
    listingType: text(record.mlsType),
    yearBuilt: number(record.yearBuilt) || null,
    lotSqft: number(record.lotSquareFeet) || null,
    neighborhood: text(record.neighborhood?.name),
  };
}

async function search(options) {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.REALESTATEAPI_KEY },
    body: JSON.stringify({
      state: 'SC',
      and: [{ or: COUNTIES.map(county => ({ county })) }],
      mls_active: true,
      ...options,
    }),
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Property search unavailable');
  const result = await response.json();
  const total = number(result.resultCount);
  if (!enabled(result.live) || !Number.isSafeInteger(total)) {
    throw new Error('Live inventory unavailable');
  }
  inventory = { total, expiresAt: Date.now() + CACHE_SECONDS * 1000 };
  return result;
}

function once(key, operation) {
  if (!pending.has(key)) {
    pending.set(key, operation().finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

async function getPage(page) {
  const offset = (page - 1) * PAGE_SIZE;
  // A cold instance needs only the count to reject out-of-range requests.
  // The first normal page request already gives us that count.
  if (page > 1) {
    if (inventory.expiresAt <= Date.now()) {
      await once('count', () => search({ count: true }));
    }
    if (offset >= inventory.total) return null;
  }

  return once(page, async () => {
    const result = await search({ size: PAGE_SIZE, resultIndex: offset });
    if (!Array.isArray(result.data)) throw new Error('Invalid listing page');
    const total = Number(result.resultCount);
    if (page > 1 && offset >= total) return null;
    return {
      listings: result.data.map(publicListing).filter(Boolean),
      page,
      pageSize: PAGE_SIZE,
      total,
      hasMore: offset + PAGE_SIZE < total,
      scope: SCOPE,
    };
  });
}

module.exports = async function listings(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET to browse listings.' });
  }

  const query = new URL(req.url, 'http://localhost').search;
  const page = query === '' ? 1 : Number(/^\?page=([1-9]\d*)$/.exec(query)?.[1]);
  // The provider's resultIndex is a signed 32-bit integer.
  if (!Number.isSafeInteger(page) || (page - 1) * PAGE_SIZE > 2147483647) {
    return res.status(400).json({ error: 'Use a positive whole page number.' });
  }
  if (!process.env.REALESTATEAPI_KEY) {
    return res.status(503).json({ error: 'The property feed is currently unavailable.' });
  }

  try {
    const data = await getPage(page);
    if (!data) return res.status(404).json({ error: 'This listing page does not exist.' });
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('Vercel-CDN-Cache-Control', `public, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=86400`);
    return res.status(200).json(data);
  } catch {
    return res.status(503).json({ error: 'The property feed is currently unavailable.' });
  }
};
