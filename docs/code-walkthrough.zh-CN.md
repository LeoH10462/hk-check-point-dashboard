# BorderFlow 逐模块代码剖析

检查日期：2026-12-03。范围包括仓库自有的 PHP、SQL、JavaScript、Blade、CSS、Compose、Dockerfile、辅助脚本与测试；未逐行审计 Composer 锁定的第三方库源码，也未进行浏览器交互验收。

## 1. 请求怎样走完整个系统

```text
浏览器打开网页
  → public/router.php（只放行三个静态资源）
  → public/index.php（加载 Composer、启动 Laravel）
  → bootstrap/app.php（注册 web 和 console 路由）
  → routes/web.php（验证输入、检查登录、查询/修改 MySQL）
  → resources/views/dashboard.blade.php（首次返回页面）
  → public/app.js（后续 fetch API、渲染表格/SVG、提交预约）

官方 CSV → scripts/import-traffic.ps1 → routes/console.php → MySQL
```

这是一套三层数据库应用。前端提供输入和显示，Laravel 决定规则，MySQL 保存数据并执行约束；浏览器中把按钮隐藏并不能替代服务端权限验证。

## 2. 本轮真正复现并修复的四个问题

| 位置 | 如何触发及原结果 | 修复 |
| --- | --- | --- |
| `routes/console.php` 别名解析 | 把 `Lo Wu` 写成 `lo wu`。PHP 数组认为是新别名，MySQL 不区分大小写的唯一键认为是旧名字；新 checkpoint 被忽略，但 daily_traffic 使用新代码，最终外键错误 | 未命中内存映射时，按 MySQL 排序规则查询现有别名/名称；插入后重新读取实际别名所指主键 |
| `routes/console.php` 行校验 | CSV 的口岸名为空，数字和日期正常；原代码建立空名称口岸并接受该行 | 校验列数、空名称和名称长度；无效文件通过交易回滚，不留下前面已建立的临时口岸 |
| `database/02-seed.sql` | MySQL 初始化会话使用 UTC，而 crossing.occurred_at 是不含时区的 DATETIME，Laravel 按香港时间读取；示范记录与当前时间差 8 小时 | 在生成 seed 前指定初始化会话 `time_zone = '+08:00'` |
| `routes/web.php` statistics | 最新日期只有入境数据。原 `SUM(IF(...,total,0))` 把缺失的出境统计返回为字符串 `"0"` | 非匹配方向返回 NULL；若完全没有该方向数据，SUM 得到 NULL，前端显示 `—`，真正的 0 仍显示 0 |

SQL 时区修复适用于新初始化的示范数据，不会自动重写已有数据库内的历史 DATETIME。旧记录是否来自 UTC 初始化，需要确认来源后再迁移；不能把全部真实/导入记录一律加 8 小时。

## 3. 数据库表逐一说明

| 表 | 用途、关键设计 | 检查判断 |
| --- | --- | --- |
| checkpoint | 口岸主数据；code 主键、name 唯一、lanes 必须大于 0 | 结构能支持现有功能；显示名称与历史统计口径仍需区分 |
| checkpoint_alias | 多种名称映射到同一口岸；alias 主键、外键连接 checkpoint | 设计合理；本轮修复了 PHP 与数据库名称比较规则不一致 |
| daily_traffic | 按口岸、日期、方向保存官方分类人数；复合主键；total 为生成列 | 防止重复统计，total 不会被手工误填；source 是来源类别而非完整导入审计 |
| traveller | 虚构旅客、唯一演示证件、复核备注 | 演示身份明确；目前没有真实身份管理工作流 |
| crossing | 某旅客在口岸的过关明细；两个复合索引支持按人或口岸找最近记录 | 外键合理；本轮修复 seed 的时间解释问题 |
| booking_policy | 按生效日期保存周二/周三是否跳过配额流程 | 能保留规则版本；查找的是不晚于出行日的最新规则 |
| quota_day | 当天总容量与已占用量 | UNSIGNED 和 CHECK 限制负数/超额；跨表计数一致性仍由 API 事务维护 |
| quota_slot | 当天某时段容量；(day,opens) 唯一、day 外键 | 可表达日配额与时段配额两层上限 |
| booking | 车辆预约及状态；生成 active_vehicle 后做同车同槽唯一限制 | 取消时 active_vehicle 变 NULL，允许重新预约；used/no_show 继续消耗该日配额是现有规则 |
| booking_audit | 每次创建、状态变化留下时间和状态 | 触发器自动维护；没有保存操作者身份，因为系统只有共用 operator 身份 |
| simulation | 模拟参数与结果以 JSON 保存，外键连接口岸 | 适合保存回放快照；不适合直接以 JSON 做复杂跨情景统计，现有功能未要求 |
| demo_reconciliation | 根据官方人数生成的分类明细，按 seq 标识 | 能验证合成过程数量一致；不是独立的真实旅客数据来源 |

