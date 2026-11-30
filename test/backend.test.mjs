import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRecords } from '../inspect.mjs';
import { Store } from '../src/store.mjs';
import {
  custodianMapping,
  independentScores,
  markLearnedIdentity,
  panelWindow,
  recordWrongAlias,
  submitScore,
} from '../src/cupping.mjs';
import { evaluateApplication, evaluateSample, exclusivityConflicts, markUsability } from '../src/rating.mjs';
import { fulfillment, memberRetention, retentionEntries } from '../src/sales.mjs';
import {
  applyReevaluation,
  approveClaim,
  assessClaim,
  fileClaim,
  orderCertificateStatus,
} from '../src/claims.mjs';
import { buyerExplanation, memberSummary } from '../src/queries.mjs';

const data = await loadRecords();
const fresh = () => new Store(data);

test('盲杯窗口：评委只见杯号与轮次，身份对应只给保管员', () => {
  const store = fresh();
  const panel = panelWindow(store, 'R1');
  assert.equal(panel.length, 3);
  for (const cup of panel) {
    assert.ok(cup.blind);
    assert.equal(cup.round, 'R1');
    assert.equal('lot' in cup, false, '评委视图不得包含来源批');
  }
  const mapping = custodianMapping(store, 'R1');
  assert.equal(mapping.length, 3);
  assert.ok(mapping.every((m) => m.lot && m.actualLot));
  // S2 已被试验室更正：登记 K2，实际 K3
  const s2 = mapping.find((m) => m.id === 'S2');
  assert.equal(s2.lot, 'K2');
  assert.equal(s2.actualLot, 'K3');
});

test('已知身份的裁断保留原分但不计入独立盲评', () => {
  const store = fresh();
  // S2：A4（评委 z）已知身份，原分保留；独立盲评只剩 x、q
  const all = store.filter('scores', (a) => a.sample === 'S2');
  assert.equal(all.length, 3, '原分全部保留');
  const independent = independentScores(store, 'S2');
  assert.deepEqual(new Set(independent.map((a) => a.panelist)), new Set(['x', 'q']));
  const e = evaluateSample(store, 'S2');
  assert.equal(e.independentPanelists, 2);
  assert.equal(e.mean, 85.5); // (87+84)/2，已知身份的 92 不计入
  // 新提交的分数若已知身份，同样不计入
  submitScore(store, { blind: 't043', round: 'R1', panelist: 'y', score: 99, learnedIdentity: true });
  assert.equal(evaluateSample(store, 'S2').independentPanelists, 2);
  // 事后发现评委已知身份：标记后原分仍在，独立人数下降
  const s1 = evaluateSample(store, 'S1');
  assert.equal(s1.independentPanelists, 2);
  markLearnedIdentity(store, 'A2');
  assert.equal(evaluateSample(store, 'S1').independentPanelists, 1);
  assert.ok(store.find('scores', 'A2'), '原分保留在案');
});

test('评级按公开约定核对：合格分界与独立人数，合批取低档', () => {
  const store = fresh();
  assert.equal(evaluateSample(store, 'S1').pass, true); // 86.5 ≥ 83，独立 2
  assert.equal(evaluateSample(store, 'S3').pass, true); // 90 ≥ 86，独立 2
  assert.equal(evaluateSample(store, 'S4').pass, true); // 90.5 ≥ 83，独立 2
  const ap3 = evaluateApplication(store, 'AP3');
  assert.equal(ap3.pass, true);
  assert.equal(ap3.jointMean, 90.5);
});

test('一个子批实际代表错误：只有失去合法代表的合批暂停，别的批次继续可用', () => {
  const store = fresh();
  const ap1 = evaluateApplication(store, 'AP1'); // S2 实际为 K3，K2 失去代表
  assert.equal(ap1.status, 'suspended');
  assert.equal(ap1.pass, false);
  assert.ok(ap1.issues.some((i) => i.includes('K2')));
  assert.ok(ap1.issues.some((i) => i.includes('试验室覆盖缺少:K2')));
  assert.ok(ap1.issues.some((i) => i.includes('试验室覆盖超出申报:S2→K3')));
  // 别的批次判定继续可用
  assert.equal(evaluateApplication(store, 'AP3').pass, true);
  assert.equal(markUsability(store, 'mark-c').usable, true);
  assert.equal(markUsability(store, 'mark-a').usable, false);
});

