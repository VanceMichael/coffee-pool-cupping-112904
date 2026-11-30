import { ensure } from './errors.mjs';
import { markUsability } from './rating.mjs';

// ---- 投诉：按包装标签提交过磅、样杯或换货证据 ----
export function fileClaim(store, { load, label, seal, grams, claimedCents, evidence = [], day = null }) {
  const loadRow = store.require('loads', load);
  const pk = store.filter('packing', (p) => p.load === load && p.seal === seal)[0];
  ensure(pk, 'no-delivery-coverage', '封签与该货的装箱记录对不上，交货覆盖不成立', 409);
  for (const ev of evidence) {
    ensure(
      ['weighing', 'sample-cup', 'replacement'].includes(ev.type),
      'bad-evidence',
      `未知证据类型 ${ev.type}（支持 weighing / sample-cup / replacement）`,
    );
  }
  return store.insert('events', {
    id: null,
    type: 'label_claim',
    load: loadRow.id,
    label,
    seal,
    grams,
    claimed_cents: claimedCents,
    day,
    evidence,
  });
}

// ---- 责任评估：交货与责任覆盖能对应上才可批准 ----
export function assessClaim(store, eventId) {
  const ev = store.require('events', eventId);
  ensure(ev.type === 'label_claim', 'not-claim', '该来件不是投诉', 409);
  const load = store.require('loads', ev.load);
  const pk = store.filter('packing', (p) => p.load === load.id && p.seal === ev.seal)[0];
  if (!pk) return { event: eventId, approvable: false, reason: '交货与责任覆盖对不上' };
  // 销售单承诺的标、装箱用的标、买方收货见到的封签可能不同。
  const mislabel = pk.observed_label !== load.label;
  // confirmed_lot 仅在人工确认归因后填写。
  const confirmedLot = ev.confirmed_lot ?? null;
  let fund = null;
  let chargeTo = null;
  let channel = null;
  if (confirmedLot) {
    // 人工确认归因：只影响一个实际交付的责任，落到对应成员。
    chargeTo = store.require('lots', confirmedLot).member;
    channel = 'member-retention';
  } else {
    // 未能归因：只按买卖双方确认的品牌共担约定动用共担款，
    // 不能擅自全扣给当初交货的某个成员。
    const members = new Set(Object.keys(load.contributions).map((l) => store.require('lots', l).member));
    fund =
      store.filter('funds', (f) => f.brand_cover && [...members].every((m) => f.members.includes(m)))[0] ?? null;
    channel = fund ? 'shared-pool' : null;
  }
  return {
    event: eventId,
    load: load.id,
    mislabel,
    confirmedLot,
    chargeTo,
    fund: fund?.id ?? null,
    channel,
    claimedCents: ev.claimed_cents,
    approvable: !!(chargeTo || fund),
  };
}

// ---- 批准赔付 ----
export function approveClaim(store, eventId) {
  const a = assessClaim(store, eventId);
  ensure(a.approvable, 'not-approvable', a.reason ?? '无责任覆盖，不能批准赔付', 409);
  const ev = store.require('events', eventId);
  if (a.channel === 'shared-pool') {
    const fund = store.require('funds', a.fund);
    ensure(ev.claimed_cents <= fund.limit, 'over-limit', `超出共担限额 ${fund.limit}`, 409);
  }
  const decision = store.insert('claim_decisions', {
    id: null,
    event: eventId,
    status: 'approved',
    channel: a.channel,
    chargeTo: a.chargeTo,
    fund: a.fund,
    cents: ev.claimed_cents,
  });
  if (a.mislabel) {
    // 错标要影响可继续使用的品牌；但一笔只涉及错标的投诉，
    // 不能当成该标签所指子批的质量责任——不记任何成员的质量扣款。
    const load = store.require('loads', ev.load);
    store.insert('mark_flags', { id: null, mark: load.label, reason: `错标投诉 ${eventId}`, event: eventId });
  }
  return decision;
}

// 人工确认归因（试验室/合作社）：填写 confirmed_lot 后责任才落到具体成员。
export function confirmClaimLot(store, eventId, lotId) {
  const ev = store.require('events', eventId);
  ensure(ev.type === 'label_claim', 'not-claim', '该来件不是投诉', 409);
  store.require('lots', lotId);
  ev.confirmed_lot = lotId;
  return ev;
}

// ---- 后到的复评 ----
// 换错售出标签又有后到的复评时：已交付的订单停用旧品牌凭证，但保留其
// 付款和质保权；未交付的订单仍可按当前认证成交。
export function applyReevaluation(store, { mark, day = null, note = '' }) {
  ensure(
    store.filter('applications', (a) => a.mark === mark).length > 0,
    'unknown-mark',
    `未知品牌标识 ${mark}`,
    404,
  );
  const effects = [];
  for (const load of store.filter('loads', (l) => l.label === mark)) {
    if (load.state === 'shipped' || load.state === 'received') {
      effects.push({
        load: load.id,
        effect: 'certificate-deactivated',
        paymentRights: 'preserved',
        qualityRights: 'preserved',
      });
    } else {
      effects.push({ load: load.id, effect: 'may-transact-under-current-certification' });
    }
  }
  return store.insert('reevaluations', { id: null, mark, day, note, effects });
}

// 单个订单的品牌凭证状态：复评停用只影响凭证使用，不影响付款与质保权。
export function orderCertificateStatus(store, loadId) {
  const load = store.require('loads', loadId);
  const effect = store
    .filter('reevaluations', (r) => r.mark === load.label)
    .flatMap((r) => r.effects)
    .find((e) => e.load === loadId);
  const usability = markUsability(store, load.label);
  const deactivated = effect?.effect === 'certificate-deactivated';
  return {
    load: loadId,
    mark: load.label,
    state: load.state,
    certificateUsable: !deactivated && usability.usable,
    deactivatedByReevaluation: deactivated,
    paymentRightsPreserved: true,
    qualityRightsPreserved: true,
    reevaluation: effect?.effect ?? null,
  };
}
