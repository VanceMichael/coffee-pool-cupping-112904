import { ensure } from './errors.mjs';
import { orderCertificateStatus } from './claims.mjs';
import { evaluateApplication, evaluateSample, markUsability } from './rating.mjs';
import { fulfillment, memberRetention } from './sales.mjs';

// ---- 买家查询：自己的货为什么能/不能继续用标，还有何补救 ----
export function buyerExplanation(store, buyer, loadId) {
  const load = store.require('loads', loadId);
  ensure(load.buyer === buyer, 'forbidden', '只能查询自己的货', 403);
  const cert = orderCertificateStatus(store, loadId);
  const usability = markUsability(store, load.label);
  const claims = store
    .filter('events', (e) => e.type === 'label_claim' && e.load === loadId)
    .map((e) => ({
      id: e.id,
      label: e.label,
      seal: e.seal,
      claimedCents: e.claimed_cents,
      decision: store.filter('claim_decisions', (d) => d.event === e.id)[0] ?? null,
    }));
  const receipts = store.filter('receipts', (r) => r.load === loadId);
  const mayTransact = usability.evaluation.pass && !cert.deactivatedByReevaluation;
  const remedies = [];
  if (cert.qualityRightsPreserved) remedies.push('可按包装标签提交过磅、样杯或换货证据投诉');
  if (cert.deactivatedByReevaluation) remedies.push('旧品牌凭证已停用，付款与质保权保留');
  if (load.state === 'sold') remedies.push('销售已登记，等待品牌凭证实际签发后出货');
  if (mayTransact && load.state === 'sold') remedies.push('当前认证有效，可按当前认证成交');
  return {
    load: loadId,
    mark: load.label,
    state: load.state,
    fulfillment: fulfillment(store, loadId),
    canContinueUsingLabel: cert.certificateUsable && usability.usable,
    certificateUsable: cert.certificateUsable,
    deactivatedByReevaluation: cert.deactivatedByReevaluation,
    paymentRightsPreserved: cert.paymentRightsPreserved,
    qualityRightsPreserved: cert.qualityRightsPreserved,
    reasons: usability.reasons,
    receipts,
    claims,
    remedies,
  };
}

// ---- 成员查询：自己盲审的公开结论与可用质保余额 ----
// 看不到别家数据，也看不到未揭盲的身份（杯号↔来源对应只给保管员）。
export function memberSummary(store, member) {
  const lots = store.filter('lots', (l) => l.member === member);
  const lotIds = new Set(lots.map((l) => l.id));
  const samples = store.filter('samples', (s) => lotIds.has(s.lot));
  const conclusions = samples.map((s) => {
    const e = evaluateSample(store, s.id);
    return {
      sample: s.id,
      round: s.round,
      grams: s.grams,
      mean: e.mean,
      independentPanelists: e.independentPanelists,
      pass: e.pass,
    };
  });
  const ownSampleIds = new Set(samples.map((s) => s.id));
  // 脱敏：结论中涉及别家的子批、样杯编号替换为通用表述，
  // 成员只看得到公开结论，看不到别家数据。
  const foreignLots = store.filter('lots', (l) => !lotIds.has(l.id)).map((l) => l.id);
  const foreignSamples = store.filter('samples', (s) => !ownSampleIds.has(s.id)).map((s) => s.id);
  const sanitize = (text) => {
    let out = text;
    for (const id of [...foreignLots, ...foreignSamples].sort((a, b) => b.length - a.length)) {
      out = out.split(id).join(id.startsWith('K') ? '其他子批' : '其他样杯');
    }
    return out;
  };
  const applications = store
    .filter('applications', (a) => Object.keys(a.parts).some((l) => lotIds.has(l)))
    .map((a) => {
      const e = evaluateApplication(store, a.id);
      return {
        application: a.id,
        mark: a.mark,
        round: a.round,
        status: e.status,
        pass: e.pass,
        jointMean: e.jointMean,
        issues: e.issues.map(sanitize),
      };
    });
  return {
    member,
    lots: lots.map((l) => ({ id: l.id, harvest: l.harvest, stock: l.stock })),
    conclusions,
    applications,
    retention: memberRetention(store, member),
  };
}
