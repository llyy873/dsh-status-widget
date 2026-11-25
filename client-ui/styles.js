/**
 * 桌面状态胶囊 · 设置页样式。
 *
 * ⚠ 抄官方 FontSizeRow.module.css 的布局节奏：
 *   - 行：flex + gap 8 + padding 16/0 + 底部 0.5px 分隔线
 *   - 类名全部带 dsw- 前缀（避免和宿主冲突）
 *   - 只用 --dsw-alias-* 令牌（自动跟随浅色/深色）
 *
 * @impl v1-full
 */

export const SETTINGS_CSS = `
.dsw-settings {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 0;
  font-family: var(--dsw-font-family, 'Segoe UI', sans-serif);
  color: var(--dsw-alias-label-primary);
}

.dsw-group {
  display: flex;
  flex-direction: column;
  gap: 0;
  padding: 8px 0 16px;
}

.dsw-group-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
}

.dsw-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}

.dsw-row:last-child {
  border-bottom: 0;
}

.dsw-row-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 16px;
}

.dsw-title {
  font-size: 14px;
  font-weight: 400;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
}

.dsw-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dsw-value {
  min-width: 32px;
  text-align: center;
  font-size: 14px;
  line-height: 22px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-primary);
}

.dsw-unit {
  font-size: 13px;
  color: var(--dsw-alias-label-secondary);
  min-width: 16px;
}

.dsw-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-xs, 4px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.dsw-arrow:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
}

.dsw-arrow:disabled {
  color: var(--dsw-alias-label-caption, var(--dsw-alias-label-secondary));
  opacity: 0.4;
  cursor: default;
}

.dsw-input {
  flex: 0 1 200px;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  box-sizing: border-box;
}

.dsw-input:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}

.dsw-swatch {
  width: 32px;
  height: 32px;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-1);
  cursor: pointer;
}

.dsw-select {
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dsw-switch {
  position: relative;
  width: 44px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
  cursor: pointer;
  transition: background 0.15s ease;
}

.dsw-switch-on {
  background: var(--dsw-alias-brand-primary);
}

.dsw-knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s ease;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.dsw-switch-on .dsw-knob {
  transform: translateX(20px);
}

.dsw-hint {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));
}
`
