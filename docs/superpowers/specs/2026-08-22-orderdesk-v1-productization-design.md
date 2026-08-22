# 阶段 5：订单工作台 V1.0 产品化与正式交付设计

## 1. 目标与冻结边界

阶段 5 的目标是尽快交付一个可以安装、启动并完成日常订单工作的 `订单工作台 V1.0.0`。

本阶段不重新设计阶段 1～4 的订单业务，不修改已经验收的金额、状态、Excel、收款、扣款、流水、同步和欠款筛选规则。阶段 5 只处理产品化、数据安全、启动体验、旧 Quanto 入口停用、异常提示、打包和发布验证。

以下内容明确不属于本阶段：库存、采购、供应商、报价、商品管理、图片/拍照导入、Dashboard/Reports、云同步、多用户、权限、账号登录、手机端、服务器和 AI 功能。

阶段 5 的工作区保持在 `feature/order-core-v1`，不修改阶段 0～4 历史提交，不物理删除 Company manager，不删除旧 SQLite 表。

## 2. 当前基线审计结论

- 当前分支为 `feature/order-core-v1`，阶段 4 提交为 `c0c55a5`，工作区干净。
- 当前测试基线为 49 个测试。
- 当前主进程依赖 `company-manager` 管理 `activeDb`，数据库默认位于用户 Documents 下的 `Quanto Data` 目录。
- 旧流程要求用户先选择或创建 Company；选择后才打开数据库并执行 Drizzle migration。
- 当前用户可见导航仍包含 Dashboard、Invoices、Payments、Reports、Customers、Items、Taxes、Discounts、Formats 和 Settings。
- 当前应用、窗口、安装包、快捷方式和更新配置仍包含 Quanto 名称；`update-electron-app` 和 GitHub publisher 仍指向原 Quanto 仓库。
- 当前没有备份基础设施。

这些问题会在阶段 5 处理，但底层数据库生命周期继续复用，不进行大规模重写。

## 3. 方案选择

采用“现有 Company manager 最小增量改造”方案：

1. 保留 `activeDb`、`openDatabase`、Drizzle migration、foreign keys 和现有数据库文件。
2. 在其上增加工作区启动解析器、路径持久化、数据库发现、备份服务和兼容 Company 初始化。
3. renderer 只看到“订单工作台”和“设置”；Company/GST/PAN 只作为隐藏的底层兼容概念存在。
4. 旧模块先隐藏导航和停用路由入口，源码和旧表保留，逐个验证后再考虑 V1.1/V1.2 清理。

不采用独立新数据库生命周期或全量迁移层，避免复制连接管理、迁移和种子逻辑。

## 4. 数据库路径与工作区状态

### 4.1 路径不可变原则

已有 `.quanto.db` 文件绝不自动移动、重命名、复制覆盖或迁移到新目录。打开已有数据库时只记录其原始绝对路径，订单和旧业务数据继续留在原文件中。

旧数据目录继续可读，例如：

```text
%USERPROFILE%\Documents\Quanto Data\
```

新安装默认工作区使用：

```text
%USERPROFILE%\Documents\订单工作台\OrderDesk.quanto.db
```

备份目录使用：

```text
%USERPROFILE%\Documents\订单工作台\Backups\
```

如果应用数据目录名称需要调整，只新增新目录，不重命名旧目录；旧目录仍作为已存在数据库的发现来源。

### 4.2 持久化状态

新增轻量工作区状态文件，至少记录：

- `lastOpenedDatabasePath`
- `lastOpenedAt`
- 按规范化数据库路径分别记录的首次接管备份信息（用于避免对同一数据库重复强制备份）
- 最近一次自动备份日期和路径

状态文件不保存 Excel 内容、订单内容或资金流水，只保存路径和备份元数据。现有 `recent-companies.json` 仍可读取，以兼容阶段 0～4 已使用的最近记录；首次成功打开后写入新的 canonical 状态。

状态文件写入必须使用“临时文件写入并完成 flush/close，再原子 rename 替换正式文件”的方式；不得直接覆盖正式 JSON。临时文件和正式文件位于同一目录，异常退出时保留旧状态或完整的新状态，不能留下半截 JSON。

## 5. 启动决策与数据库发现

启动在 renderer 窗口显示前由 Main 侧完成工作区解析。任何候选数据库都必须先只读验证，验证失败不能导致白屏或主进程崩溃。

决策顺序固定为：

```text
启动
  ↓
读取 lastOpenedDatabasePath
  ↓
路径存在？是文件？只读 SQLite 可打开？完整性正常？兼容结构？
  ├─ 是 → 选中该库 → 首次接管备份 → 正式 openDatabase/migration → 进入订单工作台
  └─ 否 → 数据库发现
             ├─ 0 个有效库 → 创建 OrderDesk.quanto.db → 正式 migration → 写兼容 Company → 进入订单工作台
             ├─ 1 个有效库 → 首次接管备份 → 正式 migration → 持久化路径 → 进入订单工作台
             └─ 多个有效库 → 简化工作区选择 → 用户选择 → 首次接管备份 → 正式 migration → 持久化路径
```

