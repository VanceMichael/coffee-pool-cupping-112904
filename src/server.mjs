import http from 'node:http';
import { DomainError, ensure } from './errors.mjs';
import * as cupping from './cupping.mjs';
import * as rating from './rating.mjs';
import * as sales from './sales.mjs';
import * as claims from './claims.mjs';
import * as queries from './queries.mjs';

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new DomainError('bad-json', '请求体不是合法 JSON', 400));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(text);
}

export function createServer(store, auth) {
  const routes = [];
  const add = (method, pattern, roles, handler) =>
    routes.push({ method, parts: pattern.split('/').filter(Boolean), roles, handler });

  // ---- 会话 ----
  add('POST', '/auth/login', null, ({ body }) => auth.login(body.username, body.password));
  add('GET', '/health', null, () => ({ ok: true }));

  // ---- 合作社登记：产季/成员/来源批/交样、分样、申报 ----
  add('POST', '/lots', ['coop'], ({ body }) => sales.registerLot(store, body));
  add('POST', '/samples', ['coop', 'custodian'], ({ body }) => sales.registerSample(store, body));
  add('POST', '/applications', ['coop'], ({ body }) => sales.registerApplication(store, body));

  // ---- 盲杯抽样窗口：评委见杯号与轮次 ----
  add('GET', '/panel/rounds/:round/samples', ['panelist', 'coop', 'custodian', 'lab'], ({ params }) =>
    cupping.panelWindow(store, params.round),
  );
  add('POST', '/panel/scores', ['panelist'], ({ user, body }) =>
    cupping.submitScore(store, { ...body, panelist: user.panelist ?? user.username }),
  );

  // ---- 样品保管员专属：身份对应 ----
  add('GET', '/custodian/samples', ['custodian'], ({ query }) =>
    cupping.custodianMapping(store, query.round ?? null),
  );
  add('POST', '/custodian/wrong-alias', ['custodian', 'lab'], ({ body }) =>
    cupping.recordWrongAlias(store, body),
  );
  add('POST', '/scores/:id/learned-identity', ['custodian', 'lab', 'coop'], ({ params }) =>
    cupping.markLearnedIdentity(store, params.id),
  );

  // ---- 评级核对与品牌可用性 ----
  add('GET', '/rating/samples/:id', ['coop', 'lab', 'custodian', 'brand'], ({ params }) =>
    rating.evaluateSample(store, params.id),
  );
  add('GET', '/rating/applications/:id', ['coop', 'lab', 'brand'], ({ params }) =>
    rating.evaluateApplication(store, params.id),
  );
  add('GET', '/marks/:mark/usability', ['coop', 'lab', 'brand'], ({ params }) =>
    rating.markUsability(store, params.mark),
  );

  // ---- 销售与装箱 ----
  add('POST', '/loads', ['brand', 'coop'], ({ body }) => sales.registerLoad(store, body));
  add('POST', '/loads/:id/pack', ['brand', 'coop'], ({ params, body }) =>
    sales.packLoad(store, params.id, body),
  );
  add('POST', '/loads/:id/receive', ['brand', 'coop'], ({ params }) => sales.receiveLoad(store, params.id));
  add('GET', '/loads/:id/fulfillment', ['brand', 'coop', 'buyer'], ({ user, params }) => {
    requireOwnLoad(store, user, params.id);
    return sales.fulfillment(store, params.id);
  });
  add('GET', '/loads/:id/certificate', ['brand', 'coop', 'buyer'], ({ user, params }) => {
    requireOwnLoad(store, user, params.id);
    return claims.orderCertificateStatus(store, params.id);
  });

  // ---- 质保留置 ----
  add('GET', '/retention/entries', ['brand', 'coop'], () => sales.retentionEntries(store));
  add('GET', '/retention/members/:member', ['brand', 'coop', 'member'], ({ user, params }) => {
    if (user.role === 'member') {
      ensure(user.member === params.member, 'forbidden', '成员只能查询自己的质保', 403);
    }
    return sales.memberRetention(store, params.member);
  });

  // ---- 投诉与索赔 ----
  add('POST', '/claims', ['buyer', 'brand', 'coop'], ({ user, body }) => {
    if (user.role === 'buyer') requireOwnLoad(store, user, body.load);
    return claims.fileClaim(store, body);
  });
  add('GET', '/claims/:id/assessment', ['brand', 'coop', 'lab'], ({ params }) =>
    claims.assessClaim(store, params.id),
  );
  add('POST', '/claims/:id/confirm-lot', ['lab', 'coop'], ({ params, body }) =>
    claims.confirmClaimLot(store, params.id, body.lot),
  );
  add('POST', '/claims/:id/approve', ['brand', 'coop'], ({ params }) =>
    claims.approveClaim(store, params.id),
  );
  add('POST', '/reevaluations', ['coop', 'lab'], ({ body }) => claims.applyReevaluation(store, body));

  // ---- 买家 / 成员自查 ----
  add('GET', '/buyer/loads/:id/explanation', ['buyer'], ({ user, params }) =>
    queries.buyerExplanation(store, user.buyer, params.id),
  );
  add('GET', '/member/summary', ['member'], ({ user }) => queries.memberSummary(store, user.member));

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const segs = url.pathname.split('/').filter(Boolean);
      const route = routes.find(
        (r) =>
          r.method === req.method &&
          r.parts.length === segs.length &&
          r.parts.every((p, i) => p.startsWith(':') || p === segs[i]),
      );
      if (!route) throw new DomainError('not-found', '接口不存在', 404);
      const params = {};
      route.parts.forEach((p, i) => {
        if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(segs[i]);
      });
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
      const user = auth.authenticate(token);
      if (route.roles) auth.require(user, route.roles);
      const body = req.method === 'POST' || req.method === 'PUT' ? await readJson(req) : {};
      const query = Object.fromEntries(url.searchParams);
      const result = await route.handler({ user, params, body, query });
      send(res, 200, result ?? { ok: true });
    } catch (err) {
      if (err instanceof DomainError) {
        send(res, err.status, { error: err.code, message: err.message });
      } else {
        console.error(err);
        send(res, 500, { error: 'internal', message: '服务内部错误' });
      }
    }
  });
}

function requireOwnLoad(store, user, loadId) {
  if (user.role !== 'buyer') return;
  const load = store.require('loads', loadId);
  ensure(load.buyer === user.buyer, 'forbidden', '只能查询自己的货', 403);
}
