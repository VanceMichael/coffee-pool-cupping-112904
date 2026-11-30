import { actualLot, independentScores, wrongAliasEvent } from './cupping.mjs';

// ---- 单一样杯按公开约定核对 ----
// 约定来自评级轮次：合格分界 minimum_score、独立人数 independent、是否专属 exclusive。
export function evaluateSample(store, sampleId) {
  const sample = store.require('samples', sampleId);
  const round = store.require('rounds', sample.round);
  const valid = independentScores(store, sampleId);
  const panelists = new Set(valid.map((a) => a.panelist));
  const mean = valid.length ? valid.reduce((t, a) => t + a.score, 0) / valid.length : null;
  const rounded = mean === null ? null : Math.round(mean * 100) / 100;
  const meetsIndependence = panelists.size >= round.independent;
  const meetsScore = rounded !== null && rounded >= round.minimum_score;
  return {
    sample: sampleId,
    round: sample.round,
    mean: rounded,
    minimumScore: round.minimum_score,
    independentPanelists: panelists.size,
    requiredIndependent: round.independent,
    meetsIndependence,
    meetsScore,
    pass: meetsIndependence && meetsScore,
  };
}

// 重提链：S3 reuses S1 表示同一份样品的再次提交，追溯到根样品。
function sampleRoot(store, sampleId) {
  let cur = store.require('samples', sampleId);
  const seen = new Set();
  while (cur.reuses && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = store.require('samples', cur.reuses);
  }
  return cur.id;
}

// 申报状态：任一代表样杯被更正串号 → 合批失去合法代表，申报暂停，
// 不再占用样品的代表资格（别的批次已经通过的判定继续可用）。
export function applicationStatus(store, appId) {
  const app = store.require('applications', appId);
  const aliased = app.sample_refs.some((sid) => wrongAliasEvent(store, sid));
  return aliased ? 'suspended' : 'active';
}

// 专属约束：同一份有效样品（含重提链）不得在两个仍并行的专属等级申报里
// 重复提供代表资格。成员可以重提子批——原申报不再并行时重提即合法。
export function exclusivityConflicts(store, appId) {
  const app = store.require('applications', appId);
  const round = store.require('rounds', app.round);
  if (!round.exclusive) return [];
  // 已暂停（失去合法代表）的申报不再占用样品代表资格，不参与并行冲突。
  if (applicationStatus(store, appId) !== 'active') return [];
  const others = store.filter(
    'applications',
    (a) =>
      a.id !== appId &&
      applicationStatus(store, a.id) === 'active' &&
      store.require('rounds', a.round).exclusive,
  );
  const conflicts = [];
  for (const sid of app.sample_refs) {
    const root = sampleRoot(store, sid);
    for (const other of others) {
      if (other.sample_refs.some((s2) => sampleRoot(store, s2) === root)) {
        conflicts.push({ sample: sid, root, conflictsWith: other.id });
      }
    }
  }
  return conflicts;
}

// ---- 申报评级：组合覆盖范围与独立人数按公开约定核对，合批取低档 ----
export function evaluateApplication(store, appId) {
  const app = store.require('applications', appId);
  const issues = [];
  const parts = [];
  for (const [lot, grams] of Object.entries(app.parts)) {
    const reps = app.sample_refs.filter((sid) => store.require('samples', sid).lot === lot);
    const sound = reps.filter((sid) => !wrongAliasEvent(store, sid));
    const evals = sound.map((sid) => evaluateSample(store, sid));
    if (!reps.length) issues.push(`缺少代表样杯:${lot}`);
    else if (!sound.length) issues.push(`代表样杯串号，失去合法代表:${lot}`);
    parts.push({
      lot,
      grams,
      samples: evals,
      represented: sound.length > 0,
      pass: sound.length > 0 && evals.some((e) => e.pass),
    });
  }
  // 试验室确认的组合覆盖范围（按更正后的实际来源）须与申报组成对应。
  const actualCoverage = new Set(app.sample_refs.map((sid) => actualLot(store, sid)));
  for (const lot of Object.keys(app.parts)) {
    if (!actualCoverage.has(lot)) issues.push(`试验室覆盖缺少:${lot}`);
  }
  for (const sid of app.sample_refs) {
    const actual = actualLot(store, sid);
    if (!Object.hasOwn(app.parts, actual)) issues.push(`试验室覆盖超出申报:${sid}→${actual}`);
  }
  for (const c of exclusivityConflicts(store, appId)) {
    issues.push(`专属申报样品冲突:${c.sample}↔${c.conflictsWith}`);
  }
  const means = parts.flatMap((p) => p.samples.map((s) => s.mean).filter((m) => m !== null));
  const jointMean = means.length ? Math.min(...means) : null; // 合批采用其中低的一档
  const pass = issues.length === 0 && parts.every((p) => p.pass);
  return {
    application: appId,
    mark: app.mark,
    round: app.round,
    status: applicationStatus(store, appId),
    parts,
    issues,
    jointMean,
    pass,
  };
}

// ---- 品牌是否可继续使用 ----
export function markUsability(store, mark) {
  const app = store.filter('applications', (a) => a.mark === mark)[0];
  if (!app) return { mark, usable: false, reasons: ['无申报记录'] };
  const evaluation = evaluateApplication(store, app.id);
  const issued = store.filter('issued_marks', (m) => m.mark === mark)[0];
  const flags = store.filter('mark_flags', (f) => f.mark === mark);
  const reasons = [];
  if (!evaluation.pass) reasons.push(...evaluation.issues);
  if (evaluation.status === 'suspended') reasons.push('合批失去合法代表，品牌暂停使用');
  if (!issued || issued.status !== 'issued' || issued.issued_day === null) {
    reasons.push('品牌凭证未签发');
  }
  for (const f of flags) reasons.push(`错标待处理:${f.reason}`);
  return { mark, usable: reasons.length === 0, reasons, evaluation };
}
