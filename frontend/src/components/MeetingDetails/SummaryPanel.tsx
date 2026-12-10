"use client";

import { MeetingSummary, Summary, Transcript } from '@/types';
import { BlockNoteSummaryView, BlockNoteSummaryViewRef } from '@/components/AISummary/BlockNoteSummaryView';
import { EmptyStateSummary } from '@/components/EmptyStateSummary';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { SummaryGeneratorButtonGroup } from './SummaryGeneratorButtonGroup';
import { SummaryUpdaterButtonGroup } from './SummaryUpdaterButtonGroup';
import Analytics from '@/lib/analytics';
import { useEffect, useRef, useState, RefObject } from 'react';
import { toast } from 'sonner';
import { Languages, ChevronDown, Mail, MessageSquare, Send, Loader2, Sparkles } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { RECAP_TEMPLATES, formatEmailRecap, formatWhatsAppRecap } from '@/lib/recapExport';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { LanguagePickerPopover } from '@/components/LanguagePickerPopover';
import { useRecentLanguages } from '@/hooks/useRecentLanguages';
import { labelForCode } from '@/lib/summary-languages';
import {
  readMeetingSummaryLanguage,
  saveMeetingSummaryLanguage,
  SummaryLanguageStorage,
} from '@/lib/summary-language-preferences';
import { hasVisibleSummaryContent } from '@/lib/summary-content';

