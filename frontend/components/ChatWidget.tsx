'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNexusStore } from '@/lib/store';
import { AiChat } from './AiChat';

const DIALOG_ID = 'boiler-ai-assistant';

export function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const prevAiCountRef = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const { chatMessages, aiStatus } = useNexusStore();

  const closePanel = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => fabRef.current?.focus());
  }, []);

  const openPanel = () => {
    setUnread(0);
    setOpen(true);
  };

  /* Track new incident/report messages while the operator has the dialog closed. */
  useEffect(() => {
    const aiCount = chatMessages.filter(
      message => message.type === 'diagnosis' || message.type === 'shift_report',
    ).length;

    if (!open && aiCount > prevAiCountRef.current) {
      setUnread(unreadCount => unreadCount + aiCount - prevAiCountRef.current);
    }
    prevAiCountRef.current = aiCount;
  }, [chatMessages, open]);

  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    const focusInitial = window.setTimeout(() => {
      panel?.querySelector<HTMLElement>('.ai-close-button')?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePanel();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;

      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      )).filter(element => !element.hasAttribute('hidden'));
      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusInitial);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closePanel, open]);

  const isAnalyzing = aiStatus === 'analyzing';

  return (
    <>
      {open && (
        <div
          ref={panelRef}
          id={DIALOG_ID}
          className="chat-widget-panel"
          role="dialog"
          aria-modal="true"
          aria-label="BOILER-01 AI assistant"
        >
          <AiChat variant="floating" onClose={closePanel} />
        </div>
      )}

      {!open && (
        <button
          ref={fabRef}
          type="button"
          onClick={openPanel}
          aria-label="Open BOILER-01 AI assistant"
          aria-haspopup="dialog"
          aria-controls={DIALOG_ID}
          aria-expanded={false}
          className="chat-fab"
        >
          <img src="/logo.png" alt="" aria-hidden="true" className="chat-fab-logo" />

          {unread > 0 && (
            <span className="chat-fab-unread" aria-label={unread + ' unread AI updates'}>
              {unread}
            </span>
          )}

          {isAnalyzing && <span className="chat-fab-analyzing-dot" aria-label="AI is analyzing" />}
        </button>
      )}
    </>
  );
}
