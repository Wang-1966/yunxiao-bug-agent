import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Image, Input, Space } from "antd";
import { RotateCw } from "lucide-react";
import BugDetail, { BugDetailSkeleton } from "../components/Bugs/BugDetail";
import type { Bug, RichInputNode } from "../types";

export type BugRow = {
  id: string;
  title: string;
  status: string;
  priority: string;
  assignee: string;
  sessionId: string | null;
  projectId: string;
  webStatus?: Bug["status"] | null;
  sourceUrl?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  resolvedAt?: string | null;
  localRepair?: number | null;
  assigned?: number | null;
};

export type BugDetails = BugRow & {
  description: string;
  note: string | null;
  mediaUrls?: Record<string, string>;
  files: { id: string; name: string; url?: string; suffix?: string }[];
  warning: string;
  supplement?: {
    document: RichInputNode | null;
    revision: number;
    updatedAt: string | null;
    images: { name: string; mime: string; dataUrl: string }[];
  } | null;
};

export type BugBridge = {
  saveAttachment(p: { id: string; fileId: string; name: string }): Promise<void>;
  bugDetail(p: { id: string }): Promise<BugDetails>;
  openBugSource(p: { id: string; projectId: string }): Promise<void>;
  saveNote(p: { id: string; note: string }): Promise<void>;
};

type Props = {
  bug: Bug;
  embedded?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  api: BugBridge;
  start: (id: string) => Promise<void>;
};

export function DesktopBugDetail({ bug, api, start, embedded, onDirtyChange }: Props) {
  const [detail, setDetail] = useState<BugDetails>();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const id = bug.bug_id;
  useEffect(() => {
    let live = true;
    setError("");
    api.bugDetail({ id }).then(result => {
      if (live) {
        setDetail(result);
        setNote(result.note || "");
      }
    }).catch(reason => { if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [api, id, reload]);

  const retryLoad = useCallback(() => {
    setDetail(undefined);
    setError("");
    setReload(v => v + 1);
  }, []);

  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  const dirty = !!detail && note !== (detail.note || "");

  if (!detail) {
    return error ? (
      <div className={embedded ? "bug-drawer-content" : undefined}>
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button icon={<RotateCw size={14} />} onClick={retryLoad}>重试</Button>}
        />
      </div>
    ) : (
      <BugDetailSkeleton embedded={embedded} />
    );
  }
  const projectId = detail.projectId || bug.source_project_id;
  const images = detail.supplement?.images ?? [];
  async function save() {
    if (dirty) {
      await api.saveNote({ id, note });
      setDetail(current => current && { ...current, note });
      onDirtyChange?.(false);
    }
    setSaved(true);
  }
  return <>
    {error && <Alert type="error" message={error} />}
    <BugDetail bugId={id} embedded={embedded} local={{
      refresh: () => action(async () => {
        const fresh = await api.bugDetail({ id });
        setDetail(current => current && { ...current, files: fresh.files, description: fresh.description,
          mediaUrls: fresh.mediaUrls, warning: fresh.warning });
      }),
      bug: {
        ...bug, description: detail.description, media_warning: detail.warning,
        media_urls: detail.mediaUrls,
        attachments: detail.files.map(file => ({ id: file.id, fileName: file.name, url: file.url, suffix: file.suffix })),
      },
      openSource: projectId ? () => void action(() => api.openBugSource({ id, projectId })) : undefined,
      download: (fileId, name) => void action(() => api.saveAttachment({ id, fileId, name })),
      supplement: <section className="bug-section-card bug-supplement-card">
        <div className="bug-section-card-head" style={{ marginBottom: 0 }}>
          <h2>补充说明</h2>
          {!bug.assigned_agent_id && (
            <span className="bug-section-card-sub">补充复现路径、页面地址或期望结果，发起修复时一并发送给本地 Agent</span>
          )}
        </div>
        {bug.assigned_agent_id ? (
          <p className="bug-supplement-readonly">
            {note || "该缺陷已创建修复会话，后续补充反馈请直接在原对话中发送。"}
          </p>
        ) : (
          <Input.TextArea
            aria-label="补充说明"
            placeholder="例如：复现路径 / 页面路由 / 测试账号 / 实际表现与期望表现…"
            value={note}
            maxLength={50000}
            disabled={busy}
            autoSize={{ minRows: 3, maxRows: 14 }}
            onChange={event => {
              setNote(event.target.value);
              onDirtyChange?.(event.target.value !== (detail.note || ""));
              setSaved(false);
            }}
          />
        )}
        {images.length > 0 && <Image.PreviewGroup>
          <Space wrap role="group" aria-label="补充截图">
            {images.map(({ name, dataUrl }, index) => <Image key={name} src={dataUrl}
              alt={`补充截图 ${index + 1}`} width={144} height={96} style={{ objectFit: "contain", borderRadius: 6 }} />)}
          </Space>
        </Image.PreviewGroup>}
        <div className="bug-supplement-actions">
          {!bug.assigned_agent_id && <Button disabled={busy || !dirty} onClick={() => action(save)}>
            {saved ? "已保存" : "保存说明"}
          </Button>}
          <Button type="primary" loading={busy} onClick={() => action(async () => {
            if (!bug.assigned_agent_id && dirty) await save();
            await start(id);
          })}>{bug.assigned_agent_id ? "打开原对话" : "开始修复"}</Button>
        </div>
      </section>,
    }} />
  </>;
}
