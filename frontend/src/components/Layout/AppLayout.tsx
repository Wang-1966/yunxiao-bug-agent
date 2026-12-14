import React, { useState } from 'react';
import { Breadcrumb, Button, Dropdown, Grid, Layout, Menu, Segmented, Tooltip } from 'antd';
import { Link, Outlet, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Bug, Bot, Settings, Folder, ShieldCheck, ChevronRight,
  PanelsTopLeft, PanelLeftClose, PanelLeftOpen, Sun, Moon, Monitor, FileText, Palette, Check,
} from 'lucide-react';
import { ACCENT_COLORS, UI_THEMES, useThemeStore, type AccentColor, type UIThemeMode } from '../../stores/themeStore';

const { Header, Sider, Content } = Layout;
const SIDEBAR_STORAGE_KEY = 'yunxiao_sidebar_collapsed';
const themeIcons = { light: Sun, dark: Moon, system: Monitor };

const AppLayout: React.FC<{children?: React.ReactNode; showConfirmation?: boolean; windowTitleBar?: boolean}> = ({children,showConfirmation=true, windowTitleBar=false}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isWorkspace = location.pathname.startsWith('/agents/');
  const isBugDetail = location.pathname.startsWith('/bugs/');
  const activePath = isWorkspace ? '/agents' : isBugDetail ? '/bugs' : location.pathname;
  const { themeMode, setThemeMode, accentColor, setAccentColor } = useThemeStore();
  const currentAccent = ACCENT_COLORS.find((color) => color.id === accentColor)!;
  const currentTheme = UI_THEMES[themeMode];
  const ThemeIcon = themeIcons[themeMode];
  const screens = Grid.useBreakpoint();
  const isMobile = screens.md === false;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const collapsed = sidebarCollapsed && !isMobile;
  const compactTheme = collapsed || isMobile;

  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
    } catch {
      // Sidebar controls remain usable when storage is unavailable.
    }
  };

  const menuItems = [
    { key: '/', icon: <LayoutDashboard />, label: '仪表盘' },
    { key: '/bugs', icon: <Bug />, label: 'Bug 悬赏榜' },
    { key: '/agents', icon: <Bot />, label: 'Agent 工位实况' },
    { key: '/projects', icon: <Folder />, label: '项目与仓库' },
    { key: '/llm-config', icon: <Settings />, label: '模型与通用配置' },
    { key: '/confirmation-settings', icon: <ShieldCheck />, label: '方案确认策略' },
  ].filter(item=>showConfirmation || item.key!=='/confirmation-settings').map((item) => ({ ...item, 'aria-label': item.label }));
  const activeItem = menuItems.find((item) => item.key === activePath);

  const breadcrumb = (
    <Breadcrumb
      aria-label="页面路径"
      className="topbar-location"
      separator={<ChevronRight aria-hidden="true" />}
      items={[
        { title: <Link className="breadcrumb-home" to="/" aria-label="工作空间"><PanelsTopLeft aria-hidden="true" /><span>工作空间</span></Link> },
        ...(isBugDetail
          ? [
            { title: <Link className="breadcrumb-parent" to="/bugs"><Bug aria-hidden="true" /><span>Bug 悬赏榜</span></Link> },
            { title: <span className="breadcrumb-current" aria-current="page"><FileText aria-hidden="true" /><span>Bug 详情与补充</span></span> },
          ]
          : isWorkspace
            ? [
              { title: <Link className="breadcrumb-parent" to="/agents"><Bot aria-hidden="true" /><span>Agent 工位实况</span></Link> },
              { title: <span className="breadcrumb-current" aria-current="page">对话</span> },
            ]
            : [{ title: <span className="breadcrumb-current" aria-current="page">{activeItem?.icon}<span>{activeItem?.label}</span></span> }]),
      ]}
    />
  );

  return (
    <>
      {windowTitleBar && <header className="window-caption">{breadcrumb}</header>}
    <Layout className={`app-shell theme-${themeMode}${collapsed ? ' sidebar-is-collapsed' : ''}${isWorkspace ? ' workspace-shell' : ''}`}>
      <a className="skip-link" href="#main-content">跳转到主要内容</a>
      <Sider width={240} collapsedWidth={56} collapsed={collapsed} trigger={null} className="app-sidebar">
        <div className="sidebar-inner">
          <Link className="brand" to="/" aria-label="返回仪表盘">
            <img className="brand-symbol" src={`${import.meta.env.BASE_URL}favicon.svg?v=star-ladybug`} width={42} height={42} alt="" />
            {!collapsed && <div className="brand-copy">
              <div className="brand-name">Self-Healing Agent Yunxiao</div>
              <div className="brand-caption">Multi-Agent 悬赏修复台</div>
            </div>}
          </Link>

          {!collapsed && <div className="sidebar-nav-heading"><span className="nav-label">工作空间</span></div>}
          <Menu
            id="workspace-navigation"
            aria-label="工作空间导航"
            mode="inline"
            inlineCollapsed={collapsed}
            selectedKeys={[activePath]}
            items={menuItems}
            onClick={({ key }) => navigate(key)}
          />

          <div className="sidebar-footer">
            {!isMobile && <Tooltip title={collapsed ? '展开侧栏' : undefined} placement="right">
              <Button
                type="text"
                className="sidebar-toggle"
                icon={collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
                aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
                aria-expanded={!collapsed}
                aria-controls="workspace-navigation"
                onClick={toggleSidebar}
              >
                {!collapsed && '收起侧栏'}
              </Button>
            </Tooltip>}
            {!compactTheme && <span className="sidebar-section-label">外观模式</span>}
            {compactTheme ? (
              <Dropdown
                trigger={['click']}
                placement="topLeft"
                menu={{
                  selectedKeys: [themeMode],
                  items: Object.values(UI_THEMES).map((item) => {
                    const Icon = themeIcons[item.id];
                    return { key: item.id, label: item.name, icon: <Icon /> };
                  }),
                  onClick: ({ key }) => setThemeMode(key as UIThemeMode),
                }}
              >
                <Button type="text" className="sidebar-theme-trigger" icon={<ThemeIcon />} aria-label={`切换界面主题，当前：${currentTheme.name}`} />
              </Dropdown>
            ) : (
              <Segmented
                block
                size="small"
                className="sidebar-theme-switcher"
                aria-label="切换界面主题"
                value={themeMode}
                onChange={(value) => setThemeMode(value as UIThemeMode)}
                options={Object.values(UI_THEMES).map((item) => ({ value: item.id, label: item.badge }))}
              />
            )}
            {compactTheme ? (
              <Dropdown
                trigger={['click']}
                placement="topLeft"
                menu={{
                  selectedKeys: [accentColor],
                  items: ACCENT_COLORS.map((color) => ({
                    key: color.id, label: color.name,
                    icon: <span className={`accent-swatch accent-swatch--${color.id}`} />,
                  })),
                  onClick: ({ key }) => setAccentColor(key as AccentColor),
                }}
              >
                <Button type="text" className="sidebar-accent-trigger" icon={<Palette />} aria-label={`切换主题色，当前：${currentAccent.name}`} />
              </Dropdown>
            ) : (
              <div className="sidebar-accent-picker">
                <span className="sidebar-section-label">主题色</span>
                <div className="accent-choices" role="group" aria-label="切换主题色">
                  {ACCENT_COLORS.map((color) => (
                    <Tooltip key={color.id} title={color.name}>
                      <button
                        type="button"
                        className="accent-choice"
                        aria-label={color.name}
                        aria-pressed={accentColor === color.id}
                        onClick={() => setAccentColor(color.id)}
                      >
                        <span className={`accent-swatch accent-swatch--${color.id}`}>
                          {accentColor === color.id && <Check aria-hidden="true" />}
                        </span>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              </div>
            )}
            {!compactTheme && <div className="sidebar-version"><span>v1.0.0</span><span>{currentTheme.name}</span></div>}
          </div>
        </div>
      </Sider>

      <Layout className="app-main">
        {!windowTitleBar && !isWorkspace && <Header className="app-topbar">
          {breadcrumb}
        </Header>}

        <Content className={`app-content${isWorkspace ? ' workspace-content' : ''}${location.pathname === '/bugs' ? ' bug-list-content' : ''}`} id="main-content" tabIndex={-1}>
          <div className="app-content-inner">{children ?? <Outlet />}</div>
        </Content>
      </Layout>
    </Layout>
    </>
  );
};

export default AppLayout;
