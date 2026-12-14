import api from './api';

export type PreviewConfig = {
  preview_command: string;
  preview_port?: number | null;
  preview_host?: 'localhost' | '127.0.0.1';
  preview_path?: string;
  preview_directory?: string;
};

export type RepairRepository = PreviewConfig & {
  name: string;
  repo_path: string;
  branch: string;
  test_command: string;
};

export interface Project {
  preview_host?: 'localhost' | '127.0.0.1';
  preview_path?: string;
  preview_directory?: string;
  project_id: string;
  name: string;
  bug_count: number;
  repo_path?: string;
  branch?: string;
  test_command?: string;
  preview_command?: string;
  preview_env_files?: string[];
  preview_port?: number | null;
  repair_repos?: RepairRepository[];
}

export function getRepairRepositories(project?: Project): RepairRepository[] {
  if (!project) return [];
  const alternatives = project.repair_repos ?? [];
  if (!project.repo_path) return alternatives;
  return [{
    name: project.name,
    repo_path: project.repo_path,
    branch: project.branch ?? '',
    test_command: project.test_command ?? '',
    preview_command: project.preview_command ?? '',
    preview_port: project.preview_port, preview_host: project.preview_host, preview_path: project.preview_path, preview_directory: project.preview_directory,
  }, ...alternatives];
}

export interface ProjectConfig {
  preview_host?: 'localhost' | '127.0.0.1';
  preview_path?: string;
  preview_directory?: string;
  name: string;
  repo_path: string;
  branch: string;
  test_command: string;
  preview_command: string;
  preview_env_files: string[];
  preview_port?: number | null;
}

export interface DevelopmentStatus {
  status: 'stopped' | 'starting' | 'running' | 'failed';
  url: string | null;
  source: 'project' | 'repair';
  agent_id?: string | null;
  output: string;
  error: string;
}

export interface RepositoryBranches {
  repo_path: string;
  current_branch: string | null;
  branches: string[];
}

export const projectService = {
  async list(): Promise<Project[]> {
    return (await api.get('/api/projects')).data;
  },
  async branches(repoPath: string, signal?: AbortSignal): Promise<RepositoryBranches> {
    return (await api.get('/api/projects/branches', { params: { repo_path: repoPath }, signal })).data;
  },
  async save(id: string, config: ProjectConfig) {
    return (await api.put(`/api/projects/${encodeURIComponent(id)}`, config)).data;
  },
  async unbind(id: string) {
    return (await api.delete(`/api/projects/${encodeURIComponent(id)}`)).data;
  },
  async development(id: string): Promise<DevelopmentStatus> {
    return (await api.get(`/api/projects/${encodeURIComponent(id)}/development`)).data;
  },
  async startDevelopment(id: string): Promise<DevelopmentStatus> {
    return (await api.post(`/api/projects/${encodeURIComponent(id)}/development`)).data;
  },
  async stopDevelopment(id: string): Promise<DevelopmentStatus> {
    return (await api.delete(`/api/projects/${encodeURIComponent(id)}/development`)).data;
  },
};
