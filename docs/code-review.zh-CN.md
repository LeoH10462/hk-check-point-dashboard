# 代码检查与 DSC5003 课件对应说明

检查日期：2026-12-03。原始代码：`e1074bb9889cc8dbf3d5595a9b13e0eb990fc322`（GitHub main）。

## 结论

项目确实使用了 DSC5003 的核心内容，特别是关系模型、SQL、完整性约束、触发器、数据库应用架构、索引和事务。它具有实际数据库读写、导入和执行计划比较，并非只有展示页面。已确认并修复两处预约规则问题。2026-12-03 已在 GitHub Actions 的 PHP 8.3 / MySQL 8.4 容器环境完成 HTTP smoke 和 200 请求预约并发复测，结果通过；这不能代替老师的评分标准，本次未找到项目作业要求或评分表。

## 已修复的问题

### 1. 列表提供已经过预约截止时间的时段

原位置：`routes/web.php` 的 `GET /api/ops/slots`。

原查询只要求出行日期晚于今天。项目规定出行前一天中午截止，因此今天中午以后，明天的旧时段仍可能出现在选择框，提交后才返回冲突。例如香港时间 2026-12-03 12:00 以后，12 月 4 日的时段不应再提供预约。

修复：新增 `app/BookingRules.php`，按香港时间计算独占的中午截止边界；列表过滤不符合规则的时段，并用 `values()` 保持 API 返回 JSON 数组。预约接口也调用同一规则。

### 2. 旧时段可以绕过周二/周三策略

原位置：`routes/web.php` 的 `POST /api/ops/bookings`。

原逻辑只在生成时段时跳过周二、周三，提交接口只检查截止时间和配额。如果数据库已经存在这些日期的时段（例如策略更新之前生成，或者由 SQL 导入），知道 slot ID 就能绕过日期策略预约。

修复：提交时按出行日期查找最新生效的 `booking_policy`，检查周二/周三规则；列表对旧时段执行相同检查。校验失败发生在配额更新之前，返回 409。并补充时段被删除时的显式处理及英文错误文案。

这里沿用项目现有语义：`tue_wed_free = true` 表示该日不开放这个配额预约流程，并不表示停止通关。

## 还需关注的范围和证据问题

