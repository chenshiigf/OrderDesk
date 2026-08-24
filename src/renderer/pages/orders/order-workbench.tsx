import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add,
  ArrowDropDown,
  DeleteOutline,
  Check,
  Close,
  Edit,
  FolderOpen,
  OpenInNew,
  Refresh,
  Save,
  Search,
  Sync,
  WarningAmber,
} from '@mui/icons-material';
import { Fragment, useCallback, useEffect, useState, type MouseEvent } from 'react';
import {
  isExcelFieldRecognitionIssue,
  validateExcelImportTotals,
  validateExcelImportPreviewFields,
  type ExcelIssue,
  type ExcelOrderPreview,
  type ExcelResyncPreview,
} from '@shared/excel/excel';
import {
  formatFenCurrency,
  isOrderFinancialAmountVisible,
  localDateText,
  ORDER_STATUS_LABELS,
  ORDER_DEBT_DAYS_VALUES,
  parseYuanAmountFen,
  shouldConfirmOrderAmountEdit,
  type OrderDebtDaysFilter,
  type OrderDetailsView,
  type OrderListItem,
  type OrderStatus,
  type OrderTransactionType,
  type UpdateOrderDetailsRequest,
} from '@shared/orders/order';
import { useNotification } from '@/providers/notification';

type StatusTab = 'ALL' | OrderStatus;
type DebtFilter = 'ALL' | OrderDebtDaysFilter;

type EditableOrderValues = Omit<UpdateOrderDetailsRequest, 'orderId'>;

const STATUS_TABS: Array<{
  value: StatusTab;
  label: string;
  count: 'all' | OrderStatus;
}> = [
  { value: 'ALL', label: '全部', count: 'all' },
  { value: 'PENDING_CONFIRMATION', label: '待确认', count: 'PENDING_CONFIRMATION' },
  { value: 'PREPARING', label: '备货中', count: 'PREPARING' },
  { value: 'PENDING_DELIVERY', label: '待送货', count: 'PENDING_DELIVERY' },
  { value: 'PENDING_PAYMENT', label: '待收款', count: 'PENDING_PAYMENT' },
  { value: 'SETTLED', label: '已结清', count: 'SETTLED' },
];

const orderActionButtonGroupSx = {
  width: 82,
  flex: '0 0 82px',
  '& .MuiButton-root': { minWidth: 0, px: 0.55 },
  '& .MuiButton-root:first-of-type': { flex: 1, whiteSpace: 'nowrap' },
  '& .MuiButton-root:last-of-type': { flex: '0 0 26px', width: 26, px: 0 },
};

function issueText(issue: ExcelIssue) {
  return issue.field ? `${issue.message}（${issue.field}）` : issue.message;
}

function statusColor(status: OrderStatus) {
  if (status === 'SETTLED') return 'success';
  if (status === 'PENDING_PAYMENT') return 'warning';
  if (status === 'PREPARING') return 'info';
  return 'default';
}

function amountFenToInput(value: number | null) {
  return value === null ? '' : (value / 100).toFixed(2);
}

function hasRequiredPreviewFields(
  preview: ExcelOrderPreview,
  totalBoxesText: string,
  totalAmountText: string
) {
  const validatedFields = validateExcelImportPreviewFields(preview);
  const validatedTotals = validateExcelImportTotals(totalBoxesText, totalAmountText);
  return (
    validatedFields.valid &&
    validatedTotals.valid
  );
}

function hasCompleteSyncFields(preview: ExcelResyncPreview) {
  return (
    preview.new.customerName !== null &&
    preview.new.orderDate !== null &&
    preview.new.totalBoxes !== null &&
    preview.new.totalAmountFen !== null
  );
}

