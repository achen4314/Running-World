// Render the same node IDs, connections and character art as the web atlas.
const { base, edges, catalog, charts, legacy, restorePrefs } = require('../../engine');
const nav = [
  ['home', '图谱'],
  ['run', '跑步'],
  ['test', '测试'],
  ['train', '训练'],
  ['report', '报告'],
  ['me', '记录'],
  ['profile', '我的'],
].map(([id, name]) => ({ id, name }));
const crew = ['run', 'test', 'train', 'strength', 'me', 'report', 'profile', 'learn', 'coach'];
const palette = ['#49c9ad', '#78adff', '#ba9af6', '#ffaa65', '#fa91af', '#c1e56a', '#60d4ee'];
const anchors = {
  tips: [17, 5],
  squat: [53, 6],
  import: [83, 7],
  camera: [15, 21],
  learn: [46, 20],
  test: [77, 24],
  video: [11, 40],
  library: [29, 32],
  run: [42, 45],
  coach: [72, 43],
  press: [90, 55],
  me: [15, 63],
  train: [46, 64],
  strength: [74, 69],
  plan: [17, 82],
  report: [48, 85],
  profile: [83, 89],
};
const key = 'running-world-atlas';
const graphKey = (page) => (page.storageKey ? page.storageKey(key) : key);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const graphData = {
  nav,
  links: base.map((n) => n[1]),
  palette,
  focus: 'run',
  mode: 'home',
  simple: false,
  zoom: 1,
  showSearch: false,
  results: [],
  keyword: '',
  editing: false,
  graphH: 440,
};
function setup() {
  const d = wx.getWindowInfo?.() || { windowWidth: 390, windowHeight: 844 };
  this.viewport = d;
  const owner = graphKey(this);
  if (this.graphKey !== owner) {
    this.suppress = 0;
    this.setData({
      editing: false,
      editId: '',
      editTitle: '',
      editBody: '',
      showSearch: false,
      results: [],
      keyword: '',
      guide: false,
      zoom: 1,
    });
  }
  this.graphKey = owner;
  this.gesture = null;
  try {
    this.graph = restorePrefs({ graph: wx.getStorageSync(owner) || { notes: [], styles: {} } }).graph;
    this.invalidGraph = false;
  } catch {
    this.invalidGraph = true;
    this.graph = { notes: [], styles: {} };
    wx.showToast({ title: '图谱读取异常，请重新打开或恢复备份', icon: 'none' });
  }
  this.graph.positions ||= {};
  this.graph.mobile ||= {};
  if (!this.graph.mode && this.graph.personal) this.graph.mode = 'mine';
  if (!Number.isInteger(this.graph.skin) || this.graph.skin < 0 || this.graph.skin > 11) this.graph.skin = 0;
  this.offset = [0, 0];
  this.setData({
    simple: !!this.graph.simple,
    mode: this.graph.mode || 'home',
    focus: this.graph.focus || 'run',
    skin: this.graph.skin || 0,
  });
  this.reflow();
}
function layout() {
  const { windowWidth: w, windowHeight: h } = this.viewport,
    k = w / 750;
  const bottom = this.viewport.safeArea ? Math.max(0, h - this.viewport.safeArea.bottom) : 0;
  const height = Math.max(315, h - this.data.top - this.data.bar - 385 * k - bottom);
  const { mode, simple, zoom } = this.data;
  const full = mode === 'full',
    personal = mode === 'mine';
  const R = full ? 1.46 : 1;
  const width = w * R,
    H = height * R;
  const coords = this.gesture?.preview || this.graph;
  const extra = this.graph.notes.map((n, i) => ['note' + i, n.title, 0, 0, 0, 0, 4]);
  const recent = [];
  for (const row of this.state?.reports || []) {
    if (!row.label || recent.some((r) => r.type === row.type && r.kind === row.kind)) continue;
    recent.push(row);
    if (recent.length === 2) break;
  }
  const list = base.concat(
    extra,
    recent.map((r, i) => ['recent:' + r.id, '↗ ' + r.label, 0, 0, i ? 72 : 23, i ? 49 : 11, 4]),
  );
  const points = {},
    nodes = [];
  const filter = new Set([
    this.data.focus,
    'coach',
    'train',
    'me',
    'profile',
    'report',
    'plan',
    'camera',
    'run',
    'test',
  ]);
  for (const [i, n] of list.entries()) {
    const [id, name] = n;
    const note = id.startsWith('note'),
      record = id.startsWith('recent:');
    const linked = this.graph.notes.some((n) => n.parent === id);
    if (!note && !record && !full && !linked && (!anchors[id] || (personal && !filter.has(id)))) continue;
    const isCrew = crew.includes(id) && (!simple || id === 'run');
    const saved =
      (mode === 'home' && coords.mobile[id]?.map((x) => 100 * x)) || coords.positions[mode + id];
    const pos = saved || (note ? [50, 50] : full || record || !anchors[id] ? n.slice(4, 6) : anchors[id]);
    const style = this.graph.styles[id] || {};
    const node = {
      id,
      name,
      i,
      x: (pos[0] * width) / 100,
      y: (pos[1] * H) / 100,
      color: style.color || palette[n[6]],
      size:
        (isCrew ? (id === 'run' ? 110 : 78) : crew.includes(id) ? 48 : 20) +
        clamp(Number(style.size || 20), 10, 52) -
        20,
      icon: isCrew ? '/art/' + (id === 'run' ? 'kit' + this.data.skin : id) + '.png' : '',
      note,
      hub: crew.includes(id),
      frozen: !!saved,
    };
    points[id] = node;
    nodes.push(node);
  }
  // Resolve label overlaps in dense views, retaining user positions.
  for (let step = 0; step < 32; step++)
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (const b of nodes.slice(0, i)) {
        const dx = a.x - b.x,
          dy = a.y - b.y;
        const mx = clamp((a.name.length + b.name.length) * 5.5 + 15, 62, 110),
          my = a.hub || b.hub ? 65 : 42;
        if (Math.abs(dx) > mx || Math.abs(dy) > my) continue;
        const sx = Math.sign(dx || (i % 2) - 0.5) * (mx - Math.abs(dx)) * 0.22,
          sy = Math.sign(dy || 1) * (my - Math.abs(dy)) * 0.26;
        if (!a.frozen) {
          a.x += sx;
          a.y += sy;
        }
        if (!b.frozen) {
          b.x -= sx;
          b.y -= sy;
        }
      }
      a.x = clamp(a.x, 36, width - 36);
      a.y = clamp(a.y, a.hub ? 28 : 12, H - (a.hub ? 52 : 30));
    }
  const paths = edges.map(([i, j]) => [base[i][0], base[j][0]]);
  this.graph.notes.forEach((n, i) => paths.push([n.parent, 'note' + i]));
  recent.forEach((r) => {
    const key = 'recent:' + r.id;
    paths.push(
      ['me', key],
      [points[r.type] ? r.type : r.kind === 'test' ? 'test' : r.kind === 'speed' ? 'strength' : 'run', key],
    );
  });
  const lines = paths
    .filter(([a, b]) => points[a] && points[b])
    .map(([a, b]) => {
      const { x, y } = points[a],
        dx = points[b].x - x,
        dy = points[b].y - y;
      return (
        'left:' +
        x +
        'px;top:' +
        y +
        'px;width:' +
        Math.hypot(dx, dy) +
        'px;transform:rotate(' +
        Math.atan2(dy, dx) +
        'rad)'
      );
    });
  this.width = width;
  this.height = H;
  this.setData({
    nodes,
    lines,
    graphH: height,
    netWidth: width,
    netHeight: H,
    netTransform:
      'translate(-50%,-50%) translate(' + this.offset[0] + 'px,' + this.offset[1] + 'px) scale(' + zoom + ')',
    percent: Math.round(zoom * 100),
  });
}
const methods = {
  setup,
  reflow: layout,
  saveGraph(next = this.graph, changes) {
    if (this.invalidGraph || this.graphKey !== graphKey(this)) {
      wx.showToast({ title: '请重新打开图谱或恢复备份', icon: 'none' });
      return false;
    }
    try {
      wx.setStorageSync(this.graphKey, next);
    } catch {
      wx.showToast({ title: '图谱保存失败，请检查空间后重试', icon: 'none' });
      return false;
    }
    this.graph = next;
    if (changes?.zoom === 1) this.offset = [0, 0];
    if (changes) this.setData(changes);
    this.reflow();
    return true;
  },
  setMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === 'simple') {
      const simple = !this.data.simple;
      this.saveGraph({ ...this.graph, simple }, { simple });
    } else {
      const next = this.data.mode === mode ? 'home' : mode;
      this.saveGraph({ ...this.graph, mode: next, personal: next === 'mine' }, { mode: next, zoom: 1 });
    }
  },
  resetLayout() {
    const original = this.graph;
    wx.showModal({
      title: '恢复默认布局？',
      content: '保留笔记、配色和训练记录。',
      success: ({ confirm }) => {
        if (!confirm || original !== this.graph) return;
        this.saveGraph({ ...original, mobile: {}, positions: {} }, { zoom: 1 });
      },
    });
  },
  zoomBy(e) {
    const step = Number(e.currentTarget.dataset.step);
    if (!step) this.offset = [0, 0];
    this.setData({ zoom: step ? clamp(this.data.zoom + step, 0.65, 2.6) : 1 });
    this.reflow();
  },
  touchStart(e) {
    const [a, b] = e.touches;
    this.gesture = {
      id: e.target.dataset.node,
      x: a.clientX,
      y: a.clientY,
      origin: this.offset.slice(),
      zoom: this.data.zoom,
      span: b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0,
    };
    const n = this.data.nodes.find((n) => n.id === this.gesture.id);
    if (n) this.gesture.start = [n.x, n.y];
  },
  dragMap(e) {
    const g = this.gesture;
    if (!g) return;
    const [a, b] = e.touches,
      dx = a.clientX - g.x,
      dy = a.clientY - g.y;
    if (!b && Math.hypot(dx, dy) < 6) return;
    g.moved = true;
    if (b && g.span) {
      this.setData({
        zoom: clamp((g.zoom * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) / g.span, 0.65, 2.6),
      });
    } else if (g.start) {
      // Dragging only previews a position until touchend has written it to storage.
      g.preview ||= { mobile: { ...this.graph.mobile }, positions: { ...this.graph.positions } };
      g.preview.positions[this.data.mode + g.id] = [
        (100 * (g.start[0] + dx / g.zoom)) / this.width,
        (100 * (g.start[1] + dy / g.zoom)) / this.height,
      ];
      if (this.data.mode === 'home')
        g.preview.mobile[g.id] = g.preview.positions[this.data.mode + g.id].map((v) =>
          clamp(v / 100, 0.04, 0.96),
        );
    } else {
      this.offset = [
        clamp(g.origin[0] + dx, -this.width * 0.55, this.width * 0.55),
        clamp(g.origin[1] + dy, -this.height * 0.55, this.height * 0.55),
      ];
    }
    this.reflow();
  },
  endDrag() {
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture?.moved) {
      this.suppress = Date.now() + 250;
      if (gesture.preview && !this.saveGraph({ ...this.graph, ...gesture.preview })) this.reflow();
    }
  },
  tapNode(e) {
    if (Date.now() < this.suppress) return;
    const id = e.currentTarget.dataset.node;
    if (id.startsWith('recent:')) return this.openRecent(id);
    if (id.startsWith('note')) return this.editNode(e);
    this.visit(id);
  },
  openRecent(id) {
    const report = this.state.reports?.find((r) => r.id === id.slice(7));
    if (report) {
      this.setData({ report });
      this.switchTab('report');
    }
  },
  editNode(e) {
    if (this.gesture?.moved) return;
    this.suppress = Date.now() + 550;
    const id = e.currentTarget.dataset.node || '';
    if (id.startsWith('recent:')) return this.openRecent(id);
    const note = id.startsWith('note') ? this.graph.notes[Number(id.slice(4))] : null;
    const style = this.graph.styles[id] || {};
    this.setData({
      editing: true,
      editId: id,
      editNote: !!note || !id,
      editTitle: note?.title || base.find((n) => n[0] === id)?.[1] || '',
      editBody: note?.body || '',
      editParent: Math.max(
        0,
        base.findIndex((n) => n[0] === note?.parent),
      ),
      editColor: style.color || palette[0],
      editSize: style.size || 20,
    });
  },
  color(e) {
    this.setData({ editColor: e.currentTarget.dataset.color });
  },
  cancelEdit() {
    this.setData({ editing: false, showSearch: false, guide: false });
  },
  saveNode() {
    const d = this.data,
      id = d.editId || 'note' + this.graph.notes.length;
    if (!d.editing) return;
    if (!d.editTitle.trim()) return wx.showToast({ title: '请填写名称', icon: 'none' });
    const notes = this.graph.notes.slice();
    if (d.editNote)
      notes[Number(id.slice(4))] = {
        title: d.editTitle.trim(),
        body: d.editBody,
        parent: base[d.editParent][0],
      };
    const styles = { ...this.graph.styles, [id]: { color: d.editColor, size: d.editSize } };
    if (this.saveGraph({ ...this.graph, notes, styles })) this.cancelEdit();
  },
  deleteNode() {
    const original = this.graph;
    const id = this.data.editId;
    if (!this.data.editing || !id?.startsWith('note')) return;
    const i = Number(id.slice(4));
    if (!original.notes[i]) return;
    wx.showModal({
      title: '删除知识节点？',
      success: ({ confirm }) => {
        if (!confirm || original !== this.graph || !this.data.editing || this.data.editId !== id) return;
        const next = {
          ...original,
          notes: original.notes.slice(),
          styles: { ...original.styles },
          mobile: { ...original.mobile },
          positions: { ...original.positions },
        };
        if (original.desktop) next.desktop = { ...original.desktop };
        next.notes.splice(i, 1);
        for (let j = i; j <= next.notes.length; j++) {
          for (const [obj, prefix] of [
            [next.styles, ''],
            [next.mobile, ''],
            [next.desktop || {}, ''],
            ...['home', 'full', 'mine'].map((k) => [next.positions, k]),
          ]) {
            const key = prefix + 'note' + j,
              v = obj[prefix + 'note' + (j + 1)];
            if (v) obj[key] = v;
            else delete obj[key];
          }
        }
        if (this.saveGraph(next)) this.cancelEdit();
      },
    });
  },
  searchAtlas(e) {
    const q = (e?.detail?.value || '').trim().toLowerCase();
    const items = [
      ...base.map(([id, name]) => ({ id, name, kind: '功能' })),
      ...this.graph.notes.map((n, i) => ({ id: 'note' + i, name: n.title, kind: '笔记' })),
      ...(this.state?.reports || []).map((r) => ({
        id: 'recent:' + r.id,
        name: (r.label || '分析') + ' ' + r.day,
        kind: '记录',
      })),
      ...(this.searchMoves || catalog).map((m) => ({ id: 'move:' + m.id, name: m.name, kind: '动作' })),
      ...charts
        .concat(legacy)
        .map(([id, name]) => ({ id: 'chart:' + id, name: id + ' ' + name, kind: '图表' })),
    ];
    this.setData({
      showSearch: true,
      keyword: q,
      results: items.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 60),
    });
  },
  result(e) {
    const id = e.currentTarget.dataset.node;
    this.cancelEdit();
    if (id.startsWith('recent:')) return this.openRecent(id);
    if (id.startsWith('note')) return this.editNode(e);
    if (id.startsWith('move:')) return this.open(id.slice(5));
    if (id.startsWith('chart:')) {
      this.setData({ chartTarget: id.slice(6) });
      return this.switchTab('lab');
    }
    this.visit(id);
  },
  guideOpen() {
    this.setData({ guide: true });
  },
  setFocus(e) {
    const id = e.currentTarget.dataset.to;
    const next = { ...this.graph, focus: id, mode: 'mine', personal: true };
    if (this.saveGraph(next, { focus: id, guide: false, mode: 'mine', zoom: 1 })) this.visit(id);
  },
  skinNext() {
    const skin = (this.data.skin + 1) % 12;
    this.saveGraph({ ...this.graph, skin }, { skin });
  },
};
module.exports = { graphData, methods };
