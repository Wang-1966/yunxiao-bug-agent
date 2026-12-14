import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AlertTriangle, ArrowLeft, Bot, Check, Cloud, CloudUpload, FileDiff, FolderOpen, GitCommitHorizontal, History, X } from "lucide-react";
import { GitIcon } from "../components/Shared/GitIcon";
import { CurrentBranchInfo, type CurrentBranch } from "./CurrentBranchInfo";
import { AgentPreferences } from "./AgentPreferences";
import type { AgentDefaults, CodexDefaults, ModelCatalog } from "./modelPreferences";
import { ChatComposer, type ComposerImage } from "./ChatComposer";
import { defaultPermission } from "./permissions";
import { SessionChat, type ChatEntry, type ChatRequest } from "./SessionChat";
import { DeliveryModal, type BugWorkflowStatuses, type CommitDeliveryResult, type DeliveryPreview, type PostDeliveryOutcome, type PushDeliveryResult } from "./DeliveryModal";
import { ConversationProject, type ConversationTarget } from "./ConversationProject";
import { RepairRepositoryPicker } from "./RepairRepositoryPicker";
import { AgentMascot } from "../components/Shared/AgentMascot";
import { resolveAgentLook } from "../utils/agentLooks";
import { getSourcePriority, isTerminalSourceStatus } from "../utils/statusLabels";
import { StationBoard, type StationSession } from "./StationBoard";
import { sessionBugStatus, stationStatus, type Agent } from "./stationSession";
import { DesktopBugDetail, type BugRow, type BugBridge } from "./BugWorkspace";
import {MemoryRouter,useLocation,useNavigate} from "react-router-dom";
import {Button, Form, Input, Modal, Select, Spin, Switch, message} from "antd";
import {StyleProvider} from "@ant-design/cssinjs";
import {AppTheme} from "../styles/AppTheme";
import AppLayout from "../components/Layout/AppLayout";
import ProjectList from "../components/Projects/ProjectList";
import { getRepairRepositories, type Project, type ProjectConfig, type RepairRepository, type RepositoryBranches } from "../services/projectService";
import { SettingsTabs } from "../components/Settings/SettingsTabs";
import Dashboard from "../components/Dashboard/Dashboard";
import BugList from "../components/Bugs/BugList";
import { BugDetailSkeleton } from "../components/Bugs/BugDetail";
import type {Bug,AgentStatus} from "../types";
import "../styles/tokens.css";
import "../styles/base.css";
import "../index.css";
import "./workbench.css";

type Config = {
  repo: string;
  agent: Agent;
  org: string;
  project: string;
  test: string;
  auto: boolean;
};
type Session = StationSession & {
  model: string;
  effort: string;
  permission: string;
  commit: string | null;

};
type Snapshot = {
  projects: Project[];
  defaultAgent: Agent;
  codexDefaults: CodexDefaults;
  antigravityDefaults?: AgentDefaults;
  sessions: Session[];
  entries: ChatEntry[];
  agents: { agent: Agent; path: string | null }[];
  bugs: BugRow[];
  cloud: Config | null;
  tokenConfigured: boolean;
  syncProgress: string;
  live: string;
  card: ChatRequest | null;
  error: string | null;
};
type Review = { id: string; branch: string; head: string; tree: string; target: string; changed: boolean; diff: string; files: string };
type Params = Record<string, unknown>;
type Desktop = BugBridge & {
  windowTitleBar: boolean;
  projects: () => Promise<Project[]>;
  branches: (p: Params) => Promise<RepositoryBranches>;
  defaultAgent: (p: {agent: Agent}) => Promise<void>;
  saveCodexDefaults: (p: CodexDefaults) => Promise<CodexDefaults>;
  saveAntigravityDefaults: (p: AgentDefaults) => Promise<AgentDefaults>;
  saveProject: (p: {id: string; config: ProjectConfig}) => Promise<void>;
  saveRepairRepos: (p: {id: string; repos: RepairRepository[]}) => Promise<void>;
  unbindProject: (p: {id: string}) => Promise<void>;
  sync: (p: Params) => Promise<{total: number; created: number}>;
  startBug: (p: Params) => Promise<string>;
  snapshot: (p: Params) => Promise<Snapshot>;
  catalog: (
    p: Params,
  ) => Promise<ModelCatalog>;
  repository: () => Promise<string | null>;
  create: (p: Params) => Promise<string>;
  diff: (p: Params) => Promise<string>;
  review: (p: Params) => Promise<Review>;
  deliveryPreview: (p: Params) => Promise<DeliveryPreview>;
  bugStatuses: (p: Params) => Promise<BugWorkflowStatuses>;
  updateBugStatus: (p: { bugId: string; statusId: string; statusName: string }) => Promise<{ source_status: string }>;
  commitDelivery: (p: Params) => Promise<CommitDeliveryResult>;
  pushDelivery: (p: Params) => Promise<PushDeliveryResult>;
  undoDeliveryCommit: (p: Params) => Promise<{ head: string; shortHead: string }>;
  resolvePushWithAgent: (p: Params) => Promise<{ started: boolean }>;
  completeSession: (p: Params) => Promise<{ completed: boolean; yunxiaoUpdated: boolean; yunxiaoStatusName: string; yunxiaoError: string | null }>;
  subscribe: (fn: (event: {syncProgress?: string}) => void) => () => void;
} & Record<
    | "cliPath"
    | "send"
    | "respond"
    | "configure"
    | "openWorktree"
    | "deleteSession"
    | "merge"
    | "stop",
    (p: Params) => Promise<void>
  >;
const api = (window as unknown as { workbench: Desktop }).workbench;

