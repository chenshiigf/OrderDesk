import {
  Alert,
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
import { useEffect, useState } from 'react';
import { useNotification } from '@/providers/notification';

export default function WorkspaceSettings() {
  const { showError, showSuccess } = useNotification();
  const [dataPath, setDataPath] = useState('');
  const [backupPath, setBackupPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [restoreCandidate, setRestoreCandidate] = useState<string | null>(null);
  const [isChoosingRestore, setIsChoosingRestore] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<{
    severity: 'info' | 'success';
    message: string;
  } | null>(null);

  useEffect(() => {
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
  }, []);

  const handleBackup = async () => {
    if (!window.workspaceApi) return;
    setIsBackingUp(true);
    setError(null);
    try {
      const result = await window.workspaceApi.manualBackup();
      showSuccess(`备份已完成：${result.path}`);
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
            立即备份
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
            恢复备份
          </Button>
        </Stack>
      </Card>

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
    </Stack>
  );
}