interface SummaryPanelProps {
  meeting: {
    id: string;
    title: string;
    created_at: string;
  };
  meetingTitle: string;
  isSummaryDirty: boolean;
  summaryRef: RefObject<BlockNoteSummaryViewRef>;
  isSaving: boolean;
  onSaveAll: () => Promise<void>;
  onCopySummary: () => Promise<void>;
  aiSummary: MeetingSummary | null;
  summaryStatus: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error';
  transcripts: Transcript[];
  modelConfig: ModelConfig;
  setModelConfig: (config: ModelConfig | ((prev: ModelConfig) => ModelConfig)) => void;
  onSaveModelConfig: (config?: ModelConfig) => Promise<void>;
  onGenerateSummary: (customPrompt: string) => Promise<void>;
  onStopGeneration: () => void;
  customPrompt: string;
  onSaveSummary: (summary: MeetingSummary) => Promise<void>;
  onSummaryChange: (summary: Summary) => void;
  onDirtyChange: (isDirty: boolean) => void;
  summaryError: string | null;
  onRegenerateSummary: () => Promise<void>;
  getSummaryStatusMessage: (status: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error') => string;
  availableTemplates: Array<{ id: string, name: string, description: string }>;
  selectedTemplate: string;
  onTemplateSelect: (templateId: string, templateName: string) => void;
  isModelConfigLoading?: boolean;
  onOpenModelSettings?: (openFn: () => void) => void;
}

export function SummaryPanel({
  meeting,
  meetingTitle,
  isSummaryDirty,
  summaryRef,
  isSaving,
  onSaveAll,
  onCopySummary,
  aiSummary,
  summaryStatus,
  transcripts,
  modelConfig,
  setModelConfig,
  onSaveModelConfig,
  onGenerateSummary,
  onStopGeneration,
  customPrompt,
  onSaveSummary,
  onSummaryChange,
  onDirtyChange,
  summaryError,
  onRegenerateSummary,
  getSummaryStatusMessage,
  availableTemplates,
  selectedTemplate,
  onTemplateSelect,
  isModelConfigLoading = false,
  onOpenModelSettings,
}: SummaryPanelProps) {
  const [summaryLang, setSummaryLang] = useState<string | null>(null);
  const [summaryLangStorage, setSummaryLangStorage] = useState<SummaryLanguageStorage>('metadata');
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const [notionPopoverOpen, setNotionPopoverOpen] = useState(false);
  const [syncingNotion, setSyncingNotion] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const languageLoadVersionRef = useRef(0);
  const activeMeetingIdRef = useRef(meeting.id);
  const languageSaveVersionRef = useRef(0);
  const languageSaveLoopRunningRef = useRef(false);
  const latestLanguageSaveRequestRef = useRef<{
    version: number;
    meetingId: string;
    language: string | null;
    rollback: {
      language: string | null;
      storage: SummaryLanguageStorage;
    };
  } | null>(null);
  activeMeetingIdRef.current = meeting.id;
  const { addRecent } = useRecentLanguages();

  const effectiveLangLabel = summaryLang ? labelForCode(summaryLang) : 'Auto';
  const isLocalFallbackLanguage = summaryLangStorage === 'local_fallback';
  const autoSubtitle = isLocalFallbackLanguage
    ? 'Saved on this device for folderless meetings'
    : 'Uses dominant transcript language';

  useEffect(() => {
    let cancelled = false;
    const loadVersion = languageLoadVersionRef.current + 1;
    languageLoadVersionRef.current = loadVersion;

    const loadSummaryLanguage = async () => {
      try {
        const stored = await readMeetingSummaryLanguage(meeting.id);
        if (!cancelled && languageLoadVersionRef.current === loadVersion) {
          setSummaryLang(stored.language);
          setSummaryLangStorage(stored.storage);
        }
      } catch (err) {
        console.error('Failed to load summary language:', err);
        toast.warning('Could not load saved summary language', {
          description: 'Using Auto until meeting metadata can be read.',
        });
        if (!cancelled && languageLoadVersionRef.current === loadVersion) setSummaryLang(null);
      }
    };

    loadSummaryLanguage();

    return () => {
      cancelled = true;
    };
  }, [meeting.id]);

  const persistLatestLanguageSelection = async () => {
    if (languageSaveLoopRunningRef.current) return;
    languageSaveLoopRunningRef.current = true;

    try {
      while (true) {
        const request = latestLanguageSaveRequestRef.current;
        if (!request) return;

        try {
          const saved = await saveMeetingSummaryLanguage(request.meetingId, request.language);
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            setSummaryLang(saved.language);
            setSummaryLangStorage(saved.storage);
            if (saved.storage === 'local_fallback') {
              toast.info('Summary language saved on this device', {
                description: 'This meeting has no recording folder, so the preference cannot be written to meeting metadata.',
              });
            }
            if (request.language) {
              addRecent(request.language);
            }
            return;
          }

          if (latest?.version === request.version) return;
        } catch (err) {
          const latest = latestLanguageSaveRequestRef.current;
          if (
            latest?.version === request.version &&
            activeMeetingIdRef.current === request.meetingId
          ) {
            console.error('Failed to persist summary language:', err);
            toast.error('Failed to save summary language');
            setSummaryLang(request.rollback.language);
            setSummaryLangStorage(request.rollback.storage);
            return;
          }

          console.warn('Ignoring failed stale summary language save:', err);
          if (latest?.version === request.version) return;
        }
      }
    } finally {
      languageSaveLoopRunningRef.current = false;
    }
  };

  const handleLangChange = (code: string | null) => {
    const previous = summaryLang;
    const previousStorage = summaryLangStorage;
    const nextStored = code;
    languageLoadVersionRef.current += 1;
    latestLanguageSaveRequestRef.current = {
      version: languageSaveVersionRef.current + 1,
      meetingId: meeting.id,
      language: nextStored,
      rollback: {
        language: previous,
        storage: previousStorage,
      },
    };
    languageSaveVersionRef.current += 1;
    setSummaryLang(nextStored);
    setLangPickerOpen(false);
    void persistLatestLanguageSelection();
  };

  const isSummaryLoading = summaryStatus === 'processing' || summaryStatus === 'summarizing' || summaryStatus === 'regenerating';
  const hasSummary = hasVisibleSummaryContent(aiSummary);

  const handleCopyMail = async () => {
    try {
      const text = formatEmailRecap(meetingTitle || meeting.title, meeting.created_at, aiSummary, transcripts);
      await navigator.clipboard.writeText(text);
      toast.success('Recap pronto per email copiato');
    } catch {
      toast.error('Impossibile copiare negli appunti');
    }
  };

