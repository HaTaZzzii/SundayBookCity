const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const read = path => readFileSync(resolve(__dirname, '..', path));
const text = path => read(path).toString('utf8');

test('Launcher and AI use the original paths, including the page, sail and sun', () => {
  const master = text('brand/mark.svg');
  const vectors = text('app/src/main/res/drawable/launcher_logo.xml');
  const animation = text('app/src/main/assets/ai.js');
  const parts = [...master.matchAll(/<path fill="([^"]+)" d="([^"]+)"/g)];
  assert.equal(parts.length, 3);
  for (const [, color, path] of parts) {
    assert.ok(vectors.includes('android:fillColor="' + color + '" android:pathData="' + path + '"'));
    assert.ok(animation.includes('fill="' + color + '" d="' + path + '"'));
  }
  const icon = text('app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml');
  assert.match(icon, /<monochrome android:drawable="@drawable\/launcher_logo"/);
});

test('Brand images and page references are included in every distribution', () => {
  const mark = read('app/src/main/assets/logo.png');
  assert.deepEqual(mark, read('server/brand-logo.png'));
  for (const file of [mark, read('website/assets/brand.png')]) {
    assert.equal(file.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(file.readUInt32BE(16), file.readUInt32BE(20));
    assert.ok(file.readUInt32BE(16) >= 256);
  }
  for (const file of ['server/admin-login.html', 'server/admin.html'])
    assert.match(text(file), /<img [^>]*src="\/admin\/logo.png"/);
  assert.match(text('website/index.html'), /<img [^>]*src="assets\/brand.png"/);
  assert.match(text('app/src/main/assets/index.html'), /<img [^>]*src="logo.png"/);
});
