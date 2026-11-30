# 咖啡合作评级的样杯、品牌批次与装箱留置

业务样本由合成记录组成，`records.json` 按收件来源分组，每条原始记录有 `id`。各组会保留晚到、部分确认或有争议的原始来件。

`blind` 是杯测编号，不包含提供人。只有样品保管员能查询与成员的对应。等级以公开批次要求中的合格分界和独立人数为准，分数使用百分制。每个有代表性的子批分别比较有效独立打分的算术平均值，合批采用其中低的一档。交付重量用克，质保按实际受理且验收的子批净重乘每千克分值。无法归因只允许按买卖双方确认的品牌共担约定动用共担款，不自动归到某一成员。

- `lots` 包含 `id`, `member`, `harvest`, `stock`, `premium_rate`。
- `rounds` 包含 `id`, `minimum_score`, `independent`, `exclusive`。
- `samples` 包含 `id`, `blind`, `lot`, `round`, `grams`, `reuses`。
- `scores` 包含 `id`, `sample`, `panelist`, `score`, `learned_identity`。
- `loads` 包含 `id`, `label`, `buyer`, `contributions`, `state`。
- `events` 包含 `id`, `type`, `sample`, `actual`, `day`, `load`, `label`, `grams`。
- `funds` 包含 `id`, `members`, `brand_cover`, `limit`。

使用 Node.js 22.23.4。`npm run records` 查看资料类别和数量，`npm run records -- lots` 查看一组原始内容，`npm test` 检查记录编号及引用。

品牌申报 `applications` 带品牌标识、评级轮次与代表样杯。封签记录 `packing` 是收货人见到的实际标签与净重；销售单的 `label` 是约定的标识。投诉的 `seal` 引向实际收货，`confirmed_lot` 仅在人工确认归因后填写。`reported_day` 是实验室更正的收件日，与实际发生日分开。账款仅是买方付款原凭据。

`issued_marks` 取自合作社的签发原单，带 `issued_day` 才有既往签发凭据。销售可以在等待签发时登记，此时保留约定标识，等待实际签发后才可用于出货。

## 品牌合作后台（`src/`）

在原始来件之上提供从分样到买家索赔的办理服务。原始记录只增不改：串号更正、评分、赔付决定、复评等都作为新来件追加。`npm start` 启动（默认 `:8080`，`PORT` 可改），`npm test` 跑全部检查。

演示账号（口令均与用户名相同）：`coop` 合作社、`custodian` 样品保管员、`lab` 试验室、`brand` 品牌方、`x`/`y`/`z`/`q` 评委、`farm-a|b|c` 成员、`cafe-a|b|c` 买家。先 `POST /auth/login` 拿 token，之后带 `Authorization: Bearer <token>`。

| 接口 | 角色 | 用途 |
| --- | --- | --- |
| `POST /lots`、`POST /samples`、`POST /applications` | coop / custodian | 登记来源批与交样、分样（杯号同轮次唯一，可登记重提）、子批交叉申报 |
| `GET /panel/rounds/:round/samples`、`POST /panel/scores` | panelist | 抽样窗口只有杯号与轮次；分数由评委输入，服务不代评 |
| `GET /custodian/samples`、`POST /custodian/wrong-alias`、`POST /scores/:id/learned-identity` | custodian / lab | 身份对应仅保管员；串号与知身份只追加来件，原分保留 |
| `GET /rating/samples/:id`、`GET /rating/applications/:id`、`GET /marks/:mark/usability` | coop / lab / brand | 按公开约定核对覆盖范围与独立人数，合批取低档 |
| `POST /loads`、`POST /loads/:id/pack`、`POST /loads/:id/receive`、`GET /loads/:id/fulfillment` | brand / coop（买家查自己） | 等待签发可登记销售；签发后才可出货；已成交未装箱与真正装出分列 |
| `GET /retention/entries`、`GET /retention/members/:member` | brand / coop / 成员本人 | 质保按实交贡献净重 × 每千克分值收取 |
| `POST /claims`、`GET /claims/:id/assessment`、`POST /claims/:id/confirm-lot`、`POST /claims/:id/approve` | buyer 投诉，brand / coop / lab 办理 | 过磅、样杯、换货证据；交货与责任覆盖对应才批准 |
| `POST /reevaluations`、`GET /loads/:id/certificate` | coop / lab | 后到的复评：已交付订单停用旧凭证但保留付款与质保权 |
| `GET /buyer/loads/:id/explanation`、`GET /member/summary` | buyer / member | 买家查能否继续用标与补救；成员查公开结论与质保余额 |

规则要点：已知身份的裁断保留但不计入独立盲评；一个子批代表错误只暂停失去合法代表的合批；同一份有效样品（含重提链）不得重复代表两个仍并行的专属申报；错标投诉影响品牌可用性并走共担池，不记作标签所指子批的质量责任；未确认归因（`confirmed_lot` 为空）的赔付只能按共担合同约定动用共担款，不擅自扣到某个成员；成员视图对别家子批与样杯编号脱敏。
