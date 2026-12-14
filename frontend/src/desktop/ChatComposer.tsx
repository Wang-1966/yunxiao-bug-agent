import { useEffect, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import { Button, Dropdown, Image } from "antd";
import { ArrowUp, ChevronDown, Paperclip, Brain, ShieldCheck, Square, X } from "lucide-react";
import { AgentBrand, agentDisplayName } from "./AgentBrand";
import { permissionOptions } from "./permissions";
import { effortNames, modelLabel } from "./modelPreferences";
import type { Agent } from "./stationSession";
import "./chat-composer.css";

export type ComposerImage = { mime: string; data: string; name: string };

type Props = {
  context?: ReactNode;
  agent: Agent;
  model: string;
  effort: string;
  permission: string;
  catalog: { models: { id: string; name: string }[]; levels: string[] };
  text: string;
  image: ComposerImage | null;
  busy: boolean;
  running: boolean;
  closed: boolean;
  lockedAgent: boolean;
  sendDisabled?: boolean;
  focusSignal?: number;
  onAgent: (agent: Agent) => void;
  onModel: (model: string) => void;
  onEffort: (effort: string) => void;
  onPermission: (permission: string) => void;
  onText: (text: string) => void;
  onImage: (image: ComposerImage | null) => void;
  onError: (error: string) => void;
  onSend: () => void;
  onStop: () => void;
};

const agents: Agent[] = ["codex", "antigravity", "pi"];
const imageTypes = ["image/png", "image/jpeg", "image/webp"];

export function ChatComposer({
  context, agent, model, effort, permission, catalog, text, image, busy, running, closed, lockedAgent,
  sendDisabled, focusSignal, onAgent, onModel, onEffort, onPermission, onText, onImage, onError, onSend, onStop,
}: Props) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const reader = useRef<FileReader | null>(null);
  const [readingImage, setReadingImage] = useState(false);
  const disabled = busy || closed;
  const canSend = !disabled && !readingImage && !sendDisabled && Boolean(text.trim() || image);
  const models = catalog.models.map(item => ({ value: item.id, label: modelLabel(item.id, item.name) }));
  const levels = catalog.levels.map(value => ({ value, label: effortNames[value] || value }));
  if (agent === "pi") {
    models.unshift({ value: "", label: "默认模型" });
    levels.unshift({ value: "", label: "默认思考" });
  } else if (agent === "antigravity") {
    models.unshift({ value: "", label: "默认模型" });
    if (model && !models.some(item => item.value === model)) models.splice(1, 0, { value: model, label: modelLabel(model) });
    levels.unshift({ value: "", label: "默认思考" });
    if (effort && !levels.some(item => item.value === effort)) levels.splice(1, 0, { value: effort, label: effortNames[effort] || effort });
  } else {
    if (model && !models.some(item => item.value === model)) models.unshift({ value: model, label: modelLabel(model) });
    if (effort && !levels.some(item => item.value === effort)) levels.unshift({ value: effort, label: effortNames[effort] || effort });
  }
  useEffect(() => () => {
    const pending = reader.current;
    reader.current = null;
    pending?.abort();
  }, []);
  useEffect(() => {
    if (!focusSignal) return;
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, [focusSignal]);

  function attachImage(file: File) {
    if (disabled) return;
    if (!imageTypes.includes(file.type)) return onError("请选择 PNG、JPEG 或 WebP 图片");
    if (file.size > 8 * 1024 * 1024) return onError("图片超出 8 MB");
    if (image || readingImage) return onError("每条消息支持一张图片，请先移除已有图片");
    const next = new FileReader();
    reader.current = next;
    setReadingImage(true);
    next.onload = () => {
      if (reader.current !== next) return;
      onImage({ mime: file.type, name: file.name, data: String(next.result).split(",")[1] });
      setReadingImage(false);
      onError("");
    };
    next.onerror = () => {
      if (reader.current !== next) return;
      setReadingImage(false);
      onError("图片读取失败，请重新选择");
    };
    next.readAsDataURL(file);
  }

  function pasteImage(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.items)
      .filter(item => item.kind === "file" && item.type.startsWith("image/"))
      .map(item => item.getAsFile()).filter((file): file is File => !!file);
    if (!files.length) return;
    // Keep the browser's caret/selection-aware paste when text accompanies an image.
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    if (files.length > 1) return onError("每条消息支持一张图片，请一次粘贴一张");
    attachImage(files[0]);
  }

  return <div className="chat-composer">
    {context && <div className="chat-composer-context">{context}</div>}
    <textarea ref={inputRef} className="chat-composer-input" aria-label="消息"
      placeholder={lockedAgent ? "补充要求，或继续提问…" : "描述要解决的问题，或告诉智能体想改哪段代码…"}
      value={text} disabled={disabled} onChange={event => onText(event.target.value)}
      onPaste={pasteImage}
      onKeyDown={event => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (canSend) onSend();
        }
      }} />
    {image && <div className="chat-composer-image">
      <Image width={56} height={56} style={{ objectFit: "cover", borderRadius: 6 }}
        src={`data:${image.mime};base64,${image.data}`} alt={image.name} />
      <span title={image.name}>{image.name}</span>
      <Button type="text" size="small" aria-label="移除图片" disabled={disabled}
        icon={<X size={14} />} onClick={() => onImage(null)} />
    </div>}
    <div className="chat-composer-toolbar">
      <div className="chat-composer-tools">
        {lockedAgent ? <span className="chat-composer-agent"><AgentBrand agent={agent} /></span> :
          <Dropdown trigger={["click"]} disabled={disabled} autoFocus menu={{
            selectable: true, selectedKeys: [agent],
            items: agents.map(item => ({ key: item, label: <AgentBrand agent={item} />,
              onClick: () => { if (item !== agent) onAgent(item); } })),
          }}>
            <Button type="text" className="chat-composer-agent" disabled={disabled}
              aria-label={`选择智能体，当前 ${agentDisplayName(agent)}`} aria-haspopup="menu">
              <AgentBrand agent={agent} /><ChevronDown size={13} aria-hidden="true" />
            </Button>
          </Dropdown>}
        {[
          { name: "模型", value: model, onChange: onModel, icon: null,
            options: models },
          { name: "思考程度", value: effort, onChange: onEffort, icon: <Brain size={14} />,
            options: levels },
          { name: "权限", value: permission, onChange: onPermission, icon: <ShieldCheck size={14} />,
            options: permissionOptions(agent, permission) },
        ].map(setting => {
          const label = setting.options.find(option => option.value === setting.value)?.label || setting.value || "正在读取…";
          return <Dropdown key={setting.name} trigger={["click"]} placement="topLeft" disabled={disabled}
            autoFocus menu={{ selectable: true, selectedKeys: [setting.value],
              items: setting.options.map(option => ({ key: option.value, label: option.label })),
              onClick: ({ key }) => setting.onChange(key),
            }}>
            <Button type="text" className="chat-composer-option" disabled={disabled}
              aria-label={`${setting.name}：${label}`} aria-haspopup="menu" title={`${setting.name}：${label}`}>
              {setting.icon}<span className="chat-composer-option-label">{label}</span><ChevronDown size={12} />
            </Button>
          </Dropdown>;
        })}
      </div>
      <div className="chat-composer-actions">
        <input type="file" ref={picker} hidden accept={imageTypes.join(",")} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) attachImage(file);
        }} />
        <Button type="text" aria-label="添加图片" title="添加图片" className="chat-composer-attach"
          disabled={disabled || readingImage} icon={<Paperclip size={16} />} onClick={() => picker.current?.click()} />
        {running && <Button type="text" className="chat-composer-stop" disabled={busy} onClick={onStop} icon={<Square size={12} />}>停止</Button>}
        <Button type="primary" className="chat-composer-send" disabled={!canSend} onClick={onSend}
          title="发送（⌘ + Enter 或 Ctrl + Enter）" icon={<ArrowUp size={15} strokeWidth={2.3} />}>
          {running ? "追加到下一轮" : "发送"}
        </Button>
      </div>
    </div>
  </div>;
}
