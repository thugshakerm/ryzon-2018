import assert from 'node:assert/strict';
import test from 'node:test';
import { createImageLists } from '../src/imagelists.js';

test('image lists answer in order, by JSONP, and refuse odd callbacks', () => {
  const user = (id, size) => (id === 1 ? { name: 'Ann', url: '/users/1', picture: `/p/${size}` } : null);
  const handle = createImageLists({ json: (res, status, body) => Object.assign(res, { status, body }), resolve: { avatar: user } });
  const call = (params) => {
    const res = { writeHead: (status) => Object.assign(res, { status }), end: (body) => Object.assign(res, { body }) };
    return handle({ method: 'GET' }, res, '/avatar-thumbnails', new Map(Object.entries(params))) && res;
  };
  const params = JSON.stringify([{ userId: '1', imageSize: 'tiny' }, { userId: 9 }, null]);
  const plain = call({ params });
  assert.equal(plain.body[0].thumbnailUrl, '/p/48');
  assert.deepEqual(plain.body.slice(1), [null, null]);
  assert.match(call({ params, jsoncallback: 'jQuery1_2' }).body, /^\/\*\*\/jQuery1_2\(\[/);
  assert.equal(call({ params, jsoncallback: 'alert(1)//' }).status, 400);
  assert.equal(call({ params: '{' }).status, 400);
});
