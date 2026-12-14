import React, {useEffect,useMemo,useSyncExternalStore} from 'react';
import { ConfigProvider } from 'antd';
import { StyleProvider } from '@ant-design/cssinjs';
import zhCN from 'antd/locale/zh_CN';
import { useThemeStore } from '../stores/themeStore';
import { buildAntdTheme } from './antdTheme';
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

export function AppTheme({children}: {children: React.ReactNode}) {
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
      {children}
    </ConfigProvider>
  );
}
