import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRecords } from '../inspect.mjs';
import { Auth, seedUsers } from '../src/auth.mjs';
import { createServer } from '../src/server.mjs';
import { Store } from '../src/store.mjs';

const data = await loadRecords();
const store = new Store(data);
const auth = new Auth(seedUsers());
const server = createServer(store, auth);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function api(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

async function login(username, password) {
  const { status, json } = await api('POST', '/auth/login', { body: { username, password } });
  assert.equal(status, 200);
  return json.token;
}

test.after(() => server.close());

test('HTTP：登录、角色与数据范围', async () => {
  // 未登录
  let r = await api('GET', '/panel/rounds/R1/samples');
  assert.equal(r.status, 401);
  // 评委看抽样窗口：只有杯号与轮次
  const x = await login('x', 'x');
  r = await api('GET', '/panel/rounds/R1/samples', { token: x });
  assert.equal(r.status, 200);
  assert.equal(r.json.length, 3);
  assert.ok(r.json.every((c) => c.blind && !('lot' in c)));
  // 评委输入分数，服务不代评
  r = await api('POST', '/panel/scores', { token: x, body: { blind: 't043', round: 'R1', score: 81 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.panelist, 'x');
  // 评委不得查看身份对应
  r = await api('GET', '/custodian/samples', { token: x });
  assert.equal(r.status, 403);
  // 保管员可以看对应
  const cust = await login('custodian', 'custodian');
  r = await api('GET', '/custodian/samples?round=R1', { token: cust });
  assert.equal(r.status, 200);
  assert.ok(r.json.every((m) => m.lot));
  // 买家只能查自己的货
  const cafeA = await login('cafe-a', 'cafe-a');
  r = await api('GET', '/buyer/loads/LD1/explanation', { token: cafeA });
  assert.equal(r.status, 200);
  assert.equal(r.json.mark, 'mark-a');
  r = await api('GET', '/buyer/loads/LD3/explanation', { token: cafeA });
  assert.equal(r.status, 403);
  // 成员只能查自己的质保
  const farmA = await login('farm-a', 'farm-a');
  r = await api('GET', '/member/summary', { token: farmA });
  assert.equal(r.status, 200);
  assert.equal(r.json.retention.balance, 5120);
  r = await api('GET', '/retention/members/farm-b', { token: farmA });
  assert.equal(r.status, 403);
  // 品牌方可以走投诉评估
  const brand = await login('brand', 'brand');
  r = await api('GET', '/claims/E2/assessment', { token: brand });
  assert.equal(r.status, 200);
  assert.equal(r.json.mislabel, true);
  assert.equal(r.json.channel, 'shared-pool');
});
