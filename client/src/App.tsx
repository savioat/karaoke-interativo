import React from 'react';
import { HostApp } from './pages/HostApp';
import { MobileApp } from './pages/MobileApp';

export function App() {
  const isMobileRoute =
    window.location.pathname.startsWith('/mobile') ||
    new URLSearchParams(window.location.search).get('mode') === 'mobile';

  return isMobileRoute ? <MobileApp /> : <HostApp />;
}
