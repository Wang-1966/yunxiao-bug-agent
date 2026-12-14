import { useId } from "react";
import { Select } from "antd";
import type { RepairRepository } from "../services/projectService";
import "./repair-repository-picker.css";

type Props = {
  repositories: RepairRepository[];
  value?: string;
  onChange: (path: string) => void;
  disabled?: boolean;
};

function folderName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).pop() || path;
}

export function RepairRepositoryPicker({ repositories, value, onChange, disabled }: Props) {
  const id = useId();
  const options = repositories.map(({ name, repo_path }) => {
    const folder = folderName(repo_path);
    const directory = repositories.some(other => other.repo_path !== repo_path && folderName(other.repo_path) === folder)
      ? repo_path : folder;
    const label = repositories.some(other => other.repo_path !== repo_path && other.name === name)
      ? `${name}（${directory}）` : name;
    return { value: repo_path, label, name, directory };
  });
  return <div className="repair-repository-field">
    <label htmlFor={id}>修复仓库</label>
    <Select id={id} aria-label="修复仓库" value={value || undefined} disabled={disabled}
      placeholder="选择修复仓库" onChange={onChange} options={options} virtual={false}
      optionRender={({ data }) => <div className="repair-repository-option">
        <strong>{data.name}</strong>
        <small title={data.value}>{data.directory}</small>
      </div>}
    />
  </div>;
}
