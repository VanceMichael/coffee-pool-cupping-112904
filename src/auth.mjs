import crypto from 'node:crypto';
import { DomainError } from './errors.mjs';

// 角色：合作社职员、样品保管员、评委、试验室、品牌方、成员、买家。
// 身份对应关系只放给样品保管员；评委只见杯号；成员与买家只能看自己。
export const ROLES = ['coop', 'custodian', 'panelist', 'lab', 'brand', 'member', 'buyer'];

export function seedUsers() {
  const users = [
    { username: 'coop', password: 'coop', role: 'coop', name: '合作社职员' },
    { username: 'custodian', password: 'custodian', role: 'custodian', name: '样品保管员' },
    { username: 'lab', password: 'lab', role: 'lab', name: '试验室' },
    { username: 'brand', password: 'brand', role: 'brand', name: '品牌方' },
  ];
  for (const p of ['x', 'y', 'z', 'q']) {
    users.push({ username: p, password: p, role: 'panelist', name: `评委 ${p}`, panelist: p });
  }
  for (const m of ['farm-a', 'farm-b', 'farm-c']) {
    users.push({ username: m, password: m, role: 'member', name: m, member: m });
  }
  for (const b of ['cafe-a', 'cafe-b', 'cafe-c']) {
    users.push({ username: b, password: b, role: 'buyer', name: b, buyer: b });
  }
  return users;
}

function hash(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

export class Auth {
  constructor(users) {
    this.users = new Map(users.map((u) => [u.username, { ...u, passwordHash: hash(u.password) }]));
    this.tokens = new Map();
  }

  login(username, password) {
    const u = this.users.get(username);
    if (!u || u.passwordHash !== hash(password)) {
      throw new DomainError('bad-credentials', '用户名或口令错误', 401);
    }
    const token = crypto.randomBytes(24).toString('hex');
    this.tokens.set(token, u.username);
    return { token, user: this.publicUser(u.username) };
  }

  authenticate(token) {
    const username = this.tokens.get(token);
    return username ? this.publicUser(username) : null;
  }

  publicUser(username) {
    const u = this.users.get(username);
    if (!u) return null;
    const { passwordHash, ...pub } = u;
    return pub;
  }

  require(user, roles) {
    if (!user) throw new DomainError('unauthenticated', '需要登录', 401);
    if (!roles.includes(user.role)) {
      throw new DomainError('forbidden', `角色 ${user.role} 无权办理此业务`, 403);
    }
  }
}
