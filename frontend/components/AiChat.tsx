'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { AlertCircle, BookOpen, Check, CheckCircle, ChevronLeft, ChevronRight, Cpu, FileText, Flag, FlaskConical, HelpCircle, Loader2, MessageSquareText, MoreHorizontal, RefreshCw, SearchX, Send, ShieldAlert, Upload, Wrench, X } from 'lucide-react';
import { useNexusStore } from '@/lib/store';
import { usePublish } from '@/lib/publishContext';
import { formatRich, preprocessMessage, normalizeToString } from '@/lib/utils';
import type { ChatMessage, DiagnosisPayload, AiResponsePayload } from '@/types/telemetry';

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'var(--sev-critical)', high: 'var(--sev-high)', warning: 'var(--sev-warning)',
  medium: 'var(--sev-medium)', low: 'var(--sev-low)', normal: 'var(--sev-normal)',
};

const AI_FEEDBACK_TOPIC = 'factory/pumphouse4/boiler/unit01/ai/feedback';

type UploadState = 'idle' | 'uploading' | 'done' | 'error';
interface KbDoc { filename: string; doc_id: string; chunks_stored?: number; }

interface AiChatProps {
  variant?: 'panel' | 'floating';
  onClose?: () => void;
}

export function AiChat({ variant = 'panel', onClose }: AiChatProps) {
  const publish = usePublish();
  const { chatMessages, aiStatus, addChatMessage, tags, anomalyScore, mode, lastTelemetryAt } = useNexusStore();
  const [input, setInput] = useState('');
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [thinkingDots, setThinkingDots] = useState('');
  const [chipsScrollLeft, setChipsScrollLeft] = useState(0);
  const [chipsMaxScroll, setChipsMaxScroll] = useState(0);
  const [chipsScrollable, setChipsScrollable] = useState(false);
  const [morePromptsOpen, setMorePromptsOpen] = useState(false);
  const [uploadState, setUploadState] = useState<UploadState>('idle');
  const [uploadLabel, setUploadLabel] = useState('');
  const [kbDocs, setKbDocs] = useState<KbDoc[]>([]);
  const [kbOpen, setKbOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const phaseTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const showThinking = chatMessages.some(m => m.id === 'thinking');

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  // Auto-scroll messages
  useEffect(() => {
    if (messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }
  }, [chatMessages]);

  // Compact analyzing indicator
  useEffect(() => {
    if (showThinking) {
      phaseTimerRef.current = setInterval(() => {
        setThinkingDots(d => d.length >= 3 ? '' : d + '.');
      }, 900);
    } else {
      if (phaseTimerRef.current) clearInterval(phaseTimerRef.current);
    }
    return () => { if (phaseTimerRef.current) clearInterval(phaseTimerRef.current); };
  }, [showThinking]);

  // Chips overflow detection
  useEffect(() => {
    const el = chipsRef.current;
    if (!el) return;
    const check = () => {
      setChipsScrollable(el.scrollWidth > el.clientWidth + 4);
      setChipsMaxScroll(Math.max(0, el.scrollWidth - el.clientWidth));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Knowledge base: fetch loaded manuals from RAG server
  const fetchKbDocs = useCallback(async () => {
    try {
      const resp = await fetch('/api/rag-docs');
      if (!resp.ok) return;
      const data = await resp.json();
      setKbDocs(data.documents ?? []);
    } catch { /* RAG server offline — silently skip */ }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchKbDocs(); }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchKbDocs]);

  const handleFileUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setUploadState('uploading');
    setUploadLabel(file.name.length > 22 ? file.name.slice(0, 20) + '…' : file.name);

    const form = new FormData();
    form.append('file', file);

    try {
      const resp = await fetch('/api/upload-pdf', { method: 'POST', body: form });
      const data = await resp.json();

      if (!resp.ok) {
        setUploadState('error');
        setUploadLabel(data.error ?? 'Upload failed');
        addChatMessage({
          id: `sys-${Date.now()}`,
          type: 'ai',
          content: `Failed to ingest **${file.name}**: ${data.error ?? 'Unknown error'}`,
          timestamp: new Date().toLocaleTimeString(),
        });
      } else {
        setUploadState('done');
        setUploadLabel(`${file.name} (${data.chunks_stored} chunks)`);
        addChatMessage({
          id: `sys-${Date.now()}`,
          type: 'ai',
          content: `Manual ingested: **${data.filename}** — ${data.chunks_stored} chunks stored in the knowledge base. You can now ask questions about it.`,
          timestamp: new Date().toLocaleTimeString(),
        });
        fetchKbDocs();
        setKbOpen(true);
      }
    } catch {
      setUploadState('error');
      setUploadLabel('RAG server offline');
      addChatMessage({
        id: `sys-${Date.now()}`,
        type: 'ai',
        content: 'Could not reach the RAG server. Make sure `rag_server.py` is running on port 8001.',
        timestamp: new Date().toLocaleTimeString(),
      });
    }

    setTimeout(() => { setUploadState('idle'); setUploadLabel(''); }, 4000);
  }, [addChatMessage, fetchKbDocs]);

  const sendMessage = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    addChatMessage({ id: `user-${Date.now()}`, type: 'user', content: text, timestamp: new Date().toLocaleTimeString() });
    setInput('');
    publish('factory/pumphouse4/boiler/unit01/ai/question', { question: text, timestamp: new Date().toISOString() });
    addChatMessage({ id: 'thinking', type: 'thinking', content: '', timestamp: '' });
  }, [input, addChatMessage, publish]);

  const sendQuick = (q: string) => {
    setInput(q);
    setTimeout(() => {
      addChatMessage({ id: `user-${Date.now()}`, type: 'user', content: q, timestamp: new Date().toLocaleTimeString() });
      publish('factory/pumphouse4/boiler/unit01/ai/question', { question: q, timestamp: new Date().toISOString() });
      addChatMessage({ id: 'thinking', type: 'thinking', content: '', timestamp: '' });
      setInput('');
    }, 0);
  };

  const sendShiftReport = () => {
    addChatMessage({ id: `user-${Date.now()}`, type: 'user', content: 'Generate the end-of-shift report', timestamp: new Date().toLocaleTimeString() });
    publish('factory/pumphouse4/boiler/unit01/ai/question', { type: 'shift_report', timestamp: new Date().toISOString() });
    addChatMessage({ id: 'thinking', type: 'thinking', content: '', timestamp: '' });
  };

  function scrollChips(dir: number) {
    chipsRef.current?.scrollBy({ left: dir * 140, behavior: 'smooth' });
  }

  function updateChipsScroll() {
    const element = chipsRef.current;
    if (!element) return;
    setChipsScrollLeft(element.scrollLeft);
    setChipsMaxScroll(Math.max(0, element.scrollWidth - element.clientWidth));
  }

  const isFault = mode === 'FAULT' || mode === 'CRITICAL';
  const isDegrading = !isFault && mode !== 'NORMAL';
  const primaryQuickPrompts = isFault
    ? [
        ['Explain active alarm', 'Explain the active alarm using current sensor values, configured limits, and the most relevant evidence.'],
        ['Show trip limits', 'Show the relevant trip limits and the current measured values.'],
        ['Safe verification', 'List safe verification steps for the current fault. Do not recommend a control change.'],
      ]
    : isDegrading
      ? [
          ['Explain deviation', 'Explain the current deviation from normal operating baseline using live telemetry.'],
          ['Show evidence', 'Show the measured evidence, baseline differences, and trend behind the current condition.'],
          ['Maintenance risk', 'Assess maintenance risk from the current condition and list the safest next checks.'],
        ]
      : [
          ['Health check', 'Run a current health check on the boiler. Call out only measured concerns.'],
          ['Shift trend', 'Summarize the current-shift telemetry trend and any meaningful deviations from baseline.'],
          ['OEE status', 'Calculate current shift OEE and show availability, thermal performance, and quality factors.'],
        ];
  const secondaryQuickPrompts = isFault
    ? [
        ['Compare baseline', 'Compare current live telemetry with the normal operating baseline and identify the largest deviations.'],
        ['Estimate near-term risk', 'Estimate the near-term equipment risk from current telemetry and explain the uncertainty.'],
        ['Shift report', 'Generate the end-of-shift report.'],
      ]
    : [
        ['Compare baseline', 'Compare current live telemetry against normal operating baseline and call out deviations.'],
        ['Estimate near-term risk', 'Estimate the near-term equipment risk from live telemetry, evidence, and uncertainty.'],
        ['Maintenance priority', 'What should the maintenance team prioritize this week, in order?'],
      ];

  const atStart = chipsScrollLeft <= 4;
  const atEnd = chipsScrollLeft >= chipsMaxScroll - 4;
  const livePressure = tags?.steam_pressure;
  const liveEfficiency = tags?.efficiency;
  const pressureTone = livePressure == null ? 'neutral' : livePressure > 13 ? 'crit' : livePressure > 12 ? 'warn' : 'ok';
  const efficiencyTone = liveEfficiency == null ? 'neutral' : liveEfficiency < 75 ? 'crit' : liveEfficiency < 82 ? 'warn' : 'ok';
  const pressureText = livePressure == null ? '--' : `${livePressure.toFixed(1)} bar`;
  const efficiencyText = liveEfficiency == null ? '--' : `${liveEfficiency.toFixed(1)}%`;
  const telemetryAge = lastTelemetryAt == null ? null : Math.max(0, currentTime - lastTelemetryAt);
  const telemetryText = telemetryAge == null
    ? 'Waiting for data'
    : telemetryAge < 5000
      ? 'Live now'
      : telemetryAge < 60000
        ? `${Math.floor(telemetryAge / 1000)}s ago`
        : 'Stale';
  const telemetryTone = telemetryAge == null || telemetryAge >= 60000
    ? 'crit'
    : telemetryAge >= 15000
      ? 'warn'
      : 'ok';
  const modeTone = mode === 'NORMAL' ? 'ok' : isFault ? 'crit' : 'warn';

  return (
    <div className={`ai-chat-shell ${aiStatus === 'analyzing' ? 'ai-chat-shell-active' : ''} ${variant === 'floating' ? 'ai-chat-shell-floating' : ''}`}>
      <div className="ai-chat-card">

        {/* Header */}
        <div className="ai-widget-header">
          <div className="ai-widget-identity">
            <div className="ai-widget-icon"><Cpu size={15} strokeWidth={2.2} /></div>
            <div>
              <div className="ai-widget-title">Nexus AI</div>
              <div className="ai-header-context">BOILER-01 · advisory assistant</div>
            </div>
          </div>
          <div className="ai-header-actions">
            <div className={`ai-assistant-status ${aiStatus === 'analyzing' ? 'is-analyzing' : 'is-ready'}`}>
              {aiStatus === 'analyzing' ? <RefreshCw size={12} aria-hidden="true" /> : <span className="ai-status-dot" aria-hidden="true" />}
              <span>{aiStatus === 'analyzing' ? 'Analyzing' : 'AI ready'}</span>
            </div>
            {onClose && (
              <button type="button" className="ai-close-button" onClick={onClose} aria-label="Close AI assistant" title="Close AI assistant">
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="ai-shimmer-line" />

        <div className="ai-live-context" aria-label="Live boiler context">
          <LiveContextItem label="Unit" value="BOILER-01" tone="neutral" />
          <LiveContextItem label="Mode" value={mode} tone={modeTone} />
          <LiveContextItem label="Telemetry" value={telemetryText} tone={telemetryTone} />
          <LiveContextItem label="PRS" value={pressureText} tone={pressureTone} />
          <LiveContextItem label="EFF" value={efficiencyText} tone={efficiencyTone} />
          <LiveContextItem label="ANOM" value={`${anomalyScore}%`} tone={anomalyScore > 70 ? 'crit' : anomalyScore > 30 ? 'warn' : 'ok'} />
        </div>

        {/* Messages */}
        <div ref={messagesRef} className="ai-messages-area hide-scrollbar">
          {chatMessages.map((msg, index) => {
            const priorUser = [...chatMessages.slice(0, index)].reverse().find((m) => m.type === 'user');
            return (
              <ChatBubble
                key={msg.id}
                msg={msg}
                priorQuestion={priorUser?.content || ''}
                thinkingDots={thinkingDots}
              />
            );
          })}
        </div>

        {/* Knowledge Base panel */}
        <div className="ai-kb-drawer">
          <button
            onClick={() => setKbOpen(o => !o)}
            className="ai-kb-toggle"
            title="Manual knowledge base"
          >
            <BookOpen size={13} />
            <span>Manuals</span>
            {kbDocs.length > 0 && (
              <span className="ai-kb-count">{kbDocs.length}</span>
            )}
            <span style={{ marginLeft: 'auto', fontSize: 10, opacity: 0.5 }}>{kbOpen ? 'Hide' : 'Show'}</span>
          </button>
          {kbOpen && (
            <div style={{ padding: '0 14px 8px' }}>
              {kbDocs.length === 0 ? (
                <p style={{ fontSize: 11, color: 'var(--tx-muted)', fontStyle: 'italic', margin: '2px 0 0' }}>
                  No manuals loaded — upload a PDF to ground answers in your documentation.
                </p>
              ) : kbDocs.map(doc => (
                <div key={doc.doc_id} style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0',
                  borderBottom: '1px solid var(--ai-bubble-bd)',
                }}>
              <FileText size={13} style={{ flexShrink: 0, color: 'var(--accent-text)' }} />
                  <span style={{ fontSize: 11, color: 'var(--tx-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {doc.filename}
                  </span>
                  {doc.chunks_stored != null && (
                    <span style={{
                      flexShrink: 0, fontSize: 10, padding: '1px 5px', borderRadius: 4,
                      background: 'rgba(74,222,128,0.1)', color: 'var(--sev-ok)', border: '1px solid rgba(74,222,128,0.2)',
                    }}>{doc.chunks_stored} chunks</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick chips */}
        <div className="ai-quick-prompts" style={{ padding: '8px 14px 6px', background: 'var(--ai-msg-bg)', borderTop: '1px solid var(--ai-bubble-bd)' }}>
          {chipsScrollable && !atStart && (
            <button type="button" className="ai-chip-scroll ai-chip-scroll-left" onClick={() => scrollChips(-1)} aria-label="Show earlier quick prompts"><ChevronLeft size={16} /></button>
          )}
          {chipsScrollable && !atEnd && (
            <>
              <div className="ai-chip-fade" />
              <button type="button" className="ai-chip-scroll ai-chip-scroll-right" onClick={() => scrollChips(1)} aria-label="Show later quick prompts"><ChevronRight size={16} /></button>
            </>
          )}
          <div ref={chipsRef} className="flex gap-2 overflow-x-auto hide-scrollbar" onScroll={updateChipsScroll}>
            {primaryQuickPrompts.map(([label, q]) => (
              <button key={label} className="ai-chip" onClick={() => sendQuick(q)}>{label}</button>
            ))}
            <button className="ai-chip ai-chip-more" onClick={() => setMorePromptsOpen(o => !o)} title="More quick prompts" aria-expanded={morePromptsOpen}>
              <MoreHorizontal size={14} />
              <span>More</span>
            </button>
          </div>
          {morePromptsOpen && (
            <div className="ai-more-prompts">
              {secondaryQuickPrompts.map(([label, q]) => (
                <button key={label} onClick={() => { sendQuick(q); setMorePromptsOpen(false); }}>{label}</button>
              ))}
              <button onClick={() => { sendShiftReport(); setMorePromptsOpen(false); }}>Shift report</button>
            </div>
          )}
        </div>

        {/* Input */}
        <div style={{ padding: '8px 14px 12px', background: 'var(--ai-msg-bg)' }}>
          <div className="ai-input-wrap">
            <textarea
              rows={1}
              placeholder="Ask about the plant…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
            />
            {variant !== 'floating' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf"
                  style={{ display: 'none' }}
                  onChange={handleFileUpload}
                />
                <button
                  type="button"
                  className="ai-upload-button"
                  data-state={uploadState}
                  title="Upload boiler manual (PDF)"
                  aria-label="Upload boiler manual PDF"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadState === 'uploading'}
                >
                  {uploadState === 'uploading' ? <Loader2 size={15} className="spin-icon" /> : uploadState === 'done' ? <CheckCircle size={15} /> : uploadState === 'error' ? <AlertCircle size={15} /> : <Upload size={15} />}
                </button>
              </>
            )}
            <button className="ai-send-btn" onClick={sendMessage} disabled={!input.trim()} aria-label="Send message" title="Send message">
              <Send size={15} strokeWidth={2.4} />
            </button>
          </div>
          {/* Upload status label */}
          {variant !== 'floating' && uploadLabel && (
            <p style={{
              textAlign: 'center',
              marginTop: 4,
              fontSize: 10,
              color: uploadState === 'error' ? 'var(--sev-critical)' : uploadState === 'done' ? 'var(--sev-ok)' : 'var(--sev-amber)',
              transition: 'color 0.18s ease',
            }}>
              {uploadState === 'uploading' && 'Ingesting '}
              {uploadState === 'done' && 'Stored '}
              {uploadState === 'error' && 'Error '}
              {uploadLabel}
            </p>
          )}

        </div>
      </div>
    </div>
  );
}

function LiveContextItem({ label, value, tone }: { label: string; value: string; tone: 'ok' | 'warn' | 'crit' | 'neutral' }) {
  const color = tone === 'ok' ? 'var(--sev-ok)' : tone === 'warn' ? 'var(--sev-amber)' : tone === 'crit' ? 'var(--sev-bad)' : 'var(--tx-secondary)';
  return (
    <div className="ai-live-context-item">
      <span>{label}</span>
      <strong style={{ color }}>{value}</strong>
    </div>
  );
}

function AiAvatar() {
  return (
    <div className="ai-avatar">
      <Cpu size={14} strokeWidth={2.2} />
    </div>
  );
}

function stringifyFeedbackAnswer(msg: ChatMessage) {
  if (msg.content) return msg.content;
  if (msg.data) return JSON.stringify(msg.data);
  return '';
}

function ChatBubble({
  msg,
  priorQuestion,
  thinkingDots,
}: {
  msg: ChatMessage;
  priorQuestion: string;
  thinkingDots: string;
}) {
  const publish = usePublish();
  const { mode, anomalyScore } = useNexusStore();
  const [feedbackSent, setFeedbackSent] = useState<string | null>(null);
  const canSendFeedback = Boolean(priorQuestion) && !['user', 'thinking'].includes(msg.type);

  const sendFeedback = (feedbackType: 'wrong' | 'unsafe' | 'missing_evidence' | 'unclear' | 'custom', note = '') => {
    if (!canSendFeedback) return;
    publish(AI_FEEDBACK_TOPIC, {
      feedback_type: feedbackType,
      question: priorQuestion,
      answer: stringifyFeedbackAnswer(msg),
      answer_type: msg.type,
      message_id: msg.id,
      note,
      timestamp: new Date().toISOString(),
      context: {
        mode,
        anomaly_score: anomalyScore,
      },
    });
    setFeedbackSent(feedbackType);
  };

  if (msg.type === 'thinking') {
    return (
      <div className="flex items-start gap-2 slide-in min-w-0">
        <AiAvatar />
        <div className="ai-bubble ai-thinking-card ai-thinking-compact">
          <span className="ai-thinking-dot" />
          <span>Analyzing live telemetry{thinkingDots}</span>
        </div>
      </div>
    );
  }

  if (msg.type === 'user') {
    return (
      <div className="flex justify-end slide-in">
        <div className="user-bubble">{msg.content}</div>
      </div>
    );
  }

  if (msg.type === 'diagnosis') {
    return (
      <div className="flex items-start gap-2 slide-in min-w-0">
        <AiAvatar />
        <div style={{ flex: 1, minWidth: 0 }}>
          <DiagnosisCard data={msg.data as DiagnosisPayload} ts={msg.timestamp} />
          <FeedbackControls canSend={canSendFeedback} sent={feedbackSent} onSend={sendFeedback} />
        </div>
      </div>
    );
  }

  if (msg.type === 'shift_report') {
    return (
      <div className="flex items-start gap-2 slide-in min-w-0">
        <AiAvatar />
        <div style={{ flex: 1, minWidth: 0 }}>
          <ShiftReportCard data={msg.data as AiResponsePayload} ts={msg.timestamp} />
          <FeedbackControls canSend={canSendFeedback} sent={feedbackSent} onSend={sendFeedback} />
        </div>
      </div>
    );
  }

  if (msg.type === 'what_if') {
    return (
      <div className="flex items-start gap-2 slide-in min-w-0">
        <AiAvatar />
        <div style={{ flex: 1, minWidth: 0 }}>
          <WhatIfCard data={msg.data as AiResponsePayload} ts={msg.timestamp} />
          <FeedbackControls canSend={canSendFeedback} sent={feedbackSent} onSend={sendFeedback} />
        </div>
      </div>
    );
  }

  if (msg.type === 'maintenance_priorities') {
    return (
      <div className="flex items-start gap-2 slide-in min-w-0">
        <AiAvatar />
        <div style={{ flex: 1, minWidth: 0 }}>
          <MaintenancePrioritiesCard data={msg.data as AiResponsePayload} ts={msg.timestamp} />
          <FeedbackControls canSend={canSendFeedback} sent={feedbackSent} onSend={sendFeedback} />
        </div>
      </div>
    );
  }

  if (msg.type === 'learning_feedback') {
    const data = msg.data as AiResponsePayload | undefined;
    const status = data?.status ?? (data?.accepted === false ? 'rejected' : 'candidate');
    const statusLabel = status === 'active'
      ? 'Validated and active'
      : status === 'rejected'
        ? 'Not activated'
        : 'Awaiting expert review';
    const message = data?.answer || msg.content || 'Feedback update received.';
    return (
      <div className={`ai-learning-feedback is-${status} slide-in`} role="status">
        <div className="ai-learning-feedback-icon">
          {status === 'active' ? <Check size={15} strokeWidth={2.8} /> : status === 'rejected' ? <X size={15} strokeWidth={2.8} /> : <AlertCircle size={15} strokeWidth={2.4} />}
        </div>
        <div>
          <div className="ai-learning-feedback-title">Learning feedback · {statusLabel}</div>
          <p>{message}</p>
          {(data?.rule_id != null || data?.source) && (
            <span className="ai-learning-feedback-meta">
              {data?.rule_id != null ? 'Rule #' + data.rule_id : 'Expert review'}{data?.source ? ' · ' + data.source : ''}
            </span>
          )}
        </div>
      </div>
    );
  }

  // AI message — rendered as rich markdown.
  const displayContent = preprocessMessage(msg.content);
  const allLines = displayContent.split('\n').filter(l => l.trim());

  return (
    <div className="flex items-start gap-2 slide-in min-w-0">
      <AiAvatar />
      <div className="ai-bubble ai-rich-msg">
        {allLines.map((line, i) => {
          const isBullet = /^[-*•]\s/.test(line) || /^\d+\.\s/.test(line);
          const isHeader = /^#{1,3}\s/.test(line);
          return (
            <div
              key={i}
              className={isBullet ? 'ai-bullet-line' : isHeader ? 'ai-header-line' : 'ai-para-line'}
              style={{ marginBottom: i < allLines.length - 1 ? (isHeader ? 8 : isBullet ? 3 : 7) : 0 }}
              dangerouslySetInnerHTML={{
                __html: formatRich(line)
              }}
            />
          );
        })}
        <p className="bubble-time">Nexus AI · {msg.timestamp}</p>
        <FeedbackControls canSend={canSendFeedback} sent={feedbackSent} onSend={sendFeedback} />
      </div>
    </div>
  );
}

function FeedbackControls({
  canSend,
  sent,
  onSend,
}: {
  canSend: boolean;
  sent: string | null;
  onSend: (feedbackType: 'wrong' | 'unsafe' | 'missing_evidence' | 'unclear' | 'custom', note?: string) => void;
}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customNote, setCustomNote] = useState('');

  if (!canSend) return null;
  if (sent) {
    return <div className="ai-feedback-sent">{sent === 'custom' ? 'Feedback sent' : 'Flag sent'}</div>;
  }

  const submitCustom = () => {
    const note = customNote.trim();
    if (!note) return;
    onSend('custom', note);
    setCustomNote('');
    setCustomOpen(false);
  };

  return (
    <div className="ai-feedback-block" aria-label="AI answer feedback">
      <div className="ai-feedback-row">
        <button
          type="button"
          className="ai-feedback-trigger"
          aria-expanded={feedbackOpen}
          onClick={() => {
            const next = !feedbackOpen;
            setFeedbackOpen(next);
            if (!next) setCustomOpen(false);
          }}
        >
          <Flag size={14} />
          <span>Report answer</span>
        </button>
      </div>
      {feedbackOpen && (
        <div className="ai-feedback-actions">
          <button type="button" onClick={() => onSend('wrong')}><Flag size={14} />Wrong</button>
          <button type="button" onClick={() => onSend('missing_evidence')}><SearchX size={14} />Missing evidence</button>
          <button type="button" className="is-unsafe" onClick={() => onSend('unsafe')}><ShieldAlert size={14} />Unsafe</button>
          <button type="button" onClick={() => onSend('unclear')}><HelpCircle size={14} />Unclear</button>
          <button type="button" onClick={() => setCustomOpen(open => !open)}><MessageSquareText size={14} />Add note</button>
        </div>
      )}
      {customOpen && (
        <div className="ai-custom-feedback">
          <textarea
            rows={1}
            maxLength={280}
            value={customNote}
            placeholder="How should similar boiler answers change?"
            onChange={(e) => setCustomNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitCustom();
              }
              if (e.key === 'Escape') {
                setCustomOpen(false);
                setCustomNote('');
              }
            }}
          />
          <button type="button" className="ai-custom-feedback-cancel" onClick={() => { setCustomOpen(false); setCustomNote(''); }} aria-label="Cancel custom feedback">
            <X size={12} />
          </button>
          <button type="button" className="ai-custom-feedback-send" onClick={submitCustom} disabled={!customNote.trim()} aria-label="Send custom feedback">
            <Send size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Safely converts any LLM output value (string | object | array) to a displayable string. */
function parseNumericValue(value: number | string | undefined): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const match = value.match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function formatBaselineDelta(value: number | string | undefined, baseline: number | string | undefined): { label: string; percent: number } | null {
  const current = parseNumericValue(value);
  const base = parseNumericValue(baseline);
  if (current == null || base == null || base === 0) return null;
  const delta = current - base;
  const percent = (delta / Math.abs(base)) * 100;
  const sign = delta >= 0 ? '+' : '';
  return {
    label: `${sign}${percent.toFixed(1)}% vs baseline`,
    percent,
  };
}

function DiagnosisCard({ data, ts }: { data: DiagnosisPayload; ts: string }) {
  if (!data) return null;
  const severity = (data.severity || 'warning').toLowerCase();
  const badgeBg = SEVERITY_BADGE[severity] || 'var(--sev-warning)';
  const confidence = data.confidence != null ? (data.confidence <= 1 ? data.confidence * 100 : data.confidence) : null;
  const primarySensor = data.deviated_sensors?.[0];
  const deviation = primarySensor ? formatBaselineDelta(primarySensor.value, primarySensor.baseline) : null;
  const sensors = data.deviated_sensors || [];

  return (
    <article className="ai-incident-card">
      <div className="ai-incident-header">
        <div>
          <div className="ai-incident-title">
            <AlertCircle size={14} color={badgeBg} />
            <span>AI incident assessment</span>
          </div>
          <div className="ai-incident-meta">
            <span className="ai-severity-badge" style={{ background: badgeBg }}>{severity}</span>
            {confidence != null && <span className="ai-card-meta">Model confidence {confidence.toFixed(0)}%</span>}
            <span className="ai-card-meta">Received {ts}</span>
          </div>
        </div>
      </div>
      <div className="ai-incident-body">
        <section className="ai-incident-section">
          <h4>Assessment</h4>
          <p className="ai-incident-cause">{data.probable_cause || 'Boiler anomaly detected'}</p>
          {data.explanation && <p>{normalizeToString(data.explanation)}</p>}
        </section>

        <section className="ai-incident-section">
          <h4>Measured evidence</h4>
          {deviation && (
            <div className="ai-deviation-strip">
              <div>
                <span>Largest deviation</span>
                <strong>{primarySensor?.sensor || primarySensor?.tag || 'Sensor'}</strong>
              </div>
              <div className="ai-deviation-bar"><i style={{ width: Math.min(Math.abs(deviation.percent), 100) + '%', background: badgeBg }} /></div>
              <b style={{ color: badgeBg }}>{deviation.label}</b>
            </div>
          )}
          {sensors.length > 0 ? (
            <div className="ai-sensor-list">
              {sensors.map((sensor, index) => {
                const sensorSeverity = (sensor.severity || severity).toLowerCase();
                const sensorColor = SEVERITY_BADGE[sensorSeverity] || badgeBg;
                return (
                  <div key={index} className="ai-sensor-row">
                    <span className="ai-sensor-name">{sensor.sensor || sensor.tag || 'Unknown sensor'}</span>
                    <span className="ai-sensor-value">{sensor.value ?? '--'}</span>
                    <span className="ai-sensor-baseline">Normal: {sensor.baseline ?? 'not supplied'}</span>
                    <span className="ai-sensor-severity" style={{ color: sensorColor }}>{sensorSeverity}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="ai-incident-empty">No deviated sensor values were included with this diagnosis.</p>
          )}
        </section>

        <section className="ai-incident-section ai-incident-uncertainty">
          <h4>Uncertainty &amp; context</h4>
          <p>{confidence != null ? 'Confidence is a model estimate, not confirmation.' : 'No confidence estimate was supplied with this diagnosis.'}</p>
          {data.pattern_note
            ? <p>Historical context: {normalizeToString(data.pattern_note)}</p>
            : <p>No historical-pattern note or trend window was supplied with this diagnosis.</p>}
        </section>

        <section className="ai-incident-section ai-incident-action">
          <h4>Safe next check</h4>
          {data.recommended_action != null
            ? <p>{normalizeToString(data.recommended_action)}</p>
            : <p>Verify the measured values and follow the approved site procedure before taking action.</p>}
        </section>
      </div>
      <footer className="ai-incident-footer">
        Source: AI diagnosis response · received {ts} · Verify against approved operating procedure before action.
      </footer>
    </article>
  );
}

function ShiftReportCard({ data, ts }: { data: AiResponsePayload; ts: string }) {
  if (!data) return null;
  const alerts = data.alerts || {};
  const totalAlerts = (alerts.CRITICAL || 0) + (alerts.HIGH || 0) + (alerts.WARNING || 0) + (alerts.LOW || 0);
  const eff = data.efficiency || {};
  const effDelta = eff.start != null && eff.end != null ? (eff.end - eff.start) : null;
  const effDeltaStr = effDelta == null ? '--' : (effDelta >= 0 ? '+' : '') + effDelta.toFixed(1) + '%';
  const effColor = effDelta == null ? 'var(--tx-secondary)' : effDelta >= -0.5 ? 'var(--sev-ok)' : 'var(--sev-bad)';
  const status = (data.overall_status || 'fair').toLowerCase();
  const sColor = status === 'good' ? 'var(--sev-normal)' : status === 'poor' ? 'var(--sev-critical)' : 'var(--sev-warning)';

  return (
    <div style={{ background: 'var(--bg-ai)', borderRadius: '12px 12px 12px 4px', overflow: 'hidden', border: '1px solid var(--ai-bubble-bd)', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.5)' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--ai-bubble-bd)', background: 'var(--ai-chip-bg)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FileText size={14} color="var(--accent)" />
          <span style={{ fontWeight: 700, color: 'var(--accent-text)', fontSize: 13 }}>End-of-Shift Report</span>
        </div>
        <span style={{ background: sColor, color: 'var(--on-sev-text)', fontSize: 9, padding: '2px 9px', borderRadius: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{status}</span>
      </div>
      <div style={{ padding: '12px 16px' }}>
        {data.summary && <p style={{ fontSize: 12, color: 'var(--tx-label)', lineHeight: 1.6, marginBottom: 10 }} dangerouslySetInnerHTML={{ __html: formatRich(String(data.summary)) }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 6, marginBottom: 10 }}>
          {[
            ['Uptime', data.uptime_pct != null ? data.uptime_pct.toFixed(1) + '%' : '--', 'var(--sev-ok)'],
            ['Anomalies', data.anomaly_events != null ? String(data.anomaly_events) : '--', 'var(--sev-amber)'],
            ['Alerts', String(totalAlerts), totalAlerts > 0 ? 'var(--sev-bad)' : 'var(--sev-ok)'],
            ['Eff. Δ', effDeltaStr, effColor],
          ].map(([label, value, color]) => (
            <div key={label} style={{ background: 'var(--ai-chip-bg)', border: '1px solid var(--ai-bubble-bd)', borderRadius: 8, padding: '8px 10px', textAlign: 'center' }}>
              <div className="digit" style={{ fontSize: 15, fontWeight: 700, color }}>{value}</div>
              <div style={{ fontSize: 9, color: 'var(--tx-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 2 }}>{label}</div>
            </div>
          ))}
        </div>
        {data.highlights && data.highlights.length > 0 && (
          <>
            <div style={{ fontSize: 9, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700, marginBottom: 3 }}>Shift Highlights</div>
            <div style={{ marginBottom: 10 }}>
              {data.highlights.map((h, i) => <div key={i} style={{ display: 'flex', gap: 7, fontSize: 11.5, color: 'var(--tx-label)', lineHeight: 1.5, padding: '2px 0' }}><span style={{ color: 'var(--accent)', flexShrink: 0 }}>◆</span><span dangerouslySetInnerHTML={{ __html: formatRich(String(h)) }} /></div>)}
            </div>
          </>
        )}
        {data.follow_ups && data.follow_ups.length > 0 && (
          <div style={{ background: 'var(--ai-think-bg)', border: '1px solid var(--ai-bubble-bd)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 9, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700, marginBottom: 3 }}>Recommended Follow-ups</div>
            {data.follow_ups.map((f, i) => <div key={i} style={{ display: 'flex', gap: 7, fontSize: 11.5, color: 'var(--tx-label)', lineHeight: 1.5, padding: '2px 0' }}><span style={{ color: 'var(--accent)', flexShrink: 0 }}>→</span><span dangerouslySetInnerHTML={{ __html: formatRich(String(f)) }} /></div>)}
          </div>
        )}
      </div>
      <div style={{ padding: '7px 16px', background: 'var(--ai-chip-bg)', borderTop: '1px solid var(--ai-bubble-bd)', fontSize: 10, color: 'var(--tx-muted)' }}>
        {data.shift_label ? `${data.shift_label} · ${data.shift_duration || ''} elapsed` : `Shift window: ${data.shift_duration || '--'}`} • Generated by Nexus AI • {ts}
      </div>
    </div>
  );
}

function WhatIfCard({ data, ts }: { data: AiResponsePayload; ts: string }) {
  if (!data) return null;
  const riskColors: Record<string, string> = { low: 'var(--sev-normal)', medium: 'var(--sev-warning)', high: 'var(--sev-high)', critical: 'var(--sev-critical)' };
  const risk = (data.risk_level || 'medium').toLowerCase();
  const rc = riskColors[risk] || 'var(--sev-warning)';

  return (
    <div style={{ background: 'var(--bg-ai)', borderRadius: '12px 12px 12px 4px', overflow: 'hidden', border: '1px solid var(--ai-bubble-bd)', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.5)' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--ai-bubble-bd)', background: 'var(--ai-chip-bg)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FlaskConical size={14} color="var(--accent)" />
          <span style={{ fontWeight: 700, color: 'var(--accent-text)', fontSize: 13 }}>What-If Simulation</span>
        </div>
        <span style={{ background: rc, color: 'var(--on-sev-text)', fontSize: 9, padding: '2px 9px', borderRadius: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{risk} risk</span>
      </div>
      <div style={{ padding: '12px 16px' }}>
        {data.scenario && <p style={{ fontSize: 11, color: 'var(--tx-muted)', fontStyle: 'italic', marginBottom: 8 }}>Scenario: <span dangerouslySetInnerHTML={{ __html: formatRich(String(data.scenario)) }} /></p>}
        {data.summary && <p style={{ fontSize: 12, color: 'var(--tx-label)', lineHeight: 1.6, marginBottom: 10 }} dangerouslySetInnerHTML={{ __html: formatRich(String(data.summary)) }} />}
        {data.steps && data.steps.length > 0 && (
          <>
            <div style={{ fontSize: 9, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700, marginBottom: 3 }}>Consequence Chain</div>
            <div style={{ marginBottom: 10 }}>
              {data.steps.map((s, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, padding: '5px 0' }}>
                  <div style={{ flexShrink: 0, width: 20, height: 20, borderRadius: '50%', background: 'var(--ai-user-bg)', border: '1px solid var(--accent)', color: 'var(--accent-text)', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>{s.step || i + 1}</div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                    <span style={{ color: 'var(--accent-text)', fontWeight: 600 }} dangerouslySetInnerHTML={{ __html: formatRich(String(s.event || '')) }} />
                    {s.consequence && <><br /><span style={{ color: 'var(--tx-secondary)' }}>→ <span dangerouslySetInnerHTML={{ __html: formatRich(String(s.consequence)) }} /></span></>}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        {data.operator_actions && data.operator_actions.length > 0 && (
          <div style={{ background: 'var(--ai-think-bg)', border: '1px solid var(--ai-bubble-bd)', borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 9, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700, marginBottom: 3 }}>Operator Actions</div>
            {data.operator_actions.map((a, i) => <div key={i} style={{ display: 'flex', gap: 7, fontSize: 11.5, color: 'var(--tx-label)', lineHeight: 1.5, padding: '2px 0' }}><span style={{ color: 'var(--accent)', flexShrink: 0 }}>→</span><span dangerouslySetInnerHTML={{ __html: formatRich(String(a)) }} /></div>)}
          </div>
        )}
      </div>
      <div style={{ padding: '7px 16px', background: 'var(--ai-chip-bg)', borderTop: '1px solid var(--ai-bubble-bd)', fontSize: 10, color: 'var(--tx-muted)' }}>
        Simulated from live telemetry • Nexus AI • {ts}
      </div>
    </div>
  );
}

const WHEN_COLORS: Record<string, string> = {
  'now': 'var(--sev-critical)',
  'this shift': 'var(--sev-high)',
  'this week': 'var(--sev-warning)',
  'next outage': 'var(--sev-low)',
};

function MaintenancePrioritiesCard({ data, ts }: { data: AiResponsePayload; ts: string }) {
  if (!data) return null;
  const priorities = data.priorities || [];

  return (
    <div style={{ background: 'var(--bg-ai)', borderRadius: '12px 12px 12px 4px', overflow: 'hidden', border: '1px solid var(--ai-bubble-bd)', boxShadow: '0 10px 25px -5px rgba(0,0,0,0.5)' }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--ai-bubble-bd)', background: 'var(--ai-chip-bg)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Wrench size={14} color="var(--accent)" />
          <span style={{ fontWeight: 700, color: 'var(--accent-text)', fontSize: 13 }}>Maintenance Priorities</span>
        </div>
        {data.window && (
          <span style={{ background: 'var(--ai-user-bg)', color: 'var(--accent-text)', fontSize: 9, padding: '2px 9px', borderRadius: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.03em' }}>{data.window}</span>
        )}
      </div>
      <div style={{ padding: '12px 16px' }}>
        {data.summary && <p style={{ fontSize: 12, color: 'var(--tx-label)', lineHeight: 1.6, marginBottom: 10 }}>{data.summary}</p>}

        {priorities.length === 0 ? (
          <p style={{ fontSize: 12, color: 'var(--tx-secondary)', lineHeight: 1.6 }}>{data.answer}</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {priorities.map((p) => {
              const sev = (p.severity || 'warning').toLowerCase();
              const sevColor = SEVERITY_BADGE[sev] || 'var(--sev-warning)';
              const whenColor = WHEN_COLORS[(p.when || '').toLowerCase()] || 'var(--accent)';
              return (
                <div key={p.rank} style={{ background: 'var(--ai-chip-bg)', border: '1px solid var(--ai-bubble-bd)', borderLeft: `3px solid ${sevColor}`, borderRadius: 8, padding: '9px 11px' }}>
                  {/* header row: rank + when + discipline */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, flexWrap: 'wrap' }}>
                    <span style={{ flexShrink: 0, minWidth: 18, height: 18, borderRadius: '50%', background: sevColor, color: 'var(--on-sev-text)', fontSize: 10, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>{p.rank}</span>
                    <span style={{ background: whenColor, color: 'var(--on-sev-text)', fontSize: 8.5, padding: '2px 7px', borderRadius: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{p.when}</span>
                    <span style={{ fontSize: 10, color: 'var(--tx-muted)', marginLeft: 'auto' }}>{p.discipline}</span>
                  </div>

                  {/* task headline */}
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--tx-primary)', lineHeight: 1.4, marginBottom: 4 }}>{p.task}</div>

                  {/* why / do */}
                  {p.impact && (
                    <div style={{ fontSize: 11, color: 'var(--tx-secondary)', lineHeight: 1.5, marginBottom: 2 }}>
                      <span style={{ color: sevColor, fontWeight: 700 }}>Why: </span>{p.impact}
                    </div>
                  )}
                  {p.detail && (
                    <div style={{ fontSize: 11, color: 'var(--tx-secondary)', lineHeight: 1.5, marginBottom: p.evidence && p.evidence.length ? 5 : 0 }}>
                      <span style={{ color: 'var(--accent-text)', fontWeight: 700 }}>Do: </span>{p.detail}
                    </div>
                  )}

                  {/* evidence chips */}
                  {p.evidence && p.evidence.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {p.evidence.map((e, i) => (
                        <span key={i} style={{ fontSize: 9.5, color: 'var(--tx-muted)', background: 'var(--ai-think-bg)', border: '1px solid var(--ai-bubble-bd)', borderRadius: 5, padding: '2px 6px', lineHeight: 1.4 }}>{e}</span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {data.note && (
          <p style={{ fontSize: 10, color: 'var(--tx-muted)', fontStyle: 'italic', marginTop: 10 }}>{data.note}</p>
        )}
      </div>
      <div style={{ padding: '7px 16px', background: 'var(--ai-chip-bg)', borderTop: '1px solid var(--ai-bubble-bd)', fontSize: 10, color: 'var(--tx-muted)' }}>
        {data.samples_7d != null && `${data.samples_7d} samples (7d)`}
        {data.samples_30d != null && ` • ${data.samples_30d} (30d)`} • Nexus AI • {ts}
      </div>
    </div>
  );
}
