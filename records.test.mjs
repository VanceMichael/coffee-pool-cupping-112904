import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRecords } from './inspect.mjs';

const all = await loadRecords();

test('来件各自有可复查的原始记录编号', () => {
  for (const [kind, rows] of Object.entries(all)) {
    assert.ok(Array.isArray(rows) && rows.length > 0, kind);
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length, kind);
    for (const row of rows) assert.ok(typeof row.id === 'string' && row.id, kind);
  }
});

const references = [["samples", "lot", "lots"], ["samples", "round", "rounds"], ["scores", "sample", "samples"], ["events", "load", "loads"], ["applications", "round", "rounds"], ["packing", "load", "loads"], ["receipts", "load", "loads"], ["events", "confirmed_lot", "lots"]];
for (const [source, field, target] of references) {
  test(`${source}.${field} 的标识在 ${target} 中有来源`, () => {
    const ids = new Set(all[target].map(row => row.id));
    const linked = all[source].map(row => row[field]).filter(id => id !== null && id !== undefined);
    assert.ok(linked.length > 0);
    for (const id of linked) assert.ok(ids.has(id), `${source}.${field}：${id}`);
  });
}

test('合成来件含可以交叉核对的原始事实', () => {
  const proof = all.packing.find(item => item.id === 'PK1');
  const order = all.loads.find(item => item.id === proof.load);
  assert.notEqual(proof.observed_label, order.label);
  assert.ok(all.receipts.some(item => item.load === order.id));
  const review = all.events.find(item => item.type === 'wrong_alias');
  const complaint = all.events.find(item => item.seal === proof.seal);
  assert.ok(review.day < complaint.day && review.reported_day > complaint.day);
  assert.ok(all.applications[1].sample_refs.some(id => all.samples.find(item => item.id === id).reuses));
});