test('成员可重提子批；同一份有效样品不得重复代表两个并行专属申报', () => {
  const store = fresh();
  // S3 重提了 S1；AP1 已暂停不再并行，AP2 的重提合法
  const ap2 = evaluateApplication(store, 'AP2');
  assert.equal(ap2.pass, true);
  assert.equal(ap2.jointMean, 90);
  // 新申报引用仍在并行专属申报中的 S4（AP3 活跃）→ 冲突
  store.insert('applications', {
    id: 'AP9',
    mark: 'mark-z',
    round: 'R1',
    parts: { K4: 1000 },
    sample_refs: ['S4'],
    submitted_day: 4,
  });
  const conflicts = exclusivityConflicts(store, 'AP9');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].conflictsWith, 'AP3');
  assert.equal(evaluateApplication(store, 'AP9').pass, false);
});

test('质保留置按实交贡献量收取，已成交未装箱与真正装出分列', () => {
  const store = fresh();
  // LD1 已装出：K1 16kg×320 + K2 8kg×340；LD3 已收货：K4 11kg×300
  assert.equal(memberRetention(store, 'farm-a').balance, 5120);
  assert.equal(memberRetention(store, 'farm-b').balance, 2720);
  assert.equal(memberRetention(store, 'farm-c').balance, 3300);
  // LD2 已成交未装箱：不计留置，且与装出量分列
  const f2 = fulfillment(store, 'LD2');
  assert.deepEqual([f2.ordered, f2.packed, f2.soldUnpacked], [8000, 0, 8000]);
  const f1 = fulfillment(store, 'LD1');
  assert.deepEqual([f1.ordered, f1.packed, f1.soldUnpacked], [24000, 24000, 0]);
  assert.ok(retentionEntries(store).every((e) => e.load !== 'LD2'));
});

test('错标投诉：影响品牌可用性，但不构成标签所指子批的质量责任', () => {
  const store = fresh();
  // E2：LD1 承诺 mark-a，封签 mark-b；未确认归因
  const a = assessClaim(store, 'E2');
  assert.equal(a.mislabel, true);
  assert.equal(a.channel, 'shared-pool');
  assert.equal(a.fund, 'F1');
  assert.equal(a.chargeTo, null);
  const decision = approveClaim(store, 'E2');
  assert.equal(decision.cents, 3100);
  // 共担池承担，任何成员质保不被擅扣
  assert.equal(memberRetention(store, 'farm-a').balance, 5120);
  assert.equal(memberRetention(store, 'farm-b').balance, 2720);
  // 错标影响可继续使用的品牌（mark-a 被标记），mark-b 的子批无质量责任
  assert.ok(store.filter('mark_flags', (f) => f.mark === 'mark-a').length === 1);
  assert.ok(store.filter('mark_flags', (f) => f.mark === 'mark-b').length === 0);
  assert.ok(markUsability(store, 'mark-a').reasons.some((r) => r.includes('错标')));
});

test('确认归因的投诉只影响一个实际交付的责任成员', () => {
  const store = fresh();
  const a = assessClaim(store, 'E3'); // confirmed_lot = K4
  assert.equal(a.mislabel, false);
  assert.equal(a.channel, 'member-retention');
  assert.equal(a.chargeTo, 'farm-c');
  approveClaim(store, 'E3');
  assert.equal(memberRetention(store, 'farm-c').balance, 3300 - 950);
  assert.equal(memberRetention(store, 'farm-a').balance, 5120, '别家不受影响');
});