规则：

- `lastOpenedDatabasePath` 每次启动都重新校验，不因路径记录存在而盲目打开。
- 不用文件最新修改时间在多个数据库之间自动拍脑袋选择。文件修改时间只作为选择页面的辅助展示信息。
- 没有 last-opened 记录且只有一个有效 `.quanto.db` 时允许自动打开。
- 多个有效库且无法可靠判断时必须让用户选一次；选择后立即持久化路径，后续启动直接进入订单工作台。
- 选中的外部数据库仍原地使用，不复制到新目录。
- 候选数据库必须是实际文件、可只读打开、`PRAGMA integrity_check` 正常，并包含可识别的 Quanto/OrderDesk 兼容结构。损坏、目录、普通 Excel 或不兼容 SQLite 文件不进入候选列表。

### 5.1 简化工作区选择

选择页面只展示用户能理解的信息：

- 业务数据名称：优先使用数据库文件名或兼容记录中的名称，但不显示“Company”。
- 数据文件路径：可截断显示，Tooltip 显示完整路径。
- 最近修改时间：仅用于识别，不参与自动决策。
- 操作：选择并打开。

页面不显示 Company、GST、PAN、州、税务字段，也不要求用户填写这些内容。

### 5.2 首次接管备份先于任何写入

对已有数据库，首次阶段 5 接管流程必须严格为：

1. 只读验证原文件。
2. 使用 SQLite 安全 backup 机制生成备份临时文件。
3. 关闭/重新打开备份文件，执行完整性检查并确认备份文件可读取。
4. 原子重命名为正式备份文件。
5. 只有上述步骤全部成功后，才允许调用现有 `openDatabase`，从而执行 Drizzle migration 或兼容 Company 修正。

首次接管完成状态按具体数据库分别记录，键使用规范化后的数据库路径（或等价稳定标识）；不得使用一个全局布尔值表示“已经备份过”。

如果首次接管备份失败，不得继续执行可能写入数据库的 migration/兼容修正。应用应留在可理解的错误/选择界面，提供重试或选择其他数据库，不得白屏或静默绕过备份。

新建 `OrderDesk.quanto.db` 不包含旧用户数据，仍必须通过现有正式 migration 创建全部表；migration 完成后再插入一条仅用于兼容底层代码的 Company 记录。不得手写简化 schema。

## 6. Company 兼容层与用户体验

- `company-manager`、`activeDb` 和兼容 Company 行保留为基础设施。
- 默认兼容 Company 记录使用内部固定值，不要求用户填写 GST/PAN/州等税务资料。
- 用户界面不显示 Company 选择、Company 设置、GST、PAN、税务概念或 Logout/切换 Company 操作。
- 当前数据库路径通过设置页只读展示，显示为“数据位置”。
- 正常启动路径为：启动 → 校验上次数据库 → 打开数据库 → 订单工作台。
- 多库首次选择完成后，后续启动不再显示选择页，除非路径失效。

## 7. 备份设计

### 7.1 自动备份

- 每个数据库每天最多生成一份自动备份。
- 备份使用 SQLite 安全 backup API 或等效安全机制，不直接复制正在写入的数据库文件。
- 自动备份文件名必须包含数据库标识和日期，避免多个工作区同日备份撞名，例如：

  `orderdesk-<database-id>-auto-2026-08-22.db`

- 默认保留最近 30 份自动备份，超出后删除最旧的自动备份文件。
- 自动备份不包含 Excel 本体，不上传云端。
- 备份完成后重新打开备份文件并执行 `PRAGMA integrity_check`。
- 日常自动备份失败不阻止已经打开的订单工作台，显示非阻塞中文提示并写开发日志；首次接管备份失败按第 5.2 节处理。

### 7.2 手动备份

设置页“数据与备份”提供：

- 当前数据位置（只读）
- 备份位置（只读）
- `立即备份`
- `打开备份文件夹`
- 自动备份状态

手动备份与自动备份使用同一安全备份服务，但使用 `manual-` 文件名前缀，不参与自动备份 30 份轮换。打开文件夹必须由 Main 侧调用 Electron shell，preload 只暴露有限 API。

手动备份文件名必须包含数据库标识和精确时间戳，例如：

`orderdesk-<database-id>-manual-20260822-143015.db`

## 8. 旧 Quanto 入口停用

阶段 5 采用“先隐藏、后删除”的顺序：

### V1 可见入口

- 订单工作台
- 设置

### V1 隐藏/停用入口

- Dashboard
- Invoices
- Payments
- Reports
- Customers
- Items
- Taxes
- Discounts
- Formats
- Company 选择、Company 设置和税务表单

旧 React 页面、IPC handler、schema 和数据库表暂时保留，避免一次性删除引起编译和迁移风险。旧路由不再出现在导航；直接访问旧路径时统一重定向到订单工作台或设置页。

