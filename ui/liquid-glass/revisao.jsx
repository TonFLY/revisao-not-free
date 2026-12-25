import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { GlassTabs } from './vendor/glass-tabs';
import { GlassButton } from './vendor/glass-button';
import { getGlassEngine } from './vendor/engine';

export function hasGlass() {
  return typeof CSSScopeRule !== 'undefined' && getGlassEngine() !== null;
}

let stylesheet;
export function loadStyles() {
  stylesheet ??= new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/saas-glass.css';
    link.onload = resolve;
    link.onerror = reject;
    document.head.append(link);
  });
  return stylesheet;
}

export function mountCatalog(host, label, options, value, onValueChange) {
  const root = createRoot(host);
  const update = next => root.render(
    <GlassTabs aria-label={label} options={options} value={next}
      onValueChange={onValueChange} size="lg" surface="liquid"
      className="catalog-lens bg-[#dce9df]" highlightClassName="bg-[#c6e8d4]" />
  );
  flushSync(() => update(value));
  return {
    update,
    focus: () => requestAnimationFrame(() => host.querySelector('[role="radio"][aria-checked="true"]')?.focus()),
    destroy: () => root.unmount(),
  };
}

export function mountSearch(host, label) {
  const root = createRoot(host);
  flushSync(() => root.render(
    <GlassButton asChild size="lg" surface="liquid" material="tinted"
      className="admin-search-glass bg-[#d8eee1]">
      <button type="submit">{label}</button>
    </GlassButton>
  ));
  return host.querySelector('button');
}
