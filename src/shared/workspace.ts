export interface WorkspaceBackupRecord {
  path: string;
  completedAt: string;
}

export interface WorkspaceAutomaticBackupRecord {
  date: string;
  path: string;
}

export interface WorkspaceState {
  version: 1;
  lastOpenedDatabasePath: string | null;
  lastOpenedAt: string | null;
  takeoverBackups: Record<string, WorkspaceBackupRecord>;
  automaticBackups: Record<string, WorkspaceAutomaticBackupRecord>;
}

export interface WorkspaceCandidate {
  path: string;
  name: string;
  lastModified: string;
  databaseId: string;
}

export type WorkspaceResolution =
  | {
      kind: 'ready';
      path: string;
      databaseId: string;
      source: 'last-opened' | 'single-discovered' | 'new';
    }
  | {
      kind: 'choose';
      candidates: WorkspaceCandidate[];
    }
  | {
      kind: 'error';
      message: string;
    };

export interface WorkspaceStartupState {
  status: 'loading' | 'ready' | 'choose' | 'error';
  path?: string;
  candidates?: WorkspaceCandidate[];
  message?: string;
}

export function createEmptyWorkspaceState(): WorkspaceState {
  return {
    version: 1,
    lastOpenedDatabasePath: null,
    lastOpenedAt: null,
    takeoverBackups: {},
    automaticBackups: {},
  };
}