## 9. 品牌、版本与更新源

用户可见名称统一为：

```text
订单工作台
```

内部英文标识可使用 `OrderDesk`。需要检查和调整：

- `package.json` 的 `productName`、版本号和描述
- `src/shared/config.ts` 的 app/build 配置
- Electron 窗口标题和 HTML title
- Squirrel 安装包名称、快捷方式名称和 setup 文件名
- 应用图标引用

正式用户可见版本为 `1.0.0`。如果 Electron Forge/Squirrel 要求 ASCII 标识，内部 executable/package 标识使用 `OrderDesk`，用户可见 product name 保持中文。

原 Quanto 的自动更新必须禁用：

- 不再调用原 Quanto 的 `update-electron-app` 更新流程。
- 不再让 V1 连接 `mgoyal98/quanto-professionals` release/update 来源。
- 没有自有发布仓库时保持自动更新关闭。

## 10. 异常处理与日志

以下情况都必须返回可理解的中文提示，不把 SQLITE_ERROR、Node 路径或 stack trace 直接显示给普通用户：

- 上次数据库路径失效
- 数据库不是文件、无法打开、完整性失败或结构不兼容
- migration 失败
- 数据库被占用
- 首次接管备份失败
- 自动/手动备份失败
- Excel 丢失、损坏、被占用、无默认打开程序、路径冲突或同步失败

详细错误仅写开发日志，且不记录 Excel 完整内容、客户敏感信息或不必要的流水详情。

## 11. API 与模块边界

新增或调整的 Main 侧能力保持独立服务边界：

- `workspace-resolver`：启动候选发现、只读验证、last-opened 解析和选择结果。
- `database-backup-service`：SQLite 安全备份、校验、轮换和文件夹打开。
- `company-manager`：继续负责 active DB、migration 和兼容 Company，但由 resolver 调用。
- `workspace IPC`：只暴露启动状态、候选列表、选择数据库、当前数据位置和备份操作。

renderer 不获得 `fs`、`path`、`better-sqlite3`、`shell` 或完整 `ipcRenderer`。

## 12. 测试矩阵

阶段 4 的 49 个测试全部保留。阶段 5 增加轻量 Main/service 测试，不引入重量级 UI 测试框架。

### 工作区启动

1. 已有数据库读取成功且路径不变。
2. 有效 `lastOpenedDatabasePath` 优先打开，即使另一个数据库修改时间更新。
3. last-opened 路径不存在时进入发现流程，不白屏。
4. 没有 last-opened 且只有一个有效 `.quanto.db` 时自动打开。
5. 没有 last-opened 且有多个有效数据库时返回选择状态，不按修改时间自动选。
6. 用户选择后立即持久化路径，下次启动直接打开。
7. 选择的数据库不是有效 SQLite 或结构不兼容时被拒绝。
8. 全新安装自动创建 `OrderDesk.quanto.db`。
9. 新数据库通过正式 migration 创建 orders、order_transactions、order_status_history 等表。
10. 新数据库插入隐藏兼容 Company 记录后，订单工作台可以读取。
11. workspace 状态写入异常退出保护使用临时文件和原子 rename，不产生损坏 JSON。

### 备份

1. 首次接管备份发生在 migration/兼容写入之前。
2. 首次接管备份失败时不执行写入操作。
3. 备份文件存在、可重新打开且 `integrity_check` 正常。
4. 备份中保留 Order、Transaction 和 StatusHistory 数据。
5. 不同数据库同日自动备份文件名不冲突且包含数据库标识。
6. 首次接管状态按数据库分别记录，一个数据库完成不影响另一个数据库。
7. 自动备份每天最多一次。
8. 自动备份轮换保留最近 30 份。
9. 日常备份失败不阻止启动。
10. 手动备份成功、包含时间戳且可打开备份文件夹。

### 回归与发布

1. Order 核心金额、状态、出货事务和状态历史回归。
2. Payment/Deduction、删除流水、欠款筛选回归。
3. Excel 导入、打开、重新定位和同步回归。
4. 原 Quanto 更新源已禁用。
5. `npx tsc --noEmit`、`npm run lint`、`npm test`、`npm run start`、`npm run package` 和 `npm run make` 均完成验证。

## 13. 提交与验收边界

阶段 5 按小提交实施，建议拆为：

1. `refactor: retire legacy quanto navigation`
2. `feat: add orderdesk backup and workspace startup`
3. `chore: brand and package orderdesk v1`

每个提交完成后运行 TypeScript、Lint 和全量测试。最终验收包括首次启动、旧库读取、单库自动打开、多库选择、新库创建、订单全流程、备份、重启数据保留、安装包启动和卸载后用户数据保留。

V1.1 backlog 包括旧源码物理删除、非关键视觉优化、完整历史页面文案清理、复杂设置、品牌图标完善和其他不影响核心业务/数据安全/安装/日常使用的问题。
