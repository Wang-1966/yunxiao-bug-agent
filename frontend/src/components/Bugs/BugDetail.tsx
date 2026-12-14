import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Alert, Button, Image } from 'antd';
import { ArrowLeft, Download, ExternalLink, Flame, FolderGit2, GitBranch, Minus, Paperclip, RotateCw, Zap } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import axios from 'axios';
import { prepareDescription } from './prepareDescription';
import { bugService } from '../../services/bugService';
import type { Bug } from '../../types';
import { sourceStatusClass } from '../../utils/statusLabels';
import BugSupplementEditor from './BugSupplementEditor';
import './bug-detail.css';

export function BugDetailSkeleton({ embedded = false }: { embedded?: boolean }) {
  const skeleton = (
    <div className="bug-detail-skeleton" role="status" aria-live="polite" aria-busy="true" aria-label="正在加载 Bug 详情">
      {!embedded && (
        <div className="page-actions">
          <Link to="/bugs">
            <Button icon={<ArrowLeft />}>返回 Bug 列表</Button>
          </Link>
        </div>
      )}
      <section className="bug-summary bug-skeleton-summary" aria-hidden="true">
        <div className="bug-summary-heading">
          <div className="bug-skeleton-title-group">
            <span className="bug-skeleton-bone bug-skeleton-title-main" />
            <span className="bug-skeleton-bone bug-skeleton-title-sub" />
          </div>
          <span className="bug-skeleton-bone bug-skeleton-source-btn" />
        </div>
        <div className="bug-skeleton-meta-grid">
          <div className="bug-skeleton-meta-item">
            <span className="bug-skeleton-bone bug-skeleton-meta-label" />
            <span className="bug-skeleton-bone bug-skeleton-meta-value is-id" />
          </div>
          <div className="bug-skeleton-meta-item">
            <span className="bug-skeleton-bone bug-skeleton-meta-label" />
            <span className="bug-skeleton-bone bug-skeleton-meta-value is-project" />
          </div>
          <div className="bug-skeleton-meta-item">
            <span className="bug-skeleton-bone bug-skeleton-meta-label" />
            <span className="bug-skeleton-bone bug-skeleton-meta-value is-status" />
          </div>
          <div className="bug-skeleton-meta-item">
            <span className="bug-skeleton-bone bug-skeleton-meta-label" />
            <span className="bug-skeleton-bone bug-skeleton-meta-value is-priority" />
          </div>
        </div>
      </section>
      <section className="bug-description" aria-hidden="true">
        <span className="bug-skeleton-bone bug-skeleton-section-heading" />
        <div className="rich-description bug-skeleton-description">
          <span className="bug-skeleton-bone bug-skeleton-line w-94" />
          <span className="bug-skeleton-bone bug-skeleton-line w-88" />
          <span className="bug-skeleton-bone bug-skeleton-line w-64" />
          <span className="bug-skeleton-bone bug-skeleton-media-box" />
          <span className="bug-skeleton-bone bug-skeleton-line w-78" />
          <span className="bug-skeleton-bone bug-skeleton-line w-48" />
        </div>
      </section>
      <section className="bug-supplement" aria-hidden="true">
        <span className="bug-skeleton-bone bug-skeleton-section-heading" />
        <span className="bug-skeleton-bone bug-skeleton-input-box" />
        <div className="bug-skeleton-actions">
          <span className="bug-skeleton-bone bug-skeleton-btn" />
          <span className="bug-skeleton-bone bug-skeleton-btn is-primary" />
        </div>
      </section>
    </div>
  );
  return embedded ? <div className="bug-drawer-content">{skeleton}</div> : <div>{skeleton}</div>;
}

