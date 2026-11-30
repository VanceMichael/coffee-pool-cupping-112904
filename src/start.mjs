import { readFile } from 'node:fs/promises';
import { Auth, seedUsers } from './auth.mjs';
import { createServer } from './server.mjs';
import { Store } from './store.mjs';

const data = JSON.parse(await readFile(new URL('../records.json', import.meta.url), 'utf8'));
const store = new Store(data);
const auth = new Auth(seedUsers());
const server = createServer(store, auth);

const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => {
  console.log(`品牌合作后台已启动：http://localhost:${port}`);
  console.log('演示账号：coop/coop、custodian/custodian、lab/lab、brand/brand、');
  console.log('评委 x/y/z/q（口令同名）、成员 farm-a|farm-b|farm-c、买家 cafe-a|cafe-b|cafe-c（口令同名）');
});
