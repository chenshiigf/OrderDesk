# Order Workbench UI Refinement (Stage 3.1)

## Scope

Stage 3.1 only refines information structure and visual density on the existing
Order Workbench. It does not change Order, transaction, status, delivery-date,
Excel-sync, or legacy Quanto business behavior.

## Date columns

The existing combined `displayDate` presentation remains available for
compatibility, while shared pure formatting returns two explicit displays:

- `orderDateDisplay`: always shows the order date and elapsed local-calendar
  days, for example `08-17 · 4天`.
- `deliveryDateDisplay`: `—` before delivery; after delivery shows `08-21 ·
  欠15天` while due; and `08-21 · 已结清` when settled.

Both displays are derived from the existing `orderDate`, `deliveryDate`,
status, due amount, and local-date calculation. No new database fields are
introduced, and the order date remains visible after delivery.

## Table and controls

The compact table becomes: customer, order date/days, delivery date/debt days,
boxes, total, paid, deductions, due, status, note, Excel, and operation.
Deductions are read-only derived transaction totals. The top area keeps the
existing status tabs and customer/note search, adds an explicit text `刷新`
button beside `导入 Excel`, and stays compact for a 1920x1080 desktop window.

Excel actions retain opening and relocation behavior; visible text and tooltip
make the action understandable. Notes remain single-line with ellipsis and a
tooltip, and the quick-edit path is unchanged.

## Verification

Add pure tests for pre-delivery, delivered-with-due, and settled date displays,
including the invariant that the order date display never disappears. Keep all
existing tests and run TypeScript, ESLint, tests, and the Electron Forge/Vite
start build. Finish with a separate feature commit and a clean worktree.
