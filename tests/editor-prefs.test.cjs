const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../app/src/main/assets/editor-layout.js'), 'utf8'));
const defaults = {size:18, leading:1.9, ink:'graphite', indent:true, numbers:true};

function openEditor(records = new Map()) {
  const state = {account:'first', full:false};
  const app = vm.createContext({
    document: {querySelector:() => null},
    acLocalKey: key => key + ':' + state.account,
    acRead: (key, fallback) => records.has(key) ? JSON.parse(records.get(key)) : fallback,
    acStore: (key, value) => {
      if (state.full) throw Error('storage full');
      records.set(key, JSON.stringify(value));
    }
  });
  script.runInContext(app);
  return {app, state, prefs:() => ({...app.wrEditorPrefs()})};
}

test('editor layout survives restart, is scoped to the author and leaves manuscript bytes intact', () => {
  const manuscript = JSON.stringify({version:1, books:[{chapters:[{body:'　原有缩进\n\n末行  '}]}], trash:[]});
  const records = new Map([['manuscripts-v1:first', manuscript]]);
  const {app,state,prefs} = openEditor(records);
  assert.deepEqual(prefs(), defaults);
  const chosen = {size:22, leading:2.2, ink:'pine', indent:false, numbers:false};
  for (const [key,value] of Object.entries(chosen)) app.wrSetEditorPref(key, value);
  assert.deepEqual(prefs(), chosen);
  assert.equal(records.get('manuscripts-v1:first'), manuscript);
  assert.deepEqual([...records.keys()].sort(), ['manuscripts-v1:first', 'writer-layout-v1:first']);
  state.account = 'second';
  assert.deepEqual(prefs(), defaults);
  app.wrSetEditorPref('ink', 'umber');
  state.account = 'first';
  assert.deepEqual(openEditor(records).prefs(), chosen);
  assert.deepEqual(prefs(), chosen);
});

test('corrupt and unsupported layout values fall back to readable defaults', () => {
  for (const raw of ['broken JSON', 'null', '{"size":-6,"leading":0,"ink":"url(x)","indent":"false","numbers":1}']) {
    const records = new Map([['writer-layout-v1:first', raw]]);
    assert.deepEqual(openEditor(records).prefs(), defaults);
  }
  const records = new Map([['writer-layout-v1:first', '{"size":22,"ink":"unknown"}']]);
  const {app,prefs} = openEditor(records);
  assert.deepEqual(prefs(), {...defaults, size:22});
  assert.equal(app.wrSetEditorPref('ink', 'unknown'), false);
  assert.equal(records.get('writer-layout-v1:first'), '{"size":22,"ink":"unknown"}');
});

test('an unsuccessful settings write keeps the applied and stored settings consistent', () => {
  const records = new Map();
  const {app,state,prefs} = openEditor(records);
  app.wrSetEditorPref('size', 20);
  const before = prefs();
  state.full = true;
  assert.equal(app.wrSetEditorPref('size',22), false);
  assert.deepEqual(prefs(),before);
  assert.deepEqual(openEditor(records).prefs(),before);
});
