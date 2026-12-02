import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pruneBlogImages } from '../worker/src/cron/imgPrune.js';

const NOW = Date.parse('2026-12-20T00:00:00Z');
const old = new Date(NOW - 40 * 86_400_000);
const fresh = new Date(NOW - 5 * 86_400_000);

function env(mode) {
  const objects = [
    { key: 'blog/2026-10/dipakai-aa.png', uploaded: old },
    { key: 'blog/2026-10/yatim-bb.png', uploaded: old },
    { key: 'blog/2026-12/baru-cc.png', uploaded: fresh },
  ];
  const deleted = [];
  return {
    deleted,
    IMG_PRUNE_ENABLED: mode,
    IMG: { list: async () => ({ objects, truncated: false }), delete: async (keys) => deleted.push(...keys) },
    DB: { prepare: () => ({ all: async () => ({ results: [{ konten_markdown: '![a](https://img.tuntasin.site/blog/2026-10/dipakai-aa.png)' }] }) }) },
  };
}

describe('Blog image prune', () => {
  it('deletes only unused images older than 30 days', async () => {
    const e = env('1');
    const r = await pruneBlogImages(e, { nowMs: NOW });
    assert.deepEqual(r.orphans, ['blog/2026-10/yatim-bb.png']);
    assert.deepEqual(e.deleted, ['blog/2026-10/yatim-bb.png']);
  });
  it('dry run deletes nothing; off by default', async () => {
    const e = env('dry');
    assert.equal((await pruneBlogImages(e, { nowMs: NOW })).orphans.length, 1);
    assert.equal(e.deleted.length, 0);
    assert.equal((await pruneBlogImages(env('0'), { nowMs: NOW })).skipped, true);
  });
});
