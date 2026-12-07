const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, '../app/src/main/assets/chapter-surface.js'), 'utf8'), context);

function text(data) { return { nodeType: 3, nodeName: '#text', data }; }
function node(nodeName, ...childNodes) {
  childNodes.forEach((item, i) => { item.nextSibling = childNodes[i + 1] || null; });
  return { nodeType: 1, nodeName, childNodes };
}

test('chapter text retains authored whitespace, literal markup, partial inline fragments and empty paragraphs', () => {
  const empty = () => node('DIV', node('BR'));
  const editor = node('DIV', empty(), node('DIV', text('　书  '), node('SPAN', text('页 🍂'))),
    empty(), node('DIV', text('<br>\t ')), empty(), empty());
  assert.equal(context.wrSurfaceText(editor), '\n　书  页 🍂\n\n<br>\t \n\n');
  // After replacing a full selection Chromium may leave a bare first line.
  assert.equal(context.wrSurfaceText(node('DIV', node('BR'), node('DIV', text('甲')))), '\n甲');
  assert.equal(context.wrSurfaceText(node('DIV', text('甲'), node('DIV', text('乙')))), '甲\n乙');
  assert.equal(context.wrSurfaceText(node('DIV', node('BR'))), '');
});