`database/03-integrity.sql` 补充上述外键；`04-utf8.sql` 修复中文演示文本；`05-checkpoint-names.sql` 更新显示名称并保留别名。MySQL Dockerfile 按文件名前缀顺序执行初始化脚本；已有 mysql 数据卷不会因为重建 app 容器而自动重跑初始化 SQL。

### 三个预约触发器

- `booking_create`：插入预约后写入审计。
- `booking_transition`：只允许 booked 转成 cancelled、used 或 no_show，并禁止同时更换车辆/时段。
- `booking_change`：状态更新成功后写入审计。

这些触发器不负责增减 quota_day/quota_slot。若直接 SQL 插入预约，外键和唯一键仍生效，但配额计数不会自动同步；需要通过当前 API 操作才能保证这部分业务不变量。

## 4. 官方数据导入逐步说明

`traffic:import` 的顺序是：检查来源 → 打开 CSV → 读取表头 → 载入口岸别名 → 开启事务 → 逐行解析日期/名称/方向/人数 → 校验分类和与总量 → 解析口岸 → 每 500 个不同统计键执行 upsert → 提交事务。

- 日报与节日数据列位置不同，offset 负责偏移；节日数据只保留 2021 年之前的行，避免与现有日报范围混用。
- upsert 的键是 `(checkpoint_code,day,direction)`，重复导入更新分类人数，不增加重复主键行。
- 一个文件放在一笔事务中，有错误会整体回滚。批次是写入批次，不是每批提交一次；目前约 7.6 万行规模已实测通过。
- 日期警告/错误、非数字、分类和不等于总量都会被拒绝；本轮补齐名称与短行检查。
- 当前表头只检查第一格包含 Date，并未严格验证所有列名。上游如果重排列，通常会被行校验拒绝，但若仍能满足数值/方向规则，不能保证发现全部语义错列。可进一步按列名映射并记录导入来源 URL、时间、文件哈希。
- 本轮用 `lo wu` 验证别名兼容；没有覆盖任意上游格式变化或多个导入任务同时建立同名新口岸的情形。

`traffic:reconcile` 先锁定所选日统计、删除旧合成明细、分批生成分类记录，再 GROUP BY / COUNT 比较分类人数。复杂度取决于该日总人数，锁与事务保证该次生成的一致性；结果一致不能独立证明真实旅客资料正确。

## 5. 路由/API 逐组说明

