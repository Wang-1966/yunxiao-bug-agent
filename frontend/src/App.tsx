import React, { useEffect, useMemo, useSyncExternalStore } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import zhCN from 'antd/locale/zh_CN';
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
import { useThemeStore } from './stores/themeStore';
import { buildAntdTheme } from './styles/antdTheme';

const appearanceQueries = [
  window.matchMedia('(prefers-color-scheme: dark)'),
  window.matchMedia('(prefers-contrast: more)'),
  window.matchMedia('(forced-colors: active)'),
  window.matchMedia('(prefers-reduced-motion: reduce)'),
];
const subscribeAppearance = (onChange: () => void) => {
  appearanceQueries.forEach((query) => query.addEventListener('change', onChange));
  return () => appearanceQueries.forEach((query) => query.removeEventListener('change', onChange));
};
const getAppearance = () => appearanceQueries.map((query) => Number(query.matches)).join('');

const App: React.FC = () => {
  useWebSocket();
  const themePreferences = useThemeStore();

  const appearance = useSyncExternalStore(subscribeAppearance, getAppearance);
  const antdTheme = useMemo(
    () => buildAntdTheme(themePreferences.themeMode === 'dark' || (themePreferences.themeMode === 'system' && appearance[0] === '1')),
    [themePreferences, appearance],
  );

  // Static message/Modal APIs mount outside the React tree and need the same theme context.
  useEffect(() => {
    ConfigProvider.config({
      holderRender: (children) => (
        <StyleProvider layer>
          <ConfigProvider locale={zhCN} theme={antdTheme}>{children}</ConfigProvider>
        </StyleProvider>
      ),
    });
  }, [antdTheme]);

  return (
    <ConfigProvider locale={zhCN} theme={antdTheme}>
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
    </ConfigProvider>
  );
};

export default App;
