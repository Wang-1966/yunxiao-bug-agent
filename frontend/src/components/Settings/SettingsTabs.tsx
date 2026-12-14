import { Tabs, type TabsProps } from 'antd';

export function SettingsTabs({ items, defaultActiveKey, className }: TabsProps) {
  return <div className={['settings-page', className].filter(Boolean).join(' ')}>
    <Tabs items={items} defaultActiveKey={defaultActiveKey}
      renderTabBar={(props, TabBar) => <div className="settings-sticky-header"><TabBar {...props} /></div>}
    />
  </div>;
}
