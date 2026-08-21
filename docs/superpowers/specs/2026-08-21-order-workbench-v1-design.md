# Order Workbench V1 Design

## Scope

阶段 3 在现有 Quanto 上旁路建立 Order 应用层、真实 Excel 导入确认流程和第一版中文订单工作台。旧 Invoice、Customer、Payment、Company 模块继续保留，阶段 3 不实现收款/扣款 UI、完整状态流转、欠款天数筛选、Reports/Dashboard 或旧模块清理。

## Confirmed production Excel profile

样本工作簿为单一 `Sheet1`。客户从 `H2` 读取；下单日期从 `K2` 读取，并将明确的“下单”后缀转换为本地 `YYYY-MM-DD`。商品明细行数量可变化，不能固定合计行号。

总箱数和总金额使用动态合计锚点：在 B 列查找明确的“合计”标签（允许全角/半角冒号差异并去除首尾空白）。必须恰好找到一行；找不到或找到多个候选行时返回解析错误，不进行猜测。找到后读取同一行 E 列作为总箱数、J 列作为总金额。公式使用 ExcelJS 的缓存结果；缺少可靠缓存值时返回验证错误。

测试 profile 继续支持固定单元格，用于合成 fixture。生产 profile 与测试 profile 分离，不将商品明细复制到 SQLite。

## Application and IPC boundaries

Renderer 只调用 preload 暴露的 `orderApi` 和阶段 2 的 `excelApi`，不访问 SQLite、Node fs/path 或 shell。Main IPC handler 只做 payload 校验和 service 调用。

新增 Order service 负责列表、详情、从预览创建订单、备注更新、显式状态更新及文件重新定位写回。金额余额、自动结清/恢复状态和状态历史继续由阶段 1 `order-core` 提供；订单表不增加重复汇总字段。列表 service 返回交易派生金额、欠款、状态数量以及日期展示所需字段。

导入流程固定为：选择文件 → 解析预览 → 用户确认 → 创建 Order。任何解析错误、必填字段缺失或重复 Excel 路径都会阻止确认。重新定位先检查旧文件丢失，再检查规范化路径冲突，成功后才写回三个 Excel 路径字段。

## UI structure

新增 `/orders` 订单工作台和中文导航入口，旧导航入口保留。页面使用高密度 MUI Table，一行一个订单，列为客户、日期/天数、箱数、总金额、已收、欠款、状态、备注、Excel、操作。

顶部提供状态快捷筛选及数量、客户/备注搜索；状态筛选与搜索组合在 service 层完成。备注支持单行省略、Tooltip 查看和快速编辑。Excel 操作显示打开、文件丢失和重新定位；同步不做静默更新。

## Verification

新增 parser 动态合计、生产样本、Order service/IPC、筛选、创建确认、重复路径、备注、文件重新定位、金额派生和日期显示测试；保留阶段 1/2 全部测试。阶段完成时运行 TypeScript、ESLint、全量测试和 `npm run start`，并进行真实 Windows 手工导入/搜索/备注/打开/重新定位验证。
