const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');

const read = (name) => readFileSync(join(__dirname, '../../miniprogram', name), 'utf8');
const graphModule = compileFunction(read('pages/first/atlas.js'), ['module', 'require', 'wx']);
const engine = { exports: {} };
compileFunction(read('engine.js'), ['module'])(engine);
const key = 'running-world-atlas';
const event = (dataset = {}) => ({ currentTarget: { dataset } });
const note = (title) => ({ title, body: '测试笔记', parent: 'run' });

function mount(initial = {}, account) {
  const state = { storage: structuredClone(initial), writes: [], notices: [], account };
  const wx = {
    getStorageSync(k) {
      return structuredClone(state.storage[k]);
    },
    setStorageSync(k, value) {
      if (state.full) throw Error('full');
      state.writes.push(k);
      state.storage[k] = structuredClone(value);
    },
    showToast(o) {
      state.notices.push(o.title);
    },
    showModal(o) {
      state.dialog = o;
    },
  };
  const mod = {};
  graphModule(mod, () => engine.exports, wx);
  const page = {
    ...mod.exports.methods,
    data: { ...mod.exports.graphData, top: 44, bar: 44 },
    setData(changes) {
      Object.assign(this.data, changes);
    },
    visit(id) {
      state.visited = id;
    },
  };
  if (account) page.storageKey = (k) => state.account + '/' + k;
  page.setup();
  return { page, state };
}

test('new notes survive a failed save and resize as a draft, then save exactly once', () => {
  const { page, state } = mount();
  page.editNode(event());
  page.setData({ editTitle: '预备练习', editBody: '记录要点', editColor: '#abcdef' });
  state.full = true;
  page.saveNode();
  assert.match(state.notices.at(-1), /保存失败/);
  assert.equal(page.graph.notes.length, 0);
  assert.equal(
    page.data.nodes.some((n) => n.note),
    false,
  );
  assert.deepEqual(state.storage, {});
  page.setup();
  assert.equal(page.data.editing, true);
  assert.equal(page.data.editTitle, '预备练习');
  assert.equal(page.data.editBody, '记录要点');
  state.full = false;
  page.saveNode();
  page.saveNode();
  assert.equal(page.data.editing, false);
  assert.deepEqual(state.writes, [key]);
  const reopened = mount(state.storage).page;
  assert.deepEqual(reopened.graph.notes, [{ title: '预备练习', body: '记录要点', parent: 'run' }]);
  assert.equal(reopened.graph.styles.note0.color, '#abcdef');
});

test('edit and delete failures do not change notes or shift their saved positions', () => {
  const stored = {
    notes: [note('一'), note('二')],
    styles: { note0: { color: 'red' }, note1: { color: 'blue' } },
    mobile: { note0: [0.2, 0.3], note1: [0.8, 0.7] },
    desktop: { note0: [0.5, 0.2], note1: [0.3, 0.4] },
    positions: { fullnote0: [20, 30], fullnote1: [80, 70], minenote1: [50, 60] },
    skin: 1,
  };
  const { page, state } = mount({ [key]: stored });
  page.editNode(event({ node: 'note0' }));
  page.setData({ editTitle: '临时修改', editSize: 43 });
  state.full = true;
  page.saveNode();
  assert.deepEqual(page.graph, stored);
  assert.equal(page.data.editTitle, '临时修改');
  page.deleteNode();
  state.dialog.success({ confirm: true });
  assert.equal(page.data.editing, true);
  assert.deepEqual(page.graph, stored);
  assert.deepEqual(state.storage[key], stored);
  state.full = false;
  page.deleteNode();
  state.dialog.success({ confirm: true });
  state.dialog.success({ confirm: true });
  assert.deepEqual(state.writes, [key]);
  assert.deepEqual(page.graph.notes, [note('二')]);
  assert.deepEqual(page.graph.styles, { note0: { color: 'blue' } });
  assert.deepEqual(page.graph.positions, { fullnote0: [80, 70], minenote0: [50, 60] });
  assert.deepEqual(page.graph.mobile, { note0: [0.8, 0.7] });
  assert.deepEqual(page.graph.desktop, { note0: [0.3, 0.4] });
  assert.deepEqual(state.storage[key], page.graph);
});

test('drag preview, focus, simple mode, avatar and layout reset revert if storage rejects the write', () => {
  const { page, state } = mount();
  const node = () => page.data.nodes.find((n) => n.id === 'run');
  const before = structuredClone(node());
  const drag = () => {
    page.touchStart({ target: { dataset: { node: 'run' } }, touches: [{ clientX: 150, clientY: 290 }] });
    page.dragMap({ touches: [{ clientX: 70, clientY: 120 }] });
    assert.notEqual(node().x, before.x);
    page.endDrag();
  };
  state.full = true;
  drag();
  assert.deepEqual(node(), before);
  assert.deepEqual(page.graph.positions, {});
  assert.deepEqual(page.graph.mobile, {});
  page.guideOpen();
  page.setFocus(event({ to: 'strength' }));
  assert.equal(state.visited, undefined);
  assert.equal(page.data.guide, true);
  assert.equal(page.data.focus, 'run');
  page.setMode(event({ mode: 'full' }));
  page.setMode(event({ mode: 'simple' }));
  page.skinNext();
  assert.equal(page.data.mode, 'home');
  assert.equal(page.data.simple, false);
  assert.equal(page.data.skin, 0);
  state.full = false;
  drag();
  const saved = structuredClone(page.graph);
  state.full = true;
  page.zoomBy(event({ step: 0.15 }));
  page.resetLayout();
  state.dialog.success({ confirm: true });
  assert.equal(page.data.zoom, 1.15);
  assert.deepEqual(page.graph, saved);
  assert.deepEqual(state.storage[key], saved);
});

test('a pending dialog or stale editor cannot write a previous account into the active account', () => {
  const one = 'alpha/' + key,
    two = 'beta/' + key;
  const { page, state } = mount(
    { [one]: { notes: [note('甲')], styles: {} }, [two]: { notes: [note('乙')], styles: {} } },
    'alpha',
  );
  page.searchAtlas(event());
  page.editNode(event({ node: 'note0' }));
  page.deleteNode();
  state.account = 'beta';
  page.saveNode();
  assert.equal(state.writes.length, 0);
  page.setup();
  assert.equal(page.data.editing, false);
  assert.equal(page.data.editBody, '');
  assert.deepEqual(page.data.results, []);
  page.editNode(event({ node: 'note0' }));
  state.dialog.success({ confirm: true });
  assert.deepEqual(page.graph.notes, [note('乙')]);
  page.setData({ editTitle: '新乙' });
  page.saveNode();
  assert.deepEqual(state.writes, [two]);
  assert.equal(state.storage[two].notes[0].title, '新乙');
  assert.equal(state.storage[one].notes[0].title, '甲');
  assert.equal(state.storage[key], undefined);
});

test('a damaged graph can be opened in default view but never overwritten until recovered', () => {
  const graph = { notes: [note('保留')], styles: {}, mobile: { run: 'bad' } };
  const { page, state } = mount({ [key]: graph });
  page.skinNext();
  assert.deepEqual(state.storage[key], graph);
  assert.deepEqual(state.writes, []);
  state.storage[key].mobile = {};
  page.setup();
  page.skinNext();
  assert.equal(state.storage[key].notes[0].title, '保留');
  assert.equal(state.storage[key].skin, 1);
});
