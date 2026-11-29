const assert = require('node:assert/strict');
const test = require('node:test');
const handler = require('../api/listings');

async function request(url) {
  const headers = {};
  const res = {
    setHeader(name, value) { headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { return { statusCode: this.statusCode, headers, body }; },
  };
  return handler({ method: 'GET', url }, res);
}

test('public pages expose only listing facts, reject test data, and bound billable requests', async t => {
  const previousKey = process.env.REALESTATEAPI_KEY;
  process.env.REALESTATEAPI_KEY = 'fixture';
  t.after(() => {
    if (previousKey === undefined) delete process.env.REALESTATEAPI_KEY;
    else process.env.REALESTATEAPI_KEY = previousKey;
  });

  const match = {
    id: '100', mlsActive: true, mlsStatus: 'Active', mlsType: 'ForSale',
    address: { street: 'Example Street', city: 'Charleston', county: 'Charleston', state: 'SC' },
    bedrooms: 2, bathrooms: 1.5, propertyUse: 'Condominium', estimatedValue: 100000,
    owner1FirstName: 'sensitive fixture', lenderName: 'sensitive fixture',
  };
  let live = 'true';
  const calls = t.mock.method(global, 'fetch', async (url, options) => {
    const query = JSON.parse(options.body);
    assert.equal(url, 'https://api.realestateapi.com/v2/PropertySearch');
    assert.equal(query.mls_active, true);
    assert.deepEqual(query.and[0].or.map(geo => geo.county), ['Charleston', 'Berkeley', 'Dorchester']);
    const data = query.count ? {} : { data: [
      match,
      { ...match, id: '101', mlsActive: false },
      { ...match, id: '102', address: { ...match.address, county: 'Richland' } },
    ] };
    return Response.json({ live, resultCount: 15, ...data });
  });

  const invalid = await request('/api/listings?page=01');
  assert.equal(invalid.statusCode, 400);
  assert.equal(calls.mock.callCount(), 0);

  const beyondLast = await request('/api/listings?page=100');
  assert.equal(beyondLast.statusCode, 404);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(JSON.parse(calls.mock.calls[0].arguments[1].body).count, true);

  const first = await request('/api/listings?page=1');
  assert.equal(first.statusCode, 200);
  assert.match(first.headers['Vercel-CDN-Cache-Control'], /s-maxage=\d+/);
  assert.equal(first.body.total, 15);
  assert.equal(first.body.hasMore, true);
  assert.deepEqual(first.body.listings.map(record => record.id), ['100']);
  assert.equal(first.body.listings[0].price, null);
  assert.deepEqual(first.body.listings[0].photos, []);
  assert.doesNotMatch(JSON.stringify(first.body), /sensitive fixture|estimatedValue|mortgage|owner1/i);

  const second = await request('/api/listings?page=2');
  assert.equal(second.body.hasMore, false);
  const query = JSON.parse(calls.mock.calls.at(-1).arguments[1].body);
  assert.deepEqual([query.size, query.resultIndex], [12, 12]);

  const callCount = calls.mock.callCount();
  assert.equal((await request('/api/listings?page=3')).statusCode, 404);
  assert.equal(calls.mock.callCount(), callCount);

  live = false;
  const demo = await request('/api/listings');
  assert.equal(demo.statusCode, 503);
  assert.equal(demo.headers['Cache-Control'], 'no-store');
  assert.doesNotMatch(JSON.stringify(demo.body), /sensitive fixture|Example Street/);
});
