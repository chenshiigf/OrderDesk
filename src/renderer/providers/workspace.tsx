import type {
  WorkspaceStartupState,
} from '@shared/workspace';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

interface WorkspaceContextValue {
  startup: WorkspaceStartupState;
  refresh: () => Promise<WorkspaceStartupState>;
  selectDatabase: (filePath: string) => Promise<WorkspaceStartupState>;
  chooseDatabase: () => Promise<WorkspaceStartupState>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const loadingState: WorkspaceStartupState = { status: 'loading' };

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [startup, setStartup] = useState<WorkspaceStartupState>(loadingState);

  const refresh = useCallback(async () => {
    if (!window.workspaceApi) {
      const unavailable = {
        status: 'error' as const,
        message: '工作区服务不可用，请重启 Excel订单工作台。',
      };
      setStartup(unavailable);
      return unavailable;
    }
    try {
      const result = await window.workspaceApi.getStartupState();
      setStartup(result);
      return result;
    } catch (error) {
      const failed = {
        status: 'error' as const,
        message: error instanceof Error ? error.message : '无法读取工作区状态。',
      };
      setStartup(failed);
      return failed;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectDatabase = useCallback(async (filePath: string) => {
    if (!window.workspaceApi) {
      const failed = {
        status: 'error' as const,
        message: '工作区服务不可用，请重启 Excel订单工作台。',
      };
      setStartup(failed);
      return failed;
    }
    try {
      const result = await window.workspaceApi.selectDatabase(filePath);
      setStartup(result);
      return result;
    } catch (error) {
      const failed = {
        status: 'error' as const,
        message: error instanceof Error ? error.message : '无法打开数据文件。',
      };
      setStartup(failed);
      return failed;
    }
  }, []);

  const chooseDatabase = useCallback(async () => {
    if (!window.workspaceApi) {
      const failed = {
        status: 'error' as const,
        message: '工作区服务不可用，请重启 Excel订单工作台。',
      };
      setStartup(failed);
      return failed;
    }
    try {
      const result = await window.workspaceApi.chooseDatabase();
      setStartup(result.state);
      return result.state;
    } catch (error) {
      const failed = {
        status: 'error' as const,
        message: error instanceof Error ? error.message : '无法选择数据文件。',
      };
      setStartup(failed);
      return failed;
    }
  }, []);

  const value = useMemo(
    () => ({ startup, refresh, selectDatabase, chooseDatabase }),
    [startup, refresh, selectDatabase, chooseDatabase]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error('useWorkspace must be used within WorkspaceProvider');
  }
  return context;
}
