import { theme, type ThemeConfig } from 'antd';

/** Resolve the same CSS tokens used by business styles, including system contrast overrides. */
export function buildAntdTheme(isDark: boolean): ThemeConfig {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(`--ft-${name}`).trim();

  return {
    // AntD derives seed colors again in dark mode; pin canonical colors after derivation.
    algorithm: (seed, mapToken) => ({
      ...(isDark ? theme.darkAlgorithm : theme.defaultAlgorithm)(seed, mapToken),
      colorPrimary: token('comp-button-primary-bg'),
      colorInfo: token('sys-status-info'),
      colorSuccess: token('sys-status-success-text'),
      colorWarning: token('sys-status-warning-text'),
      colorError: token('sys-status-error-text'),
      colorLink: token('sys-accent-strong'),
    }),
    token: {
      colorPrimary: token('comp-button-primary-bg'),
      colorPrimaryHover: token('comp-button-primary-hover-bg'),
      colorPrimaryActive: token('comp-button-primary-active-bg'),
      colorLink: token('sys-accent-strong'),
      colorLinkHover: token('brand-active'),
      colorInfo: token('sys-status-info'),
      colorSuccess: token('sys-status-success-text'),
      colorWarning: token('sys-status-warning-text'),
      colorError: token('sys-status-error-text'),
      colorText: token('sys-text-primary'),
      colorTextSecondary: token('sys-text-secondary'),
      colorTextTertiary: token('sys-text-tertiary'),
      colorTextPlaceholder: token('comp-field-placeholder'),
      colorTextLightSolid: token('sys-text-on-accent'),
      colorBgLayout: token('canvas-bg'),
      colorBgContainer: token('sys-surface-raised'),
      colorBgElevated: token('sys-surface-floating'),
      colorBgMask: token('sys-overlay-scrim'),
      colorBorder: token('sys-border-default'),
      colorBorderSecondary: token('sys-border-subtle'),
      borderRadius: 8,
      borderRadiusLG: 14,
      borderRadiusSM: 6,
      controlHeight: 36,
      controlHeightSM: 28,
      controlHeightLG: 44,
      fontSize: 14,
      fontFamily: token('font-family'),
      boxShadow: token('shadow-md'),
      boxShadowSecondary: token('shadow-lg'),
      motionDurationMid: '0.14s',
      motion: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    },
    components: {
      Layout: { siderBg: token('shell-bg'), headerBg: token('topbar-bg') },
      Menu: {
        itemBg: token('shell-bg'),
        itemColor: token('shell-text'),
        itemSelectedBg: token('comp-button-primary-bg'),
        itemSelectedColor: token('sys-text-on-accent'),
        itemHoverBg: token('shell-hover'),
        itemHoverColor: token('sys-text-primary'),
        itemBorderRadius: 12,
      },
      Table: {
        headerBg: token('sys-surface-muted'),
        headerColor: token('sys-text-secondary'),
        rowHoverBg: token('sys-surface-hover'),
        borderColor: token('sys-border-subtle'),
        cellPaddingBlock: 14,
      },
      Button: {
        primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none',
        primaryColor: token('sys-text-on-accent'),
        colorPrimary: token('comp-button-primary-bg'),
        colorPrimaryHover: token('comp-button-primary-hover-bg'),
        colorPrimaryActive: token('comp-button-primary-active-bg'),
        colorError: token('comp-button-danger-bg'),
        colorErrorHover: token('comp-button-danger-hover-bg'),
        colorErrorActive: token('comp-button-danger-active-bg'),
      },
      Input: {
        borderRadius: 10,
        activeBorderColor: token('comp-field-border-focus'),
        hoverBorderColor: token('sys-border-strong'),
        activeShadow: `0 0 0 2px ${token('sys-focus-ring')}`,
      },
      Select: {
        borderRadius: 10, optionSelectedBg: token('brand-soft'),
        activeBorderColor: token('comp-field-border-focus'),
        hoverBorderColor: token('sys-border-strong'),
        activeOutlineColor: token('sys-focus-ring'),
      },
      Modal: { borderRadiusLG: 20, titleFontSize: 16 },
      Drawer: { colorBgElevated: token('comp-drawer-bg') },
      Tooltip: { colorBgSpotlight: token('comp-tooltip-bg'), colorTextLightSolid: token('comp-tooltip-text') },
      Message: { contentBg: token('comp-toast-bg'), colorText: token('comp-toast-text') },
      Progress: { defaultColor: token('comp-progress-fill'), remainingColor: token('comp-progress-track') },
      Segmented: {
        trackBg: token('canvas-bg'), itemSelectedBg: token('sys-surface-raised'),
        itemSelectedColor: token('sys-text-primary'),
      },
    },
  };
}