| 路由 | 执行的工作 | 检查结论或边界 |
| --- | --- | --- |
| `/`、`/operations` | 返回同一 Blade 模板，用 operator 标志切换页面 | `/operations` 本身可公开打开登录页，受限数据在 ops API 中检查 |
| `/operations/checkpoints/{code}` | 未登录重定向，已登录校验口岸并返回详情页 | 有存在性检查和 no-store；LSC 被显式排除 |
| `/api/login` | 验证字段、比较环境配置、更新 Session ID、保存 operator 标志 | 有 8 次/分钟限流；密码最少 12 字符；不是多账号权限系统 |
| `/api/logout` | 失效会话并更新 CSRF token | 已实测登出后 ops API 返回 401 |
| `/api/checkpoints` | 校验方向/旅客类型、缓存官方状态 300 秒、附加口岸交通数据 | 官方服务失败时返回 null，并显示不可取得；测试允许该降级，不证明外部服务始终可用 |
| `/api/history` | 获取指定口岸/方向最近 28 条，倒序查询后反转返回 | 28 条不等于连续 28 个自然日；页面现有文字写的是“笔”，与实现一致 |
| `/api/ops/travellers` | 按姓名/证件 LIKE 搜索，最多 50 人 | 输入由查询构造器绑定；% 和 _ 仍是 LIKE 通配符，不是字面字符 |
| `/api/ops/travellers/{id}` | 返回资料、计数和最近 100 条过关 | 计数和记录均排除 LSC，因此不能无条件称为所有口岸累计次数 |
| `/api/ops/checkpoints`、`.../minute` | 列出口岸；用代码/分钟做确定性伪随机分钟客流 | 明确 source=simulation；不是官方实时人流测量 |
| `/api/ops/checkpoints/{code}/details` | 按日合并两个方向、返回最近 30 个有记录的日期、补最近七天的 null | 缺报日期保留为空；最近 30 个记录日期不一定连续 |
| `/api/ops/crossings` | 连接旅客与口岸，可筛选日期、口岸和方向 | 日期使用 >= 当天、< 次日的范围，保留 occurred_at 索引使用机会；最多 100 条 |
| `/api/ops/statistics` | 取数据中的最新日期，按口岸汇总两个方向 | 本轮修复缺方向误报 0；“最新日期”不等于一定为今天 |
| `/api/ops/database-lab` | 用固定的索引提示对同一个绑定日期执行 EXPLAIN ANALYZE | 没有把用户输入拼成可执行 SQL；单次实测用于说明执行计划，不代表稳定性能 |
| `/api/ops/simulations` GET/POST | 校验模拟参数，计算基准和情景，保存/读取 JSON | 参数范围阻止零通道/零 ramp；保留最近 15 条回放 |
| `/api/ops/slots` | 幂等建立演示时段，再过滤截止时间和出行日策略 | GET 会写演示数据；生成范围从后天到第 12 天。是否应允许新部署在中午前预约明天，需要确认业务窗口 |
| `/api/ops/bookings` GET/POST | 查询最近 50 条；或在事务中增加两层配额并建立预约 | 失败回滚、重复预约、时段满但日未满的回滚均有针对性实测 |
| `/api/ops/bookings/{id}/status` | 锁定预约、检查时间/状态、取消时释放配额、更新状态 | 重复取消、过早 used/no_show 均被拒绝；used/no_show 合法时间内的成功转换还未做固定时钟集成测试 |
| `/api/ops/bookings/{id}/audit` | 按预约 ID 返回状态审计 | 受 operator 中间件保护；不存在 ID 返回空数组，目前没有区分“无记录”和“预约不存在” |

## 6. 预约事务为什么不会简单超卖

创建时按顺序做三件事：

```sql
UPDATE quota_day  SET reserved = reserved + 1 WHERE day = ? AND reserved < capacity;
UPDATE quota_slot SET reserved = reserved + 1 WHERE id = ? AND reserved < capacity;
INSERT INTO booking (...);
```

它们位于同一个数据库事务中。UPDATE 的条件与加一由数据库原子执行，并非先 SELECT 后在 PHP 里加一。日满则第一步拒绝；时段满则第二步拒绝、回滚第一步；同车重复唯一键冲突则 INSERT 失败，回滚前面两步。`DB::transaction(...,3)` 允许对 Laravel 判断为并发冲突的异常重试，不能解释为任意错误都会重试。

取消先锁住 booking，只有 booked 能继续，然后按日、时段顺序释放容量并更新状态。第二次取消读到终态就拒绝，因此不再次减配额。创建和取消涉及不同顺序的预约锁/唯一键锁，数据库仍可能发生死锁；事务重试负责这类可恢复冲突，不能声称“设计完全不可能死锁”。

本轮除 200 请求测试外，另测了：同车重复预约 → 409；未到时段即 used/no_show → 409；成功取消后再取消 → 409；单槽满额但日配额还有余额时创建 → 409；最后直接读 MySQL 验证两层 reserved 均回到 0。

## 7. 三个应用类

