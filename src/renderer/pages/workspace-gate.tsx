import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import { FolderOpen, Refresh } from '@mui/icons-material';
import { Navigate } from 'react-router';
import { useWorkspace } from '@/providers/workspace';

function formatModified(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '未知';
  }
  return date.toLocaleDateString('zh-CN');
}

function WorkspaceChooser() {
  const { startup, selectDatabase, chooseDatabase } = useWorkspace();
  const candidates = startup.candidates ?? [];

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'grey.50', p: 3 }}>
      <Paper sx={{ maxWidth: 760, mx: 'auto', overflow: 'hidden' }}>
        <Box sx={{ p: 3 }}>
          <Typography variant='h4' gutterBottom>
            选择数据文件
          </Typography>
          <Typography color='text.secondary'>
            请选择要打开的订单数据文件。选择后下次启动会自动打开。
          </Typography>
        </Box>
        <Divider />
        <List disablePadding>
          {candidates.map((candidate) => (
            <ListItem key={candidate.path} disablePadding>
              <ListItemButton
                onClick={() => void selectDatabase(candidate.path)}
                sx={{ px: 3, py: 2 }}
              >
                <ListItemText
                  primary={candidate.name}
                  secondary={
                    <>
                      <Typography
                        component='span'
                        variant='body2'
                        display='block'
                        sx={{ wordBreak: 'break-all' }}
                      >
                        {candidate.path}
                      </Typography>
                      <Typography component='span' variant='caption' color='text.secondary'>
                        最近修改：{formatModified(candidate.lastModified)}
                      </Typography>
                    </>
                  }
                  slotProps={{ secondary: { component: 'div' } }}
                />
              </ListItemButton>
            </ListItem>
          ))}
        </List>
        <Divider />
        <Stack direction='row' spacing={2} justifyContent='flex-end' sx={{ p: 2 }}>
          <Button
            startIcon={<FolderOpen />}
            variant='outlined'
            onClick={() => void chooseDatabase()}
          >
            打开其他数据文件
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}

function WorkspaceError() {
  const { startup, refresh, chooseDatabase } = useWorkspace();
  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'grey.50', p: 3 }}>
      <Paper sx={{ maxWidth: 620, mx: 'auto', p: 3 }}>
        <Typography variant='h5' gutterBottom>
          无法打开订单数据
        </Typography>
        <Alert severity='error' sx={{ mb: 3 }}>
          {startup.message || '数据文件无法读取。'}
        </Alert>
        <Stack direction='row' spacing={2}>
          <Button startIcon={<Refresh />} variant='contained' onClick={() => void refresh()}>
            重试
          </Button>
          <Button startIcon={<FolderOpen />} variant='outlined' onClick={() => void chooseDatabase()}>
            选择数据文件
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}

export default function WorkspaceGate() {
  const { startup } = useWorkspace();
  if (startup.status === 'loading') {
    return (
      <Box
        sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}
        aria-label='正在打开订单数据'
      >
        <CircularProgress />
      </Box>
    );
  }
  if (startup.status === 'ready') {
    return <Navigate to='/orders' replace />;
  }
  if (startup.status === 'choose') {
    return <WorkspaceChooser />;
  }
  return <WorkspaceError />;
}

