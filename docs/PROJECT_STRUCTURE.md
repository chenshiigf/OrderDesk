# Excel订单工作台项目结构地图

更新时间：2026-08-23

本项目是 Electron + React + SQLite 的本地 Excel 订单工作台。当前目录同时保留原 Quanto 发票系统和新增订单 V1，因此“旧模块原地保留、新订单代码单独归类”是有意设计，不代表数据库或旧业务需要重构。

## 从哪里开始找

| 要找的内容 | 位置 |
| --- | --- |
| Electron 主进程总入口 | `src/main/main.ts` |
| Electron 安全桥接入口 | `src/preload/preload.ts` |
| React 路由入口 | `src/renderer/App.tsx`、`src/renderer/Routes.tsx` |
| 订单核心逻辑 | `src/main/orders/` |
| Excel 选择、解析、同步 | `src/main/excel/` |
| 订单界面 | `src/renderer/pages/orders/` |
| 订单/Excel 共享类型 | `src/shared/orders/`、`src/shared/excel/` |
| 数据库定义 | `src/db/schema/`（本阶段不整理） |
| 数据库迁移 | `drizzle/`（本阶段不整理） |
| 测试 | `test/` |

## 运行入口

- `src/main/main.ts` 创建 `BrowserWindow`、初始化 workspace，并注册旧业务、Excel 和订单 IPC handlers。
- `src/preload/preload.ts` 通过 `contextBridge` 暴露全部 API。它同时服务旧业务和订单 V1，本阶段保持单文件不拆。
- `src/renderer/App.tsx` 和 `src/renderer/Routes.tsx` 负责 React 页面入口和路由。当前用户可见主入口是订单工作台和 workspace 启动流程。
- `forge.config.ts`、`vite.main.config.ts`、`vite.preload.config.ts`、`vite.renderer.config.ts` 是打包和构建配置，不属于业务模块。

## 订单 V1 与 Excel 代码

### Electron 主进程

```text
src/main/
├─orders/
│  ├─order-core.ts
│  ├─order-service.ts
│  └─order-ipc.ts
└─excel/
   ├─excel-file-service.ts
   ├─excel-parser.ts
   ├─excel-resync.ts
   ├─excel-template-profile.ts
   └─excel-ipc.ts
```

- `orders/order-core.ts`：订单状态、订单金额、交易流水和数据库读写核心规则。
- `orders/order-service.ts`：订单列表、创建、状态、收款/扣款、Excel 同步等应用服务。
- `orders/order-ipc.ts`：订单 renderer-to-main IPC handlers。
- `excel/excel-file-service.ts`：Excel 文件选择、存在性检查、打开和重新定位。
- `excel/excel-parser.ts`：Excel 订单预览解析。
- `excel/excel-resync.ts`：Excel 重新同步预览。
- `excel/excel-template-profile.ts`：当前订单 Excel 模板 profile。
- `excel/excel-ipc.ts`：Excel renderer-to-main IPC handlers。

### React 界面

```text
src/renderer/pages/orders/
└─order-workbench.tsx
```

订单工作台目前仍是一个较大的页面文件；后续可以单独拆成 toolbar、table、row、filters 和 dialogs，但不在本次目录整理中处理。

### 共享类型

```text
src/shared/
├─orders/
│  └─order.ts
└─excel/
   └─excel.ts
```

旧路径 `src/shared/order.ts` 和 `src/shared/excel.ts` 保留为兼容 re-export，旧 preload、类型声明和测试可以继续使用原 import 路径。

## 暂时保持原位置的区域

- `src/preload/preload.ts`
- `src/types/preload.d.ts`
- `src/shared/ipc.ts`
- `src/db/schema/`
- `drizzle/` 及其 migration meta
- `src/main/company-manager.ts`
- `src/main/workspace-*.ts`
- `src/main/database-backup-service.ts`
- 旧 Quanto 的 invoice、customer、payment、report、item、tax、discount、template 等主进程和 React 页面

这些区域要么是跨业务桥接，要么涉及数据库兼容、旧模块入口或 migration 历史。本阶段不为目录美观移动它们。

## 兼容与验证原则

1. `orderdesk`、`OrderDesk`、`.quanto.db`、`Quanto Data` 和数据库文件实际路径不变。
2. `drizzle/*.sql` 和 `drizzle/meta/*` 不重命名、不移动、不重写。
3. 旧订单/Excel import 路径由 re-export 文件保留，避免一次性修改旧测试和 preload 大桥。
4. 每个文件组移动后运行 `npx tsc --noEmit` 和 `npm test`；全部完成后运行 `npm run package`。
5. 本次整理只改变源码文件位置和 import 路径，不改变订单业务行为。
