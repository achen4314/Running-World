const { parts, label, expand, filterMoves, suggest } = require('../../engine');
const shards = require('../../shards');
const figure = require('./figure');
const names = Object.keys(parts)
  .filter((k) => shards[k])
  .map((key) => ({ key, name: parts[key] }));
Component({
  data: {
    open: false,
    parts: names,
    figures: [figure(false, parts), figure(true, parts)],
    part: '',
    q: '',
    gear: 0,
    gears: [],
    rows: [],
    picked: [],
    count: 0,
  },
  methods: {
    toggle() {
      if (!this.data.part) this.choose('upper-legs');
      this.setData({ open: !this.data.open });
    },
    pickPart(e) {
      this.choose(e.currentTarget.dataset.part);
    },
    choose(part) {
      if (!names.some((n) => n.key === part)) return;
      this.moves = expand(part, shards[part]);
      this.keys = ['', ...new Set(this.moves.map((m) => m.equipment))];
      this.setData({
        part,
        heading: parts[part],
        q: '',
        gear: 0,
        gears: this.keys.map((k) => (k ? label(k) : '全部器械')),
      });
      this.filter();
    },
    search(e) {
      this.setData({ q: e.detail.value });
      this.filter();
    },
    equipment(e) {
      this.setData({ gear: Number(e.detail.value) });
      this.filter();
    },
    filter() {
      this.limit = 6;
      this.matches = filterMoves(this.moves, this.data.q, this.keys[this.data.gear]);
      this.render();
    },
    render() {
      const { picked } = this.data;
      const selected = (m) => picked.some((r) => r.id === m.id);
      const rows = this.matches
        .slice(0, this.limit)
        .map((m) => ({ id: m.id, name: m.name, cue: m.cue, selected: selected(m) }));
      this.setData({
        rows,
        count: this.matches.length,
        canAdd: picked.length < 6 && this.matches.some((m) => !selected(m)),
      });
    },
    more() {
      this.limit += 12;
      this.render();
    },
    add(e) {
      const { id } = e.currentTarget.dataset;
      const { picked } = this.data;
      const move = this.matches.find((m) => m.id === id);
      if (picked.some((m) => m.id === id)) this.setData({ picked: picked.filter((m) => m.id !== id) });
      else if (move && picked.length < 6) this.setData({ picked: picked.concat(move) });
      this.render();
    },
    auto() {
      const { picked } = this.data;
      const rows = this.matches.filter((m) => !picked.some((r) => r.id === m.id));
      this.setData({ picked: picked.concat(suggest(rows)).slice(0, 6) });
      this.render();
    },
    clear() {
      this.setData({ picked: [] });
      this.render();
    },
    train(e) {
      const { id } = e.currentTarget.dataset;
      const ids = id
        ? this.matches.filter((m) => m.id === id).map((m) => m.id)
        : this.data.picked.map((m) => m.id);
      if (ids.length) this.triggerEvent('train', { ids });
    },
  },
});
