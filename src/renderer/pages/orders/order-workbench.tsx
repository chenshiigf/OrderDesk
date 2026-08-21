import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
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
  Check,
  Close,
  Edit,
  FolderOpen,
  OpenInNew,
  Refresh,
  Save,
  Search,
  WarningAmber,
} from '@mui/icons-material';
import { useCallback, useEffect, useState } from 'react';
import type { ExcelIssue, ExcelOrderPreview } from '@shared/excel';
import {
  formatFenCurrency,
  ORDER_STATUS_LABELS,
  type OrderListItem,
  type OrderStatus,
} from '@shared/order';
import { useNotification } from '@/providers/notification';

type StatusTab = 'ALL' | OrderStatus;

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

function issueText(issue: ExcelIssue) {
  return issue.field ? `${issue.message}（${issue.field}）` : issue.message;
}

function statusColor(status: OrderStatus) {
  if (status === 'SETTLED') return 'success';
  if (status === 'PENDING_PAYMENT') return 'warning';
  if (status === 'PREPARING') return 'info';
  return 'default';
}

function hasRequiredPreviewFields(preview: ExcelOrderPreview) {
  return (
    preview.customerName !== null &&
    preview.orderDate !== null &&
    preview.totalBoxes !== null &&
    preview.totalAmountFen !== null
  );
}

export default function OrderWorkbench() {
  const { showError, showSuccess } = useNotification();
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({ all: 0 });
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [preview, setPreview] = useState<ExcelOrderPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmingImport, setConfirmingImport] = useState(false);
  const [importNote, setImportNote] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editingNote, setEditingNote] = useState('');
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);
  const [relocatingId, setRelocatingId] = useState<number | null>(null);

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
      });
      setOrders(result.orders);
      setCounts(result.counts);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '订单加载失败');
    } finally {
      setLoading(false);
    }
  }, [search, statusTab]);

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
      setPreviewOpen(true);
    } catch (importError) {
      showError(importError instanceof Error ? importError.message : 'Excel 导入失败');
    } finally {
      setImportLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || !window.orderApi || preview.errors.length > 0 || !hasRequiredPreviewFields(preview)) {
      return;
    }
    setConfirmingImport(true);
    try {
      await window.orderApi.createOrderFromPreview({
        preview,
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
        <Box sx={{ p: 1 }}>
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
        </Box>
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
              <TableCell sx={{ width: 88 }}>操作</TableCell>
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
                  <TableCell align='right' sx={{ width: 92 }}>{formatFenCurrency(order.paidAmountFen)}</TableCell>
                  <TableCell align='right' sx={{ width: 92 }}>{formatFenCurrency(order.deductionAmountFen)}</TableCell>
                  <TableCell align='right' sx={{ width: 100, color: order.dueAmountFen > 0 ? 'error.main' : 'success.main', fontWeight: 600 }}>
                    {formatFenCurrency(order.dueAmountFen)}
                  </TableCell>
                  <TableCell sx={{ width: 76 }}>
                    <Chip size='small' color={statusColor(order.status)} label={ORDER_STATUS_LABELS[order.status]} sx={{ height: 24, fontSize: '0.72rem' }} />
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
                      <Tooltip title='打开原 Excel 文件'>
                        <Button size='small' variant='outlined' onClick={() => void handleOpenExcel(order)} startIcon={<OpenInNew fontSize='small' />} sx={{ minWidth: 0 }}>
                          打开
                        </Button>
                      </Tooltip>
                    ) : (
                      <Stack direction='row' spacing={0.5} alignItems='center'>
                        <Tooltip title='Excel 文件不存在'>
                          <Chip size='small' color='error' icon={<WarningAmber />} label='文件丢失' />
                        </Tooltip>
                        <Button size='small' onClick={() => void handleRelocate(order)} disabled={relocatingId === order.id} startIcon={relocatingId === order.id ? <CircularProgress size={14} /> : <FolderOpen fontSize='small' />} sx={{ minWidth: 0 }}>
                          重新定位
                        </Button>
                      </Stack>
                    )}
                  </TableCell>
                  <TableCell sx={{ width: 88 }}>
                    <Button
                      size='small'
                      onClick={() => void loadOrders()}
                      startIcon={<Refresh fontSize='small' />}
                      sx={{ minWidth: 0, px: 0.5 }}
                    >
                      刷新
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Dialog open={previewOpen} onClose={closePreview} fullWidth maxWidth='sm'>
        <DialogTitle>导入订单</DialogTitle>
        <DialogContent dividers>
          {preview && (
            <Stack spacing={2}>
              {preview.errors.length > 0 && (
                <Alert severity='error' icon={<WarningAmber />}>
                  <Typography variant='subtitle2'>无法确认导入</Typography>
                  {preview.errors.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>
                      {issueText(issue)}
                    </Typography>
                  ))}
                </Alert>
              )}
              {preview.warnings.length > 0 && (
                <Alert severity='warning'>
                  {preview.warnings.map((issue, index) => (
                    <Typography key={`${issue.code}-${index}`} variant='body2'>
                      {issueText(issue)}
                    </Typography>
                  ))}
                </Alert>
              )}
              <Box sx={{ display: 'grid', gridTemplateColumns: '110px 1fr', rowGap: 1.25, columnGap: 2, alignItems: 'center' }}>
                <Typography color='text.secondary'>客户</Typography>
                <Typography fontWeight={600}>{preview.customerName ?? '—'}</Typography>
                <Typography color='text.secondary'>下单日期</Typography>
                <Typography>{preview.orderDate ?? '—'}</Typography>
                <Typography color='text.secondary'>总箱数</Typography>
                <Typography>{preview.totalBoxes === null ? '—' : `${preview.totalBoxes} 箱`}</Typography>
                <Typography color='text.secondary'>总金额</Typography>
                <Typography>{preview.totalAmountFen === null ? '—' : formatFenCurrency(preview.totalAmountFen)}</Typography>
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
            disabled={!preview || preview.errors.length > 0 || !hasRequiredPreviewFields(preview) || confirmingImport}
            startIcon={confirmingImport ? <CircularProgress size={16} color='inherit' /> : <Check />}
          >
            确认导入
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
