"use client";

// Fork: button under the meeting transcript to resume recording into the same meeting.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { setContinueTarget } from './continueRecording';

interface ContinueButtonProps {
  meetingId: string;
  meetingTitle?: string;
}

export function ContinueButton({ meetingId, meetingTitle }: ContinueButtonProps) {
  const router = useRouter();
  const [starting, setStarting] = useState(false);

  const handleContinue = async () => {
    setStarting(true);
    try {
      await invoke('meeting_edit_can_continue', { meetingId });
      setContinueTarget({ id: meetingId, title: meetingTitle || 'Meeting' });
      sessionStorage.setItem('autoStartRecording', 'true');
      router.push('/');
    } catch (error) {
      toast.error('Cannot continue this meeting', { description: String(error) });
    } finally {
      setStarting(false);
    }
  };

  return (
    <button
      type="button"
      className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-400"
      disabled={starting}
      onClick={handleContinue}
      title="Start recording again and append new transcript and audio to this meeting"
    >
      {starting ? 'Starting…' : 'Continue recording'}
    </button>
  );
}
