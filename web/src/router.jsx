// Minimal client routing on the History API.
import { useEffect, useState } from 'react';

const listeners = new Set();

export function navigate(to, { replace = false } = {}) {
  const url = new URL(to, location.href);
  if (url.origin !== location.origin) {
    location.href = to;
    return;
  }
  const samePath = url.pathname === location.pathname;
  if (!samePath || url.hash !== location.hash) {
    history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search + url.hash);
  }
  listeners.forEach((f) => f());
  if (url.hash) {
    // let the new page render, then jump to the anchor
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView()));
  } else if (!samePath) {
    window.scrollTo(0, 0);
  }
}

export function usePath() {
  const [path, setPath] = useState(() => location.pathname);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    listeners.add(f);
    window.addEventListener('popstate', f);
    return () => {
      listeners.delete(f);
      window.removeEventListener('popstate', f);
    };
  }, []);
  return path;
}

export function matchRoute(path) {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { name: 'home' };
  if (p === '/explore') return { name: 'explore' };
  if (p === '/create/raise') return { name: 'createRaise' };
  if (p === '/create/collection') return { name: 'createCollection' };
  if (p === '/me') return { name: 'me' };
  if (p === '/admin') return { name: 'admin' };
  const m = p.match(/^\/p\/(0x[0-9a-fA-F]{40})(\/manage)?$/);
  if (m) return { name: m[2] ? 'manage' : 'project', address: m[1].toLowerCase() };
  return { name: 'notfound' };
}

// <Link to="/p/001"> — internal navigation without reload.
export function Link({ to, children, onClick, ...rest }) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
