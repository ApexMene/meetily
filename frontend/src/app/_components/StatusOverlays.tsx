interface StatusOverlaysProps {
  isProcessing: boolean;
  isSaving: boolean;
  sidebarCollapsed: boolean;
}

interface StatusOverlayProps {
  show: boolean;
  message: string;
  sidebarCollapsed: boolean;
}

function StatusOverlay({ show, message, sidebarCollapsed }: StatusOverlayProps) {
  if (!show) return null;

  return (
    <div className="fixed bottom-6 left-0 right-0 z-20 pointer-events-none">
      <div
        className="flex justify-center pl-8 transition-[margin] duration-200"
        style={{
          marginLeft: sidebarCollapsed ? '4rem' : '16rem'
        }}
      >
        <div className="bg-card border border-border rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.28)] px-4 py-2.5 flex items-center gap-2.5">
          <div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-border border-t-foreground" />
          <span className="text-xs font-medium text-foreground">{message}</span>
        </div>
      </div>
    </div>
  );
}

export function StatusOverlays({
  isProcessing,
  isSaving,
  sidebarCollapsed
}: StatusOverlaysProps) {
  return (
    <>
      <StatusOverlay
        show={isProcessing}
        message="Finalizing transcription…"
        sidebarCollapsed={sidebarCollapsed}
      />
      <StatusOverlay
        show={isSaving}
        message="Saving meeting…"
        sidebarCollapsed={sidebarCollapsed}
      />
    </>
  );
}
