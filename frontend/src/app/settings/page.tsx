'use client';

import { PageContainer, PageHeader, Segmented } from '@/components/shared/PageShell';
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import { invoke } from '@tauri-apps/api/core';
import { motion } from 'framer-motion';
import { TranscriptSettings } from '@/components/TranscriptSettings';
import { RecordingSettings } from '@/components/RecordingSettings';
import { PreferenceSettings } from '@/components/PreferenceSettings';
import { SummaryModelSettings } from '@/components/SummaryModelSettings';
import { BetaSettings } from '@/components/BetaSettings';
import { CalendarSettings, DictationSettings, GlossarySettings, MeetingAutomationSettings, PostMeetingSettings, PrivacySettings, RecordingGuardSettings, TeamsMuteSettings, VoiceRecognitionSettings } from '@/components/ForkSettings';
import { AutoUpdateSettings } from '@/components/ForkUpdates'; // Fork: automatic update settings
import { useConfig } from '@/contexts/ConfigContext';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

// Tabs configuration — pure typography, no decorative tab icons
const TABS = [
  { value: 'general', label: 'General' },
  { value: 'recording', label: 'Recordings' },
  { value: 'Transcriptionmodels', label: 'Transcription' },
  { value: 'summaryModels', label: 'Summary' },
  { value: 'beta', label: 'Beta' }
] as const;

export default function SettingsPage() {
  const { transcriptModelConfig, setTranscriptModelConfig } = useConfig();
  const { theme, setTheme } = useTheme();

  // Animation state for tabs
  const [activeTab, setActiveTab] = useState('general');
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [underlineStyle, setUnderlineStyle] = useState({ left: 0, width: 0 });

  useEffect(() => {
    try {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab && TABS.some((t) => t.value === tab)) {
        setActiveTab(tab);
      }
    } catch {
      // Ignore URL parse errors
    }
  }, []);

  // Load saved transcript configuration on mount
  useEffect(() => {
    const loadTranscriptConfig = async () => {
      try {
        const config = await invoke('api_get_transcript_config') as any;
        if (config) {
          console.log('Loaded saved transcript config:', config);
          setTranscriptModelConfig({
            provider: config.provider || 'localWhisper',
            model: config.model || 'large-v3',
            apiKey: config.apiKey || null
          });
        }
      } catch (error) {
        console.error('Failed to load transcript config:', error);
      }
    };
    loadTranscriptConfig();
  }, [setTranscriptModelConfig]);

  // Update underline position when active tab changes
  useLayoutEffect(() => {
    const activeIndex = TABS.findIndex(tab => tab.value === activeTab);
    const activeTabElement = tabRefs.current[activeIndex];

    if (activeTabElement) {
      const { offsetLeft, offsetWidth } = activeTabElement;
      setUnderlineStyle({ left: offsetLeft, width: offsetWidth });
    }
  }, [activeTab]);

  return (
    <div className="h-full bg-background text-foreground flex flex-col">
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        <PageContainer className="space-y-6">
          <PageHeader
            title="Settings"
            actions={
              <Segmented
                value={theme === 'dark' ? 'dark' : 'light'}
                onChange={(v) => setTheme(v)}
                options={[
                  { value: 'light', label: <><Sun className="w-3.5 h-3.5" strokeWidth={1.5} />Light</> },
                  { value: 'dark', label: <><Moon className="w-3.5 h-3.5" strokeWidth={1.5} />Dark</> },
                ]}
              />
            }
          />

          {/* Tabs */}
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="bg-transparent relative rounded-none border-b border-border p-0 h-auto w-full justify-start gap-1 overflow-x-auto overflow-y-hidden no-scrollbar">
              {TABS.map((tab, index) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  ref={el => { tabRefs.current[index] = el }}
                  className="shrink-0 px-3 py-2.5 text-[13px] font-medium bg-transparent rounded-none border-0 data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none text-muted-foreground hover:text-foreground relative z-10 transition-colors"
                >
                  {tab.label}
                </TabsTrigger>
              ))}

              <motion.div
                className="absolute bottom-0 z-20 h-0.5 bg-foreground"
                layoutId="underline"
                style={{ left: underlineStyle.left, width: underlineStyle.width }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              />
            </TabsList>

            <TabsContent value="general">
              <PreferenceSettings />
              <MeetingAutomationSettings />
              <CalendarSettings />
              <DictationSettings />
              <PrivacySettings />
              <AutoUpdateSettings />
            </TabsContent>
            <TabsContent value="recording">
              <RecordingSettings />
              <TeamsMuteSettings />
              <RecordingGuardSettings />
            </TabsContent>
            <TabsContent value="Transcriptionmodels">
              <TranscriptSettings
                transcriptModelConfig={transcriptModelConfig}
                setTranscriptModelConfig={setTranscriptModelConfig}
              />
              <PostMeetingSettings />
              <GlossarySettings />
              <VoiceRecognitionSettings />
            </TabsContent>
            <TabsContent value="summaryModels">
              <SummaryModelSettings />
            </TabsContent>
            <TabsContent value="beta" className="mt-6">
              <BetaSettings />
            </TabsContent>
          </Tabs>
        </PageContainer>
      </div>
    </div>
  );
};
