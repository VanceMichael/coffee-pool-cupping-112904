import { ensure } from './errors.mjs';

// ---- 盲杯抽样窗口 ----
// 评委只看到样杯编号与轮次，看不到杯子背后是哪户。
export function panelWindow(store, roundId) {
  store.require('rounds', roundId);
  return store
    .filter('samples', (s) => s.round === roundId)
    .map((s) => ({ blind: s.blind, round: s.round, grams: s.grams }));
}

// ---- 样品保管员专属：杯号与来源批（成员）的对应 ----
export function custodianMapping(store, roundId = null) {
  return store
    .filter('samples', (s) => !roundId || s.round === roundId)
    .map((s) => ({
      id: s.id,
      blind: s.blind,
      lot: s.lot,
      actualLot: actualLot(store, s.id),
      round: s.round,
      reuses: s.reuses ?? null,
    }));
}

// 串号更正来件（wrong_alias）：试验室/保管员发现样杯实际身份与登记不符。
// reported_day 是实验室更正的收件日，与实际发生日 day 分开。
export function wrongAliasEvent(store, sampleId) {
  const evs = store.filter('events', (e) => e.type === 'wrong_alias' && e.sample === sampleId);
  return evs.sort((a, b) => (b.reported_day ?? b.day) - (a.reported_day ?? a.day))[0] ?? null;
}

// 更正后的实际来源批；没有更正时按登记对应。
export function actualLot(store, sampleId) {
  const ev = wrongAliasEvent(store, sampleId);
  return ev ? ev.actual : store.require('samples', sampleId).lot;
}

// ---- 评委输入分数；服务不代评 ----
// 原分一旦提交永久保留，之后发现串号也不删改，只追加更正来件。
export function submitScore(store, { blind, round, panelist, score, learnedIdentity = false }) {
  const sample = store.filter('samples', (s) => s.blind === blind && s.round === round)[0];
  ensure(sample, 'no-such-cup', `轮次 ${round} 中没有样杯 ${blind}`, 404);
  ensure(
    typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100,
    'bad-score',
    '杯测分数须为 0–100 的数字',
  );
  return store.insert('scores', {
    id: null,
    sample: sample.id,
    panelist,
    score,
    learned_identity: !!learnedIdentity,
  });
}

// 登记串号：保留各评委提交的原分，仅追加一条更正来件。
export function recordWrongAlias(store, { sample, actual, day, reportedDay = null }) {
  store.require('samples', sample);
  store.require('lots', actual);
  return store.insert('events', {
    id: null,
    type: 'wrong_alias',
    sample,
    actual,
    day,
    reported_day: reportedDay,
  });
}

// 已经知道身份的裁断：原分保留在案，但不再计入独立盲评。
export function markLearnedIdentity(store, scoreId) {
  const row = store.require('scores', scoreId);
  row.learned_identity = true;
  return row;
}

// 有效独立盲评 = 未知身份的原始打分。
export function independentScores(store, sampleId) {
  return store.filter('scores', (a) => a.sample === sampleId && !a.learned_identity);
}
