import assert from 'node:assert/strict';
import test from 'node:test';
import { createInfoPages, documentBody } from '../src/infopages.js';

test('site documents are escaped text with headings', () => {
  assert.equal(documentBody('# Rules\n\nBe <b>nice</b>\nalways'), '<h3>Rules</h3><p>Be &lt;b&gt;nice&lt;/b&gt;<br>always</p>');
});

test('transactions list free purchases in pages', async () => {
  const purchases = Array.from({ length: 25 }, (_, i) => ({ at: 0, item: { kind: 'asset', id: i + 1, name: `<${i}>` } }));
  const handle = createInfoPages({ market: { purchases: () => purchases }, templates: { pages: {} }, json: (res, status, body) => Object.assign(res, { status, body }), form: async (req) => new URLSearchParams(req.form), www: 'http://w', config: { newsFile: '/none/news.json' } });
  const call = async (name, form) => {
    const res = {};
    return (await handle({ method: 'POST', form }, res, `/my/money.aspx/${name}`, { id: 1 }, new Map())) ? JSON.parse(res.body.d) : null;
  };
  const first = await call('getmytransactions', { transactiontype: 'purchase', startindex: 0 });
  assert.equal(first.Data.length, 20);
  assert.equal(JSON.parse(first.Data[0]).Item_Name, '&lt;0&gt;');
  assert.equal((await call('getmytransactions', { transactiontype: 'purchase', startindex: 20 })).Data.length, 5);
  assert.equal((await call('getmytransactions', { transactiontype: 'sale', startindex: 0 })).Data.length, 0);
  assert.equal((await call('getsummary', { timeperiod: 'constructor' })).HasCurrencyOperationError, true);
  assert.equal(await call('other', {}), null);
});