| 文件 | 说明 | 边界 |
| --- | --- | --- |
| `app/OperatorOnly.php` | 每个 ops 请求检查 session.operator，并给成功响应加 no-store | 它才是数据访问控制；前端 operator 布尔值只控制显示 |
| `app/BookingRules.php` | 用香港时区计算出行前一天中午的独占截止点；可按策略排除周二/周三 | 共享逻辑防止列表与提交分歧；原始日期来自 MySQL DATE，不用于解析任意自由文本 |
| `app/QueueModel.php` | 60 次循环：arrivals 逐步增加，served 受容量限制，queue 守恒，wait=queue/capacity | 这是容量情景模型。等待量是近似清空时间，每通道每分钟 4 人是人为假设；不是经过真实排队数据校准的预测模型 |

QueueModel 本身不防御非法直接调用，如 lanes=0 或 ramp=0。现有 HTTP 入口已验证最小值为 1，所以不是当前接口可触发的除零漏洞；以后增加新的调用入口时要保持这一前置条件，或将校验移入模型。

## 8. 前端函数逐组说明

| 函数/部分 | 作用 | 检查判断 |
| --- | --- | --- |
| t、pointName、number | 翻译、口岸名称回退、数字格式 | 静态 t 文案均有翻译；后端验证器生成的动态英文消息不一定有逐句翻译 |
| api | GET/POST、JSON、Accept、CSRF 请求头和错误消息 | 和 Laravel 会话配合；页面持有旧 token 时会 419，当前需刷新恢复 |
| act、bind、action | 捕获错误、阻止默认提交、提交时禁用按钮、创建动作按钮 | submit 按钮防重复提交；状态动作按钮没有同样禁用，但后端状态锁仍阻止重复取消扣减 |
| node、table | 创建节点、表头/单元格和空态 | 数据通过 textContent 写入；没有发现把旅客姓名直接作为 HTML 插入的路径 |
| chart | SVG 折线与点；null 断开线段 | 数据缺失不画成 0；目前没有日期坐标轴/数值刻度，用户只能借助表格理解具体值 |
| history、refresh | 读取官方状态/历史，定时刷新；request 编号抑制一部分旧响应 | 历史与状态有请求编号；其他列表/旅客详情未统一处理乱序响应，快速操作时有旧结果覆盖新结果的可能 |
| renderPoints | 口岸卡片、选中状态、最低等候等级比较 | 排名只接受数值 0/1/2；未严格校验的外部状态若改成字符串，卡片文案可能正常但排名会缺失，属于上游格式兼容边界 |
| travellers、crossingRows | 搜索和详情/流水渲染 | 有 50/100 条上限，无分页和“只显示前 N 条”提示；数据扩大后容易被理解成完整结果 |
| showSimulation、runs | 基准/情景图、60 分钟滑块、保存结果回放 | 使用数据库保存结果回放；默认假设结果 JSON 结构完整，历史损坏记录会走通用错误提示 |
| bookings | 并行读取 slots 和 bookings、创建选择项与状态按钮 | 满额时段被禁用；所有 booked 行都显示三种状态动作，实际允许时间由后端判断，提前点击会得到错误提示 |
| loadLiveCheckpoints | 口岸选择、每 10 秒更新模拟分钟流量 | 请求编号避免口岸快速切换时覆盖新选择；同一分钟内取值一致是设计行为 |
| checkpointDetails | 今日、七天、历史和今日虚构旅客 | 详情页数据只在打开时读取，不会像主页那样周期刷新；停留跨日后需要刷新 |

Blade 使用 `{{ }}` 输出文本，并通过 `Js::from` 注入翻译对象。CSS 包含可滚动表格、响应式卡片和焦点样式；这些属于静态检查，本次未验证所有屏幕宽度和真实键盘操作。

## 9. 配置、启动与辅助脚本

