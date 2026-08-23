import {
  Alert,
  Button,
  Card,
  Divider,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { Backup, FolderOpen } from '@mui/icons-material';
import { useEffect, useState } from 'react';
import { useNotification } from '@/providers/notification';

export default function WorkspaceSettings() {
  const { showError, showSuccess } = useNotification();
  const [dataPath, setDataPath] = useState('');
  const [backupPath, setBackupPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBackingUp, setIsBackingUp] = useState(false);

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
        </Stack>
      </Card>
    </Stack>
  );
}