test('交货与责任覆盖对不上时不能批准赔付', () => {
  const store = fresh();
  // 封签对不上装箱记录 → 无法立案
  assert.throws(
    () => fileClaim(store, { load: 'LD1', label: 'mark-a', seal: 'T-99', grams: 100, claimedCents: 10 }),
    /交货覆盖不成立/,
  );
  // 未确认归因且共担合同不覆盖（LD3 的 farm-c 不在 brand_cover 池）→ 不可批准
  const ev = fileClaim(store, {
    load: 'LD3',
    label: 'mark-c',
    seal: 'T-66',
    grams: 100,
    claimedCents: 500,
    evidence: [{ type: 'weighing', ref: 'scale-1' }],
  });
  const a = assessClaim(store, ev.id);
  assert.equal(a.approvable, false);
  assert.throws(() => approveClaim(store, ev.id), /不能批准赔付/);
});

test('后到的复评：已交付订单停用旧凭证但保留付款与质保权，未交付订单仍可按当前认证成交', () => {
  const store = fresh();
  const rv = applyReevaluation(store, { mark: 'mark-a', day: 6, note: '试验室更正 S2 实际为 K3' });
  const e1 = rv.effects.find((e) => e.load === 'LD1');
  assert.equal(e1.effect, 'certificate-deactivated');
  assert.equal(e1.paymentRights, 'preserved');
  assert.equal(e1.qualityRights, 'preserved');
  const cert = orderCertificateStatus(store, 'LD1');
  assert.equal(cert.certificateUsable, false);
  assert.equal(cert.paymentRightsPreserved, true);
  assert.equal(cert.qualityRightsPreserved, true);
  // LD2（mark-b，已成交未装箱）不受 mark-a 复评影响，当前认证有效
  const cert2 = orderCertificateStatus(store, 'LD2');
  assert.equal(cert2.deactivatedByReevaluation, false);
  const ex2 = buyerExplanation(store, 'cafe-b', 'LD2');
  assert.ok(ex2.remedies.some((r) => r.includes('当前认证有效')));
  assert.ok(ex2.remedies.some((r) => r.includes('等待品牌凭证实际签发')));
});

test('买家查自己的货：为何能用标、有何补救；看不到别家的货', () => {
  const store = fresh();
  approveClaim(store, 'E2');
  applyReevaluation(store, { mark: 'mark-a', day: 6 });
  const ex = buyerExplanation(store, 'cafe-a', 'LD1');
  assert.equal(ex.canContinueUsingLabel, false);
  assert.equal(ex.paymentRightsPreserved, true);
  assert.equal(ex.receipts.length, 1);
  assert.equal(ex.claims.length, 1);
  assert.equal(ex.claims[0].decision.channel, 'shared-pool');
  assert.ok(ex.remedies.length > 0);
  assert.throws(() => buyerExplanation(store, 'cafe-a', 'LD3'), /只能查询自己的货/);
});

test('成员查自己盲审公开结论与质保余额，看不到别家数据与未揭盲身份', () => {
  const store = fresh();
  const summary = memberSummary(store, 'farm-a');
  assert.deepEqual(summary.lots.map((l) => l.id).sort(), ['K1', 'K3']);
  assert.equal(summary.conclusions.length, 2); // S1、S3
  assert.equal(summary.retention.balance, 5120);
  const text = JSON.stringify(summary);
  assert.ok(!text.includes('farm-b'), '不含别家成员');
  assert.ok(!text.includes('t029'), '不含未揭盲的杯号');
  assert.ok(!text.includes('K2'), '不含别家来源批');
});

test('分样登记：杯号同轮次唯一，重提须指向已登记样品', () => {
  const store = fresh();
  assert.throws(
    () => submitScore(store, { blind: 'nope', round: 'R1', panelist: 'x', score: 80 }),
    /没有样杯/,
  );
  recordWrongAlias(store, { sample: 'S4', actual: 'K3', day: 7, reportedDay: 8 });
  // S4 串号后 AP3 失去合法代表，mark-c 暂停；其余不受影响
  assert.equal(evaluateApplication(store, 'AP3').status, 'suspended');
  assert.equal(markUsability(store, 'mark-c').usable, false);
  assert.equal(evaluateApplication(store, 'AP2').pass, true);
});
