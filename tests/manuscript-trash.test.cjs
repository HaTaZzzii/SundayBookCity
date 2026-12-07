const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = new vm.Script(fs.readFileSync(path.join(__dirname, '../app/src/main/assets/write.js'), 'utf8'));
function library(bookNames, chapters) {
  const books = bookNames.map(name => ({
    id: 'wr-' + name, title: name, author: '作者', color: 'teal',
    chapters: chapters.map(c => ({ id: 'wr-' + name + c, title: c, body: name + c })),
  }));
  let record = JSON.stringify({ version: 1, books, trash: [] });
  const app = vm.createContext({
    Android: { loadData: () => record, saveData: (_, value) => { record = value; return true; } },
    acLocalKey: key => key, crypto: webcrypto, go() {}, pages: {}, window: {},
  });
  source.runInContext(app);
  app.wrSwitchUser();
  const state = () => JSON.parse(record);
  return {
    app, state,
    removeBook(name) { app.wrRemove('book', 'wr-' + name); },
    removeChapter(name, c) { app.wrOpenBook('wr-' + name); app.wrRemove('chapter', 'wr-' + name + c); },
    restore(id) {
      const entry = state().trash.find(t => t.item.id === 'wr-' + id);
      assert.ok(entry, 'expected deleted item ' + id);
      app.wrRestore(entry.id);
    },
    chapters(name) { return state().books.find(b => b.title === name).chapters.map(c => c.title); },
  };
}

function permutations(items) {
  if (!items.length) return [[]];
  return items.flatMap(item => permutations(items.filter(other => other !== item)).map(rest => [item, ...rest]));
}

test('restoring four deleted chapters in any order preserves the surviving directory and export order', () => {
  const original = ['A', 'B', 'C', 'D', 'E'];
  const orders = permutations(['A', 'B', 'D', 'E']);
  for (const deleted of orders) {
    for (const restored of orders) {
      const lib = library(['one'], original);
      for (const c of deleted) lib.removeChapter('one', c);
      const visible = new Set(['C']);
      for (const c of restored) {
        lib.restore('one' + c);
        visible.add(c);
        assert.deepEqual(lib.chapters('one'), original.filter(x => visible.has(x)));
      }
      const text = lib.app.wrExportText(lib.state().books[0]);
      assert.deepEqual(text.match(/one[A-E]/g), original.map(c => 'one' + c));
    }
  }
});

test('chapter and book positions survive a restart, repeated deletions and implicit parent restoration', () => {
  const lib = library(['one', 'two', 'three'], ['A', 'B', 'C']);
  lib.removeChapter('one', 'A');
  lib.removeChapter('two', 'B');
  lib.removeChapter('one', 'B');
  lib.restore('oneA');
  lib.removeChapter('one', 'A');
  lib.removeBook('one');
  lib.removeBook('two');
  lib.app.wrSwitchUser();
  lib.restore('oneB');
  lib.restore('twoB');
  lib.restore('oneA');
  assert.deepEqual(lib.state().books.map(b => b.title), ['one', 'two', 'three']);
  assert.deepEqual(lib.chapters('one'), ['A', 'B', 'C']);
  assert.deepEqual(lib.chapters('two'), ['A', 'B', 'C']);
  assert.equal(lib.state().trash.length, 0);
});
