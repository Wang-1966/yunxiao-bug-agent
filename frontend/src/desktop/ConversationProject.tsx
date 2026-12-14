import { Select } from "antd";
import { FolderClosed, FolderOpen, Settings2 } from "lucide-react";
import { getRepairRepositories, type Project, type RepairRepository } from "../services/projectService";
import type { BugRow } from "./BugWorkspace";
import { ConversationBugPicker } from "./ConversationBugPicker";
import { RepairRepositoryPicker } from "./RepairRepositoryPicker";

export type ConversationTarget =
  | { kind: "project"; id: string }
  | { kind: "repository"; repo: string };

type Props = {
  projects: Project[];
  project?: Project;
  repository?: string;
  repairRepo?: RepairRepository;
  onRepairRepo: (path: string) => void;
  bugs: BugRow[];
  bug: string;
  busy: boolean;
  onProject: (id: string) => void;
  onRepository: () => void;
  onManage: () => void;
  onBug: (id: string) => void;
};

export function ConversationProject({
  projects, project, repository, repairRepo, onRepairRepo, bugs, bug, busy, onProject, onRepository, onManage, onBug,
}: Props) {
  const candidates = getRepairRepositories(project);
  const folder = repository?.split(/[/\\]/).filter(Boolean).pop() || repository;
  const value = project ? `project:${project.project_id}` : repository ? "local" : undefined;
  const options = [
    ...(projects.length ? [{
      label: "已绑定仓库的项目",
      options: projects.map(row => {
        const repos = getRepairRepositories(row);
        return { value: `project:${row.project_id}`, label: row.name,
          detail: repos.length > 1 ? `${repos.length} 个仓库` : "当前分支" };
      }),
    }] : []),
    ...(folder ? [{ label: "本次使用", options: [{ value: "local", label: folder }] }] : []),
    { label: "其他操作", options: [
      { value: "choose", label: "选择本机仓库" },
      { value: "manage", label: "管理项目" },
    ] },
  ];
  return <div className="conversation-context">
    <div className="conversation-project">
      <span className="conversation-project-icon" aria-hidden="true"><FolderClosed /></span>
      <div className="conversation-project-field">
        <label htmlFor="conversation-project">工作项目</label>
        <Select id="conversation-project" aria-label="选择项目" className="conversation-project-select"
          variant="borderless" showSearch optionFilterProp="label" virtual={false}
          placeholder={projects.length ? "选择已配置的项目" : "选择项目或本机仓库"}
          disabled={busy} value={value} options={options} popupMatchSelectWidth={300}
          optionRender={({ data, label, value }) => <span className="conversation-project-option">
            {value === "choose" && <FolderOpen />}
            {value === "manage" && <Settings2 />}
            <span>{label}</span>
            {"detail" in data && typeof data.detail === "string" && <small>{data.detail}</small>}
          </span>}
          onChange={next => {
            if (next === "choose") onRepository();
            if (next === "manage") onManage();
            if (next.startsWith("project:")) onProject(next.slice(8));
          }}
        />
      </div>
      {candidates.length > 1 && <RepairRepositoryPicker repositories={candidates} value={repairRepo?.repo_path}
        onChange={onRepairRepo} disabled={busy} />}
    </div>
    {(project || bug) && <ConversationBugPicker key={project?.project_id} projectName={project?.name}
      bugs={bugs} value={bug} disabled={busy} onChange={onBug} />}
  </div>;
}
