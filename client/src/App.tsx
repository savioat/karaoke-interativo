import React from 'react';
import { HostApp } from './pages/HostApp';
import { MobileApp } from './pages/MobileApp';
import { TvStageApp } from './pages/TvStageApp';
import { TutorialPage } from './pages/TutorialPage';

export function App() {
  const path = window.location.pathname;
  const mode = new URLSearchParams(window.location.search).get('mode');

  if (path.startsWith('/tutorial') || mode === 'tutorial') {
    return <TutorialPage />;
  }
  if (path.startsWith('/mobile') || mode === 'mobile') {
    return <MobileApp />;
  }
  if (path.startsWith('/tv') || mode === 'tv') {
    return <TvStageApp />;
  }
  return <HostApp />;
}
