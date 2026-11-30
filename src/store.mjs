import { DomainError } from './errors.mjs';

// 各表主键前缀。原始来件（records.json）只增不改，后台办理产生的
// 决定、复评、标记等作为新的派生来件追加到各自的表。
const ID_PREFIX = {
  lots: 'K',
  rounds: 'R',
  samples: 'S',
  scores: 'A',
  loads: 'LD',
  events: 'E',
  funds: 'F',
  applications: 'AP',
  packing: 'PK',
  receipts: 'RP',
  issued_marks: 'ID',
  claim_decisions: 'CD',
  reevaluations: 'RV',
  mark_flags: 'MF',
};

export class Store {
  constructor(data) {
    this.data = structuredClone(data);
    for (const name of Object.keys(ID_PREFIX)) {
      if (!Array.isArray(this.data[name])) this.data[name] = [];
    }
  }

  table(name) {
    if (!Array.isArray(this.data[name])) this.data[name] = [];
    return this.data[name];
  }

  find(name, id) {
    return this.table(name).find((row) => row.id === id) ?? null;
  }

  require(name, id) {
    const row = this.find(name, id);
    if (!row) throw new DomainError('not-found', `${name} 记录不存在：${id}`, 404);
    return row;
  }

  filter(name, fn) {
    return this.table(name).filter(fn);
  }

  insert(name, row) {
    if (!row.id) row.id = this.nextId(name);
    if (this.find(name, row.id)) {
      throw new DomainError('duplicate-id', `记录编号重复：${row.id}`, 409);
    }
    this.table(name).push(row);
    return row;
  }

  nextId(name) {
    const prefix = ID_PREFIX[name] ?? 'X';
    let max = 0;
    for (const row of this.table(name)) {
      const m = /^([A-Z]+)(\d+)$/.exec(row.id);
      if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
    }
    return `${prefix}${max + 1}`;
  }
}
