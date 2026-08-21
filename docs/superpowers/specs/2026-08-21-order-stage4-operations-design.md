# 阶段 4：订单状态、资金流水、欠款筛选与 Excel 同步设计

## 范围与冻结边界

阶段 4 在 `feature/order-core-v1` 上增量实现订单日常管理能力：状态流转、出货日期、收款/扣款、资金流水删除与查看、欠款天数筛选、Excel 同步预览与确认。

保持阶段 3.2 的 12 列顺序和固定布局，不删除或重命名旧 Invoice、Customer、Payment 模块，不实现 Dashboard、Reports、阶段 5 内容。

所有金额仍以整数分保存；React 只负责输入、展示和调用 API，不重新实现余额或状态计算。

## 核心状态与事务规则

显式状态仍为 `PENDING_CONFIRMATION`、`PREPARING`、`PENDING_DELIVERY`、`PENDING_PAYMENT`；`SETTLED` 只由核心金额/出货规则自动产生，不出现在人工状态菜单中。

自动状态同步统一使用以下规则：

- 只有 `delivery_date != null` 且 `due <= 0` 才自动转为 `SETTLED`。
- 当前为 `SETTLED`、存在 `delivery_date` 且重新出现 `due > 0` 时，自动恢复 `PENDING_PAYMENT`。
- 未出货时即使 `due = 0`，保持当前业务状态，不生成 `delivery_date`，不自动结清。

进入待收款使用独立的核心事务操作。用户确认出货日期后，在同一个数据库事务中依次：

1. 写入用户确认的 `delivery_date`，并将当前状态变为 `PENDING_PAYMENT`；
2. 写入对应状态历史；
3. 重新计算余额；
4. 若已出货且 `due <= 0`，再将 `PENDING_PAYMENT` 变为 `SETTLED` 并写第二条状态历史。

任一步失败全部回滚。取消弹窗不调用该操作，因此日期、状态和历史均不改变。状态相同的设置不写重复历史。

收款、扣款、删除流水、订单金额更新和确认 Excel 同步均通过同一自动同步函数重算余额/状态，并在各自数据库事务中完成。

## 服务与 IPC

在现有 Order service/core/IPC 结构上增加最小 API：

- 记录 PAYMENT 或 DEDUCTION；
- 删除指定流水；
- 获取订单详情及流水（复用现有 `getOrder`）；
- 确认出货日期并完成状态事务；
- 生成订单级 Excel resync preview；
- 根据预览确认同步，重新读取 Excel、校验预览仍对应当前订单后更新四个索引字段。

Excel 同步确认只更新 `customer_name`、`order_date`、`total_boxes`、`total_amount_fen`，原 Excel 路径、文件名和 path key 保持不变。预览、取消和文件异常均不写订单。

IPC/preload 只暴露上述有限方法，不暴露 `fs`、`path`、`shell` 或完整 `ipcRenderer`。

## 列表筛选与计数

`OrderListFilters` 增加可选欠款阈值 `7 | 15 | 30 | 60`。列表计算顺序为：

1. 应用客户/备注搜索；
2. 应用欠款天数筛选（必须有 delivery date、due 大于 0，并按本地自然日计算）；
3. 基于上述结果计算 `all` 和每个状态的数量；
4. 最后才应用当前选中的状态，得到表格行。

因此状态数量会实时反映“搜索 + 欠款筛选”的交集，但忽略当前选中的状态本身；点击某个状态不会让其他状态数量变为零。

## 工作台交互

保持阶段 3.2 表格骨架、列顺序、列宽和备注/客户 Tooltip。

- 状态 Badge 点击打开小菜单，提供四个非 SETTLED 状态；选择待收款先打开出货日期 Dialog。
- 出货 Dialog 默认本地当天；已有日期时显示已有日期；取消无副作用。
- 操作列使用紧凑收款 Split Button，主按钮记录收款，下拉只提供扣款。
- 收款/扣款 Dialog 输入金额和可选备注，金额通过共享金额解析函数转换为整数分。
- 点击已收或扣款打开轻量资金流水 Dialog；每笔显示本地日期、类型、金额、备注和删除按钮。删除使用二次确认 Dialog，不支持编辑。
- 欠款天数选择器与状态 Tabs、搜索共同工作。
- Excel 单元格保留打开原文件，增加带明确 Tooltip 的同步入口；同步预览显示 old/new 和变化，只有确认同步才写库。

所有 Dialog 保持紧凑桌面风格，不创建大型订单详情页或卡片。

## 错误与一致性

金额非正、日期非法、缺少出货日期、非法状态、文件不存在、Excel 解析错误、预览过期和路径冲突均返回可理解错误；主进程异常不得导致 renderer 白屏。

确认同步时主进程重新读取原 Excel，并校验订单当前索引仍与预览的 old 值一致；不一致时拒绝写入，要求重新预览。

## 测试策略

继续使用现有 Node test runner，不引入重量级 UI 测试框架。新增 Core/service/IPC 测试覆盖：

- 提前收款但未出货不结清；确认出货时按 `当前状态 → PENDING_PAYMENT → SETTLED` 写两条历史且事务可回滚；
- 状态取消不调用写入路径、实际变更和同状态重复历史；
- PAYMENT/DEDUCTION、删除流水及金额重算；
- 7/15/30/60 天筛选、已结清/未出货排除，以及状态 + 搜索 + 欠款阈值联合筛选和计数；
- Excel 无变化、箱数变化、金额变化、取消确认、确认更新和同步后恢复欠款；
- 文件丢失/损坏不 crash。

验收前运行 TypeScript、ESLint、全量测试和 `npm run start`，确认旧 Quanto 仍可构建启动且 Git 工作区干净。