1. **LSC 被全局排除。** `routes/web.php` 在公开口岸、历史流量、旅客记录、统计、模拟等接口中反复排除 `LSC`。种子数据中旅客 1 有两次过关，但接口累计次数只给出 1，现有 smoke 测试也固定期望 1。如果“累计过关次数”意指所有过关记录，这个口径有误；如果只计算展示范围，应修改界面说明。此次保留原展示范围，没有擅自删除业务过滤条件。入境处现行口岸列表仍列有 Lok Ma Chau Spur Line，因此不能仅凭现有代码将其解释为不存在的口岸。[官方口岸列表](https://www.immd.gov.hk/eng/contactus/control_points.html)
2. **名称映射需要与官方 CSV 独立核对。** `database/05-checkpoint-names.sql` 把 `LMC`（原 Lok Ma Chau）改为 Futian / Lok Ma Chau，但 `LSC`（Lok Ma Chau Spur Line）是另一条历史数据主键。代码没有合并这两个主键；不能仅靠改显示名称把两种历史统计当成同一口岸。建议报告明确香港侧、内地侧及历史口径的对应关系，展示最新名称时保留原始统计名称。
3. **合成对账不能证明真实明细准确。** `traffic:reconcile` 根据已导入的官方分类人数生成相同行数，再 COUNT 比较。这可以验证合成过程、分批写入和分类数量，却不能独立验证真实旅客明细，也不能独立证明 CSV 导入无误。答辩时应称为“合成数据数量一致性验证”。
4. **性能是单次测量。** `docs/report.md` 已更新为本次 CI 实测：200 请求中 8 成功、192 冲突；索引实验读取 14 行，全扫描读取 76,004 行。完整运行日志可供核查，但一次运行不足以代表稳定吞吐量或多用户长期负载；原 PDF 报告本次未重新生成，最新数字以 Markdown 报告和 CI 日志为准。
5. **配额跨表一致性依赖应用事务。** `CHECK` 只能限制单表 reserved 上限；日配额、时段配额与有效预约数之间的一致性由 API 的增减和回滚维护。直接 SQL 写入 booking 不会自动维护配额。课程演示应通过 API 操作，并说明该边界。

## 与课件的逐章对应

以下对照实际读取了下载目录里的 DSC5003 课件。页码按 PDF 页序计。

| 课件 | 项目证据 | 覆盖判断 |
| --- | --- | --- |
| 第 1 讲 Introduction & ER；第 2 讲 Relational | `database/01-schema.sql`、`03-integrity.sql`：checkpoint、traveller、crossing、quota、booking，以及主键和外键。ER 模型见第 1 讲第 42 页；参照完整性见第 2 讲第 26–28 页 | 已实际应用；技术报告目前主要写箭头关系，建议补正式 ER 图、基数及参与约束 |
| 第 3 讲 Relational Algebra | 过关查询中的筛选、指定返回列和连接，对应选择、投影、连接 | SQL 中有对应操作；没有显式关系代数推导 |
| 第 4 讲 SQL | `routes/web.php` 的 crossings、statistics、details，以及 `routes/console.php` 的分类 COUNT：JOIN、WHERE、ORDER BY、GROUP BY、SUM、COUNT；课件 JOIN 第 38 页、分组第 71–74 页 | 已实际应用；并不要求为了覆盖语法而添加无用途查询 |
| 第 5 讲 Constraints & Triggers | `PRIMARY KEY`、`UNIQUE`、`FOREIGN KEY`、`CHECK`；`booking_create`、`booking_transition`、`booking_change` 触发器维护审计及状态转移。课件 CHECK 第 12–19 页、Triggers 第 28 页起 | 覆盖明确，是项目可重点演示的部分 |
| 第 6 讲 Design Theory | 分离口岸、别名、旅客、过关、配额、预约等实体 | 有分表设计；缺少函数依赖、候选键和规范化论证。BCNF 定义见第 44 页，不能仅凭分表宣称所有表达到 BCNF |
| 第 7 讲 Database Application | Blade/JavaScript 页面 → Laravel API → MySQL，查询构造器和绑定参数；课件三层架构见第 36–39 页 | 与数据库应用架构直接对应；Laravel 本身是实现工具 |
| 第 8 讲 Time Complexity | 固定 60 分钟排队循环、按记录数扫描的 CSV 导入、索引与扫描比较 | 可分析复杂度，但当前文档没有系统论证。固定 60 步对输入参数是 O(1)，推广成 T 分钟才是 O(T) |
| 第 9 讲 Storage & Indexing | `traffic_day(day,direction)`、`traveller_recent(traveller_id,occurred_at)`、`checkpoint_recent(checkpoint_code,occurred_at)` 和复合主键；B+ 树见第 22 页起 | 使用数据库索引；不是项目自己实现了一棵 B+ 树 |
| 第 10 讲 Query Evaluation | `/api/ops/database-lab` 对相同 SQL 使用 `IGNORE INDEX` / `FORCE INDEX` 并执行 `EXPLAIN ANALYZE`；课件第 16 页讨论 day 上 B+ 树索引 | 是明确的课程应用；强制索引用于受控比较，不能证明优化器总应强制选它 |
| 第 11 讲 Parallelism | Node smoke 测试并发提交请求；单个 MySQL 实例处理事务 | 有并发访问，未实现分布式数据库、MapReduce、Hadoop 或 Spark，不能宣称覆盖这些实现 |
| 第 12 讲 Transaction | `DB::transaction(..., 3)`、条件 UPDATE、失败回滚、`lockForUpdate()`；ACID 见第 14–18 页 | 是核心应用；存在事务并不代表配置了 SERIALIZABLE 隔离级别，也不代表所有异常已经实测 |

### 答辩时值得解释的设计

- `daily_traffic` 的主键是 `(checkpoint_code, day, direction)`，导入使用 upsert，所以重复导入不会为同一统计键新增多份记录。
- `quota_day` 和 `quota_slot` 依次执行带 `reserved < capacity` 条件的原子 UPDATE；时段增加失败或预约唯一键冲突时，整个事务回滚日配额增加。
- 同车同一时段的唯一约束使用生成列 `active_vehicle`，取消后生成 NULL，MySQL 允许多个 NULL，使取消后的重新预约成为可能。
- `total` 和 `active_vehicle` 是派生生成列。规范化分析应说明基础属性的函数依赖和派生列用途，避免未经分析直接宣称整个物理表均满足 BCNF。
- 队列模型检验人数守恒，属于应用模拟；每通道每分钟处理 4 人是沙盒假设，不是由官方统计训练出的预测模型。

## 本次验证

后续逐模块检查又复现并修复了口岸别名比较、空名称导入、seed 时区和缺报方向四处问题。[逐模块完整分析](code-walkthrough.zh-CN.md)说明每个文件和接口的职责、问题与剩余边界；[修复后的最新完整回归](https://github.com/wh1720184836-oss/hk-check-point-dashboard/actions/runs/47141043201)全部通过，包括原有 200 请求 smoke、新增导入/时间回归、配额回滚和 PowerShell 升级。

实际执行并通过：

- `php tests/unit.php`：617 项断言，覆盖截止时间前一秒/整点/后一秒、UTC 与香港时间等价、周二/周三策略开关、5 组队列场景的逐分钟人数守恒与容量限制。
- 对 app、routes、bootstrap、config、public 下的 11 个普通 PHP 文件执行 `php -l`，全部通过；不含 Blade 模板编译验证。
- `node --check public/app.js`、`node --check tests/smoke.mjs`：通过。
- `git diff --check`：通过；翻译 JSON 解析通过。

初次本地检查只有 PHP 8.2.12，因此随后新增 `.github/workflows/integration.yml`，在 GitHub 的 Ubuntu 24.04 环境使用项目 Dockerfile 和 Compose 完成了实际构建与复测。

[本次成功运行及完整日志](https://github.com/wh1720184836-oss/hk-check-point-dashboard/actions/runs/47135215675)，被测提交：`37b1c5260f9c9b284d4744eef6b45f17b4ef35ae`。

| 实际项目 | 2026-12-03 CI 结果 |
| --- | --- |
| 运行环境 | PHP 8.3.37、MySQL 8.4.13、Node.js 22；Composer 平台依赖检查通过 |
| 容器启动与网页 | 全新数据库初始化成功，Laravel 首页 HTTP 成功响应 |
| 纯 PHP 规则和模型 | 617 项断言通过 |
| 每日官方 CSV | 导入 63,958 行 |
| 节日官方 CSV | 导入 12,046 行 |
| 罗湖 2025-09-01 入境合成对账 | 居民 74,376、内地访客 12,302、其他 599，合计 87,277；按分类均一致 |
| HTTP smoke | 登录、未授权隔离、登出、历史、旅客、详情、模拟和执行计划接口通过 |
| 200 请求预约 | 8 成功、192 冲突；审计和取消后的时段/日配额恢复检查通过 |
| 查询执行计划 | 2026-12-02 入境汇总：全扫描实际 76,004 行、聚合 14.5 ms；日期索引实际 14 行、聚合 0.0547 ms |

原始 CSV 的 SHA-256（保存在 CI 日志中）：每日 `f349bbae3ca0fd391268d99a1362967f6610ce0da0867db917ec026c9d75dc25`；节日 `a2188012f6792091b94b49bbfa7fdfa79bf7cba08287c02ede56c20a89b89f5c`。

HTTP smoke 访问了 Laravel 和 MySQL，但没有进行浏览器点击、图表绘制和所有异常分支的验收；617 项断言仍然是规则与模型检查，不等于 617 个整站用例。官方等候时间外部服务失败时允许返回空状态，smoke 不保证该服务一直可用。

本机若也要运行，安装 Docker Desktop 并准备 WSL 2 后，Docker 会安装容器内的 PHP、Composer 依赖和 MySQL；不需要为了这个项目单独替换 Windows 上的 PHP。可运行：

```powershell
docker compose up -d --build
docker compose exec app php tests/unit.php
powershell -ExecutionPolicy Bypass -File .\scripts\import-traffic.ps1
$env:OPERATOR_PASSWORD = Read-Host '输入 .env 中的运营密码'
node tests/smoke.mjs
```

额外手工回归：在一次性演示数据库里建立受周二/周三规则限制的旧时段，确认列表不返回它、直接 POST 其 ID 得到 409，而且 quota_day、quota_slot 和 booking 均未新增占用；验证截止整点也是同样结果。不要在共享演示数据中随意改系统时间。

## 建议交付前补充的材料

优先补 ER 图和主要表的函数依赖/候选键说明，再保存一次真实的导入、索引执行计划、预约冲突与回滚测试记录。队列模拟可作为应用功能，但课程亮点应放在约束、事务和查询优化上。是否满足所有评分项仍需结合小组的项目要求核对。

本次修复使用分支 `codex/review-booking-validation`，通过 Fork 的 Pull Request 提交原仓库审核。原仓库仍由小组维护者决定是否合并。