export default function BugDetail({
  bugId: embeddedBugId,
  embedded = false,
  onStarted,
  onDirtyChange,
  local,
}: {
  local?: {refresh: () => Promise<void>; bug: Bug; supplement:ReactNode; download:(id:string,name:string)=>void; openSource?: () => void};
  bugId?: string;
  embedded?: boolean;
  onStarted?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const { bugId: routeBugId } = useParams();
  const bugId = embeddedBugId || routeBugId;
  const [loadedBug, setBug] = useState<Bug | null>(null);
  const bug=local?.bug ?? loadedBug;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [imageError, setImageError] = useState(false);
  const previewTriggers = useRef<HTMLDivElement>(null);
  const prepared = useMemo(
    () => (bug && bug.description_format !== 'MARKDOWN' && bug.source === 'yunxiao' ? prepareDescription(bug) : null),
    [bug],
  );
  const attachments = prepared ? prepared.attachments : bug?.attachments;

  const openDescriptionImage = (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    const index = Number(target.getAttribute('data-preview-index'));
    if (!Number.isInteger(index) || index < 0) return;
    const trigger = previewTriggers.current?.querySelectorAll<HTMLElement>('.ant-image')[index];
    if (!trigger) return;
    event.preventDefault();
    trigger.click();
  };

  useEffect(() => {
    if(local)return;
    let active = true;
    setLoading(true);
    setBug(null);
    setError('');
    setImageError(false);
    if (!bugId) return;
    bugService
      .get(bugId)
      .then((data: Bug) => {
        if (active) setBug(data);
      })
      .catch((err: unknown) => {
        if (active)
          setError(
            axios.isAxiosError(err) && err.response?.status === 404
              ? '该 Bug 不存在或已移除'
              : '加载详情失败，请稍后重试',
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [bugId, reload]);

  if (loading && !local) {
    return <BugDetailSkeleton embedded={embedded} />;
  }

  const content: ReactNode = (
    <>
      {!embedded && (
        <div className="page-actions">
          <Link to="/bugs">
            <Button icon={<ArrowLeft />}>返回 Bug 列表</Button>
          </Link>
        </div>
      )}
      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button icon={<RotateCw />} onClick={() => {
                        setImageError(false);
                        if (local) void local.refresh().then(() => setReload(value => value + 1));
                        else setReload(value => value + 1);
                      }}>
              重试
            </Button>
          }
        />
      ) : (
        bug && (
          <div className="bug-detail-stack">
            <section className="bug-summary">
              <div className="bug-summary-heading">
                <h2>{bug.title}</h2>
                {bug.source === 'yunxiao' &&
                  (local ? local.openSource : bug.source_url?.startsWith('https://devops.aliyun.com/')) && (
                    <Button
                      size="small"
                      icon={<ExternalLink size={13.5} />}
                      {...(local ? { onClick: local.openSource } : {
                        href: bug.source_url, target: '_blank', rel: 'noopener noreferrer',
                      })}
                      aria-label={`${local ? '在浏览器' : '在新标签页'}查看云效原单：${bug.title}`}
                    >
                      云效原单
                    </Button>
                  )}
              </div>
              <div className="bug-meta-strip">
                <span className="bug-meta-field">
                  <span className="bug-meta-label">Bug ID</span>
                  <code className="bug-meta-id">{bug.bug_id}</code>
                </span>
                <span className="bug-meta-field">
                  <span className="bug-meta-label">云效项目</span>
                  <span className="bug-meta-project">
                    <FolderGit2 aria-hidden="true" />
                    <span>{bug.source_project || '—'}</span>
                  </span>
                </span>
                <span className="bug-meta-field">
                  <span className="bug-meta-label">云效状态</span>
                  {bug.source_status ? (
                    <span className={sourceStatusClass(bug.source_status)}>{bug.source_status}</span>
                  ) : (
                    <span>—</span>
                  )}
                </span>
                <span className="bug-meta-field">
                  <span className="bug-meta-label">优先级</span>
                  {bug.priority === 'critical' ? (
                    <span className="bug-detail-priority is-critical"><Flame aria-hidden="true" /><span>S级 · 关键</span></span>
                  ) : bug.priority === 'important' ? (
                    <span className="bug-detail-priority is-important"><Zap aria-hidden="true" /><span>A级 · 重要</span></span>
                  ) : (
                    <span className="bug-detail-priority is-normal"><Minus aria-hidden="true" /><span>B级 · 普通</span></span>
                  )}
                </span>
                {bug.branch && (
                  <span className="bug-meta-field">
                    <GitBranch size={13} aria-hidden="true" />
                    <code className="bug-meta-id">{bug.branch}</code>
                  </span>
                )}
              </div>
            </section>
            <section className="bug-description bug-section-card">
              <div className="bug-section-card-head">
                <h2>Bug 描述</h2>
              </div>
              {(imageError || (local && bug.media_warning)) && (
                <Alert
                  type="warning"
                  showIcon
                  message={bug.media_warning || "部分图片或视频加载失败，请刷新详情以重新获取文件地址。"}
                  action={
                    <Button
                      size="small"
                      icon={<RotateCw size={13} />}
                      onClick={() => {
                        setImageError(false);
                        if (local) void local.refresh().then(() => setReload(value => value + 1));
                        else setReload(value => value + 1);
                      }}
                    >
                      刷新
                    </Button>
                  }
                />
              )}
              {!local && bug.media_warning && !imageError && <Alert type="warning" showIcon message={bug.media_warning} />}
              {bug.detail_warning && <Alert type="warning" showIcon message={bug.detail_warning} />}
              {bug.description ? (
                prepared ? (
                  <>
                    <div
                      key={reload}
                      className="rich-description"
                      onClick={openDescriptionImage}
                      onKeyDown={openDescriptionImage}
                      onErrorCapture={(event) => {
                        if (
                          event.target instanceof HTMLImageElement ||
                          event.target instanceof HTMLSourceElement || event.target instanceof HTMLMediaElement
                        )
                          setImageError(true);
                      }}
                      dangerouslySetInnerHTML={{ __html: prepared.html }}
                    />
                    {prepared.images.length > 0 && (
                      <div ref={previewTriggers} hidden>
                        {/* 正文里的 img 点这里，交给 Ant Design 打开预览。 */}
                        <Image.PreviewGroup>
                          {prepared.images.map((src, index) => (
                            <Image key={index} src={src} alt={`描述图片 ${index + 1}`} />
                          ))}
                        </Image.PreviewGroup>
                      </div>
                    )}
                  </>
                ) : (
                  <div key={reload} className="rich-description">{bug.description}</div>
                )
              ) : (
                !bug.detail_warning && <div className="bug-empty-description">云效原单暂无正文描述，可在下方补充复现信息后发起修复。</div>
              )}
            </section>
            {local ? local.supplement : <BugSupplementEditor
              key={bug.bug_id}
              bug={bug}
              onDirtyChange={onDirtyChange}
              onStarted={() => {
                setBug({ ...bug, status: 'analyzing' });
                onStarted?.();
              }}
            />}
            {!!attachments?.length && (
              <section className="bug-attachments bug-section-card" style={{ marginTop: 0 }}>
                <div className="bug-section-card-head">
                  <h2>附件 ({attachments.length})</h2>
                </div>
                <div className="bug-attachment-list">
                  {attachments.map((attachment) => {
                    const suffix = (
                      attachment.suffix ||
                      attachment.fileName.split('.').pop() ||
                      ''
                    ).toLowerCase();
                    const url = attachment.url?.startsWith('https://') ? attachment.url : undefined;
                    return (
                      <div className="bug-attachment-card bug-attachment" style={{ border: undefined, padding: undefined }} key={`${attachment.fileId || attachment.id}:${reload}`}>
                        <div className="section-heading">
                          <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: 0, fontSize: 13.5 }}>
                            <Paperclip size={13.5} aria-hidden="true" />
                            <span>{attachment.fileName}</span>
                          </h3>
                          {local && <Button size="small" icon={<Download size={13} />} onClick={()=>local.download(attachment.fileId || attachment.id,attachment.fileName)}>保存</Button>}
                          {url && !local && (
                            <Button
                              size="small"
                              icon={<Download size={13} />}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              下载
                            </Button>
                          )}
                        </div>
                        {url ? (
                          ['mp4', 'webm', 'ogg', 'mov'].includes(suffix) ? (
                            <video
                              controls
                              preload="metadata"
                              src={url}
                              onError={() => setImageError(true)}
                              aria-label={attachment.fileName}
                            />
                          ) : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(suffix) ? (
                            <Image
                              src={url}
                              alt={attachment.fileName}
                              onError={() => setImageError(true)}
                            />
                          ) : null
                        ) : !local && (
                          <p className="description-empty">附件地址暂不可用，请刷新详情。</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )
      )}
    </>
  );
  return embedded ? <div className="bug-drawer-content">{content}</div> : <div>{content}</div>;
}