export default function OrderWorkbench() {
  const { showError, showSuccess } = useNotification();
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ all: 0 });
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [debtFilter, setDebtFilter] = useState<DebtFilter>('ALL');
  const [debtFilterAnchor, setDebtFilterAnchor] = useState<HTMLElement | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [preview, setPreview] = useState<ExcelOrderPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmingImport, setConfirmingImport] = useState(false);
  const [importNote, setImportNote] = useState('');
  const [importTotalBoxes, setImportTotalBoxes] = useState('');
  const [importTotalAmount, setImportTotalAmount] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editingNote, setEditingNote] = useState('');
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [relocatingId, setRelocatingId] = useState<number | null>(null);
  const [statusMenuAnchor, setStatusMenuAnchor] = useState<HTMLElement | null>(null);
  const [statusMenuOrder, setStatusMenuOrder] = useState<OrderListItem | null>(null);
  const [deliveryDialogOrder, setDeliveryDialogOrder] = useState<OrderListItem | null>(null);
  const [deliveryDate, setDeliveryDate] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);
  const [transactionMenuAnchor, setTransactionMenuAnchor] = useState<HTMLElement | null>(null);
  const [transactionMenuOrder, setTransactionMenuOrder] = useState<OrderListItem | null>(null);
  const [editMenuAnchor, setEditMenuAnchor] = useState<HTMLElement | null>(null);
  const [editMenuOrder, setEditMenuOrder] = useState<OrderListItem | null>(null);
  const [transactionDialog, setTransactionDialog] = useState<{
    order: OrderListItem;
    type: OrderTransactionType;
  } | null>(null);
  const [transactionAmount, setTransactionAmount] = useState('');
  const [transactionNote, setTransactionNote] = useState('');
  const [transactionSaving, setTransactionSaving] = useState(false);
  const [settleDialogOrder, setSettleDialogOrder] = useState<OrderListItem | null>(null);
  const [settleSaving, setSettleSaving] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [flowOrder, setFlowOrder] = useState<OrderDetailsView | null>(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const [deleteTransactionTarget, setDeleteTransactionTarget] = useState<OrderDetailsView['transactions'][number] | null>(null);
  const [deletingTransaction, setDeletingTransaction] = useState(false);
  const [deleteOrderTarget, setDeleteOrderTarget] = useState<{
    order: OrderListItem;
    transactionCount: number;
  } | null>(null);
  const [deletingOrder, setDeletingOrder] = useState(false);
  const [editOrderTarget, setEditOrderTarget] = useState<OrderDetailsView | null>(null);
  const [editForm, setEditForm] = useState({ customerName: '', orderDate: '', totalBoxes: '', totalAmount: '' });
  const [editSaving, setEditSaving] = useState(false);
  const [pendingEditValues, setPendingEditValues] = useState<EditableOrderValues | null>(null);
  const [editAmountConfirmOpen, setEditAmountConfirmOpen] = useState(false);
  const [syncLoadingId, setSyncLoadingId] = useState<number | null>(null);
  const [syncPreview, setSyncPreview] = useState<{ order: OrderListItem; preview: ExcelResyncPreview } | null>(null);
  const [syncConfirming, setSyncConfirming] = useState(false);

  const loadOrders = useCallback(async () => {
    if (!window.orderApi) {
      setError('订单 API 不可用');
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const result = await window.orderApi.listOrders({
        status: statusTab === 'ALL' ? undefined : statusTab,
        search: search.trim() || undefined,
        debtDaysMin: debtFilter === 'ALL' ? undefined : debtFilter,
      });
      setOrders(result.orders);
      setCounts(result.counts);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '订单加载失败');
    } finally {
      setLoading(false);
    }
  }, [debtFilter, search, statusTab]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOrders();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [loadOrders]);

  const closePreview = () => {
    if (!confirmingImport) {
      setPreviewOpen(false);
      setPreview(null);
      setImportNote('');
      setImportTotalBoxes('');
      setImportTotalAmount('');
    }
  };

  const handleImport = async () => {
    if (!window.excelApi) {
      showError('Excel API 不可用');
      return;
    }
    setImportLoading(true);
    try {
      const selected = await window.excelApi.chooseExcelFile();
      if (selected.status === 'cancelled') return;
      const parsed = await window.excelApi.parseExcelPreview(selected.path);
      setPreview(parsed);
      setImportTotalBoxes(
        parsed.totalBoxes === null ? '' : String(parsed.totalBoxes)
      );
      setImportTotalAmount(amountFenToInput(parsed.totalAmountFen));
      setPreviewOpen(true);
    } catch (importError) {
      showError(importError instanceof Error ? importError.message : 'Excel 导入失败');
    } finally {
      setImportLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || !window.orderApi) {
      return;
    }
    const validatedFields = validateExcelImportPreviewFields(preview);
    const validatedTotals = validateExcelImportTotals(
      importTotalBoxes,
      importTotalAmount
    );
    const blockingErrors = preview.errors.filter(
      (issue) => !isExcelFieldRecognitionIssue(issue)
    );
    if (
      blockingErrors.length > 0 ||
      !validatedFields.valid ||
      !validatedTotals.valid
    ) {
      setPreview({
        ...preview,
        customerName: validatedFields.customerName,
        orderDate: validatedFields.orderDate,
        totalBoxes: validatedTotals.totalBoxes,
        totalAmountFen: validatedTotals.totalAmountFen,
      });
      return;
    }
    const confirmedPreview: ExcelOrderPreview = {
      ...preview,
      customerName: validatedFields.customerName,
      orderDate: validatedFields.orderDate,
      totalBoxes: validatedTotals.totalBoxes as number,
      totalAmountFen: validatedTotals.totalAmountFen as number,
      errors: blockingErrors,
    };
    setConfirmingImport(true);
    try {
      await window.orderApi.createOrderFromPreview({
        preview: confirmedPreview,
        note: importNote.trim() || null,
      });
      showSuccess('订单已创建');
      closePreview();
      await loadOrders();
    } catch (createError) {
      showError(createError instanceof Error ? createError.message : '订单创建失败');
    } finally {
      setConfirmingImport(false);
    }
  };

  const handleOpenExcel = async (order: OrderListItem) => {
    if (!window.excelApi) return;
    try {
      await window.excelApi.openExcelFile(order.excelPath);
    } catch (openError) {
      showError(openError instanceof Error ? openError.message : 'Excel 文件打开失败');
    }
  };

  const handleRelocate = async (order: OrderListItem) => {
    if (!window.orderApi) return;
    setRelocatingId(order.id);
    try {
      const result = await window.orderApi.relocateExcelFile(order.id);
      if (result.status === 'relocated') {
        showSuccess('Excel 文件路径已更新');
        await loadOrders();
      }
    } catch (relocateError) {
      showError(relocateError instanceof Error ? relocateError.message : 'Excel 重新定位失败');
    } finally {
      setRelocatingId(null);
    }
  };

  const beginNoteEdit = (order: OrderListItem) => {
    setEditingNoteId(order.id);
    setEditingNote(order.note ?? '');
  };

  const cancelNoteEdit = () => {
    setEditingNoteId(null);
    setEditingNote('');
  };

  const saveNote = async (orderId: number) => {
    if (!window.orderApi) return;
    setSavingNoteId(orderId);
    try {
      await window.orderApi.updateNote({ orderId, note: editingNote });
      showSuccess('备注已保存');
      cancelNoteEdit();
      await loadOrders();
    } catch (noteError) {
      showError(noteError instanceof Error ? noteError.message : '备注保存失败');
    } finally {
      setSavingNoteId(null);
    }
  };

  const closeStatusMenu = () => {
    setStatusMenuAnchor(null);
    setStatusMenuOrder(null);
  };

  const openStatusMenu = (event: MouseEvent<HTMLElement>, order: OrderListItem) => {
    if (order.status === 'SETTLED') return;
    setStatusMenuAnchor(event.currentTarget);
    setStatusMenuOrder(order);
  };

  const selectStatus = (status: Exclude<OrderStatus, 'SETTLED'>) => {
    const order = statusMenuOrder;
    closeStatusMenu();
    if (!order || order.status === status || !window.orderApi) return;
    if (status === 'PENDING_PAYMENT') {
      setDeliveryDate(order.deliveryDate ?? localDateText());
      setDeliveryDialogOrder(order);
      return;
    }
    setStatusSaving(true);
    void window.orderApi.updateStatus({ orderId: order.id, status })
      .then(() => loadOrders())
      .then(() => showSuccess('订单状态已更新'))
      .catch((statusError: unknown) => showError(statusError instanceof Error ? statusError.message : '订单状态更新失败'))
      .finally(() => setStatusSaving(false));
  };

  const closeDeliveryDialog = (force = false) => {
    if (force || !statusSaving) {
      setDeliveryDialogOrder(null);
      setDeliveryDate('');
    }
  };

  const confirmDelivery = async () => {
    if (!deliveryDialogOrder || !window.orderApi || !deliveryDate) return;
    setStatusSaving(true);
    try {
      await window.orderApi.confirmDelivery({
        orderId: deliveryDialogOrder.id,
        deliveryDate,
      });
      showSuccess('已确认出货日期');
      closeDeliveryDialog(true);
      await loadOrders();
    } catch (deliveryError) {
      showError(deliveryError instanceof Error ? deliveryError.message : '出货日期保存失败');
    } finally {
      setStatusSaving(false);
    }
  };

  const openTransactionDialog = (order: OrderListItem, type: OrderTransactionType) => {
    setTransactionMenuAnchor(null);
    setTransactionMenuOrder(null);
    setTransactionAmount('');
    setTransactionNote('');
    setTransactionDialog({ order, type });
  };

  const openSettleDialog = (order: OrderListItem) => {
    if (order.dueAmountFen <= 0) return;
    setSettleDialogOrder(order);
  };

  const closeSettleDialog = (force = false) => {
    if (force || !settleSaving) setSettleDialogOrder(null);
  };

  const confirmSettle = async () => {
    if (!settleDialogOrder || settleDialogOrder.dueAmountFen <= 0 || !window.orderApi) return;
    setSettleSaving(true);
    try {
      await window.orderApi.recordTransaction({
        orderId: settleDialogOrder.id,
        type: 'PAYMENT',
        amountFen: settleDialogOrder.dueAmountFen,
        note: null,
      });
      showSuccess('订单已结清');
      closeSettleDialog(true);
      await loadOrders();
    } catch (settleError) {
      showError(settleError instanceof Error ? settleError.message : '订单结清失败');
    } finally {
      setSettleSaving(false);
    }
  };

  const closeTransactionDialog = (force = false) => {
    if (force || !transactionSaving) setTransactionDialog(null);
  };

  const saveTransaction = async () => {
    if (!transactionDialog || !window.orderApi) return;
    let amountFen: number;
    try {
      amountFen = parseYuanAmountFen(transactionAmount);
      if (amountFen <= 0) throw new Error('金额必须大于 0');
    } catch (amountError) {
      showError(amountError instanceof Error ? amountError.message : '金额格式不正确');
      return;
    }
    setTransactionSaving(true);
    try {
      await window.orderApi.recordTransaction({
        orderId: transactionDialog.order.id,
        type: transactionDialog.type,
        amountFen,
        note: transactionNote.trim() || null,
      });
      showSuccess(transactionDialog.type === 'PAYMENT' ? '收款已记录' : '扣款已记录');
      closeTransactionDialog(true);
      await loadOrders();
    } catch (transactionError) {
      showError(transactionError instanceof Error ? transactionError.message : '资金流水保存失败');
    } finally {
      setTransactionSaving(false);
    }
  };

  const openTransactionList = async (order: OrderListItem) => {
    if (!window.orderApi) return;
    setFlowOpen(true);
    setFlowLoading(true);
    try {
      setFlowOrder(await window.orderApi.getOrder(order.id));
    } catch (flowError) {
      setFlowOpen(false);
      showError(flowError instanceof Error ? flowError.message : '资金流水加载失败');
    } finally {
      setFlowLoading(false);
    }
  };

  const confirmDeleteTransaction = async () => {
    if (!deleteTransactionTarget || !window.orderApi) return;
    setDeletingTransaction(true);
    try {
      await window.orderApi.deleteTransaction({ transactionId: deleteTransactionTarget.id });
      showSuccess('资金流水已删除');
      setDeleteTransactionTarget(null);
      if (flowOrder) {
        setFlowOrder(await window.orderApi.getOrder(flowOrder.id));
      }
      await loadOrders();
    } catch (deleteError) {
      showError(deleteError instanceof Error ? deleteError.message : '资金流水删除失败');
    } finally {
      setDeletingTransaction(false);
    }
  };

  const closeEditDialog = () => {
    if (editSaving || editAmountConfirmOpen) return;
    setEditOrderTarget(null);
    setPendingEditValues(null);
  };

  const openEditOrder = async (order: OrderListItem) => {
    setEditMenuAnchor(null);
    setEditMenuOrder(null);
    if (!window.orderApi) return;
    try {
      const details = await window.orderApi.getOrder(order.id);
      setEditOrderTarget(details);
      setEditForm({
        customerName: details.customerName,
        orderDate: details.orderDate,
        totalBoxes: String(details.totalBoxes),
        totalAmount: amountFenToInput(details.totalAmountFen),
      });
    } catch (orderError) {
      showError(orderError instanceof Error ? orderError.message : '订单信息加载失败');
    }
  };

  const persistEditOrder = async (values: EditableOrderValues) => {
    if (!editOrderTarget || !window.orderApi) return;
    setEditSaving(true);
    try {
      await window.orderApi.updateDetails({
        orderId: editOrderTarget.id,
        ...values,
      });
      showSuccess('订单已更新');
      setEditAmountConfirmOpen(false);
      setPendingEditValues(null);
      setEditOrderTarget(null);
      await loadOrders();
    } catch (updateError) {
      showError(updateError instanceof Error ? updateError.message : '订单保存失败');
    } finally {
      setEditSaving(false);
    }
  };

  const saveEditOrder = async () => {
    if (!editOrderTarget || !window.orderApi) return;
    const fields = validateExcelImportPreviewFields({
      customerName: editForm.customerName,
      orderDate: editForm.orderDate,
    });
    const totals = validateExcelImportTotals(editForm.totalBoxes, editForm.totalAmount);
    if (!fields.valid || !totals.valid) return;

    const values: EditableOrderValues = {
      customerName: fields.customerName,
      orderDate: fields.orderDate,
      totalBoxes: totals.totalBoxes as number,
      totalAmountFen: totals.totalAmountFen as number,
    };
    if (
      shouldConfirmOrderAmountEdit(
        editOrderTarget.totalAmountFen,
        values.totalAmountFen,
        editOrderTarget.transactions.length
      )
    ) {
      setPendingEditValues(values);
      setEditAmountConfirmOpen(true);
      return;
    }
    await persistEditOrder(values);
  };

  const confirmEditAmountChange = async () => {
    if (!pendingEditValues) return;
    await persistEditOrder(pendingEditValues);
  };

  const cancelEditAmountChange = () => {
    if (editSaving) return;
    setPendingEditValues(null);
    setEditAmountConfirmOpen(false);
  };

  const openDeleteOrder = async (order: OrderListItem) => {
    setTransactionMenuAnchor(null);
    setTransactionMenuOrder(null);
    setEditMenuAnchor(null);
    setEditMenuOrder(null);
    if (!window.orderApi) return;
    try {
      const details = await window.orderApi.getOrder(order.id);
      setDeleteOrderTarget({
        order,
        transactionCount: details.transactions.length,
      });
    } catch (orderError) {
      showError(orderError instanceof Error ? orderError.message : '订单信息加载失败');
    }
  };

  const confirmDeleteOrder = async () => {
    if (!deleteOrderTarget || !window.orderApi) return;
    setDeletingOrder(true);
    try {
      await window.orderApi.deleteOrder({ orderId: deleteOrderTarget.order.id });
      showSuccess('订单已删除');
      setDeleteOrderTarget(null);
      await loadOrders();
    } catch (orderError) {
      showError(orderError instanceof Error ? orderError.message : '订单删除失败');
    } finally {
      setDeletingOrder(false);
    }
  };

  const previewExcelSync = async (order: OrderListItem) => {
    if (!window.orderApi) return;
    setSyncLoadingId(order.id);
    try {
      const previewResult = await window.orderApi.previewExcelSync({ orderId: order.id });
      setSyncPreview({ order, preview: previewResult });
    } catch (syncError) {
      showError(syncError instanceof Error ? syncError.message : 'Excel 同步预览失败');
    } finally {
      setSyncLoadingId(null);
    }
  };

  const closeSyncPreview = (force = false) => {
    if (force || !syncConfirming) setSyncPreview(null);
  };

  const confirmExcelSync = async () => {
    if (
      !syncPreview ||
      !window.orderApi ||
      syncPreview.preview.errors.length > 0 ||
      !syncPreview.preview.hasChanges ||
      !hasCompleteSyncFields(syncPreview.preview)
    ) return;
    setSyncConfirming(true);
    try {
      await window.orderApi.confirmExcelSync({
        orderId: syncPreview.order.id,
        expectedOld: syncPreview.preview.old,
      });
      showSuccess('Excel 数据已同步');
      closeSyncPreview(true);
      await loadOrders();
    } catch (syncError) {
      showError(syncError instanceof Error ? syncError.message : 'Excel 同步失败');
    } finally {
      setSyncConfirming(false);
    }
  };

  const transactionDateText = (value: Date | string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return localDateText(date).slice(5);
  };

  const debtFilterLabel = debtFilter === 'ALL' ? '全部' : `${debtFilter}天+`;
  const editValidation = editOrderTarget
    ? validateExcelImportPreviewFields({
      customerName: editForm.customerName,
      orderDate: editForm.orderDate,
    })
    : null;
  const editTotalsValidation = validateExcelImportTotals(
    editForm.totalBoxes,
    editForm.totalAmount
  );
  const importValidation = preview
    ? validateExcelImportPreviewFields(preview)
    : null;
  const importTotalsValidation = validateExcelImportTotals(
    importTotalBoxes,
    importTotalAmount
  );
  const importBlockingErrors = preview
    ? preview.errors.filter((issue) => !isExcelFieldRecognitionIssue(issue))
    : [];
  const importWarnings = preview
    ? preview.warnings.filter((issue) => {
      if (!isExcelFieldRecognitionIssue(issue) || !issue.field) return true;
      if (issue.message.includes('已使用文件名日期')) return true;
      if (issue.field === 'customerName' || issue.field === 'orderDate') {
        return Boolean(importValidation?.errors[issue.field]);
      }
      return Boolean(importTotalsValidation.errors[issue.field]);
    })
    : [];

  return (
    <Box sx={{ width: '100%', maxWidth: 1600, mx: 'auto' }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent='space-between' alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 1.5 }}>
        <Box>
          <Typography variant='h4' sx={{ fontWeight: 700, color: 'primary.dark' }}>
            订单工作台
          </Typography>
          <Typography variant='body2' color='text.secondary'>
            Excel 是订单原件，这里负责索引、跟进和打开原文件。
          </Typography>
        </Box>
        <Stack direction='row' spacing={1}>
          <Button
            size='small'
            variant='outlined'
            startIcon={<Refresh fontSize='small' />}
            onClick={() => void loadOrders()}
          >
            刷新
          </Button>
          <Button
            size='small'
            variant='contained'
            startIcon={importLoading ? <CircularProgress size={18} color='inherit' /> : <Add />}
            onClick={() => void handleImport()}
            disabled={importLoading}
            sx={{ minWidth: 'auto', px: 1.75 }}
          >
            导入 Excel
          </Button>
        </Stack>
      </Stack>

      <Paper variant='outlined' sx={{ mb: 1.5, overflow: 'hidden' }}>
        <Tabs
          value={statusTab}
          onChange={(_event, value: StatusTab) => setStatusTab(value)}
          variant='scrollable'
          scrollButtons='auto'
          sx={{ minHeight: 42, '& .MuiTab-root': { minHeight: 42, px: 1.25 } }}
        >
          {STATUS_TABS.map((tab) => (
            <Tab
              key={tab.value}
              value={tab.value}
              label={`${tab.label} ${counts[tab.count] ?? 0}`}
            />
          ))}
        </Tabs>
        <Divider />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 1 }}>
          <TextField
            fullWidth
            size='small'
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder='搜索客户或备注'
            InputProps={{
              startAdornment: (
                <InputAdornment position='start'>
                  <Search fontSize='small' />
                </InputAdornment>
              ),
              endAdornment: search ? (
                <InputAdornment position='end'>
                  <IconButton size='small' onClick={() => setSearch('')} aria-label='清除搜索'>
                    <Close fontSize='small' />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />
          <Button
            size='small'
            variant={debtFilter === 'ALL' ? 'outlined' : 'contained'}
            endIcon={<ArrowDropDown fontSize='small' />}
            onClick={(event) => setDebtFilterAnchor(event.currentTarget)}
            sx={{ minWidth: 124, whiteSpace: 'nowrap' }}
          >
            欠款天数：{debtFilterLabel}
          </Button>
          <Menu
            anchorEl={debtFilterAnchor}
            open={Boolean(debtFilterAnchor)}
            onClose={() => setDebtFilterAnchor(null)}
          >
            <MenuItem selected={debtFilter === 'ALL'} onClick={() => { setDebtFilter('ALL'); setDebtFilterAnchor(null); }}>
              全部
            </MenuItem>
            {ORDER_DEBT_DAYS_VALUES.map((value) => (
              <MenuItem
                key={value}
                selected={debtFilter === value}
                onClick={() => { setDebtFilter(value); setDebtFilterAnchor(null); }}
              >
                {value}天+
              </MenuItem>
            ))}
          </Menu>
        </Stack>
      </Paper>

      {error && (
        <Alert
          severity='error'
          sx={{ mb: 2 }}
          action={
            <Button color='inherit' size='small' onClick={() => void loadOrders()}>
              重试
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      <TableContainer component={Paper} variant='outlined' sx={{ minHeight: 260, overflowX: 'auto' }}>
        <Table
          size='small'
          stickyHeader
          sx={{
            width: '100%',
            minWidth: 1200,
            tableLayout: 'fixed',
            '& th, & td': { whiteSpace: 'nowrap', px: 0.9, py: 0.75 },
            '& th': { fontSize: '0.78rem' },
          }}
        >
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 180 }}>客户</TableCell>
              <TableCell sx={{ width: 132 }}>下单日期/天数</TableCell>
              <TableCell sx={{ width: 150 }}>交货日期/欠款天数</TableCell>
              <TableCell align='right' sx={{ width: 62 }}>箱数</TableCell>
              <TableCell align='right' sx={{ width: 100 }}>总金额</TableCell>
              <TableCell align='right' sx={{ width: 92 }}>已收</TableCell>
              <TableCell align='right' sx={{ width: 92 }}>扣款</TableCell>
              <TableCell align='right' sx={{ width: 100 }}>欠款</TableCell>
              <TableCell sx={{ width: 76 }}>状态</TableCell>
              <TableCell sx={{ minWidth: 180 }}>备注</TableCell>
              <TableCell sx={{ width: 76 }}>Excel</TableCell>
              <TableCell sx={{ width: 176 }}>操作</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={12} align='center' sx={{ py: 7 }}>
                  <CircularProgress size={28} />
                  <Typography variant='body2' color='text.secondary' sx={{ mt: 1 }}>
                    订单加载中…
                  </Typography>
                </TableCell>
              </TableRow>
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={12} align='center' sx={{ py: 7 }}>
                  <Typography variant='body1' color='text.secondary'>
                    暂无订单
                  </Typography>
                  <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }}>
                    点击右上角“导入 Excel”创建第一笔订单。
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              orders.map((order) => (
                <TableRow key={order.id} hover>
                  <TableCell sx={{ width: 180, maxWidth: 200, overflow: 'hidden', fontWeight: 600 }}>
                    <Tooltip title={order.customerName} placement='top-start'>
                      <Box sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {order.customerName}
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ width: 132 }}>{order.orderDateDisplay}</TableCell>
                  <TableCell sx={{ width: 150, color: order.deliveryDate ? 'text.primary' : 'text.disabled' }}>
                    {order.deliveryDateDisplay}
                  </TableCell>
                  <TableCell align='right' sx={{ width: 62 }}>{order.totalBoxes}</TableCell>
                  <TableCell align='right' sx={{ width: 100 }}>{formatFenCurrency(order.totalAmountFen)}</TableCell>
                  <TableCell align='right' sx={{ width: 92 }}>
                    <Button
                      size='small'
                      variant='text'
                      onClick={() => void openTransactionList(order)}
                      aria-label={`查看${order.customerName}资金流水`}
                      sx={{ minWidth: 0, width: '100%', px: 0, justifyContent: 'flex-end' }}
                    >
                      {isOrderFinancialAmountVisible(order.status) ? formatFenCurrency(order.paidAmountFen) : '-'}
                    </Button>
                  </TableCell>
                  <TableCell align='right' sx={{ width: 92 }}>
                    <Button
                      size='small'
                      variant='text'
                      onClick={() => void openTransactionList(order)}
                      aria-label={`查看${order.customerName}资金流水`}
                      sx={{ minWidth: 0, width: '100%', px: 0, justifyContent: 'flex-end' }}
                    >
                      {isOrderFinancialAmountVisible(order.status) ? formatFenCurrency(order.deductionAmountFen) : '-'}
                    </Button>
                  </TableCell>
                  <TableCell align='right' sx={{ width: 100, color: isOrderFinancialAmountVisible(order.status) ? (order.dueAmountFen > 0 ? 'error.main' : 'success.main') : 'text.secondary', fontWeight: 600 }}>
                    {isOrderFinancialAmountVisible(order.status) ? formatFenCurrency(order.dueAmountFen) : '-'}
                  </TableCell>
                  <TableCell sx={{ width: 76 }}>
                    <Chip
                      size='small'
                      color={statusColor(order.status)}
                      label={ORDER_STATUS_LABELS[order.status]}
                      onClick={(event) => openStatusMenu(event, order)}
                      clickable={order.status !== 'SETTLED'}
                      sx={{ height: 24, fontSize: '0.72rem' }}
                    />
                  </TableCell>
                  <TableCell sx={{ minWidth: 180, overflow: 'hidden' }}>
                    {editingNoteId === order.id ? (
                      <Stack direction='row' spacing={0.5} alignItems='center'>
                        <TextField
                          autoFocus
                          size='small'
                          value={editingNote}
                          onChange={(event) => setEditingNote(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void saveNote(order.id);
                            if (event.key === 'Escape') cancelNoteEdit();
                          }}
                          sx={{ minWidth: 130 }}
                        />
                        <IconButton size='small' color='primary' onClick={() => void saveNote(order.id)} disabled={savingNoteId === order.id} aria-label='保存备注'>
                          {savingNoteId === order.id ? <CircularProgress size={16} /> : <Save fontSize='small' />}
                        </IconButton>
                        <IconButton size='small' onClick={cancelNoteEdit} aria-label='取消编辑备注'>
                          <Close fontSize='small' />
                        </IconButton>
                      </Stack>
                    ) : (
                      <Tooltip title={order.note || '点击添加备注'}>
                        <Button
                          variant='text'
                          size='small'
                          onClick={() => beginNoteEdit(order)}
                          startIcon={<Edit fontSize='inherit' />}
                          sx={{ width: '100%', minWidth: 0, maxWidth: '100%', justifyContent: 'flex-start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: order.note ? 'text.primary' : 'text.secondary' }}
                        >
                          {order.note || '添加备注'}
                        </Button>
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 76 }}>
                    {order.excelFileExists ? (
                      <Stack direction='row' spacing={0.25} justifyContent='center'>
                        <Tooltip title='打开原 Excel 文件'>
                          <IconButton size='small' onClick={() => void handleOpenExcel(order)} aria-label='打开原 Excel 文件'>
                            <OpenInNew fontSize='small' />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title='重新读取 Excel'>
                          <span>
                            <IconButton
                              size='small'
                              onClick={() => void previewExcelSync(order)}
                              disabled={syncLoadingId === order.id}
                              aria-label='重新读取 Excel'
                            >
                              {syncLoadingId === order.id ? <CircularProgress size={16} /> : <Sync fontSize='small' />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    ) : (
                      <Stack direction='row' spacing={0.25} alignItems='center' justifyContent='center'>
                        <Tooltip title='Excel 文件不存在'>
                          <Chip size='small' color='error' icon={<WarningAmber />} label='丢失' />
                        </Tooltip>
                        <Tooltip title='重新定位 Excel'>
                          <span>
                            <IconButton size='small' onClick={() => void handleRelocate(order)} disabled={relocatingId === order.id} aria-label='重新定位 Excel'>
                              {relocatingId === order.id ? <CircularProgress size={16} /> : <FolderOpen fontSize='small' />}
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 176 }}>
                    <Stack direction='row' spacing={0.5} sx={{ width: '100%' }}>
                      <ButtonGroup
                        size='small'
                        variant='outlined'
                        sx={orderActionButtonGroupSx}
                      >
                        <Button
                          onClick={() => openSettleDialog(order)}
                          disabled={order.dueAmountFen <= 0}
                        >
                          {order.dueAmountFen > 0 ? '结清' : '已结清'}
                        </Button>
                        <Button
                          aria-label='结清操作选项'
                          onClick={(event) => {
                            setEditMenuAnchor(null);
                            setEditMenuOrder(null);
                            setTransactionMenuAnchor(event.currentTarget);
                            setTransactionMenuOrder(order);
                          }}
                        >
                          <ArrowDropDown fontSize='small' />
                        </Button>
                      </ButtonGroup>
                      <ButtonGroup
                        size='small'
                        variant='outlined'
                        sx={orderActionButtonGroupSx}
                      >
                        <Button onClick={() => void openEditOrder(order)}>
                          编辑
                        </Button>
                        <Button
                          aria-label='编辑操作选项'
                          onClick={(event) => {
                            setTransactionMenuAnchor(null);
                            setTransactionMenuOrder(null);
                            setEditMenuAnchor(event.currentTarget);
                            setEditMenuOrder(order);
                          }}
                        >
                          <ArrowDropDown fontSize='small' />
                        </Button>
                      </ButtonGroup>
                    </Stack>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Menu
        anchorEl={statusMenuAnchor}
        open={Boolean(statusMenuAnchor)}
        onClose={closeStatusMenu}
      >
        {(['PENDING_CONFIRMATION', 'PREPARING', 'PENDING_DELIVERY', 'PENDING_PAYMENT'] as const).map((status) => (
          <MenuItem
            key={status}
            selected={statusMenuOrder?.status === status}
            onClick={() => selectStatus(status)}
          >
            {ORDER_STATUS_LABELS[status]}
          </MenuItem>
        ))}
      </Menu>

      <Menu
        anchorEl={transactionMenuAnchor}
        open={Boolean(transactionMenuAnchor)}
        onClose={() => { setTransactionMenuAnchor(null); setTransactionMenuOrder(null); }}
      >
        <MenuItem onClick={() => transactionMenuOrder && openTransactionDialog(transactionMenuOrder, 'PAYMENT')}>
          收款
        </MenuItem>
        <MenuItem onClick={() => transactionMenuOrder && openTransactionDialog(transactionMenuOrder, 'DEDUCTION')}>
          扣款
        </MenuItem>
      </Menu>

      <Menu
        anchorEl={editMenuAnchor}
        open={Boolean(editMenuAnchor)}
        onClose={() => { setEditMenuAnchor(null); setEditMenuOrder(null); }}
      >
        <MenuItem
          onClick={() => editMenuOrder && void openDeleteOrder(editMenuOrder)}
          sx={{ color: 'error.main' }}
        >
          删除订单
        </MenuItem>
      </Menu>

      <Dialog open={Boolean(deliveryDialogOrder)} onClose={closeDeliveryDialog} fullWidth maxWidth='xs'>
        <DialogTitle>确认出货</DialogTitle>
        <DialogContent dividers>
          <TextField
            autoFocus
            fullWidth
            size='small'
            type='date'
            label='出货日期'
            value={deliveryDate}
            onChange={(event) => setDeliveryDate(event.target.value)}
            InputLabelProps={{ shrink: true }}
            disabled={statusSaving}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => closeDeliveryDialog()} disabled={statusSaving}>取消</Button>
          <Button variant='contained' onClick={() => void confirmDelivery()} disabled={!deliveryDate || statusSaving}>
            {statusSaving ? <CircularProgress size={16} color='inherit' /> : '确认'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(settleDialogOrder)} onClose={closeSettleDialog} fullWidth maxWidth='xs'>
        <DialogTitle>结清订单</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1}>
            <Typography>本次收款：{formatFenCurrency(settleDialogOrder?.dueAmountFen ?? 0)}</Typography>
            <Typography>结清后欠款：{formatFenCurrency(0)}</Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => closeSettleDialog()} disabled={settleSaving}>取消</Button>
          <Button variant='contained' onClick={() => void confirmSettle()} disabled={settleSaving || !settleDialogOrder}>
            {settleSaving ? <CircularProgress size={16} color='inherit' /> : '确认结清'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(transactionDialog)} onClose={closeTransactionDialog} fullWidth maxWidth='xs'>
        <DialogTitle>{transactionDialog?.type === 'DEDUCTION' ? '记录扣款' : '记录收款'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            <TextField
              autoFocus
              fullWidth
              size='small'
              label='金额'
              value={transactionAmount}
              onChange={(event) => setTransactionAmount(event.target.value)}
              placeholder='例如：5000 或 5000.50'
              InputProps={{ startAdornment: <InputAdornment position='start'>¥</InputAdornment> }}
              disabled={transactionSaving}
            />
            <TextField
              fullWidth
              size='small'
              label='备注（可选）'
              value={transactionNote}
              onChange={(event) => setTransactionNote(event.target.value)}
              placeholder={transactionDialog?.type === 'DEDUCTION' ? '例如：破损赔款' : '例如：定金'}
              disabled={transactionSaving}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => closeTransactionDialog()} disabled={transactionSaving}>取消</Button>
          <Button variant='contained' onClick={() => void saveTransaction()} disabled={!transactionAmount.trim() || transactionSaving}>
            {transactionSaving ? <CircularProgress size={16} color='inherit' /> : '确认'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={flowOpen} onClose={() => !deletingTransaction && setFlowOpen(false)} fullWidth maxWidth='sm'>
        <DialogTitle>资金流水</DialogTitle>
        <DialogContent dividers>
          {flowLoading ? (
            <Stack alignItems='center' sx={{ py: 4 }}>
              <CircularProgress size={24} />
            </Stack>
          ) : flowOrder && flowOrder.transactions.length > 0 ? (
            <Stack divider={<Divider flexItem />}>
              {[...flowOrder.transactions].reverse().map((transaction) => (
                <Stack key={transaction.id} direction='row' spacing={1} alignItems='flex-start' sx={{ py: 1 }}>
                  <Box sx={{ minWidth: 52 }}>
                    <Typography variant='body2'>{transactionDateText(transaction.createdAt)}</Typography>
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant='body2' fontWeight={600}>
                      {transaction.type === 'PAYMENT' ? '收款' : '扣款'}
                    </Typography>
                    {transaction.note && (
                      <Typography variant='caption' color='text.secondary' sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {transaction.note}
                      </Typography>
                    )}
                  </Box>
                  <Typography variant='body2' fontWeight={600} color={transaction.type === 'PAYMENT' ? 'success.main' : 'warning.dark'}>
                    {formatFenCurrency(transaction.amountFen)}
                  </Typography>
                  <Tooltip title='删除这笔流水'>
                    <IconButton size='small' color='error' onClick={() => setDeleteTransactionTarget(transaction)} aria-label='删除这笔流水'>
                      <DeleteOutline fontSize='small' />
                    </IconButton>
                  </Tooltip>
                </Stack>
              ))}
            </Stack>
          ) : (
            <Typography color='text.secondary' align='center' sx={{ py: 3 }}>
              暂无资金流水
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFlowOpen(false)} disabled={deletingTransaction}>关闭</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(deleteTransactionTarget)} onClose={() => !deletingTransaction && setDeleteTransactionTarget(null)} fullWidth maxWidth='xs'>
        <DialogTitle>删除资金流水</DialogTitle>
        <DialogContent dividers>
          <Typography variant='body2'>确定删除这笔记录吗？</Typography>
          {deleteTransactionTarget && (
            <Stack spacing={0.5} sx={{ mt: 1.5 }}>
              <Typography variant='body2'>金额：{formatFenCurrency(deleteTransactionTarget.amountFen)}</Typography>
              {deleteTransactionTarget.note && <Typography variant='body2'>备注：{deleteTransactionTarget.note}</Typography>}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTransactionTarget(null)} disabled={deletingTransaction}>取消</Button>
          <Button color='error' variant='contained' onClick={() => void confirmDeleteTransaction()} disabled={deletingTransaction}>
            {deletingTransaction ? <CircularProgress size={16} color='inherit' /> : '删除'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(deleteOrderTarget)}
        onClose={() => !deletingOrder && setDeleteOrderTarget(null)}
        fullWidth
        maxWidth='xs'
      >
        <DialogTitle>删除订单</DialogTitle>
        <DialogContent dividers>
          {deleteOrderTarget && (
            <Stack spacing={1}>
              <Typography>确定删除这张订单吗？</Typography>
              <Typography variant='body2'>客户：{deleteOrderTarget.order.customerName}</Typography>
              <Typography variant='body2'>订单日期：{deleteOrderTarget.order.orderDate}</Typography>
              {deleteOrderTarget.transactionCount > 0 && (
                <Alert severity='warning'>
                  此订单包含 {deleteOrderTarget.transactionCount} 条收款/扣款记录。
                  删除订单将同时删除这些工作台记录。
                </Alert>
              )}
              <Typography variant='body2' color='text.secondary'>
                删除后，工作台中的订单记录和相关历史数据将被删除。原始 Excel 文件不会被删除。
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteOrderTarget(null)} disabled={deletingOrder}>取消</Button>
          <Button
            color='error'
            variant='contained'
            onClick={() => void confirmDeleteOrder()}
            disabled={deletingOrder}
          >
            {deletingOrder ? <CircularProgress size={16} color='inherit' /> : '删除订单'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(editOrderTarget)}
        onClose={closeEditDialog}
        fullWidth
        maxWidth='xs'
      >
        <DialogTitle>编辑订单</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5}>
            <TextField autoFocus fullWidth size='small' label='客户名称' value={editForm.customerName}
              onChange={(event) => setEditForm((form) => ({ ...form, customerName: event.target.value }))} error={Boolean(editValidation?.errors.customerName)}
              helperText={editValidation?.errors.customerName} disabled={editSaving} />
            <TextField fullWidth size='small' type='date' label='下单日期' value={editForm.orderDate}
              onChange={(event) => setEditForm((form) => ({ ...form, orderDate: event.target.value }))} InputLabelProps={{ shrink: true }}
              error={Boolean(editValidation?.errors.orderDate)} helperText={editValidation?.errors.orderDate} disabled={editSaving} />
            <TextField fullWidth size='small' label='总箱数' value={editForm.totalBoxes}
              onChange={(event) => setEditForm((form) => ({ ...form, totalBoxes: event.target.value }))} inputProps={{ inputMode: 'numeric' }}
              error={Boolean(editTotalsValidation.errors.totalBoxes)} helperText={editTotalsValidation.errors.totalBoxes} disabled={editSaving} />
            <TextField fullWidth size='small' label='总金额（元）' value={editForm.totalAmount}
              onChange={(event) => setEditForm((form) => ({ ...form, totalAmount: event.target.value }))} InputProps={{ startAdornment: <InputAdornment position='start'>¥</InputAdornment> }}
              error={Boolean(editTotalsValidation.errors.totalAmountFen)} helperText={editTotalsValidation.errors.totalAmountFen} disabled={editSaving} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeEditDialog} disabled={editSaving}>取消</Button>
          <Button
            variant='contained'
            onClick={() => void saveEditOrder()}
            disabled={
              editSaving ||
              !editValidation?.valid ||
              !editTotalsValidation.valid
            }
          >
            {editSaving ? <CircularProgress size={16} color='inherit' /> : '保存'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={editAmountConfirmOpen}
        onClose={cancelEditAmountChange}
        fullWidth
        maxWidth='xs'
      >
        <DialogTitle>确认修改总金额</DialogTitle>
        <DialogContent dividers>
          <Typography variant='body2'>
            此订单已有收款/扣款记录。修改总金额会影响欠款计算，是否继续？
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelEditAmountChange} disabled={editSaving}>取消</Button>
          <Button
            variant='contained'
            onClick={() => void confirmEditAmountChange()}
            disabled={editSaving || !pendingEditValues}
          >
            {editSaving ? <CircularProgress size={16} color='inherit' /> : '继续保存'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(syncPreview)} onClose={closeSyncPreview} fullWidth maxWidth='sm'>
        <DialogTitle>同步 Excel</DialogTitle>
        <DialogContent dividers>
          {syncPreview && (
            <Stack spacing={1.5}>
              {syncPreview.preview.errors.length > 0 && (
                <Alert severity='error' icon={<WarningAmber />}>
                  {syncPreview.preview.errors.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>{issueText(issue)}</Typography>
                  ))}
                </Alert>
              )}
              {syncPreview.preview.errors.length === 0 && !syncPreview.preview.hasChanges ? (
                <Alert severity='info'>Excel 数据没有变化。</Alert>
              ) : syncPreview.preview.errors.length === 0 ? (
                <Box sx={{ display: 'grid', gridTemplateColumns: '110px 1fr 1fr', rowGap: 1, columnGap: 1, alignItems: 'center' }}>
                  <Typography variant='caption' color='text.secondary'>字段</Typography>
                  <Typography variant='caption' color='text.secondary'>当前</Typography>
                  <Typography variant='caption' color='text.secondary'>Excel 最新</Typography>
                  {([
                    ['客户', syncPreview.preview.old.customerName, syncPreview.preview.new.customerName],
                    ['下单日期', syncPreview.preview.old.orderDate, syncPreview.preview.new.orderDate],
                    ['总箱数', syncPreview.preview.old.totalBoxes, syncPreview.preview.new.totalBoxes],
                    ['总金额', syncPreview.preview.old.totalAmountFen, syncPreview.preview.new.totalAmountFen],
                  ] as const).map(([label, oldValue, newValue]) => (
                    <Fragment key={label}>
                      <Typography key={`${label}-label`} variant='body2' color='text.secondary'>{label}</Typography>
                      <Typography key={`${label}-old`} variant='body2'>{label === '总金额' && typeof oldValue === 'number' ? formatFenCurrency(oldValue) : String(oldValue ?? '—')}</Typography>
                      <Typography key={`${label}-new`} variant='body2' fontWeight={oldValue !== newValue ? 600 : undefined}>{label === '总金额' && typeof newValue === 'number' ? formatFenCurrency(newValue) : String(newValue ?? '—')}</Typography>
                    </Fragment>
                  ))}
                </Box>
              ) : null}
              {syncPreview.preview.warnings.length > 0 && (
                <Alert severity='warning'>
                  {syncPreview.preview.warnings.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>{issueText(issue)}</Typography>
                  ))}
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => closeSyncPreview()} disabled={syncConfirming}>取消</Button>
          <Button
            variant='contained'
            onClick={() => void confirmExcelSync()}
            disabled={
              !syncPreview ||
              syncPreview.preview.errors.length > 0 ||
              !syncPreview.preview.hasChanges ||
              !hasCompleteSyncFields(syncPreview.preview) ||
              syncConfirming
            }
          >
            {syncConfirming ? <CircularProgress size={16} color='inherit' /> : '确认同步'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={previewOpen} onClose={closePreview} fullWidth maxWidth='sm'>
        <DialogTitle>导入订单</DialogTitle>
        <DialogContent dividers>
          {preview && (
            <Stack spacing={2}>
              {importBlockingErrors.length > 0 && (
                <Alert severity='error' icon={<WarningAmber />}>
                  <Typography variant='subtitle2'>无法确认导入</Typography>
                  {importBlockingErrors.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>
                      {issueText(issue)}
                    </Typography>
                  ))}
                </Alert>
              )}
              {importWarnings.length > 0 && (
                <Alert severity='warning'>
                  {importWarnings.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>
                      {issueText(issue)}
                    </Typography>
                  ))}
                </Alert>
              )}
              <Box sx={{ display: 'grid', gridTemplateColumns: '110px 1fr', rowGap: 1.25, columnGap: 2, alignItems: 'center' }}>
                <Typography color='text.secondary'>客户</Typography>
                <TextField
                  value={preview.customerName ?? ''}
                  onChange={(event) => setPreview({ ...preview, customerName: event.target.value })}
                  error={Boolean(importValidation?.errors.customerName)}
                  helperText={importValidation?.errors.customerName}
                  fullWidth
                  size='small'
                  placeholder='请输入客户名称'
                />
                <Typography color='text.secondary'>下单日期</Typography>
                <TextField
                  type='date'
                  value={preview.orderDate ?? ''}
                  onChange={(event) => setPreview({ ...preview, orderDate: event.target.value })}
                  error={Boolean(importValidation?.errors.orderDate)}
                  helperText={importValidation?.errors.orderDate}
                  fullWidth
                  size='small'
                  InputLabelProps={{ shrink: true }}
                />
                <Typography color='text.secondary'>总箱数</Typography>
                <TextField
                  value={importTotalBoxes}
                  onChange={(event) => setImportTotalBoxes(event.target.value)}
                  error={Boolean(importTotalsValidation.errors.totalBoxes)}
                  helperText={importTotalsValidation.errors.totalBoxes}
                  fullWidth
                  size='small'
                  placeholder='请输入总箱数'
                />
                <Typography color='text.secondary'>总金额</Typography>
                <TextField
                  value={importTotalAmount}
                  onChange={(event) => setImportTotalAmount(event.target.value)}
                  error={Boolean(importTotalsValidation.errors.totalAmountFen)}
                  helperText={importTotalsValidation.errors.totalAmountFen}
                  fullWidth
                  size='small'
                  placeholder='请输入总金额（元）'
                />
                <Typography color='text.secondary'>Excel 文件</Typography>
                <Typography sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{preview.filename}</Typography>
              </Box>
              <TextField
                label='备注（可选）'
                value={importNote}
                onChange={(event) => setImportNote(event.target.value)}
                fullWidth
                size='small'
                placeholder='例如：厂家少货、客户延期'
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closePreview} disabled={confirmingImport} startIcon={<Close />}>取消</Button>
          <Button
            variant='contained'
            onClick={() => void handleConfirmImport()}
            disabled={
              !preview ||
              importBlockingErrors.length > 0 ||
              !hasRequiredPreviewFields(
                preview,
                importTotalBoxes,
                importTotalAmount
              ) ||
              confirmingImport
            }
            startIcon={confirmingImport ? <CircularProgress size={16} color='inherit' /> : <Check />}
          >
            确认导入
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
