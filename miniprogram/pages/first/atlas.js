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
  try {
    this.graph = restorePrefs({ graph: wx.getStorageSync(key) || { notes: [], styles: {} } }).graph;
  } catch {
    this.graph = { notes: [], styles: {} };
    wx.showToast({ title: '图谱位置异常，已恢复默认视图', icon: 'none' });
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
      (mode === 'home' && this.graph.mobile[id]?.map((x) => 100 * x)) || this.graph.positions[mode + id];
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
  saveGraph() {
    try {
      wx.setStorageSync(key, this.graph);
    } catch {
      wx.showToast({ title: '图谱保存失败', icon: 'none' });
    }
    this.reflow();
  },
  setMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === 'simple') {
      this.graph.simple = !this.data.simple;
      this.setData({ simple: this.graph.simple });
    } else {
      this.graph.mode = this.data.mode === mode ? 'home' : mode;
      this.graph.personal = this.graph.mode === 'mine';
      this.setData({ mode: this.graph.mode, zoom: 1 });
      this.offset = [0, 0];
    }
    this.saveGraph();
  },
  resetLayout() {
    wx.showModal({
      title: '恢复默认布局？',
      content: '保留笔记、配色和训练记录。',
      success: ({ confirm }) => {
        if (!confirm) return;
        this.graph.mobile = {};
        this.graph.positions = {};
        this.offset = [0, 0];
        this.setData({ zoom: 1 });
        this.saveGraph();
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
      this.graph.positions[this.data.mode + g.id] = [
        (100 * (g.start[0] + dx / g.zoom)) / this.width,
        (100 * (g.start[1] + dy / g.zoom)) / this.height,
      ];
      if (this.data.mode === 'home')
        this.graph.mobile[g.id] = this.graph.positions[this.data.mode + g.id].map((v) =>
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
    if (this.gesture?.moved) {
      this.suppress = Date.now() + 250;
      if (this.gesture.start) this.saveGraph();
    }
    this.gesture = null;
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
    if (!d.editTitle.trim()) return wx.showToast({ title: '请填写名称', icon: 'none' });
    if (d.editNote)
      this.graph.notes[Number(id.slice(4))] = {
        title: d.editTitle.trim(),
        body: d.editBody,
        parent: base[d.editParent][0],
      };
    this.graph.styles[id] = { color: d.editColor, size: d.editSize };
    this.cancelEdit();
    this.saveGraph();
  },
  deleteNode() {
    const i = Number(this.data.editId.slice(4));
    wx.showModal({
      title: '删除知识节点？',
      success: ({ confirm }) => {
        if (!confirm) return;
        this.graph.notes.splice(i, 1);
        for (let j = i; j <= this.graph.notes.length; j++) {
          for (const [obj, prefix] of [
            [this.graph.styles, ''],
            [this.graph.mobile, ''],
            [this.graph.desktop || {}, ''],
            ...['home', 'full', 'mine'].map((k) => [this.graph.positions, k]),
          ]) {
            const key = prefix + 'note' + j,
              v = obj[prefix + 'note' + (j + 1)];
            if (v) obj[key] = v;
            else delete obj[key];
          }
        }
        this.cancelEdit();
        this.saveGraph();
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
    this.graph.focus = id;
    this.setData({ focus: id, guide: false, mode: 'mine' });
    this.graph.mode = 'mine';
    this.saveGraph();
    this.visit(id);
  },
  skinNext() {
    this.graph.skin = (this.data.skin + 1) % 12;
    this.setData({ skin: this.graph.skin });
    this.saveGraph();
  },
};
module.exports = { graphData, methods };
