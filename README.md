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