/** 提示推送后附加流程（合并 test / Jenkins）的结果 */
function notifyPostDelivery(outcome: PostDeliveryOutcome | undefined) {
  if (!outcome) return;
  if (outcome.mergeMessage) {
    if (outcome.merge === "failed") message.warning(outcome.mergeMessage, 6);
    else if (outcome.merge === "conflict") message.info(outcome.mergeMessage, 6);
    else message.success(outcome.mergeMessage);
  }
  if (outcome.jenkinsQueued) message.info("已交给 Agent 通过 MCP 触发 Jenkins 构建，结果见会话记录");
}
const localProjects = {
  list: () => api.projects(),
  branches: (repo: string) => api.branches({ repo }),
  save: (id: string, config: ProjectConfig) => api.saveProject({ id, config }),
  unbind: (id: string) => api.unbindProject({ id }),
};
const empty: Config = {
  repo: "",
  agent: "codex",
  org: "",
  project: "",
  test: "",
  auto: false,
};
type Draft = { text: string; image: ComposerImage | null };
const emptyDraft: Draft = { text: "", image: null };

function formatIpcError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/^Error:\s*/, "")
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

function extractComposerImage(userMedia?: ChatEntry["userMedia"]): ComposerImage | null {
  const first = userMedia?.find(item => item.src && item.src.startsWith("data:image/"));
  if (!first?.src) return null;
  const match = first.src.match(/^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/i);
  if (!match) return null;
  return { mime: match[1].toLowerCase(), data: match[2], name: first.name || "image.png" };
}

