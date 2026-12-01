import React from 'react';
import { Menu, X } from 'lucide-react';
import { io, Socket } from 'socket.io-client';
import { apiRequest } from './lib/api';
import { AuthUser, LiveBoardResponse } from './types';
import { LiveBoardView } from './components/LiveBoardView';
import { PatientPortalView } from './components/PatientPortalView';
import { StaffConsoleView } from './components/StaffConsoleView';
import { AdminPanelView } from './components/AdminPanelView';
import { AiModelLabView } from './components/AiModelLabView';
import { ToastContainer, ToastMessage } from './components/ui/UiPrimitives';

type ActiveTab = 'live' | 'patient' | 'staff' | 'admin' | 'ai-lab';

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'live', label: 'Live Board' },
  { id: 'patient', label: 'Patient Portal' },
  { id: 'staff', label: 'Staff Console' },
  { id: 'admin', label: 'Admin Panel' },
  { id: 'ai-lab', label: 'AI Model Lab' },
];

export default function App() {
  const [activeTab, setActiveTab] = React.useState<ActiveTab>('live');
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [authToken, setAuthToken] = React.useState<string | null>(null);
  const [authUser, setAuthUser] = React.useState<AuthUser | null>(null);

  const [liveBoard, setLiveBoard] = React.useState<LiveBoardResponse | null>(null);
  const [boardLoading, setBoardLoading] = React.useState(true);
  const [refreshSignal, setRefreshSignal] = React.useState(0);

  const [toasts, setToasts] = React.useState<ToastMessage[]>([]);

  const showToast = React.useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = React.useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadLiveBoard = React.useCallback(async () => {
    try {
      const data = await apiRequest<LiveBoardResponse>('/api/public/live-board');
      setLiveBoard(data);
    } finally {
      setBoardLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadLiveBoard();
  }, [loadLiveBoard, refreshSignal]);

  React.useEffect(() => {
    const socket: Socket = io({
      transports: ['websocket', 'polling'],
    });

    socket.on('queue:updated', () => {
      setRefreshSignal((s) => s + 1);
    });

    socket.on('notification:new', () => {
      setRefreshSignal((s) => s + 1);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const handleAuthSuccess = (token: string, user: AuthUser) => {
    setAuthToken(token);
    setAuthUser(user);
    setMobileMenuOpen(false);
    showToast('ok', `Signed in as ${user.name}`);
    if (user.role === 'patient') {
      setActiveTab('patient');
    } else if (user.role === 'admin') {
      setActiveTab('admin');
    } else {
      setActiveTab('staff');
    }
  };

  const handleUserUpdate = (token: string, user: AuthUser) => {
    setAuthToken(token);
    setAuthUser(user);
  };

  const handleSignOut = () => {
    setAuthToken(null);
    setAuthUser(null);
    setMobileMenuOpen(false);
    showToast('info', 'Signed out of active session.');
  };

  const handlePrimaryAction = () => {
    if (authUser) {
      handleSignOut();
    } else {
      setActiveTab('patient');
      setMobileMenuOpen(false);
    }
  };

  const navigateTo = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 overflow-x-hidden">
      {/* Top Bar: single row on desktop, compact bar + drawer on mobile */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateTo('live')}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 text-left cursor-pointer"
          >
            MedQueue OPD
          </button>

          {/* Zone 2: Desktop Nav */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id
                    ? 'border-[#0F4C81] text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Auth Action + Mobile Drawer Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrimaryAction}
              className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {authUser ? `Sign Out (${authUser.name.split(' ')[0]})` : 'Sign In'}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full min-h-[44px] px-3 py-2 text-sm font-medium rounded-lg text-left flex items-center justify-between transition-colors cursor-pointer ${
                  activeTab === item.id
                    ? 'bg-[#0F4C81] text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>{item.label}</span>
              </button>
            ))}
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handlePrimaryAction}
                className="w-full min-h-[44px] px-3 py-2 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors cursor-pointer"
              >
                {authUser ? `Sign Out (${authUser.name})` : 'Patient Sign In'}
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {activeTab === 'live' && (
          <LiveBoardView
            board={liveBoard}
            loading={boardLoading}
            onNavigate={navigateTo}
            onToast={showToast}
          />
        )}

        {activeTab === 'patient' && (
          <PatientPortalView
            user={authUser}
            token={authToken}
            onAuthSuccess={handleAuthSuccess}
            onUserUpdate={handleUserUpdate}
            refreshSignal={refreshSignal}
            onToast={showToast}
          />
        )}

        {activeTab === 'staff' && (
          <StaffConsoleView
            user={authUser}
            token={authToken}
            onAuthSuccess={handleAuthSuccess}
            onSignOut={handleSignOut}
            onSwitchTab={navigateTo}
            refreshSignal={refreshSignal}
            onToast={showToast}
          />
        )}

        {activeTab === 'admin' && (
          <AdminPanelView
            user={authUser}
            token={authToken}
            onAuthSuccess={handleAuthSuccess}
            onSignOut={handleSignOut}
            onSwitchTab={navigateTo}
            refreshSignal={refreshSignal}
            onToast={showToast}
          />
        )}

        {activeTab === 'ai-lab' && <AiModelLabView onToast={showToast} />}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 text-center sm:text-left">
          <span>MedQueue OPD · Smart Hospital Queue & AI Wait-Time System</span>
          <span>Real-time WebSocket queue synchronization active</span>
        </div>
      </footer>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
