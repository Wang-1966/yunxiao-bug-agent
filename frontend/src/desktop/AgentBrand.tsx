import './AgentBrand.css';
import type { Agent } from './stationSession';

export const AGENT_NAMES: Record<Agent, string> = {
  codex: 'Codex',
  antigravity: 'Antigravity',
  pi: 'Pi',
};

export function agentDisplayName(agent: Agent): string {
  return AGENT_NAMES[agent] || agent;
}

export function AgentBrand({ agent }: { agent: Agent }) {
  return (
    <span className="agent-brand">
      <span aria-hidden="true" className={`agent-brand-icon agent-brand-icon--${agent}`} />
      <span className="agent-brand-name">{agentDisplayName(agent)}</span>
    </span>
  );
}