function Workbench() {
  const [syncProgress, setSyncProgress] = useState("");
  const [snap, setSnap] = useState<Snapshot & { entrySession: string }>(),

    [cfg, setCfg] = useState<Config>(empty);
  const [agent, setAgent] = useState<Agent>("codex"),
    [model, setModel] = useState(""),
    [effort, setEffort] = useState(""),
    [permission, setPermission] = useState<string>(defaultPermission("codex"));
  const [catalog, setCatalog] = useState<ModelCatalog>({ models: [], levels: [] });
  const selectedModel = model || (
    agent === "codex"
      ? snap?.codexDefaults?.model || ""
      : agent === "antigravity"
        ? snap?.antigravityDefaults?.model || ""
        : ""
  );
  const selectedEffort = effort || (
    agent === "codex"
      ? snap?.codexDefaults?.effort || ""
      : agent === "antigravity"
        ? snap?.antigravityDefaults?.effort || ""
        : ""
  );
  const [target, setTarget] = useState<ConversationTarget | null>(null);
  const [chatRepairPath, setChatRepairPath] = useState("");
  const [repairChoice, setRepairChoice] = useState<{bug: string; projectId: string; path: string; error?: string} | null>(null);
  const [chatBranch, setChatBranch] = useState<CurrentBranch | null>(null);
  const [repairBranch, setRepairBranch] = useState<CurrentBranch | null>(null);
  const [deleteChoice, setDeleteChoice] = useState<{id: string; title: string; error?: string} | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),

    [token, setToken] = useState(""),
    [review, setReview] = useState<Review | null>(null),
    [diff, setDiff] = useState<string | null>(null),
    [deliveryOpen, setDeliveryOpen] = useState(false),
    [deliveryLoading, setDeliveryLoading] = useState(false),
    [deliveryPreview, setDeliveryPreview] = useState<DeliveryPreview | null>(null),
    [completeModalOpen, setCompleteModalOpen] = useState(false),
    [completeWorkflow, setCompleteWorkflow] = useState<BugWorkflowStatuses | null>(null),
    [completeStatusId, setCompleteStatusId] = useState(""),
    [dismissedBanner, setDismissedBanner] = useState<Record<string, number>>({}),
    [composerFocus, setComposerFocus] = useState(0),
    [bug, setBug] = useState("");
  const navigate=useNavigate(),{pathname,state}=useLocation();
  const chatKey=pathname.startsWith("/agents/")?decodeURIComponent(pathname.slice(8)):"";
  const id=chatKey==="new"?"":chatKey;
  const detailId=pathname.startsWith("/bugs/")?decodeURIComponent(pathname.slice(6)):"";
  const view=pathname==="/"?"dashboard":pathname==="/agents"?"sessions":pathname.startsWith("/bugs")?"bugs":pathname.startsWith("/agents/")?"chat":pathname==="/projects"?"projects":pathname==="/llm-config"?"settings":"unknown";
  const draftKey = id || "new";
  const { text, image } = drafts[draftKey] ?? emptyDraft;
  const setText = (text: string) => setDrafts(values => ({
    ...values, [draftKey]: { ...(values[draftKey] ?? emptyDraft), text },
  }));
  const setImage = (image: ComposerImage | null) => setDrafts(values => ({
    ...values, [draftKey]: { ...(values[draftKey] ?? emptyDraft), image },
  }));
  function clearDraft(key: string) {
    setDrafts(values => {
      if (!values[key]) return values;
      const next = { ...values };
      delete next[key];
      return next;
    });
  }
  const initial = useRef(false),
    flight = useRef(false);
  const s = snap?.sessions.find((v) => v.id === id);
  const running = s?.status === "运行中";
  const boundProjects = snap?.projects.filter(row => getRepairRepositories(row).length > 0) ?? [];
  const defaultProject = boundProjects.find(row => row.project_id === snap?.cloud?.project)
    ?? (boundProjects.length === 1 ? boundProjects[0] : undefined);
  const project = !target ? defaultProject : target.kind === "project"
    ? boundProjects.find(row => row.project_id === target.id) : undefined;
  const repository = target?.kind === "repository" ? target.repo : undefined;
  const chatRepos = getRepairRepositories(project);
  const chatRepairRepo = chatRepos.length === 1 ? chatRepos[0] : chatRepos.find(repo => repo.repo_path === chatRepairPath);
  const projectBugs = project ? (snap?.bugs ?? []).filter(row => row.assigned !== 0 && row.projectId === project.project_id) : [];
  const linkedBug = projectBugs.find(row => row.id === bug);
  useEffect(() => {
    let live = true, loading = false, pending = false, progressEvents = 0;
    const refresh = async () => {
      if (loading) { pending = true; return; }
      loading = true;
      do {
        pending = false;
        try {
          const before = progressEvents;
          const v = await api.snapshot({ id });
          if (!live) return;
          if (before === progressEvents) setSyncProgress(v.syncProgress);
          setSnap({ ...v, entrySession: id });
          if (!initial.current) {
            initial.current = true;
            if (v.cloud) setCfg(v.cloud);
            setAgent(v.defaultAgent);
            if (!id) setPermission(defaultPermission(v.defaultAgent));
          }
        } catch (e) {
          if (live) setError(formatIpcError(e));
        }
      } while (live && pending);
      loading = false;
    };
    void refresh();
    const unsub = api.subscribe(event => {
      if (typeof event.syncProgress === "string") {
        progressEvents++;
        setSyncProgress(event.syncProgress);
      } else void refresh();
    });
    return () => {
      live = false;
      unsub();
    };
  }, [id]);
  useEffect(() => {
    if(view!=="chat")return;
    let live = true;
    setCatalog({ models: [], levels: [] });
    api
      .catalog({ agent, model: selectedModel })
      .then((c) => {
        if (live) setCatalog(c);
      })
      .catch((e) => {
        if (live) setError(formatIpcError(e));
      });
    return () => {
      live = false;
    };
  }, [agent, selectedModel, view]);
  async function act(fn: () => Promise<void>) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(formatIpcError(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  function select(v?: Session) {
    navigate("/agents/"+(v?.id||"new"));
    const nextAgent = v?.agent ?? snap?.defaultAgent ?? cfg.agent;
    setAgent(nextAgent);
    setModel(v?.model ?? "");
    setEffort(v?.effort ?? "");
    setPermission(v ? v.permission ?? "workspace-write" : defaultPermission(nextAgent));
    if (!v) {
      setTarget(null);
      setChatRepairPath("");
      setBug("");
      clearDraft("new");
    }
    setDiff(null);
    setError("");

  }
  async function openSession(sessionId: string) {
    const fresh = await api.snapshot({ id: sessionId });
    const session = fresh.sessions.find((v) => v.id === sessionId);
    if (!session) throw Error("找不到修复对话");
    select(session);
    setSnap({ ...fresh, entrySession: sessionId });
  }
  async function openDeliveryModal(sessionId: string) {
    setDeliveryOpen(true);
    setDeliveryLoading(true);
    setError("");
    try {
      setDeliveryPreview(await api.deliveryPreview({ id: sessionId }));
    } catch (e) {
      setDeliveryOpen(false);
      setError(formatIpcError(e));
    } finally {
      setDeliveryLoading(false);
    }
  }
  const loadDeliveryBugStatuses = useCallback(() => api.bugStatuses({ id }), [id]);
  function openCompleteModal(sessionId: string, canLoadWorkflow: boolean) {
    setCompleteModalOpen(true);
    setCompleteWorkflow(null);
    setCompleteStatusId("");
    if (canLoadWorkflow) {
      api.bugStatuses({ id: sessionId }).then(setCompleteWorkflow).catch(() => {});
    }
  }
  async function confirmDelete() {
    if (!deleteChoice) return;
    const deleted = deleteChoice;
    await act(async () => {
      try {
        await api.deleteSession({ id: deleted.id });
      } catch (error) {
        setDeleteChoice({ ...deleted, error: formatIpcError(error) });
        return;
      }
      clearDraft(deleted.id);
      setDiff(null);
      setDeleteChoice(null);
      navigate("/agents");
      message.success("对话已删除");
      const fresh = await api.snapshot({});
      setSnap({ ...fresh, entrySession: "" });
    });
  }
  function changeTarget(next: ConversationTarget) {
    if (linkedBug && text === "请修复 " + linkedBug.title) setText("");
    setBug("");
    setTarget(next);
    setChatRepairPath("");
  }
  function chooseBug(key: string) {
    const next = projectBugs.find(row => row.id === key);
    if (next?.sessionId) {
      const sessionId = next.sessionId;
      void act(() => openSession(sessionId));
      return;
    }
    if (!text.trim() || (linkedBug && text === "请修复 " + linkedBug.title)) {
      setText(next ? "请修复 " + next.title : "");
    }
    setBug(key);
  }
  async function submit() {
    if ((!text.trim() && !image) || s?.status === "已合并") return;
    await act(async () => {
      let current = id;
      if (!current) {
        if (!project && !repository) throw Error("请先选择项目或本机仓库");
        if (project && !chatRepairRepo) throw Error("请选择本次对话的修复仓库");
        if (!chatBranch || chatBranch.repo !== (chatRepairRepo?.repo_path || repository))
          throw Error("请先读取并确认项目当前分支");
        if (bug) {
          if (!linkedBug || !project) throw Error("原 Bug 已不可用，请解除关联或重新选择 Bug");
          const sessionId = await api.startBug({
            bug,
            projectId: project.project_id,
            repairRepo: chatRepairRepo?.repo_path,
            expectedBranch: chatBranch?.branch,
            agent,
            model: selectedModel,
            effort: selectedEffort,
            permission,
            text,
            image,
          });
          await openSession(sessionId);
          clearDraft("new");
          setBug("");
          setTarget(null);
          return;
        }
        current = await api.create({
          ...(project ? { projectId: project.project_id, repairRepo: chatRepairRepo?.repo_path } : { projectId: null, repo: repository }),
          agent,
          model: selectedModel,
          effort: selectedEffort,
          permission,
          title: text.trim().split("\n")[0] || image?.name || "图片对话",
          expectedBranch: chatBranch?.branch,
        });
        setDrafts(values => {
          const next = { ...values, [current]: { text, image } };
          delete next.new;
          return next;
        });
        navigate("/agents/"+current);
        setBug("");
        setTarget(null);
      }
      await api.send({ id: current, text, model: selectedModel, effort: selectedEffort, permission, image });
      clearDraft(current);
    });
  }
  const sessions=snap?.sessions||[];
  const deleteTarget = sessions.find(session => session.id === deleteChoice?.id);
  const deleteActive = deleteTarget?.status === "运行中";
  const deleteReleasesBug = deleteTarget?.status !== "已合并" && deleteTarget?.status !== "已完成" && snap?.bugs.some(row => row.sessionId === deleteChoice?.id);
  const projectsById = new Map(snap?.projects.map(row => [row.project_id, row]));
  const bugs: Bug[] = (snap?.bugs ?? []).map(row => {
    const session = sessions.find(s => s.id === row.sessionId);
    const project = projectsById.get(row.projectId);
    const repos = getRepairRepositories(project);
    const binding = session ? repos.find(repo => repo.repo_path === session.repo) : repos.length === 1 ? repos[0] : undefined;
    const externallyDeliveredResolved = Boolean(
      session
        && session.status === "回合结束"
        && !session.hasChanges
        && !session.pushFailure
        && !(session.commit && !session.pushed)
        && (row.status === "已修复" || row.status === "已关闭"),
    );
    const status: Bug["status"] = externallyDeliveredResolved
      ? "resolved"
      : (session ? sessionBugStatus(session) : row.webStatus || "pending");
    const workbenchResolved = status === "resolved" && Boolean(
      row.resolvedAt || row.sessionId || row.localRepair || externallyDeliveredResolved,
    );
    return {
      bug_id: row.id, title: row.title,
      priority: getSourcePriority(row.priority),
      source: "yunxiao", source_status: row.status, source_project_id: row.projectId,
      source_project: project?.name || row.projectId, source_url: row.sourceUrl || undefined,
      repo_path: session?.repo ?? binding?.repo_path, branch: session?.branch ?? binding?.branch, test_command: binding?.test_command,
      created_at: row.createdAt || undefined, updated_at: row.updatedAt || undefined,
      resolved_at: row.resolvedAt || session?.completedAt || undefined,
      assigned_agent_id: row.sessionId || undefined,
      assigned: row.assigned !== 0,
      workbench_resolved: workbenchResolved,
      status,
      repair_status_label: externallyDeliveredResolved ? "已完成" : (session ? stationStatus(session).label : undefined),
    };
  });
  const visible = bugs.filter(b => b.assigned !== false && !isTerminalSourceStatus(b.source_status));
  const resolvedRepairs = bugs.filter(b => b.workbench_resolved);
  const agents:AgentStatus[]=sessions.map(s=>({
    agent_id:s.id,name:s.agent,
    status:s.status==="运行中"?"busy":((s.hasChanges && s.deliveryReady !== false) || s.pushFailure) && s.status==="回合结束"?"awaiting_confirmation":
      sessionBugStatus(s)==="failed"?"error":"idle",
    engine:s.agent,worktree_path:s.repo,progress:0,logs:[],current_bug:bugs.find(b=>b.assigned_agent_id===s.id),
  }));
  const openBug=(key:string)=>navigate("/bugs/"+encodeURIComponent(key));
  async function start(key: string) {
    const bug = snap?.bugs.find(row => row.id === key);
    if (!bug) throw Error("Bug 已移出当前同步范围");
    if (bug.sessionId) return openSession(bug.sessionId);
    const candidates = getRepairRepositories(projectsById.get(bug.projectId));
    if (!candidates.length) throw Error("请先在项目与仓库中绑定本机仓库");
    if (candidates.length === 1) {
      await act(async () => {
        const sessionId = await api.startBug({ bug: key, projectId: bug.projectId, repairRepo: candidates[0].repo_path });
        await openSession(sessionId);
      });
      return;
    }
    setRepairBranch(null);
    setRepairChoice({ bug: key, projectId: bug.projectId, path: "" });
  }
  const choiceProject = repairChoice ? projectsById.get(repairChoice.projectId) : undefined;
  const choiceRepos = getRepairRepositories(choiceProject);
  const selectedRepo = choiceRepos.find(repo => repo.repo_path === repairChoice?.path);
  async function confirmRepair() {
    if (!repairChoice || !selectedRepo) return;
    if (repairBranch?.repo !== selectedRepo.repo_path) return;
    await act(async () => {
      try {
        const sessionId = await api.startBug({bug: repairChoice.bug, projectId: repairChoice.projectId, repairRepo: selectedRepo.repo_path,
          expectedBranch: repairBranch?.branch});
        await openSession(sessionId);
        setRepairChoice(null);
      } catch (error) {
        setRepairChoice({ ...repairChoice, error: formatIpcError(error) });
      }
    });
  }
  const localBug=bugs.find(b=>b.bug_id===detailId);
  useEffect(()=>{if(s){setAgent(s.agent);setModel(s.model);setEffort(s.effort);setPermission(s.permission ?? "workspace-write");}},[s?.id]);
  const manageProjects = () => navigate("/projects", { state: { fromNewChat: true } });
  const composer = <ChatComposer key={chatKey}
    agent={agent} model={selectedModel} effort={selectedEffort} permission={permission} catalog={catalog}
    text={text} image={image} busy={busy} running={running} closed={s?.status === "已合并"}
    lockedAgent={!!id} focusSignal={composerFocus}
    sendDisabled={!id && ((!chatRepairRepo && !repository) || (!chatBranch || chatBranch.repo !== (chatRepairRepo?.repo_path || repository)))}
    onAgent={value => {
      setAgent(value);
      setModel("");
      setEffort("");
      setPermission(defaultPermission(value));
    }}
    onModel={value => { setModel(value); setEffort(""); }}
    onEffort={setEffort} onPermission={setPermission} onText={setText}
    onImage={setImage} onError={setError} onSend={submit} onStop={() => act(() => api.stop({ id }))}
    context={!id && <><ConversationProject projects={boundProjects} project={project} repository={repository}
      repairRepo={chatRepairRepo} onRepairRepo={setChatRepairPath}
      bugs={projectBugs} bug={bug} busy={busy || !snap}
      onProject={id => changeTarget({ kind: "project", id })}
      onRepository={() => act(async () => {
        const repo = await api.repository();
        if (repo) changeTarget({ kind: "repository", repo });
      })}
      onManage={manageProjects} onBug={chooseBug}
    /><CurrentBranchInfo repo={chatRepairRepo?.repo_path || repository}
      disabled={busy} onBranch={setChatBranch} branches={localProjects.branches}/></>}
  />;
  const historyButton = <Button type="text" icon={<History size={16} />}
    onClick={() => navigate("/agents")}>全部对话</Button>;
  return (
    <AppLayout showConfirmation={false} windowTitleBar={api.windowTitleBar}>
        {error && (
          <div role="alert" className="alert">
            {error}
            <button onClick={() => setError("")}>关闭</button>
          </div>
        )}
        {view==="dashboard"?<Dashboard local={{bugs:visible,agents,sessions,projects:snap?.projects??[],startBug:start,newSession:()=>select(),stats:{total:visible.length,critical:visible.filter(b=>b.priority==="critical").length,resolved:resolvedRepairs.length}}} openBug={openBug} openSession={openSession}/>:
         view === "sessions" ? (
           <StationBoard
             sessions={sessions}
             agents={snap?.agents ?? []}
             projects={snap?.projects ?? []}
             loading={!snap && !error}
             busy={busy}
             onNewSession={() => select()}
             onOpenSession={sessionId => act(() => openSession(sessionId))}
             onDeleteSession={session => setDeleteChoice({ id: session.id, title: session.title })}
             onOpenBugs={() => navigate("/bugs")}
             onOpenSettings={() => navigate("/llm-config")}
           />
         ) :
         view === "projects" ? <>
           {state?.fromNewChat && <Button className="chat-return" type="text" icon={<ArrowLeft size={16} />}
             onClick={() => navigate(-1)}>返回新建对话</Button>}
           <ProjectList service={localProjects} chooseRepository={api.repository}
             saveRepairRepos={(id, repos) => api.saveRepairRepos({id, repos})}/>
         </> :
         view === "unknown" ? <p>页面不存在</p> :
         view === "settings" ? <SettingsTabs className="desktop-preferences" defaultActiveKey={state?.tab === "cloud" ? "cloud" : "agents"} items={[
           { key: "agents", label: "智能体配置", icon: <Bot size={16} aria-hidden="true" />, children: (
             <AgentPreferences
               agents={snap?.agents}
               selected={snap?.defaultAgent}
               defaults={snap?.codexDefaults}
               antigravityDefaults={snap?.antigravityDefaults}
               loadCatalog={api.catalog}
               onSaveDefaults={values => act(async () => {
                 const defaults = await api.saveCodexDefaults(values);
                 setSnap(previous => previous && ({ ...previous, codexDefaults: defaults }));
                 setModel("");
                 setEffort("");
                 message.success("Codex 默认参数已保存");
               })}
               onSaveAntigravityDefaults={values => act(async () => {
                 const defaults = await api.saveAntigravityDefaults(values);
                 setSnap(previous => previous && ({ ...previous, antigravityDefaults: defaults }));
                 if (agent === "antigravity") {
                   setModel("");
                   setEffort("");
                 }
                 message.success("Antigravity 默认参数已保存");
               })}
               busy={busy}
               onSelect={value => act(async () => {
                 await api.defaultAgent({agent: value});
                 setSnap(previous => previous && ({...previous, defaultAgent: value}));
                 setAgent(value);
                 setModel("");
                 setEffort("");
               })}
               onChooseProgram={agent => act(() => api.cliPath({agent}))}
             />
           ) },
           { key: "cloud", label: "云效配置", icon: <Cloud size={16} aria-hidden="true" />, children: (
             <section className="settings-card cloud-settings-card" aria-labelledby="cloud-settings-title">
               <div className="settings-card-header">
                 <div className="settings-card-title-group">
                   <div className="settings-card-title-row">
                     <span className="settings-card-icon" aria-hidden="true"><Cloud size={16} /></span>
                     <h2 id="cloud-settings-title">云效连接</h2>
                   </div>
                   <p>同步分配给当前账号的云效 Bug；Access Token 通过系统安全凭据库加密存储在本地。</p>
                 </div>
                 <span className="cloud-endpoint-badge">openapi-rdc.aliyuncs.com</span>
               </div>
               <Form layout="vertical" onFinish={() => act(async () => {
                 if (!snap) return;
                 const binding = projectsById.get(cfg.project);
                 await api.configure({...cfg, agent:snap.defaultAgent, repo:binding?.repo_path || "",
                   test:binding?.test_command || "", token});
                 setToken(""); message.success("云效配置已保存");
               })}>
                 <div className="settings-form-grid">
                   <Form.Item label="组织 ID" required>
                     <Input required placeholder="输入云效实际组织 ID" value={cfg.org} onChange={e => setCfg({...cfg,org:e.target.value})}/>
                   </Form.Item>
                   <Form.Item
                     label="云效项目"
                     required
                     extra={<Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => navigate("/projects")}>管理项目与仓库 →</Button>}
                   >
                     <Select
                       aria-label="云效项目"
                       value={cfg.project || undefined}
                       placeholder="选择同步范围"
                       options={[{value:"*",label:"全部项目"}, ...(snap?.projects ?? []).map(row=>({value:row.project_id,label:row.name}))]}
                       onChange={project=>setCfg({...cfg,project})}
                     />
                   </Form.Item>
                 </div>
                 <Form.Item
                   label={
                     <span className="cloud-token-label">
                       <span>Access Token</span>
                       {snap?.tokenConfigured && <span className="cloud-token-pill">已加密保存</span>}
                     </span>
                   }
                 >
                   <Input.Password
                     autoComplete="new-password"
                     value={token}
                     placeholder={snap?.tokenConfigured ? "已配置，留空则保留当前凭据" : "输入云效个人 Access Token"}
                     onChange={e=>setToken(e.target.value)}
                   />
                 </Form.Item>
                 <div className="cloud-auto-box">
                   <div className="cloud-auto-copy">
                     <strong>自动派发首次同步之后新增的 Bug</strong>
                     <span>按 5 分钟间隔核对并将新分配的未关闭 Bug 交给默认本地 Agent 自主处理（仅限绑定唯一仓库的项目）。</span>
                   </div>
                   <Switch
                     aria-label="自动派发首次同步之后新增的 Bug"
                     checked={cfg.auto}
                     onChange={auto=>setCfg({...cfg,auto})}
                   />
                 </div>
                 <div className="settings-card-footer">
                   <Button type="primary" htmlType="submit" disabled={!snap || busy}>保存配置</Button>
                   <Button
                     disabled={!snap?.cloud || busy || cfg.project !== snap.cloud.project || cfg.org !== snap.cloud.org}
                     onClick={()=>act(async()=>{await api.sync({});message.success("同步完成");})}
                   >
                     立即同步
                   </Button>
                 </div>
                 {syncProgress && <div className="cloud-sync-feedback" role="status">{syncProgress}</div>}
                 {snap?.error && !syncProgress && <div className="cloud-sync-feedback is-error" role="alert">{snap.error}</div>}
               </Form>
             </section>
           ) }
         ]}/> : view === "bugs" ? (
          detailId ? (localBug?<DesktopBugDetail key={detailId} bug={localBug} api={api} start={start}/>:<BugDetailSkeleton/>) :
          <BugList local={{bugs,renderDetail:(key,onDirtyChange)=>{
            const row = bugs.find(b => b.bug_id === key);
            return row ? <DesktopBugDetail key={key} bug={row} api={api} start={start} embedded onDirtyChange={onDirtyChange}/>
              : <p>该 Bug 已移除或不在当前项目中</p>;
          },start,sync:()=>api.sync({}),configure:()=>navigate("/llm-config",{state:{tab:"cloud"}}),
          configured:snap && !!snap.cloud,progress:syncProgress,
          loadBugStatuses:(bugId)=>api.bugStatuses({ bugId }),
          updateBugStatus:(bugId,statusId,statusName)=>api.updateBugStatus({ bugId, statusId, statusName })}}/>
        ) : !id ? (
          <section className="chat-launch" aria-labelledby="chat-launch-heading">
            <nav className="chat-launch-nav" aria-label="对话导航">{historyButton}</nav>
            <div className="chat-launch-body">
              <header className="chat-launch-heading">
                <svg aria-hidden="true" className="chat-launch-mascot" viewBox="-35 -67 70 73">
                  <AgentMascot look={resolveAgentLook("修复专员")} arms="up" face="happy" />
                </svg>
                <h1 id="chat-launch-heading">新建对话</h1>
                <p>在项目当前目录与当前分支中处理任务。</p>
              </header>
              {composer}
              {snap && !boundProjects.length && !repository && <p className="chat-launch-note">
                尚未绑定项目仓库
                <Button size="small" type="link" onClick={manageProjects}>前往绑定</Button>
              </p>}
            </div>
          </section>
        ) : (
          s && snap?.entrySession === id ? <div className="session-workspace"><SessionChat key={id}
            session={s} entries={snap.entries} live={snap.live} card={snap.card} busy={busy}
            projectName={s.project ? projectsById.get(s.project)?.name : undefined}
            historyButton={historyButton} composer={composer}
            onDelete={() => setDeleteChoice({ id: s.id, title: s.title })}
            onEditMessage={({ body, userMedia }) => {
              const restoredImage = extractComposerImage(userMedia);
              setDrafts(values => ({
                ...values,
                [draftKey]: { text: body, image: restoredImage },
              }));
              setComposerFocus(n => n + 1);
            }}
            onResendMessage={({ body, userMedia }) => {
              if (!id || s.status === "已合并") return;
              const restoredImage = extractComposerImage(userMedia);
              if (!body.trim() && !restoredImage) return;
              void act(async () => {
                await api.send({ id, text: body, model: selectedModel, effort: selectedEffort, permission, image: restoredImage });
              });
            }}
            respond={choice => act(() => api.respond({ id, request: snap.card!.id, choice }))}
            banner={s.workspaceMode === "direct" && s.attention === "push_failed" ? (
              <div className="session-delivery-banner is-warning" role="region" aria-label="推送中断待处理">
                <div className="session-delivery-banner-info">
                  <span className="session-delivery-banner-icon" aria-hidden="true"><AlertTriangle size={15} /></span>
                  <div className="session-delivery-banner-text">
                    <strong>{s.pushFailure?.summary || "上次拉取或推送未完成，已打断结单流程"}</strong>
                    <span>工作区现场已安全保护。你可以打开弹窗重试，或直接交给当前 Agent 解决冲突并完成推送。</span>
                  </div>
                </div>
                <div className="session-delivery-banner-actions">
                  <Button size="small" disabled={busy} onClick={() => openDeliveryModal(s.id)}>
                    查看详情 / 重试…
                  </Button>
                  <Button type="primary" size="small" icon={<Bot size={14} />} disabled={busy}
                    onClick={() => act(async () => {
                      await api.resolvePushWithAgent({ id: s.id });
                      message.info("已交给 Agent 拉取远端最新代码并解决冲突，完成后将自动推送");
                    })}>
                    交给 Agent 解决并推送
                  </Button>
                </div>
              </div>
            ) : s.workspaceMode === "direct" && s.attention === "review" && s.deliveryReady !== false && dismissedBanner[s.id] !== snap.entries.length ? (
              <div className="session-delivery-banner" role="region" aria-label="交付确认">
                <div className="session-delivery-banner-info">
                  <span className="session-delivery-banner-icon" aria-hidden="true"><GitCommitHorizontal size={15} /></span>
                  <div className="session-delivery-banner-text">
                    <strong>Agent 已完成本轮修改，等待你确认并交付</strong>
                    <span>默认仅预选本会话改动的文件；推送前会自动拉取当前分支最新代码，遇冲突自动打断并可由 Agent 解决</span>
                  </div>
                </div>
                <div className="session-delivery-banner-actions">
                  <Button size="small" disabled={busy} onClick={() => openCompleteModal(s.id, Boolean(s.bugId && snap.tokenConfigured))}>
                    标记已完成
                  </Button>
                  <Button type="primary" size="small" icon={<GitCommitHorizontal size={14} />} disabled={busy}
                    onClick={() => openDeliveryModal(s.id)}>
                    审查并提交…
                  </Button>
                  <Button
                    type="text"
                    size="small"
                    className="session-delivery-banner-dismiss"
                    icon={<X size={14} />}
                    aria-label="本轮暂不交付"
                    title="本轮暂不交付"
                    disabled={busy}
                    onClick={() => setDismissedBanner(prev => ({ ...prev, [s.id]: snap.entries.length }))}
                  />
                </div>
              </div>
            ) : undefined}
            actions={<>
              <Button type="text" size="small" className={s.hasChanges ? "is-highlighted" : undefined} icon={<FileDiff size={14} />} disabled={busy}
                onClick={() => act(async () => setDiff(await api.diff({ id })))}>{s.workspaceMode === 'direct' ? '查看目录改动' : '查看差异'}</Button>
              <Button type="text" size="small" icon={<FolderOpen size={14} />} disabled={busy}
                onClick={() => act(() => api.openWorktree({ id }))}>{s.workspaceMode === 'direct' ? '打开项目目录' : '打开工作树'}</Button>
              {s.workspaceMode === "direct" && s.commit && !s.pushed && !running && (
                <Button type="primary" size="small" icon={<CloudUpload size={14} />} disabled={busy}
                  onClick={() => act(async () => {
                    const pushed = await api.pushDelivery({ id });
                    if (pushed.pushed) {
                      const rebaseHint = pushed.rebasedCount > 0 ? `（已自动拉取合并远端 ${pushed.rebasedCount} 个新提交）` : "";
                      message.success(`已推送到 ${pushed.upstream}${rebaseHint}`);
                      notifyPostDelivery(pushed.postDelivery);
                    } else {
                      message.warning(pushed.failure?.summary || "推送已打断，请选择处理方式");
                      await openDeliveryModal(id);
                    }
                  })}>
                  拉取并推送
                </Button>
              )}
              {s.workspaceMode === "direct" && s.status !== "已完成" && !running
                && s.attention !== "push_failed" && s.attention !== "approval" && s.attention !== "question"
                && !(s.attention === "review" && s.deliveryReady !== false && dismissedBanner[s.id] !== snap.entries.length) && (
                <>
                  <Button type="text" size="small" icon={<GitCommitHorizontal size={14} />} disabled={busy}
                    onClick={() => openDeliveryModal(s.id)}>
                    审查并提交…
                  </Button>
                  <Button type="text" size="small" icon={<Check size={14} />} disabled={busy}
                    onClick={() => openCompleteModal(s.id, Boolean(s.bugId && snap.tokenConfigured))}>
                    标记已完成
                  </Button>
                </>
              )}
              {s.workspaceMode !== 'direct' && s.status !== "已合并" && <Button type="primary" size="small" icon={<GitIcon/>} disabled={busy || running}
                onClick={() => act(async () => setReview(await api.review({ id })))}>审查并合并</Button>}

            </>}
          /></div> : <div className="station-loading" role="status"><Spin size="small"/>正在读取对话…</div>
        )}
        <Modal title="删除对话" open={!!deleteChoice} onCancel={() => { if (!busy) setDeleteChoice(null); }}
          okText="删除对话" cancelText="取消" confirmLoading={busy}
          okButtonProps={{ danger: true, disabled: deleteActive }} cancelButtonProps={{ disabled: busy }}
          closable={!busy} maskClosable={!busy} keyboard={!busy} onOk={confirmDelete}>
          <p>确定删除「{deleteChoice?.title}」？</p>
          <p>删除后该对话将从工作台移除{deleteReleasesBug ? "，关联 Bug 可以重新发起修复" : ""}。{deleteTarget?.workspaceMode === 'direct' ? '项目原目录、依赖和代码改动会全部保留。' : '对应工作树及其中未合并的改动将一并删除，无法恢复。'}</p>
          {deleteActive && <p role="alert">任务正在运行，请先停止任务或等待结束后再删除。</p>}
          {deleteChoice?.error && <p role="alert">{deleteChoice.error}</p>}
        </Modal>
        <Modal title="开始修复" open={!!repairChoice} onCancel={() => { if (!busy) setRepairChoice(null); }}
          okText="开始修复" cancelText="取消" confirmLoading={busy} okButtonProps={{disabled: !selectedRepo || repairBranch?.repo !== selectedRepo.repo_path}}
          cancelButtonProps={{disabled: busy}} onOk={confirmRepair}>
          <p>{choiceProject?.name} · {snap?.bugs.find(row => row.id === repairChoice?.bug)?.title}</p>
          <RepairRepositoryPicker repositories={choiceRepos} value={selectedRepo?.repo_path} disabled={busy}
            onChange={path => setRepairChoice(current => current && ({ ...current, path, error: undefined }))} />
          {repairChoice && <CurrentBranchInfo repo={selectedRepo?.repo_path} disabled={busy}
            onBranch={setRepairBranch} branches={localProjects.branches}/>}
          {repairChoice?.error && <p role="alert">{repairChoice.error}</p>}
        </Modal>
        <Modal title={`确认合并到 ${review?.branch || "修复分支"}`} open={review !== null}
          onCancel={() => { if (!busy) setReview(null); }} confirmLoading={busy}
          okText="确认并合并" cancelText="取消" okButtonProps={{ disabled: !review?.changed }}
          onOk={() => act(async () => { if (review) { await api.merge({ id: review.id, revision: review }); setReview(null); } })}
          width="min(900px, 92vw)">
          <p>请确认以下最新改动。确认后将提交未提交的修改并合并到目标修复分支，不运行验证或推送远端。</p>
          <pre className="session-diff">{review?.files}</pre>
          <pre className="session-diff">{review?.diff || "当前没有待合并改动。"}</pre>
        </Modal>
        <Modal title={s?.workspaceMode === 'direct' ? "项目目录改动（包含已有改动）" : "工作树差异"} open={diff !== null} onCancel={() => setDiff(null)}
          footer={<Button onClick={() => setDiff(null)}>关闭</Button>} width="min(900px, 92vw)">
          {diff?.trim() ? <pre className="session-diff">{diff}</pre> : <p>当前工作树没有差异。</p>}
        </Modal>
        <DeliveryModal
          open={deliveryOpen}
          loading={deliveryLoading}
          preview={deliveryPreview}
          submitting={busy}
          onCancel={() => { setDeliveryOpen(false); setDeliveryPreview(null); }}
          onRefresh={() => { if (id) void openDeliveryModal(id); }}
          loadBugStatuses={loadDeliveryBugStatuses}
          onCommit={async (params) => {
            let result!: CommitDeliveryResult;
            setBusy(true);
            try {
              result = await api.commitDelivery({ id, ...params });
            } finally {
              setBusy(false);
            }
            if (result.interrupted) {
              message.warning(result.failure?.summary || "推送已打断，会话尚未结单");
            } else {
              setDeliveryOpen(false);
              setDeliveryPreview(null);
              const rebaseHint = result.rebasedCount > 0 ? `，已同步远端 ${result.rebasedCount} 个新提交` : "";
              const statusHint = result.yunxiaoUpdated ? `，云效状态已更新为「${result.yunxiaoStatusName}」` : "";
              message.success(result.pushed ? `已提交并推送（${result.shortCommit}${rebaseHint}）${statusHint}` : `已本地提交（${result.shortCommit}）${statusHint}`);
              if (result.yunxiaoError) message.warning(`云效状态更新失败：${result.yunxiaoError}`);
              notifyPostDelivery(result.postDelivery);
            }
            return result;
          }}
          onRetryPush={async (yunxiaoStatus, postDelivery) => {
            let pushed!: PushDeliveryResult;
            setBusy(true);
            try {
              pushed = await api.pushDelivery({ id, yunxiaoStatus, postDelivery });
            } finally {
              setBusy(false);
            }
            if (pushed.pushed) {
              setDeliveryOpen(false);
              setDeliveryPreview(null);
              const rebaseHint = pushed.rebasedCount > 0 ? `（已同步远端 ${pushed.rebasedCount} 个新提交）` : "";
              const statusHint = pushed.yunxiaoUpdated ? `，云效状态已更新为「${pushed.yunxiaoStatusName}」` : "";
              message.success(`已推送到 ${pushed.upstream}${rebaseHint}${statusHint}`);
              if (pushed.yunxiaoError) message.warning(`云效状态更新失败：${pushed.yunxiaoError}`);
              notifyPostDelivery(pushed.postDelivery);
            } else {
              message.warning(pushed.failure?.summary || "推送仍未成功，建议交给 Agent 解决冲突");
            }
            return pushed;
          }}
          onUndoCommit={async () => {
            setBusy(true);
            try {
              await api.undoDeliveryCommit({ id });
              message.success("已撤销本次本地提交，改动已退回未提交状态");
            } finally {
              setBusy(false);
            }
          }}
          onResolveWithAgent={async (yunxiaoStatus, postDelivery) => {
            setBusy(true);
            try {
              await api.resolvePushWithAgent({ id, yunxiaoStatus, postDelivery });
              setDeliveryOpen(false);
              setDeliveryPreview(null);
              message.info("已交给 Agent 拉取远端代码并解决冲突，完成后将自动推送结单");
            } finally {
              setBusy(false);
            }
          }}
          onCompleteOnly={async (yunxiaoStatus) => {
            setBusy(true);
            try {
              const res = await api.completeSession({ id, yunxiaoStatus });
              setDeliveryOpen(false);
              setDeliveryPreview(null);
              const statusHint = res.yunxiaoUpdated ? `，云效状态已更新为「${res.yunxiaoStatusName}」` : "";
              message.success(`已标记为已完成${statusHint}`);
              if (res.yunxiaoError) message.warning(`云效状态更新失败：${res.yunxiaoError}`);
            } finally {
              setBusy(false);
            }
          }}
        />
        <Modal
          title="标记为已完成"
          open={completeModalOpen}
          onCancel={() => { if (!busy) setCompleteModalOpen(false); }}
          okText="确认完成"
          cancelText="取消"
          confirmLoading={busy}
          onOk={() => act(async () => {
            const chosen = completeStatusId && completeWorkflow
              ? completeWorkflow.statuses.find(item => item.id === completeStatusId) || null
              : null;
            const res = await api.completeSession({ id, yunxiaoStatus: chosen });
            setCompleteModalOpen(false);
            const statusHint = res.yunxiaoUpdated ? `，云效状态已更新为「${res.yunxiaoStatusName}」` : "";
            message.success(`已标记为已完成${statusHint}`);
            if (res.yunxiaoError) message.warning(`云效状态更新失败：${res.yunxiaoError}`);
          })}
        >
          <p>确认将当前对话标记为已完成并移出「待我处理」？不会执行 Git 提交或修改工作区文件。</p>
          {s?.bugId && snap?.tokenConfigured && (
            <div className="delivery-field" style={{ marginTop: 12 }}>
              <label className="delivery-field-label">
                <span>同时更新云效 Bug 状态（可选）</span>
                {completeWorkflow?.currentName && <span className="delivery-field-sub">当前：{completeWorkflow.currentName}</span>}
              </label>
              <Select
                aria-label="同时更新云效 Bug 状态"
                value={completeStatusId}
                disabled={busy}
                onChange={setCompleteStatusId}
                options={[
                  { value: "", label: "不修改云效状态" },
                  ...(completeWorkflow?.statuses ?? []).map(item => ({
                    value: item.id,
                    label: item.id === completeWorkflow?.currentId ? `${item.name}（当前）` : item.name,
                  })),
                ]}
              />
            </div>
          )}
        </Modal>
    </AppLayout>
  );
}
createRoot(document.getElementById("root")!).render(<StyleProvider layer><AppTheme><MemoryRouter><Workbench/></MemoryRouter></AppTheme></StyleProvider>);
