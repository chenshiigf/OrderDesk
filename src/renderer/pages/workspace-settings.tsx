import {
  Alert,
  Box,
  Button,
  Card,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Backup, FolderOpen, Restore } from '@mui/icons-material';
import { useCallback, useEffect, useState } from 'react';
import { useNotification } from '@/providers/notification';

type RecentBackup = {
  path: string;
  filename: string;
  createdAt: number;
  sizeBytes: number;
  kind: 'manual' | 'before-restore';
};

const backupKindLabels: Record<RecentBackup['kind'], string> = {
  manual: '手动备份',
  'before-restore': '恢复前保护',
};

function padTimePart(value: number) {
  return String(value).padStart(2, '0');
}

function isSameLocalDate(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function formatBackupTime(createdAt: number) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    return '时间未知';
  }
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = `${padTimePart(date.getHours())}:${padTimePart(date.getMinutes())}`;
  if (isSameLocalDate(date, now)) {
    return `今天 ${time}`;
  }
  if (isSameLocalDate(date, yesterday)) {
    return `昨天 ${time}`;
  }
  return `${date.getFullYear()}-${padTimePart(date.getMonth() + 1)}-${padTimePart(
    date.getDate()
  )} ${time}`;
}

function formatBackupSize(sizeBytes: number) {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function WorkspaceSettings() {
  const { showError, showSuccess } = useNotification();
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [dataPath, setDataPath] = useState('');
  const [backupPath, setBackupPath] = useState('');
  const [recentBackups, setRecentBackups] = useState<RecentBackup[]>([]);
  const [latestManualBackup, setLatestManualBackup] = useState<RecentBackup | null>(null);
  const [isLoadingRecentBackups, setIsLoadingRecentBackups] = useState(false);
  const [recentBackupsError, setRecentBackupsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [restoreCandidate, setRestoreCandidate] = useState<string | null>(null);
  const [isChoosingRestore, setIsChoosingRestore] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<RecentBackup | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<{
    severity: 'info' | 'success';
    message: string;
  } | null>(null);

  const loadRecentBackups = useCallback(async () => {
    if (!window.workspaceApi) return;
    setIsLoadingRecentBackups(true);
    try {
      const result = await window.workspaceApi.listRecentBackups();
      setRecentBackups(result.backups);
      setLatestManualBackup(result.latestManualBackup);
      setRecentBackupsError(null);
    } catch (loadError) {
      setRecentBackups([]);
      setLatestManualBackup(null);
      setRecentBackupsError(
        loadError instanceof Error ? loadError.message : '无法读取最近备份。'
      );
    } finally {
      setIsLoadingRecentBackups(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      if (!window.appApi) return;
      try {
        setAppVersion(await window.appApi.getVersion());
      } catch {
        setAppVersion(null);
      }
    })();
    void (async () => {
      if (!window.workspaceApi) return;
      try {
        const info = await window.workspaceApi.getInfo();
        setDataPath(info.state.path || '');
        setBackupPath(info.backupDirectory);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : '无法读取数据位置。');
      }
    })();
    void loadRecentBackups();
  }, [loadRecentBackups]);

  const handleBackup = async () => {
    if (!window.workspaceApi) return;
    setIsBackingUp(true);
    setError(null);
    try {
      const result = await window.workspaceApi.manualBackup();
      showSuccess(`备份已完成：${result.path}`);
      await loadRecentBackups();
    } catch (backupError) {
      const message = backupError instanceof Error ? backupError.message : '备份失败。';
      setError(message);
      showError(message);
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleOpenBackupFolder = async () => {
    if (!window.workspaceApi) return;
    try {
      await window.workspaceApi.openBackupFolder();
    } catch (openError) {
      const message = openError instanceof Error ? openError.message : '无法打开备份文件夹。';
      setError(message);
      showError(message);
    }
  };

  const handleChooseRestore = async () => {
    if (!window.workspaceApi) return;
    setIsChoosingRestore(true);
    setError(null);
    try {
      const result = await window.workspaceApi.chooseRestoreBackup();
      if (result.cancelled === false) {
        setRestoreNotice(null);
        setRestoreCandidate(result.path);
      }
    } catch (restoreError) {
      const message = restoreError instanceof Error ? restoreError.message : '无法读取备份文件。';
      setError(message);
      showError(message);
    } finally {
      setIsChoosingRestore(false);
    }
  };

  const handleCancelRestore = () => {
    if (isRestoring) return;
    setRestoreCandidate(null);
  };

  const handleRecentRestore = (backup: RecentBackup) => {
    setError(null);
    setRestoreNotice(null);
    setRestoreCandidate(backup.path);
  };

  const handleDeleteRequest = (backup: RecentBackup) => {
    setError(null);
    setDeleteCandidate(backup);
  };

  const handleCancelDelete = () => {
    if (isDeleting) return;
    setDeleteCandidate(null);
  };

  const handleConfirmDelete = async () => {
    if (!window.workspaceApi || !deleteCandidate) return;
    const candidate = deleteCandidate;
    setIsDeleting(true);
    setError(null);
    try {
      await window.workspaceApi.deleteBackup(candidate.path);
      showSuccess(`备份已删除：${candidate.filename}`);
      setDeleteCandidate(null);
      await loadRecentBackups();
    } catch (deleteError) {
      const message = deleteError instanceof Error ? deleteError.message : '删除备份失败。';
      setError(message);
      showError(message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!window.workspaceApi || !restoreCandidate) return;
    setIsRestoring(true);
    setError(null);
    setRestoreNotice({
      severity: 'info',
      message: '正在恢复数据，请勿关闭工作台……',
    });
    try {
      const result = await window.workspaceApi.restoreBackup(restoreCandidate);
      setRestoreNotice({ severity: 'success', message: result.message });
      showSuccess(`恢复已完成，工作台即将重启。安全备份：${result.beforeRestoreBackupPath}`);
      setRestoreCandidate(null);
    } catch (restoreError) {
      const message = restoreError instanceof Error ? restoreError.message : '恢复备份失败。';
      setError(message);
      setRestoreNotice(null);
      showError(message);
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <Stack spacing={3}>
      <Typography variant='h4'>设置</Typography>
      <Card sx={{ p: 3 }}>
        <Typography variant='h6' gutterBottom>
          数据与备份
        </Typography>
        <Typography variant='body2' color='text.secondary' sx={{ mb: 3 }}>
          Excel 文件仍保存在原位置，Excel订单工作台只保存索引和数据文件位置。
        </Typography>
        {error ? <Alert severity='error' sx={{ mb: 2 }}>{error}</Alert> : null}
        {restoreNotice ? (
          <Alert severity={restoreNotice.severity} sx={{ mb: 2 }}>
            {restoreNotice.message}
          </Alert>
        ) : null}
        {recentBackupsError ? (
          <Alert severity='warning' sx={{ mb: 2 }}>
            {recentBackupsError}仍可使用“从文件恢复”。
          </Alert>
        ) : isLoadingRecentBackups ? (
          <Alert severity='info' sx={{ mb: 2 }}>
            正在读取最近备份……
          </Alert>
        ) : latestManualBackup ? (
          <Alert severity='success' sx={{ mb: 2 }}>
            已备份，最近手动备份：{formatBackupTime(latestManualBackup.createdAt)}
          </Alert>
        ) : (
          <Alert severity='info' sx={{ mb: 2 }}>
            尚未手动备份
          </Alert>
        )}
        <Stack spacing={2}>
          <TextField label='当前数据文件' value={dataPath} fullWidth InputProps={{ readOnly: true }} />
          <TextField label='备份文件夹' value={backupPath} fullWidth InputProps={{ readOnly: true }} />
        </Stack>
        <Divider sx={{ my: 3 }} />
        <Stack direction='row' spacing={2}>
          <Button
            startIcon={<Backup />}
            variant='contained'
            onClick={() => void handleBackup()}
            loading={isBackingUp}
          >
            {isBackingUp ? '正在备份…' : '立即备份'}
          </Button>
          <Button startIcon={<FolderOpen />} variant='outlined' onClick={() => void handleOpenBackupFolder()}>
            打开备份文件夹
          </Button>
          <Button
            startIcon={<Restore />}
            variant='outlined'
            onClick={() => void handleChooseRestore()}
            loading={isChoosingRestore}
          >
            从文件恢复
          </Button>
        </Stack>

        <Divider sx={{ my: 3 }} />
        <Stack
          direction='row'
          alignItems='baseline'
          justifyContent='space-between'
          spacing={2}
          sx={{ mb: 1 }}
        >
          <Typography variant='h6'>最近备份</Typography>
          <Typography variant='caption' color='text.secondary'>
            显示最近 5 条可恢复备份
          </Typography>
        </Stack>
        {recentBackups.length === 0 ? (
          <Typography variant='body2' color='text.secondary'>
            暂无可显示的备份。
          </Typography>
        ) : (
          <Box
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 1,
              overflow: 'hidden',
            }}
          >
            {recentBackups.map((backup) => (
              <Stack
                key={backup.path}
                direction={{ xs: 'column', sm: 'row' }}
                alignItems={{ xs: 'stretch', sm: 'center' }}
                spacing={{ xs: 1, sm: 2 }}
                sx={{
                  p: 1.5,
                  '& + &': { borderTop: 1, borderColor: 'divider' },
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant='body2' fontWeight='medium'>
                    {formatBackupTime(backup.createdAt)}
                  </Typography>
                  <Typography
                    variant='caption'
                    color='text.secondary'
                    sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {backup.filename}
                  </Typography>
                </Box>
                <Typography
                  variant='body2'
                  color={backup.kind === 'manual' ? 'text.primary' : 'warning.dark'}
                  sx={{ minWidth: 88 }}
                >
                  {backupKindLabels[backup.kind]}
                </Typography>
                <Typography
                  variant='body2'
                  color='text.secondary'
                  sx={{ minWidth: 70, fontFamily: 'monospace' }}
                >
                  {formatBackupSize(backup.sizeBytes)}
                </Typography>
                <Button
                  size='small'
                  variant='outlined'
                  startIcon={<Restore />}
                  sx={{ minWidth: 0 }}
                  onClick={() => handleRecentRestore(backup)}
                >
                  恢复
                </Button>
                <Button
                  size='small'
                  variant='text'
                  color='error'
                  sx={{ minWidth: 0 }}
                  onClick={() => handleDeleteRequest(backup)}
                >
                  删除
                </Button>
              </Stack>
            ))}
          </Box>
        )}
        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 1.5 }}>
          恢复前会自动创建当前数据的安全备份；原始 Excel 文件不会被修改。
        </Typography>
      </Card>

      {appVersion ? (
        <Typography variant='caption' color='text.secondary' sx={{ alignSelf: 'flex-end' }}>
          当前版本：V{appVersion}
        </Typography>
      ) : null}

      <Dialog
        open={restoreCandidate !== null}
        onClose={handleCancelRestore}
        fullWidth
        maxWidth='sm'
      >
        <DialogTitle>确认恢复备份</DialogTitle>
        <DialogContent>
          <Typography>
            恢复后，当前工作台数据将被备份文件中的数据替换。
            原始 Excel 文件不会被修改。
          </Typography>
          {restoreCandidate ? (
            <Typography variant='body2' color='text.secondary' sx={{ mt: 2, wordBreak: 'break-all' }}>
              备份文件：{restoreCandidate}
            </Typography>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelRestore} disabled={isRestoring}>
            取消
          </Button>
          <Button
            onClick={() => void handleConfirmRestore()}
            variant='contained'
            color='warning'
            loading={isRestoring}
          >
            确认恢复
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={deleteCandidate !== null}
        onClose={handleCancelDelete}
        fullWidth
        maxWidth='sm'
      >
        <DialogTitle>确认删除备份</DialogTitle>
        <DialogContent>
          <Typography>确定删除这个备份吗？</Typography>
          {deleteCandidate ? (
            <Typography variant='body2' color='text.secondary' sx={{ mt: 1.5 }}>
              {formatBackupTime(deleteCandidate.createdAt)} · {backupKindLabels[deleteCandidate.kind]}
            </Typography>
          ) : null}
          <Typography variant='body2' color='text.secondary' sx={{ mt: 1.5 }}>
            删除后无法通过工作台恢复该备份。
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCancelDelete} disabled={isDeleting}>
            取消
          </Button>
          <Button
            onClick={() => void handleConfirmDelete()}
            variant='contained'
            color='error'
            loading={isDeleting}
          >
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
