import assert from 'node:assert/strict';
import test from 'node:test';
import { documentBody } from '../src/infopages.js';

test('site documents are escaped text with headings', () => {
  assert.equal(documentBody('# Rules\n\nBe <b>nice</b>\nalways'), '<h3>Rules</h3><p>Be &lt;b&gt;nice&lt;/b&gt;<br>always</p>');
});
