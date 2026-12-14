const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const url = process.env.APP_URL || 'http://127.0.0.1:5186/';
  const browser = await chromium.launch({ channel: 'chrome' });
  const errors = [];
  try {
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [640, 375],
      [768, 1024],
      [1024, 768],
      [1360, 876],
    ]) {
      const p = await browser.newPage({
        viewport: { width, height },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      });
      p.on('pageerror', (e) => errors.push(e.message));
      const controlsFit = async (selector) => {
        const outside = await p.locator(selector).evaluateAll((nodes) =>
          nodes
            .filter((node) => {
              const rect = node.getBoundingClientRect();
              return (
                rect.width > 0 &&
                (rect.left < -1 || rect.right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 1)
              );
            })
            .map((node) => node.textContent),
        );
        assert.deepEqual(outside, [], width + 'px ' + selector);
      };
      await p.goto(url);
      await p.waitForSelector('.orb.core .pixel-art');
      assert.equal(await p.locator('.orb.crew:visible').count(), 9);
      await controlsFit(
        '.atlas-launch, .atlas-launch button, .crew-bar, .crew-bar button, .orb.crew span, .tools, .pass-shortcut',
      );
      const hidden = await p.locator('.orb.crew:visible span').evaluateAll((labels) => {
        const tools = [...document.querySelectorAll('.tools,.pass-shortcut')].map((el) =>
          el.getBoundingClientRect(),
        );
        return labels
          .filter((label) => {
            const r = label.getBoundingClientRect();
            return (
              r.bottom > innerHeight ||
              tools.some((t) => r.bottom > t.top && r.left < t.right && t.left < r.right)
            );
          })
          .map((el) => el.textContent);
      });
      assert.deepEqual(hidden, [], width + 'px graph labels');
      for (const theme of ['light', 'dark']) {
        if (theme === 'dark') await p.click('#light');
        assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
        assert.equal(
          await p.locator('meta[name=theme-color]').getAttribute('content'),
          theme === 'dark' ? '#171922' : '#f7f3e4',
        );
        await p.click('.atlas-launch [data-to=train]');
        const routes = await p
          .locator('.studio-nav button')
          .evaluateAll((nodes) => nodes.map((n) => n.dataset.pageLink));
        assert.equal(routes.length, 8);
        for (const route of [...routes, 'test', 'run', 'profile', 'report', 'me']) {
          if (routes.includes(route)) {
            await p.click('.studio-nav [data-page-link=' + route + ']');
          } else {
            await p.goto(url + '#' + route);
          }
          await p.waitForFunction((route) => document.body.dataset.page === route, route);
          assert.ok(
            await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            width + 'px ' + route,
          );
          await controlsFit('.studio-nav, .studio-nav button, #tabbar button, .btn.primary');
        }
        await p.click('#brand');
        await p.waitForSelector('.orb.core .pixel-art');
      }
      await p.close();
      console.log('PASS', width, height, 'graph, theme switching, studio and navigation');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
