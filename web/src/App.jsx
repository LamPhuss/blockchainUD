import { useEffect, useMemo, useState } from 'react';
import { WagmiProvider } from 'wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from './lib/api.js';
import { makeWagmiConfig } from './lib/chain.js';
import { AppProvider } from './lib/app.jsx';
import { usePath, matchRoute } from './router.jsx';
import { Nav } from './components/Nav.jsx';
import { Seal } from './components/Seal.jsx';
import { Home } from './pages/Home.jsx';
import { Explore } from './pages/Explore.jsx';
import { CreateRaise } from './pages/CreateRaise.jsx';
import { CreateCollection } from './pages/CreateCollection.jsx';
import { ProjectPage } from './pages/ProjectPage.jsx';
import { Manage } from './pages/Manage.jsx';
import { Me } from './pages/Me.jsx';
import { Admin } from './pages/Admin.jsx';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

/** Loads the server config (chain, contracts) before anything wallet-related starts. */
export function Boot() {
  const [config, setConfig] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('/config').then(setConfig, (e) => setError(e.message)); }, []);
  const wagmi = useMemo(() => (config ? makeWagmiConfig(config.network) : null), [config]);
  if (error) return <div className="boot">Sealpad is not reachable: {error}</div>;
  if (!wagmi) return <div className="boot"><Seal chars="印台" size={64} seed={7} /></div>;
  return (
    <WagmiProvider config={wagmi}>
      <QueryClientProvider client={queryClient}>
        <AppProvider config={config}>
          <App />
        </AppProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function App() {
  const path = usePath();
  const route = matchRoute(path);
  useEffect(() => { document.title = 'Sealpad'; }, [path]);
  let page;
  switch (route.name) {
    case 'home': page = <Home />; break;
    case 'explore': page = <Explore />; break;
    case 'createRaise': page = <CreateRaise />; break;
    case 'createCollection': page = <CreateCollection />; break;
    case 'project': page = <ProjectPage address={route.address} />; break;
    case 'manage': page = <Manage address={route.address} />; break;
    case 'me': page = <Me />; break;
    case 'admin': page = <Admin />; break;
    default: page = <div className="wrap empty">This page does not exist.</div>;
  }
  return (
    <>
      <div className="grain" aria-hidden="true" />
      <Nav route={route} />
      <main key={path}>{page}</main>
      <footer className="wrap muted mono" style={{ padding: '30px var(--pad) 50px', fontSize: 12, borderTop: '1px solid var(--rule)' }}>
        Sealpad on BNB Chain. Contracts are not audited yet. Projects are created by their owners, not by Sealpad: check before you buy.
      </footer>
    </>
  );
}
