const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

function exercise(fault) {
  const mock = () => {
    const sourceAt = 1700000000000;
    const metrics = ['index-total','index-equal','usd','gold18'].map(key => ({
      key, value: 1, unit: key.startsWith('index') ? 'index' : 'toman', state:'ready', sourceAt,
    }));
    const clock = sourceAt - (process.env.FAULT === 'older' ? 1000 : 0);
    const html = metrics.map(row =>
      '<article data-headline-key="' + row.key + '" data-source-at="' + clock + '"><p data-value="1">۱</p><time dateTime="' +
      new Date(clock).toISOString() + '"></time></article>').join('');
    global.fetch = async url => url.endsWith('/headline') ?
      Response.json({ metrics, readAt:sourceAt, receivedAt:sourceAt, cacheAgeMs:process.env.FAULT === 'expired' ? 31000 : 1,
        refreshFailed:process.env.FAULT === 'fallback' }, { headers:{'cache-control':'no-store'} }) : new Response(html);
    process.argv = ['node','verify','https://fixture.invalid','monitor'];
    require('./verify-market-headlines.cjs');
  };
  return spawnSync(process.execPath,['-e','(' + mock.toString() + ')()'], {
    cwd:__dirname, encoding:'utf8', env:{...process.env,FAULT:fault},
  });
}

test('hourly monitor rejects older HTML, expired reads and failed refresh despite HTTP 200', () => {
  const healthy = exercise('');
  assert.equal(healthy.status,0,healthy.stderr);
  for (const [fault,reason] of [['older',/older than API/],['expired',/expired or unobservable/],['fallback',/refresh failed/]]) {
    const result = exercise(fault);
    assert.equal(result.status,1);
    assert.match(result.stderr,reason);
  }
});
