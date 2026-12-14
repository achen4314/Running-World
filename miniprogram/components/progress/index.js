const { progress, summary, trend, chartKeys, ranges } = require('./model');
Component({
  properties: {
    training: {
      type: Object,
      value: null,
      observer() {
        if (this.mounted) this.update();
      },
    },
    target: {
      type: String,
      value: 'profile',
      observer(target) {
        if (this.mounted) this.activate(target);
      },
    },
  },
  data: {
    selected: 'summary',
    range: 7,
    ranges: ranges.map((days) => ({ days, title: days ? '近 ' + days + ' 天' : '全部' })),
    chartKey: 0,
    chartNames: chartKeys.map((c) => c[1]),
    stats: [],
    chart: null,
    comparison: null,
    groups: [],
  },
  lifetimes: {
    attached() {
      this.mounted = true;
      this.activate(this.properties.target);
    },
    detached() {
      this.mounted = false;
      this.model = null;
    },
  },
  pageLifetimes: {
    show() {
      if (this.mounted) this.update();
    },
  },
  methods: {
    activate(value) {
      this.setData({ selected: value === 'trend' ? 'trend' : 'summary' });
      this.update();
    },
    section(e) {
      this.activate(e.currentTarget.dataset.target);
    },
    period(e) {
      const days = Number(e.currentTarget.dataset.days);
      if (!ranges.includes(days)) return;
      this.setData({ range: days });
      this.update();
    },
    update() {
      const model = (this.model = progress(this.properties.training, this.data.range));
      const chartKey = this.userMetric ?? (model.rows.some((d) => d.sets) || !model.activeDays ? 0 : 3);
      this.setData({
        chartKey,
        stats: model.stats,
        activeDays: model.activeDays,
        groups: model.groups.map((g) => g.name),
        reports: model.reportCount,
      });
      this.draw(0);
    },
    draw(offset, index) {
      const m = this.model;
      if (!m) return;
      if (this.data.selected === 'trend') {
        const c = trend(m, this.groupKey, this.metricKey, offset, index);
        if (c) {
          this.groupKey = c.groupKey;
          this.metricKey = c.metricKey;
        }
        this.setData({ comparison: c, chart: c?.chart || null, detail: c?.detail || '' });
      } else {
        if (index == null && offset === 0) {
          const rows = m.rows.slice(-28);
          const i = rows.map((r) => r.items.length > 0).lastIndexOf(true);
          if (i >= 0) index = i;
        }
        const data = summary(m, this.data.chartKey, offset, index);
        this.setData({ ...data, chart: m.activeDays ? data.chart : null });
      }
    },
    chooseGroup(e) {
      const group = this.model.groups[Number(e.detail.value)];
      if (!group) return;
      this.groupKey = group.key;
      this.metricKey = null;
      this.draw(0);
    },
    chooseMetric(e) {
      const index = Number(e.detail.value);
      if (this.data.selected === 'trend') {
        const metric = this.model.groups.find((g) => g.key === this.groupKey)?.metrics[index];
        if (!metric) return;
        this.metricKey = metric.id;
      } else {
        if (!chartKeys[index]) return;
        this.userMetric = index;
        this.setData({ chartKey: index });
      }
      this.draw(0);
    },
    turn(e) {
      this.draw(this.data.chart.offset + Number(e.currentTarget.dataset.step));
    },
    select(e) {
      this.draw(this.data.chart.offset, Number(e.currentTarget.dataset.index));
    },
    move(e) {
      const chart = this.data.chart,
        index = chart.active + Number(e.currentTarget.dataset.step);
      if (index >= 0 && index < chart.bars.length) this.draw(chart.offset, index);
    },
    go(e) {
      this.triggerEvent('go', { id: e.currentTarget.dataset.id });
    },
  },
});
