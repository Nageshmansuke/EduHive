import React, { useState, useEffect } from 'react';
import axios from 'axios';
import AppLayout from '../components/AppLayout';
import {
  Sparkles,
  Upload,
  FileText,
  Download,
  Bookmark,
  Trash2,
  AlertTriangle
} from 'lucide-react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

const MODES = [
  { id: 'quick_revision', label: 'Quick Revision Sheet' },
  { id: 'short_notes', label: 'Short Notes' },
  { id: 'detailed', label: 'Detailed Summary' },
  { id: 'important_questions', label: 'Important Q&A' },
  { id: 'topic_breakdown', label: 'Topic Breakdown' }
];

export default function SummaryPanel() {
  const [aiAvailable, setAiAvailable] = useState(true);
  const [mode, setMode] = useState('quick_revision');
  const [inputType, setInputType] = useState('pdf');
  const [file, setFile] = useState(null);
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [savedSummaries, setSavedSummaries] = useState([]);

  const loadInitial = async () => {
    try {
      const [statusRes, savedRes] = await Promise.all([
        axios.get(`${API_URL}/api/ai/status`, { withCredentials: true }),
        axios.get(`${API_URL}/api/ai/summaries`, { withCredentials: true })
      ]);
      setAiAvailable(!!statusRes.data?.ai_available);
      setSavedSummaries(savedRes.data || []);
    } catch (err) {
      console.error('SummaryPanel init error:', err);
    }
  };

  useEffect(() => {
    loadInitial();
  }, []);

  const handleGenerate = async (e) => {
    e.preventDefault();
    setLoading(true);
    setResult(null);
    try {
      if (inputType === 'pdf') {
        if (!file) {
          toast.error('Please select a PDF file');
          setLoading(false);
          return;
        }
        const fd = new FormData();
        fd.append('file', file);
        fd.append('mode', mode);
        const res = await axios.post(`${API_URL}/api/ai/summarize-pdf`, fd, {
          withCredentials: true
        });
        setResult(res.data);
      } else {
        if (!rawText.trim()) {
          toast.error('Please paste study text to summarize');
          setLoading(false);
          return;
        }
        const res = await axios.post(
          `${API_URL}/api/ai/summarize`,
          { text: rawText, mode },
          { withCredentials: true }
        );
        setResult({ ...res.data, file_name: 'Pasted Text' });
      }
      toast.success('Revision material generated');
    } catch (err) {
      const errMsg = err.response?.data?.error || 'Failed to generate summary';
      toast.error(errMsg);
      if (err.response?.data?.extracted_text_preview) {
        setResult({
          errorOnly: errMsg,
          extracted_text_preview: err.response.data.extracted_text_preview,
          file_name: err.response.data.file_name
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSaveSummary = async () => {
    if (!result?.summary) return;
    try {
      await axios.post(
        `${API_URL}/api/ai/summaries`,
        {
          title: result.file_name || 'Revision Sheet',
          source_name: result.file_name || 'Text Input',
          mode: result.mode || mode,
          summary: result.summary,
          page_count: result.page_count,
          original_length: result.original_length
        },
        { withCredentials: true }
      );
      toast.success('Saved to your revision library');
      loadInitial();
    } catch (err) {
      toast.error('Failed to save summary');
    }
  };

  const handleDownload = (text, filename) => {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(filename || 'revision-sheet').replace(/\.pdf$/i, '')}-summary.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteSaved = async (summaryId) => {
    try {
      await axios.delete(`${API_URL}/api/ai/summaries/${summaryId}`, { withCredentials: true });
      setSavedSummaries((prev) => prev.filter((s) => s.summary_id !== summaryId));
      toast.success('Removed saved summary');
    } catch (err) {
      toast.error('Failed to delete summary');
    }
  };

  return (
    <AppLayout
      title="PDF Summary & Revision Panel"
      subtitle="Convert large educational PDFs into short notes and quick revision sheets"
    >
      <div className="space-y-6">
        {!aiAvailable && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-sm">
            <AlertTriangle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Gemini AI Unavailable</p>
              <p className="text-muted-foreground mt-0.5">
                PDF text extraction works, but AI summarization requires GEMINI_API_KEY in backend/.env. EduHive will never generate fake summaries.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Input Panel */}
          <form onSubmit={handleGenerate} className="lg:col-span-5 eh-panel p-6 space-y-5 h-fit">
            <div className="flex gap-2">
              {[
                { id: 'pdf', label: 'Upload PDF' },
                { id: 'text', label: 'Paste Text' }
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInputType(t.id)}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    inputType === t.id
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-background text-foreground border-border hover:bg-muted'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {inputType === 'pdf' ? (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Educational PDF (max 15MB)
                </label>
                <div className="border-2 border-dashed border-border rounded-xl p-6 text-center space-y-2">
                  <Upload size={22} className="mx-auto text-muted-foreground" />
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="block w-full text-xs text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-muted file:text-foreground file:font-semibold"
                  />
                  {file && <p className="text-xs font-medium text-primary">{file.name}</p>}
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Study Text
                </label>
                <textarea
                  rows={8}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Paste lecture notes, textbook excerpts, or articles..."
                  className="eh-input"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Output Format
              </label>
              <select value={mode} onChange={(e) => setMode(e.target.value)} className="eh-input">
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>

            <button type="submit" disabled={loading} className="eh-btn-primary w-full py-2.5">
              <Sparkles size={16} />
              {loading ? 'Processing...' : 'Generate Revision Material'}
            </button>
          </form>

          {/* Output Panel */}
          <div className="lg:col-span-7 eh-panel p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div>
                <h2 className="eh-section-title">Generated Revision Sheet</h2>
                <p className="text-xs text-muted-foreground">
                  {result?.file_name ? `Source: ${result.file_name}` : 'Upload a PDF or paste text to begin'}
                </p>
              </div>
              {result?.summary && (
                <div className="flex items-center gap-2">
                  <button onClick={handleSaveSummary} className="eh-btn-outline px-3 py-1.5 text-xs">
                    <Bookmark size={14} /> Save
                  </button>
                  <button onClick={() => handleDownload(result.summary, result.file_name)} className="eh-btn-primary px-3 py-1.5 text-xs">
                    <Download size={14} /> Download
                  </button>
                </div>
              )}
            </div>

            {!result ? (
              <div className="py-16 text-center space-y-2 text-muted-foreground">
                <FileText size={28} className="mx-auto" />
                <p className="text-sm">Your structured notes, key concepts, and Q&A will appear here.</p>
              </div>
            ) : result.errorOnly ? (
              <div className="space-y-3">
                <p className="text-sm text-destructive font-medium">{result.errorOnly}</p>
                <div className="p-4 rounded-xl bg-muted/60 border border-border">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                    Extracted Text Preview
                  </p>
                  <p className="text-xs whitespace-pre-wrap text-muted-foreground">{result.extracted_text_preview}</p>
                </div>
              </div>
            ) : (
              <div className="prose prose-sm dark:prose-invert max-w-none whitespace-pre-wrap text-sm leading-relaxed">
                {result.summary}
              </div>
            )}
          </div>
        </div>

        {/* Saved Revision Sheets */}
        <div className="eh-panel p-6 space-y-4">
          <h2 className="eh-section-title">Saved Revision Library ({savedSummaries.length})</h2>
          {savedSummaries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No saved revision sheets yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {savedSummaries.map((item) => (
                <div key={item.summary_id} className="p-4 rounded-xl border border-border space-y-2 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="eh-badge-cobalt text-[10px]">{item.mode}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(item.created_at).toLocaleDateString()}
                      </span>
                    </div>
                    <h4 className="font-heading font-semibold text-sm mt-2 line-clamp-1">{item.title}</h4>
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-3 whitespace-pre-wrap">{item.summary}</p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <button
                      onClick={() => setResult(item)}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      View full sheet
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDownload(item.summary, item.title)}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
                        title="Download"
                      >
                        <Download size={14} />
                      </button>
                      <button
                        onClick={() => handleDeleteSaved(item.summary_id)}
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
