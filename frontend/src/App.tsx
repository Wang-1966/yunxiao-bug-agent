import React from "react";
import {AppTheme} from "./styles/AppTheme";
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import AppLayout from './components/Layout/AppLayout';
import Dashboard from './components/Dashboard/Dashboard';
import BugList from './components/Bugs/BugList';
import BugDetail from './components/Bugs/BugDetail';
import AgentList from './components/Agents/AgentList';
import RepairWorkspace from './components/Agents/RepairWorkspace';
import LLMConfigPage from './components/LLMConfig/LLMConfigPage';
import ProjectList from './components/Projects/ProjectList';
import { ConfirmationSettings } from './components/Settings/ConfirmationSettings';
import { useWebSocket } from './hooks/useWebSocket';

const App: React.FC = () => {
  useWebSocket();
  return (
    <AppTheme>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="bugs" element={<BugList />} />
            <Route path="bugs/:bugId" element={<BugDetail />} />
            <Route path="agents" element={<AgentList />} />
            <Route path="agents/:agentId" element={<RepairWorkspace />} />
            <Route path="projects" element={<ProjectList />} />
            <Route path="llm-config" element={<LLMConfigPage />} />
            <Route path="confirmation-settings" element={<ConfirmationSettings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppTheme>
  );
};

export default App;