| 文件 | 职责与检查结果 |
| --- | --- |
| composer.json / composer.lock | 要求 PHP ^8.3、Laravel 12，锁定依赖；本次实际 composer install 和平台检查通过，未逐个审计第三方源码 |
| artisan | Laravel CLI 入口；用于导入和对账 |
| bootstrap/app.php | 注册网页/命令路由与 Laravel 默认处理中间件；没有手工关闭 CSRF |
| config/app.php | 香港时区、加密 key、debug=false；APP_KEY 由本地或 CI 随机生成 |
| config/database.php | MySQL、utf8mb4、严格模式、连接会话 +08:00；这不自动改变 MySQL 初始化 SQL 所用会话，因而 seed 需单独修复 |
| config/borderflow.php | 从环境读取共用 operator 用户名/密码 |
| Dockerfile | 构建 PHP、pdo_mysql 和 Composer vendor；启动 8 worker 的 PHP 内置服务器。适合现有本机课程演示，200 请求不等于 200 个服务器进程同时执行 |
| database/Dockerfile | 使用 MySQL 8.4，复制初始化 SQL |
| compose.yaml | 数据卷、DB healthcheck、app 启动依赖；Web 端口只绑定 127.0.0.1；没有把 MySQL 端口公开到宿主机 |
| .env.example / .gitignore / .dockerignore | 提供配置样例并排除 .env、vendor、storage 等本机运行产物 |
| scripts/import-traffic.ps1 | 下载两份官方 CSV、复制入容器、调用导入；Docker 子命令失败会抛错停止 |
| scripts/upgrade-utf8.ps1 | 在保留数据卷情况下执行文本/名称升级；本轮在已导入数据和产生预约审计后实际执行成功。未修改引号 |
| scripts/render-report.py | 用 ReportLab 将 report.md 转 PDF；依赖 Windows 字体，且只是有限的 Markdown 解析器，不是完整 Markdown 渲染器 |
| docs/report.md / BorderFlow-report.pdf | Markdown 已更新为实测数据，PDF 仍是原快照；最终提交材料应以新 Markdown/日志为准，PDF 另行同步 |
| docs/demo-script.md / img | 演示顺序与静态截图；截图不会随代码自动更新 |

## 10. 测试与这封失败通知的来由

先只提交新的边界测试，让旧实现运行一次：[失败运行 #2](https://github.com/wh1720184836-oss/hk-check-point-dashboard/actions/runs/47140391884)。其中三个 PHP 回归和一个 HTTP 统计断言失败，正好定位到本轮四个问题；原来的 200 请求 smoke 仍然通过。这解释了为什么之前绿色不能证明所有边界均正确。

随后提交修复 `0528f3f5885de21f5ce1f187049b7952917a96b0`：[成功运行 #3](https://github.com/wh1720184836-oss/hk-check-point-dashboard/actions/runs/47141043201)，所有步骤通过。

- `tests/unit.php`：617 项确定性规则/模型断言。
- `tests/smoke.mjs`：原有主要 HTTP 流程、执行计划和 200 个预约请求；8 成功、192 冲突，取消后检查恢复和审计。
- `tests/deep-regression.php checks`：真实 Laravel/MySQL 下检查 seed 时区、名称比较规则、空名称拒绝和整文件回滚。
- `tests/deep-regression.mjs`：构造缺少方向的官方统计及旧策略时段，检查缺失值、直接绕过策略、重复预约、单槽满额回滚、提前核销和重复取消；调用 PHP verify 直接核对 MySQL 计数。
- `.github/workflows/integration.yml`：全新环境构建、官方导入、原 smoke、新回归、PowerShell 升级；最后删除该次运行的一次性容器和数据卷。

深度回归会写入专用测试数据，要求 `BORDERFLOW_DISPOSABLE_TEST=1`；只用于一次性数据库，不是给共享演示库的日常检查命令。CLI 层有安全开关，测试用记录随 CI 数据卷一起清理。

## 11. 剩余问题按优先级处理

1. **先确认统计范围。** LSC 的排除使“累计过关次数”漏掉该口岸；LMC 的新显示名称与 LSC 的历史口径也不能混同。这是数据含义问题，应先明确小组预期再统一改 API、文案、名称和测试。
2. **确认预约开放窗口。** 截止规则允许“明天中午前截止”的预约，但时段生成从后天起；新部署是否应在中午前提供明天的选项，需要确定规则。
3. **说明列表上限并改善快速操作。** 旅客 50、流水 100、预约 50、模拟 15，目前无分页提示；搜索/详情的异步响应也没有全部加最新请求保护。
4. **补交付一致性。** PDF、截图、ER 图和规范化说明应与最终代码一致；有分表并不自动构成 BCNF 证明。

本轮没有发现可从已读路由直接利用的原始 SQL 拼接输入或前端姓名 HTML 插入路径；这属于代码检查结论，不是对整个 Laravel 依赖及所有部署场景的安全认证。