  const handleCopyWhatsApp = async () => {
    try {
      const text = formatWhatsAppRecap(meetingTitle || meeting.title, aiSummary, transcripts);
      await navigator.clipboard.writeText(text);
      toast.success('Recap 5 bullet per WhatsApp copiato');
    } catch {
      toast.error('Impossibile copiare negli appunti');
    }
  };

  const handleSendToNotion = async () => {
    if (syncingNotion) return;
    setSyncingNotion(true);
    try {
      const outcome = await invoke<{
        status: string;
        summary_url?: string | null;
        tasks_created?: number | null;
        note?: string | null;
      }>('api_sync_meeting_to_notion', { meetingId: meeting.id });
      setNotionPopoverOpen(false);
      if (outcome.status === 'skipped') {
        toast.message('Sync Notion saltato', { description: outcome.note ?? 'Controlla configurazione Notion nelle impostazioni' });
      } else {
        const tasksMsg = outcome.tasks_created != null ? ` (${outcome.tasks_created} task creati)` : '';
        toast.success(`Inviato a Notion${tasksMsg}`, {
          description: outcome.summary_url ?? outcome.note ?? undefined,
        });
      }
    } catch (err) {
      toast.error('Invio a Notion fallito', { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncingNotion(false);
    }
  };

  const languageSlot = (
    <Popover open={langPickerOpen} onOpenChange={setLangPickerOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          title={`Summary language: ${effectiveLangLabel}${isLocalFallbackLanguage ? ' (saved on this device)' : ''}`}
          aria-label="Set summary language"
        >
          <Languages size={18} />
          <span className="hidden @[40rem]:inline">{effectiveLangLabel}</span>
          <ChevronDown size={14} className="text-muted-foreground/70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-auto p-0 border-0 shadow-none bg-transparent"
      >
        <LanguagePickerPopover
          value={summaryLang}
          onChange={handleLangChange}
          onClose={() => setLangPickerOpen(false)}
          autoSubtitle={autoSubtitle}
        />
      </PopoverContent>
    </Popover>
  );

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-card overflow-hidden h-full w-full @container">
      {/* Top-level actions — aligned bar matching TranscriptPanel */}
      <div className="px-6 py-3 border-b border-border bg-card/80">
        <div className="flex items-center justify-between w-full min-w-0 gap-3 flex-wrap">
          <span className="text-[13.5px] font-medium text-foreground">Notes</span>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex-shrink-0 min-w-0">
              <SummaryGeneratorButtonGroup
                modelConfig={modelConfig}
                setModelConfig={setModelConfig}
                onSaveModelConfig={onSaveModelConfig}
                onGenerateSummary={onGenerateSummary}
                onStopGeneration={onStopGeneration}
                customPrompt={customPrompt}
                summaryStatus={summaryStatus}
                availableTemplates={availableTemplates}
                selectedTemplate={selectedTemplate}
                onTemplateSelect={onTemplateSelect}
                hasTranscripts={transcripts.length > 0}
                hasSummary={hasSummary}
                isModelConfigLoading={isModelConfigLoading}
                onOpenModelSettings={onOpenModelSettings}
                languageSlot={transcripts.length > 0 || hasSummary ? languageSlot : undefined}
              />
            </div>

            {hasSummary && !isSummaryLoading && (
              <div className="flex-shrink-0">
                <SummaryUpdaterButtonGroup
                  isSaving={isSaving}
                  isDirty={isSummaryDirty}
                  onSave={onSaveAll}
                  onCopy={onCopySummary}
                />
              </div>
            )}
          </div>
        </div>

        {/* Recap templates + 1-click Copy (Mail / WhatsApp) + Send to Notion draft */}
        {(transcripts.length > 0 || hasSummary) && (
          <div className="mt-2 pt-2 border-t border-border/60 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground mr-1">
                <Sparkles className="w-3 h-3" strokeWidth={1.5} />
                Template:
              </span>
              {RECAP_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  disabled={isSummaryLoading || isModelConfigLoading || transcripts.length === 0}
                  onClick={() => {
                    setActivePresetId(tpl.id);
                    const combined = customPrompt.trim() ? `${tpl.prompt}\n\n${customPrompt.trim()}` : tpl.prompt;
                    void onGenerateSummary(combined);
                  }}
                  title={tpl.description}
                  className={`px-2 py-0.5 rounded text-[11px] border transition-colors disabled:opacity-40 ${
                    activePresetId === tpl.id
                      ? 'border-foreground/40 bg-raised text-foreground font-medium'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground hover:bg-raised'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[11px] gap-1"
                onClick={handleCopyMail}
                title="Copia recap formattato per email"
              >
                <Mail className="w-3 h-3" strokeWidth={1.6} />
                <span>Mail</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[11px] gap-1"
                onClick={handleCopyWhatsApp}
                title="Copia 5 bullet pronti per WhatsApp"
              >
                <MessageSquare className="w-3 h-3" strokeWidth={1.6} />
                <span>WhatsApp</span>
              </Button>
              <Popover open={notionPopoverOpen} onOpenChange={setNotionPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[11px] gap-1"
                    disabled={syncingNotion}
                    title="Prepara bozza e invia meeting + task su Notion"
                  >
                    {syncingNotion ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Send className="w-3 h-3" strokeWidth={1.6} />
                    )}
                    <span>Invia a Notion</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3 space-y-2.5 text-xs">
                  <div className="font-medium text-foreground">Bozza sync Notion</div>
                  <div className="space-y-1 text-[11px] text-muted-foreground">
                    <div><span className="text-foreground">Meeting:</span> {meetingTitle || meeting.title}</div>
                    <div><span className="text-foreground">Segmenti:</span> {transcripts.length}</div>
                    <div><span className="text-foreground">Contenuto:</span> {hasSummary ? 'Recap AI + People + Action Items' : 'Trascrizione + estrazione task'}</div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5 pt-1">
                    <Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setNotionPopoverOpen(false)}>
                      Annulla
                    </Button>
                    <Button size="sm" className="h-7 text-[11px] gap-1" disabled={syncingNotion} onClick={handleSendToNotion}>
                      {syncingNotion ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                      Conferma invio
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        )}
      </div>

      {isSummaryLoading ? (
        <div className="flex items-center justify-center flex-1">
          <div className="text-center space-y-3">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-2 border-border border-t-foreground" />
            <p className="text-sm text-muted-foreground">Generating summary…</p>
          </div>
        </div>
      ) : !hasSummary ? (
        <EmptyStateSummary
          onGenerate={() => onGenerateSummary(customPrompt)}
          hasModel={modelConfig.provider !== null && modelConfig.model !== null}
          isGenerating={isSummaryLoading}
          error={summaryError}
        />
      ) : (
        <div className="flex-1 overflow-y-auto overflow-x-auto min-h-0 custom-scrollbar">
          <div className="mx-auto max-w-[760px] px-8 py-6 w-full">
            <BlockNoteSummaryView
              ref={summaryRef}
              summaryData={aiSummary}
              onSave={onSaveSummary}
              onSummaryChange={onSummaryChange}
              onDirtyChange={onDirtyChange}
              status={summaryStatus}
              error={summaryError}
              onRegenerateSummary={() => {
                Analytics.trackButtonClick('regenerate_summary', 'meeting_details');
                onRegenerateSummary();
              }}
              meeting={{
                id: meeting.id,
                title: meetingTitle,
                created_at: meeting.created_at
              }}
            />
          </div>
          {summaryStatus !== 'idle' && (
            <div className={`mt-4 p-4 rounded-lg ${summaryStatus === 'error' ? 'bg-destructive/10 text-destructive' :
              summaryStatus === 'completed' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' :
                'bg-raised text-foreground'
              }`}>
              <p className="text-sm font-medium">{getSummaryStatusMessage(summaryStatus)}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
