import { ensure } from './errors.mjs';
import { markUsability } from './rating.mjs';

// ---- 合作社登记：产季、成员、来源批与交样 ----
export function registerLot(store, { id = null, member, harvest, stock, premium_rate }) {
  ensure(member && harvest, 'bad-lot', '来源批需要成员与产季');
  ensure(typeof stock === 'number' && stock > 0, 'bad-stock', '交样重量须为正数（克）');
  return store.insert('lots', { id, member, harvest, stock, premium_rate });
}

// 分样：以可分别交叉取用的子批登记样杯。身份对应只有保管员可查。
export function registerSample(store, { blind, lot, round, grams, reuses = null }) {
  store.require('lots', lot);
  store.require('rounds', round);
  ensure(
    !store.filter('samples', (s) => s.blind === blind && s.round === round).length,
    'dup-blind',
    `轮次 ${round} 中杯号 ${blind} 已存在`,
    409,
  );
  if (reuses) store.require('samples', reuses);
  return store.insert('samples', { id: null, blind, lot, round, grams, reuses });
}

// 品牌申报：子批组成 + 代表样杯 + 评级轮次。
export function registerApplication(store, { mark, round, parts, sample_refs, submitted_day = null }) {
  store.require('rounds', round);
  for (const lot of Object.keys(parts)) store.require('lots', lot);
  for (const sid of sample_refs) store.require('samples', sid);
  return store.insert('applications', { id: null, mark, round, parts, sample_refs, submitted_day });
}

// ---- 销售 ----
// 等待签发时可以登记销售，保留约定标识；实际签发后才可用于出货。
export function registerLoad(store, { label, buyer, contributions }) {
  ensure(
    store.filter('applications', (a) => a.mark === label).length > 0,
    'unknown-mark',
    `未知品牌标识 ${label}`,
    404,
  );
  for (const lot of Object.keys(contributions)) store.require('lots', lot);
  return store.insert('loads', { id: null, label, buyer, contributions, state: 'sold' });
}

function issuedMark(store, mark) {
  return (
    store.filter('issued_marks', (m) => m.mark === mark && m.status === 'issued' && m.issued_day !== null)[0] ??
    null
  );
}

// 装箱出货：须已签发且品牌可用；封签记录收货人见到的实际标签与净重。
export function packLoad(store, loadId, { observedLabel, weights, seal, receivedDay = null }) {
  const load = store.require('loads', loadId);
  ensure(load.state === 'sold', 'bad-state', `只有已成交未装箱的货可以装箱（当前 ${load.state}）`, 409);
  ensure(issuedMark(store, load.label), 'mark-not-issued', `标识 ${load.label} 尚未签发，不可出货`, 409);
  const usability = markUsability(store, load.label);
  ensure(usability.usable, 'mark-unusable', `标识 ${load.label} 暂停使用：${usability.reasons.join('；')}`, 409);
  for (const lot of Object.keys(weights)) store.require('lots', lot);
  const pk = store.insert('packing', {
    id: null,
    load: loadId,
    observed_label: observedLabel,
    weights,
    seal,
    received_day: receivedDay,
  });
  load.state = 'shipped';
  return pk;
}

export function receiveLoad(store, loadId) {
  const load = store.require('loads', loadId);
  ensure(load.state === 'shipped', 'bad-state', '未装出的货不能签收', 409);
  load.state = 'received';
  return load;
}

// 已成交但尚未装箱的数量与真正装出的数量分列。
export function fulfillment(store, loadId) {
  const load = store.require('loads', loadId);
  const ordered = Object.values(load.contributions).reduce((a, b) => a + b, 0);
  const pks = store.filter('packing', (p) => p.load === loadId);
  const packed = pks.reduce((t, p) => t + Object.values(p.weights).reduce((a, b) => a + b, 0), 0);
  return {
    load: loadId,
    state: load.state,
    ordered,
    packed,
    soldUnpacked: load.state === 'sold' ? ordered : Math.max(ordered - packed, 0),
  };
}

// ---- 质保留置 ----
// 买家接受实际成分和品牌凭证后，按实交贡献量（真正装出的净重 × 每千克分值）
// 从各成员收取。已成交未装箱的不计。
export function retentionEntries(store) {
  const entries = [];
  for (const load of store.filter('loads', (l) => l.state === 'shipped' || l.state === 'received')) {
    const pks = store.filter('packing', (p) => p.load === load.id);
    const weights = pks.length ? mergeWeights(pks) : load.contributions;
    for (const [lotId, grams] of Object.entries(weights)) {
      const lot = store.require('lots', lotId);
      entries.push({
        load: load.id,
        lot: lotId,
        member: lot.member,
        grams,
        kg: grams / 1000,
        rate: lot.premium_rate,
        amount: (grams / 1000) * lot.premium_rate,
      });
    }
  }
  return entries;
}

function mergeWeights(pks) {
  const out = {};
  for (const p of pks) {
    for (const [lot, g] of Object.entries(p.weights)) out[lot] = (out[lot] ?? 0) + g;
  }
  return out;
}

// 成员质保余额 = 已收取 − 已批准赔付中归属该成员的部分。
export function memberRetention(store, member) {
  const collected = retentionEntries(store)
    .filter((e) => e.member === member)
    .reduce((t, e) => t + e.amount, 0);
  const debited = store
    .filter('claim_decisions', (d) => d.chargeTo === member && d.status === 'approved')
    .reduce((t, d) => t + d.cents, 0);
  return { member, collected, debited, balance: collected - debited };
}
