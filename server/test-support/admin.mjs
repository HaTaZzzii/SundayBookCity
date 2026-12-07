import assert from 'node:assert/strict';

export async function adminCookie(base, password) {
  const response = await fetch(base + '/admin/login', {
    method: 'POST',
    headers: {'content-type':'application/json'},
    body: JSON.stringify({username:'admin', password}),
  });
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true});
  return response.headers.get('set-cookie').split(';')[0];
}
