
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  BookOpen, PenTool, Search, Settings, Activity, Plus, Save, Sparkles,
  CheckCircle2, Circle, Menu, X, ArrowRight, Eye, EyeOff,
  GraduationCap, Globe, BookMarked, Trash2, FileJson,
  Maximize2, Minimize2, ChevronDown, ChevronUp, Wand2, Loader2, Play, Download, Zap, Clock, Link as LinkIcon, User, Calendar, List, AlertCircle
} from 'lucide-react';
import { Thesis, Chapter, Section, AssistantMode, ResearchSource, AcademicLevel, Citation, Footnote } from './types';
import { generateThesisOutline, researchTopic, refineContent, draftFullSection } from './services/groqService';

const App: React.FC = () => {
  const [thesis, setThesis] = useState<Thesis | null>(() => {
    const saved = localStorage.getItem('scholarflow_active_thesis');
    return saved ? JSON.parse(saved) : null;
  });
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isAssistantOpen, setIsAssistantOpen] = useState(true);
  const [assistantMode, setAssistantMode] = useState<AssistantMode>('RESEARCH');
  const [isLoading, setIsLoading] = useState(false);
  const [isAutoDrafting, setIsAutoDrafting] = useState<string | null>(null); // sectionId being drafted
  const [isBulkGenerating, setIsBulkGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assistantInput, setAssistantInput] = useState('');
  const [assistantResponse, setAssistantResponse] = useState<{ text: string; sources?: ResearchSource[] } | null>(null);
  const [showWizard, setShowWizard] = useState(!thesis);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [showUsageMonitor, setShowUsageMonitor] = useState(false);
  const [usageData, setUsageData] = useState<any>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);

  const editorRef = useRef<HTMLTextAreaElement>(null);

  // Manual Citation Form State
  const [showAddCitation, setShowAddCitation] = useState(false);
  const [manualCitation, setManualCitation] = useState({
    title: '',
    author: '',
    url: '',
    date: ''
  });

  const [newMeta, setNewMeta] = useState<{title: string; field: string; language: string; level: AcademicLevel}>({
    title: '',
    field: '',
    language: 'English',
    level: 'Undergraduate'
  });

  const performSave = useCallback(() => {
    if (thesis) {
      localStorage.setItem('scholarflow_active_thesis', JSON.stringify(thesis));
      setLastSavedAt(new Date());
    }
  }, [thesis]);

  useEffect(() => {
    if (thesis && !lastSavedAt) {
      setLastSavedAt(new Date());
    }
  }, [thesis, lastSavedAt]);

  useEffect(() => {
    const interval = setInterval(() => {
      performSave();
    }, 60000);

    return () => clearInterval(interval);
  }, [performSave]);

  useEffect(() => {
    if (thesis) {
      localStorage.setItem('scholarflow_active_thesis', JSON.stringify(thesis));
    }
  }, [thesis]);

  useEffect(() => {
    if (!showUsageMonitor) return;

    let isMounted = true;

    const fetchUsage = async () => {
      try {
        setUsageLoading(true);

        const response = await fetch('/api/usage');

        if (!response.ok) {
          throw new Error(`Usage API returned ${response.status}`);
        }

        const data = await response.json();

        if (isMounted) {
          setUsageData(data);
          setUsageError(null);
        }
      } catch (err: any) {
        if (isMounted) {
          setUsageError(err.message || 'Unable to load usage data');
        }
      } finally {
        if (isMounted) {
          setUsageLoading(false);
        }
      }
    };

    fetchUsage();

    const interval = setInterval(fetchUsage, 30000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [showUsageMonitor]);
  const activeSection = useMemo(() =>
    thesis?.chapters.flatMap(c => c.sections).find(s => s.id === activeSectionId)
  , [thesis, activeSectionId]);

  const completionStats = useMemo(() => {
    if (!thesis) return { percent: 0, words: 0 };
    const allSections = thesis.chapters.flatMap(c => c.sections);
    const completed = allSections.filter(s => s.content.trim().length > 50).length;
    const words = allSections.reduce((acc, s) => acc + (s.content.trim().split(/\s+/).filter(w => w).length), 0);
    return {
      percent: Math.round((completed / allSections.length) * 100),
      words
    };
  }, [thesis]);

  const handleCreateThesis = async () => {
    if (!newMeta.title || !newMeta.field) return;
    setIsLoading(true);
    setError(null);
    try {
      const outline = await generateThesisOutline(newMeta.title, newMeta.field, newMeta.language, newMeta.level);
      const newThesis: Thesis = {
        id: crypto.randomUUID(),
        ...newMeta,
        abstract: outline.abstract,
        createdAt: Date.now(),
        lastModified: Date.now(),
        bibliography: [],
        chapters: outline.chapters.map((ch: any, i: number) => ({
          id: `ch-${i}`,
          title: ch.title,
          sections: ch.sections.map((s: string, j: number) => ({
            id: `sec-${i}-${j}`,
            title: s,
            content: '',
            isCompleted: false,
            footnotes: []
          }))
        }))
      };
      setThesis(newThesis);
      setActiveSectionId(newThesis.chapters[0].sections[0].id);
      setShowWizard(false);
      setLastSavedAt(new Date());
    } catch (error: any) {
      console.error("Failed to generate outline:", error);
      setError(error?.message?.includes('429')
        ? "API Quota exceeded. Please wait a moment before trying again."
        : "Failed to generate thesis outline. Please try again later.");
    } finally {
      setIsLoading(false);
    }
  };

  const updateSectionContent = (id: string, content: string) => {
    setThesis(prev => {
      if (!prev) return null;
      return {
        ...prev,
        lastModified: Date.now(),
        chapters: prev.chapters.map(ch => ({
          ...ch,
          sections: ch.sections.map(sec =>
            sec.id === id ? { ...sec, content } : sec
          )
        }))
      };
    });
  };

  const handleAutoDraft = async (sectionId: string) => {
    if (!thesis || isAutoDrafting) return;

    const targetSection = thesis.chapters.flatMap(c => c.sections).find(s => s.id === sectionId);
    const targetChapter = thesis.chapters.find(c => c.sections.some(s => s.id === sectionId));

    if (!targetSection || !targetChapter) return;

    setIsAutoDrafting(sectionId);
    setError(null);
    try {
      const draft = await draftFullSection(
        thesis.title,
        thesis.abstract,
        targetChapter.title,
        targetSection.title,
        thesis.language,
        thesis.level
      );
      if (draft) {
        updateSectionContent(sectionId, draft);
        performSave();
      }
    } catch (error: any) {
      console.error("Drafting failed:", error);
      setError(error?.message?.includes('429')
        ? "Rate limit exceeded. Try drafting again in 1 minute."
        : "Drafting failed. The section might be too complex or the service is temporarily busy.");
    } finally {
      setIsAutoDrafting(null);
    }
  };

  const handleDraftAll = async () => {
    if (!thesis || isBulkGenerating) return;

    setIsBulkGenerating(true);
    setError(null);
    const sectionsToDraft = thesis.chapters.flatMap(c => c.sections).filter(s => s.content.trim().length < 50);

    for (const section of sectionsToDraft) {
      setActiveSectionId(section.id);
      try {
        await handleAutoDraft(section.id);
      } catch (e) {
        // Continue to next section but keep bulk generation active if possible
        console.error(`Skipping section ${section.title} due to error`);
      }
      // Increased delay during bulk generation to respect rate limits
      await new Promise(r => setTimeout(r, 2000));
    }
    setIsBulkGenerating(false);
    performSave();
  };

  const insertFootnote = () => {
    if (!thesis || !activeSectionId || !editorRef.current) return;

    const section = thesis.chapters.flatMap(c => c.sections).find(s => s.id === activeSectionId);
    if (!section) return;

    const nextIndex = section.footnotes.length + 1;
    const marker = `[${nextIndex}]`;

    const textarea = editorRef.current;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const newContent = section.content.substring(0, start) + marker + section.content.substring(end);

    const newFootnote: Footnote = {
      id: crypto.randomUUID(),
      index: nextIndex,
      content: 'Enter footnote description here...'
    };

    setThesis(prev => {
      if (!prev) return null;
      return {
        ...prev,
        chapters: prev.chapters.map(ch => ({
          ...ch,
          sections: ch.sections.map(sec =>
            sec.id === activeSectionId
              ? { ...sec, content: newContent, footnotes: [...sec.footnotes, newFootnote] }
              : sec
          )
        }))
      };
    });

    setAssistantMode('FOOTNOTES');
    setIsAssistantOpen(true);
  };

  const updateFootnoteContent = (sectionId: string, footnoteId: string, content: string) => {
    setThesis(prev => {
      if (!prev) return null;
      return {
        ...prev,
        chapters: prev.chapters.map(ch => ({
          ...ch,
          sections: ch.sections.map(sec =>
            sec.id === sectionId
              ? { ...sec, footnotes: sec.footnotes.map(fn => fn.id === footnoteId ? { ...fn, content } : fn) }
              : sec
          )
        }))
      };
    });
  };

  const deleteFootnote = (sectionId: string, footnoteId: string) => {
    setThesis(prev => {
      if (!prev) return null;
      return {
        ...prev,
        chapters: prev.chapters.map(ch => ({
          ...ch,
          sections: ch.sections.map(sec => {
            if (sec.id !== sectionId) return sec;
            const filtered = sec.footnotes.filter(fn => fn.id !== footnoteId);
            // Re-index
            const reindexed = filtered.map((fn, i) => ({ ...fn, index: i + 1 }));
            return { ...sec, footnotes: reindexed };
          })
        }))
      };
    });
  };

  const handleManualCitationAdd = () => {
    if (!thesis || !manualCitation.title) return;
    const newCitation: Citation = {
      id: crypto.randomUUID(),
      title: manualCitation.title,
      author: manualCitation.author || undefined,
      url: manualCitation.url || '#',
      date: manualCitation.date || undefined,
      addedAt: Date.now()
    };
    setThesis({
      ...thesis,
      bibliography: [newCitation, ...thesis.bibliography]
    });
    setManualCitation({ title: '', author: '', url: '', date: '' });
    setShowAddCitation(false);
  };

  const getLanguageFont = (lang: string) => {
    switch(lang) {
      case 'Chinese': return "'SimSun', 'STSong', serif";
      case 'Japanese': return "'MS Mincho', 'Hiragino Mincho ProN', serif";
      case 'Arabic': return "'Simplified Arabic', 'Traditional Arabic', serif";
      case 'Hindi': return "'Mangal', 'Devanagari', serif";
      default: return "'Times New Roman', Times, serif";
    }
  };

  const exportToDoc = () => {
    if (!thesis) return;

    const font = getLanguageFont(thesis.language);
    const content = `
      <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head>
        <meta charset="utf-8">
        <title>${thesis.title}</title>
        <style>
          body { font-family: ${font}; line-height: 1.6; }
          h1 { text-align: center; font-size: 24pt; margin-bottom: 50pt; }
          h2 { font-size: 18pt; margin-top: 30pt; border-bottom: 1px solid #ccc; }
          h3 { font-size: 14pt; margin-top: 20pt; color: #333; }
          .abstract { font-style: italic; margin: 20pt 0; padding: 20pt; background: #f9f9f9; }
          .page-break { page-break-after: always; }
          p { margin-bottom: 12pt; text-align: justify; }
          .footnotes { border-top: 1px solid #999; margin-top: 30pt; padding-top: 10pt; font-size: 10pt; color: #666; }
          .footnote-item { margin-bottom: 5pt; }
          .bibliography { margin-top: 40pt; border-top: 2px solid #000; padding-top: 10pt; }
        </style>
      </head>
      <body>
        <h1>${thesis.title}</h1>
        <p style="text-align: center; font-size: 14pt;">A ${thesis.level} Thesis in ${thesis.field}</p>
        <p style="text-align: center; margin-top: 100pt;">Generated by ScholarFlow AI</p>

        <div class="page-break"></div>

        <h2>Abstract</h2>
        <div class="abstract">${thesis.abstract}</div>

        <div class="page-break"></div>

        ${thesis.chapters.map((ch, idx) => `
          <h2>Chapter ${idx + 1}: ${ch.title}</h2>
          ${ch.sections.map(sec => `
            <h3>${sec.title}</h3>
            <div>${sec.content.replace(/\n/g, '<br/>')}</div>
            ${sec.footnotes.length > 0 ? `
              <div class="footnotes">
                ${sec.footnotes.map(fn => `
                  <div class="footnote-item">[${fn.index}] ${fn.content}</div>
                `).join('')}
              </div>
            ` : ''}
          `).join('')}
          <div class="page-break"></div>
        `).join('')}

        <div class="bibliography">
          <h2>Bibliography</h2>
          ${thesis.bibliography.length > 0 ?
            thesis.bibliography.map(cite => `<p>â€¢ ${cite.author ? cite.author + '. ' : ''}<i>${cite.title}</i>${cite.date ? ' (' + cite.date + ')' : ''}. ${cite.url !== '#' ? cite.url : ''}</p>`).join('') :
            '<p>No references recorded.</p>'}
        </div>
      </body>
      </html>
    `;

    const blob = new Blob(['\ufeff', content], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${thesis.title.substring(0, 30)}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const deleteCitation = (id: string) => {
    if (!thesis) return;
    setThesis({
      ...thesis,
      bibliography: thesis.bibliography.filter(c => c.id !== id)
    });
  };

  const handleAssistantAction = async () => {
    if (!assistantInput || !thesis) return;
    setIsLoading(true);
    setAssistantResponse(null);
    setError(null);
    try {
      if (assistantMode === 'RESEARCH') {
        const result = await researchTopic(assistantInput, thesis.language, thesis.level);
        setAssistantResponse(result);
      } else {
        const instruction = assistantMode === 'EXPAND'
          ? `Expand on the following academic concept with more scholarly detail: ${assistantInput}`
          : `Critically analyze this section for academic rigor and logic: ${assistantInput}`;
        const text = await refineContent(activeSection?.content || '', instruction, thesis.language, thesis.level);
        setAssistantResponse({ text: text || 'No response.' });
      }
    } catch (error: any) {
      console.error(error);
      setError(error?.message?.includes('429')
        ? "AI Quota reached. Please try again in a few seconds."
        : "Assistant failed to process your request.");
    } finally {
      setIsLoading(false);
    }
  };

  if (showWizard) {
    return (
      <div className="min-h-screen bg-[#FDFCFB] flex items-center justify-center p-6">
        <div className="max-w-2xl w-full">
          <div className="text-center mb-10">
            <div className="inline-flex items-center justify-center p-4 bg-slate-900 rounded-3xl mb-6 shadow-xl shadow-slate-200">
              <BookOpen className="w-10 h-10 text-white" />
            </div>
            <h1 className="text-5xl font-bold tracking-tight text-slate-900 mb-3">ScholarFlow</h1>
            <p className="text-slate-500 text-lg">Architect your thesis with Groq-powered AI.</p>
          </div>

          <div className="bg-white p-10 rounded-[40px] border border-slate-100 shadow-2xl space-y-8">
            {error && (
              <div className="p-4 bg-red-50 border border-red-100 rounded-2xl flex items-start gap-3 text-red-600 animate-in fade-in slide-in-from-top-2">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <p className="text-sm font-medium">{error}</p>
              </div>
            )}

            <div className="space-y-4">
              <label className="text-sm font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <PenTool className="w-4 h-4" /> Research Objective
              </label>
              <textarea
                placeholder="The Socio-Economic Impact of Remote Work on Urban Planning..."
                className="w-full px-6 py-5 rounded-2xl border-2 border-slate-50 focus:border-slate-900 bg-slate-50 outline-none transition-all text-xl font-medium min-h-[120px]"
                value={newMeta.title}
                onChange={(e) => setNewMeta({...newMeta, title: e.target.value})}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <Globe className="w-3 h-3" /> Language
                </label>
                <select
                  className="w-full px-4 py-4 rounded-xl border-2 border-slate-50 bg-slate-50 outline-none font-semibold text-slate-700"
                  value={newMeta.language}
                  onChange={(e) => setNewMeta({...newMeta, language: e.target.value})}
                >
                  {['English', 'Spanish', 'French', 'German', 'Chinese', 'Japanese', 'Arabic', 'Hindi', 'Portuguese'].map(l => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <GraduationCap className="w-3 h-3" /> Level
                </label>
                <select
                  className="w-full px-4 py-4 rounded-xl border-2 border-slate-50 bg-slate-50 outline-none font-semibold text-slate-700"
                  value={newMeta.level}
                  onChange={(e) => setNewMeta({...newMeta, level: e.target.value as AcademicLevel})}
                >
                  <option value="Undergraduate">Undergraduate</option>
                  <option value="Masters">Masters</option>
                  <option value="PhD">PhD</option>
                </select>
              </div>
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <Settings className="w-3 h-3" /> Field
                </label>
                <input
                  className="w-full px-4 py-4 rounded-xl border-2 border-slate-50 bg-slate-50 outline-none font-semibold text-slate-700"
                  placeholder="e.g., Sociology"
                  value={newMeta.field}
                  onChange={(e) => setNewMeta({...newMeta, field: e.target.value})}
                />
              </div>
            </div>

            <button
              onClick={handleCreateThesis}
              disabled={isLoading || !newMeta.title || !newMeta.field}
              className="w-full bg-slate-900 text-white py-6 rounded-2xl text-lg font-bold flex items-center justify-center gap-3 hover:bg-black transition-all transform hover:-translate-y-1 active:translate-y-0 disabled:opacity-50 shadow-xl shadow-slate-200"
            >
              {isLoading ? (
                <div className="animate-spin rounded-full h-6 w-6 border-4 border-white border-t-transparent"></div>
              ) : (
                <>
                  <Sparkles className="w-6 h-6" />
                  Generate Architecture
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex bg-[#FAF9F6] text-slate-900 overflow-hidden">
      {/* Structural Sidebar */}
      <aside className={`bg-white border-r border-slate-200 transition-all duration-500 ease-in-out flex flex-col ${isSidebarOpen ? 'w-80 opacity-100' : 'w-0 opacity-0 overflow-hidden'}`}>
        <div className="p-8 border-b border-slate-100">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3 font-bold text-lg">
              <div className="bg-slate-900 p-2 rounded-xl">
                <BookOpen className="w-5 h-5 text-white" />
              </div>
              <span className="tracking-tight">ScholarFlow</span>
            </div>
            <button onClick={() => setIsSidebarOpen(false)} className="text-slate-300 hover:text-slate-900 transition-colors">
              <Minimize2 className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10px] font-black text-slate-400 uppercase tracking-widest">
              <span>Overall Completion</span>
              <span>{completionStats.percent}%</span>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full bg-blue-600 transition-all duration-1000 ${isBulkGenerating ? 'animate-pulse' : ''}`}
                style={{ width: `${completionStats.percent}%` }}
              />
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-8 space-y-8 scrollbar-hide">
          <div className="bg-blue-50 p-4 rounded-2xl border border-blue-100 mb-6">
            <button
              onClick={handleDraftAll}
              disabled={isBulkGenerating || isAutoDrafting !== null}
              className="w-full bg-blue-600 text-white py-3 rounded-xl text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 hover:bg-blue-700 transition-all disabled:opacity-50"
            >
              {isBulkGenerating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4 fill-current" />}
              {isBulkGenerating ? 'Writing Thesis...' : 'Autonomous Complete'}
            </button>
            <p className="text-[10px] text-blue-500 font-bold text-center mt-2 uppercase tracking-tighter">AI will help draft every section</p>
          </div>

          <div className="space-y-6">
            {thesis?.chapters.map((chapter, cIdx) => (
              <div key={chapter.id} className="space-y-2">
                <div className="flex items-center justify-between px-2">
                  <h5 className="text-[10px] font-black text-slate-300 uppercase tracking-widest">Chapter {cIdx + 1}</h5>
                </div>
                <div className="space-y-1">
                  {chapter.sections.map((section) => (
                    <button
                      key={section.id}
                      onClick={() => { setShowUsageMonitor(false); setActiveSectionId(section.id); setError(null); }}
                      className={`w-full group text-left px-4 py-3 rounded-xl text-sm transition-all flex items-center justify-between ${activeSectionId === section.id ? 'bg-slate-900 text-white shadow-lg shadow-slate-200 font-medium' : 'text-slate-600 hover:bg-slate-50'}`}
                    >
                      <div className="flex items-center gap-3 truncate">
                        {isAutoDrafting === section.id ? (
                          <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                        ) : section.content.trim().length > 100 ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Circle className={`w-4 h-4 ${activeSectionId === section.id ? 'text-slate-600' : 'text-slate-200'}`} />
                        )}
                        <span className={`truncate ${isAutoDrafting === section.id ? 'animate-pulse' : ''}`}>{section.title}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-6 border-t border-slate-100 flex flex-col gap-3 text-slate-400">
          {import.meta.env.DEV && (
            <button
              onClick={() => setShowUsageMonitor(true)}
              className={`w-full flex items-center gap-2 px-3 py-3 rounded-xl text-xs font-bold uppercase tracking-widest transition-all ${showUsageMonitor ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 hover:text-slate-900'}`}
            >
              <Activity className="w-4 h-4" /> Usage Monitor
            </button>
          )}          <button onClick={() => setShowWizard(true)} className="hover:text-slate-900 flex items-center gap-2 text-xs font-bold uppercase tracking-widest">
            <Plus className="w-4 h-4" /> New Project
          </button>
        </div>
      </aside>

      {/* Editor Surface */}
      <main className="flex-1 flex flex-col bg-white relative">
        <header className="h-20 border-b border-slate-100 px-10 flex items-center justify-between bg-white z-10">
          <div className="flex items-center gap-6">
            {!isSidebarOpen && (
              <button onClick={() => setIsSidebarOpen(true)} className="p-3 bg-slate-50 hover:bg-slate-100 rounded-2xl transition-all">
                <Maximize2 className="w-5 h-5 text-slate-600" />
              </button>
            )}
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">{showUsageMonitor ? 'Groq Usage Monitor' : activeSection?.title || 'Untitled Section'}</h2>
              {!showUsageMonitor && (
              <div className="flex items-center gap-3 text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                <span className="flex items-center gap-1"><PenTool className="w-3 h-3" /> {completionStats.words} Words Total</span>
                <span className="h-1 w-1 rounded-full bg-slate-200" />
                <span className="flex items-center gap-1 text-emerald-600">
                  <Clock className="w-3 h-3" /> Last Saved: {lastSavedAt ? lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Pending'}
                </span>
                <span className="h-1 w-1 rounded-full bg-slate-200" />
                <span className="flex items-center gap-1"><Globe className="w-3 h-3" /> {thesis?.language}</span>
              </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4">
            {!showUsageMonitor && (
              <>
            <button
              onClick={insertFootnote}
              title="Insert Footnote"
              className="bg-slate-50 text-slate-600 p-3 rounded-2xl hover:bg-slate-100 transition-all border border-slate-100 flex items-center gap-2 font-bold text-xs"
            >
              <List className="w-4 h-4" />
              Add Footnote
            </button>
            <button
              onClick={exportToDoc}
              className="bg-slate-900 text-white px-6 py-3 rounded-2xl text-sm font-bold shadow-lg shadow-slate-200 hover:bg-black transition-all flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              Download .doc
            </button>
              </>
            )}
            <button
              onClick={() => setIsAssistantOpen(!isAssistantOpen)}
              className={`p-3 rounded-2xl transition-all ${isAssistantOpen ? 'bg-blue-50 text-blue-600' : 'bg-slate-50 text-slate-400 hover:bg-slate-100'}`}
            >
              <Sparkles className="w-5 h-5" />
            </button>
          </div>
        </header>

        {error && (
          <div className="mx-10 mt-6 p-4 bg-red-50 border border-red-100 rounded-2xl flex items-center justify-between text-red-600 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm font-medium">{error}</p>
            </div>
            <button onClick={() => setError(null)} className="text-red-400 hover:text-red-600">
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto scrollbar-hide">
          {showUsageMonitor ? (
            <div className="p-8 lg:p-10 space-y-8">
              <h2 className="text-2xl font-bold text-slate-900">Groq Usage Monitor</h2>
              <p className="text-sm text-slate-500">Live API activity · Auto-refresh every 30 seconds</p>
              {usageError && <p className="text-sm text-red-600">{usageError}</p>}
              {usageLoading && !usageData && <p className="text-sm text-slate-500">Loading usage statistics...</p>}
              {usageData && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-2xl p-6"><p className="text-xs text-slate-400">Total API Calls</p><p className="text-3xl font-bold mt-3">{usageData.calls ?? 0}</p></div>
                    <div className="bg-white border border-slate-200 rounded-2xl p-6"><p className="text-xs text-slate-400">Total Tokens</p><p className="text-3xl font-bold mt-3">{(usageData.totalTokens ?? 0).toLocaleString()}</p></div>
                    <div className="bg-white border border-slate-200 rounded-2xl p-6"><p className="text-xs text-slate-400">Success Rate</p><p className="text-3xl font-bold mt-3">{usageData.successRate ?? 0}%</p></div>
                    <div className="bg-white border border-slate-200 rounded-2xl p-6"><p className="text-xs text-slate-400">Rate Limit Errors</p><p className="text-3xl font-bold mt-3">{usageData.rateLimitErrors ?? 0}</p></div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-2xl p-6">
                    <h3 className="font-bold text-lg mb-5">Feature Breakdown</h3>
                    <div className="space-y-4">
                      {(['outline', 'draft', 'research', 'refine'] as const).map((feature) => {
                        const stats = usageData.endpointBreakdown?.[feature] || {};
                        return <div key={feature} className="flex justify-between border-b border-slate-100 pb-3"><span className="font-semibold capitalize">{feature}</span><span className="text-sm text-slate-500">{stats.calls ?? 0} calls · {(stats.totalTokens ?? 0).toLocaleString()} tokens</span></div>;
                      })}
                    </div>
                  </div>
                  <p className="text-xs text-slate-400">Runtime counters reset when the backend restarts; these are not account-wide Groq billing totals.</p>
                </>
              )}
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-24 px-10">
            {isAutoDrafting === activeSectionId ? (
              <div className="w-full space-y-8 animate-pulse">
                <div className="h-8 bg-slate-100 rounded-lg w-3/4"></div>
                <div className="space-y-4">
                  <div className="h-4 bg-slate-50 rounded w-full"></div>
                  <div className="h-4 bg-slate-50 rounded w-full"></div>
                  <div className="h-4 bg-slate-50 rounded w-5/6"></div>
                  <div className="h-4 bg-slate-50 rounded w-full"></div>
                  <div className="h-4 bg-slate-50 rounded w-4/6"></div>
                </div>
                <div className="text-center py-10">
                  <p className="text-slate-400 text-sm italic serif">ScholarFlow is architecting deep academic content in {thesis?.language}...</p>
                </div>
              </div>
            ) : (
              <div className="relative group">
                <textarea
                  ref={editorRef}
                  className="w-full min-h-[80vh] text-xl leading-[1.8] text-slate-800 placeholder-slate-200 resize-none border-none outline-none serif selection:bg-blue-100"
                  placeholder="Begin writing or use 'Autonomous Complete' to generate the full thesis..."
                  value={activeSection?.content || ''}
                  onChange={(e) => activeSectionId && updateSectionContent(activeSectionId, e.target.value)}
                  spellCheck={false}
                />

                {activeSection && activeSection.footnotes.length > 0 && (
                  <div className="mt-20 pt-10 border-t border-slate-100 space-y-4">
                    <h4 className="text-[10px] font-black text-slate-300 uppercase tracking-widest mb-4">Section Footnotes</h4>
                    {activeSection.footnotes.map(fn => (
                      <div key={fn.id} className="flex gap-4 text-sm text-slate-400 serif">
                        <span className="font-bold">[{fn.index}]</span>
                        <p>{fn.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          )}
        </div>
      </main>

      {/* Assistant & Bibliography Panel */}
      <aside className={`bg-slate-50 border-l border-slate-200 transition-all duration-500 ease-in-out flex flex-col ${isAssistantOpen ? 'w-[450px] opacity-100' : 'w-0 opacity-0 overflow-hidden'}`}>
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-white overflow-x-auto">
          <div className="flex bg-slate-100 p-1.5 rounded-2xl w-max min-w-full">
            {(['RESEARCH', 'CRITIQUE', 'EXPAND', 'BIBLIOGRAPHY', 'FOOTNOTES'] as AssistantMode[]).map((mode) => (
              <button
                key={mode}
                onClick={() => setAssistantMode(mode)}
                className={`flex-1 px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${assistantMode === mode ? 'bg-white shadow-sm text-slate-900' : 'text-slate-400 hover:text-slate-600'}`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-8 space-y-6">
          {assistantMode === 'FOOTNOTES' ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <List className="w-4 h-4" /> Manage Footnotes
                </h3>
              </div>

              {!activeSection ? (
                <p className="text-center py-12 text-slate-400 text-xs font-medium">Select a section to manage footnotes.</p>
              ) : activeSection.footnotes.length === 0 ? (
                <div className="text-center py-12 opacity-40">
                  <List className="w-12 h-12 mx-auto mb-4" />
                  <p className="text-sm font-medium">No footnotes for this section.</p>
                  <p className="text-[10px] mt-2">Click "Add Footnote" in the header to insert one.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {activeSection.footnotes.map(fn => (
                    <div key={fn.id} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm group">
                      <div className="flex justify-between items-center mb-4">
                        <span className="px-3 py-1 bg-slate-900 text-white text-[10px] font-black rounded-full uppercase tracking-widest">Footnote {fn.index}</span>
                        <button
                          onClick={() => deleteFootnote(activeSection.id, fn.id)}
                          className="text-slate-300 hover:text-red-500 transition-all"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <textarea
                        className="w-full p-3 bg-slate-50 border border-slate-100 rounded-xl text-xs leading-relaxed outline-none focus:border-slate-900 transition-all resize-none min-h-[100px]"
                        value={fn.content}
                        onChange={(e) => updateFootnoteContent(activeSection.id, fn.id, e.target.value)}
                        placeholder="Define your footnote source or additional context..."
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : assistantMode === 'BIBLIOGRAPHY' ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                  <BookMarked className="w-4 h-4" /> Bibliography
                </h3>
                <button
                  onClick={() => setShowAddCitation(!showAddCitation)}
                  className={`p-2 rounded-lg transition-all ${showAddCitation ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                >
                  <Plus className={`w-4 h-4 transition-transform ${showAddCitation ? 'rotate-45' : ''}`} />
                </button>
              </div>

              {showAddCitation && (
                <div className="bg-white p-6 rounded-2xl border-2 border-slate-900 shadow-xl space-y-4 animate-in fade-in slide-in-from-top-2">
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1">
                      <BookOpen className="w-3 h-3" /> Title
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:border-slate-900"
                      placeholder="Article or Book Title"
                      value={manualCitation.title}
                      onChange={(e) => setManualCitation({...manualCitation, title: e.target.value})}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1">
                        <User className="w-3 h-3" /> Author
                      </label>
                      <input
                        type="text"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:border-slate-900"
                        placeholder="John Doe"
                        value={manualCitation.author}
                        onChange={(e) => setManualCitation({...manualCitation, author: e.target.value})}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Date
                      </label>
                      <input
                        type="text"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:border-slate-900"
                        placeholder="2024"
                        value={manualCitation.date}
                        onChange={(e) => setManualCitation({...manualCitation, date: e.target.value})}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1">
                      <LinkIcon className="w-3 h-3" /> URL (Optional)
                    </label>
                    <input
                      type="text"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-lg text-sm outline-none focus:border-slate-900"
                      placeholder="https://example.edu"
                      value={manualCitation.url}
                      onChange={(e) => setManualCitation({...manualCitation, url: e.target.value})}
                    />
                  </div>
                  <button
                    onClick={handleManualCitationAdd}
                    disabled={!manualCitation.title}
                    className="w-full bg-slate-900 text-white py-3 rounded-xl text-xs font-black uppercase tracking-widest hover:bg-black transition-all disabled:opacity-30"
                  >
                    Save Reference
                  </button>
                </div>
              )}

              {thesis?.bibliography.length === 0 ? (
                <div className="text-center py-12 opacity-40">
                  <BookMarked className="w-12 h-12 mx-auto mb-4" />
                  <p className="text-sm font-medium">No citations saved yet.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {thesis?.bibliography.map(cite => (
                    <div key={cite.id} className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm group hover:border-slate-400 transition-all">
                      <div className="flex justify-between items-start mb-2">
                        <h4 className="text-sm font-bold text-slate-900 line-clamp-2">{cite.title}</h4>
                        <button onClick={() => deleteCitation(cite.id)} className="text-slate-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2 items-center mt-2">
                        {cite.author && <span className="text-[10px] text-slate-500 font-medium px-2 py-0.5 bg-slate-100 rounded-md">By {cite.author}</span>}
                        {cite.date && <span className="text-[10px] text-slate-500 font-medium px-2 py-0.5 bg-slate-100 rounded-md">{cite.date}</span>}
                        {cite.url !== '#' && (
                          <a href={cite.url} target="_blank" rel="noreferrer" className="text-[10px] text-blue-500 font-bold hover:underline uppercase tracking-tighter ml-auto">
                            Source
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : assistantResponse ? (
            <div className="space-y-6">
              <div className="bg-white p-8 rounded-[32px] border border-slate-200 shadow-lg shadow-slate-100 animate-in fade-in slide-in-from-bottom-4">
                <div className="flex items-center justify-between mb-6">
                  <span className="px-3 py-1 bg-slate-900 text-white text-[10px] font-black rounded-full uppercase tracking-widest">Scholar Intelligence</span>
                  <button onClick={() => setAssistantResponse(null)} className="text-slate-300 hover:text-slate-900"><X className="w-4 h-4" /></button>
                </div>
                <div className="text-sm text-slate-700 leading-relaxed serif whitespace-pre-wrap mb-8">
                  {assistantResponse.text}
                </div>
{assistantResponse.sources && assistantResponse.sources.length > 0 && (
  <div className="border-t border-slate-100 pt-5 mb-8">
    <h4 className="text-xs font-bold uppercase tracking-widest text-slate-500 mb-4">
      Research Sources ({assistantResponse.sources.length})
    </h4>

    <ul className="space-y-4">
      {assistantResponse.sources.slice(0, 10).map((source, index) => (
        <li key={`${source.uri}-${index}`} className="text-sm">
          <a
            href={source.uri}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-blue-700 hover:underline break-words"
          >
            {index + 1}. {source.title}
          </a>

          {source.snippet && (
            <p className="mt-1 text-xs text-slate-500 leading-relaxed">
              {source.snippet}
            </p>
          )}
        </li>
      ))}
    </ul>

    {assistantResponse.sources.length > 10 && (
      <p className="mt-4 text-xs text-slate-400">
        Showing 10 of {assistantResponse.sources.length} sources.
      </p>
    )}
  </div>
)}


                <button
                  onClick={() => activeSectionId && updateSectionContent(activeSectionId, (activeSection?.content || '') + '\n\n' + assistantResponse.text)}
                  className="w-full py-4 bg-slate-50 hover:bg-slate-100 text-slate-900 rounded-2xl text-xs font-bold uppercase tracking-widest flex items-center justify-center gap-2 transition-all"
                >
                  <Plus className="w-4 h-4" /> Append to Draft
                </button>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-12 opacity-50">
              <div className="bg-slate-200 p-6 rounded-full mb-6">
                {assistantMode === 'RESEARCH' ? <Search className="w-8 h-8" /> : <PenTool className="w-8 h-8" />}
              </div>
              <h3 className="text-sm font-black uppercase tracking-widest mb-2">Ready to Assist</h3>
              <p className="text-xs font-medium leading-relaxed">
                {assistantMode === 'RESEARCH' && "Ask me to find scholarly evidence, data, or theoretical frameworks."}
                {assistantMode === 'EXPAND' && "Highlight a concept and I'll develop it with academic rigor."}
                {assistantMode === 'CRITIQUE' && "I'll peer-review your logic and identify argumentative fallacies."}
              </p>
            </div>
          )}
        </div>

        <div className="p-8 bg-white border-t border-slate-200">
          <div className="relative">
            <textarea
              className="w-full px-6 py-5 pb-16 rounded-[24px] border-2 border-slate-50 focus:border-slate-900 bg-slate-50 outline-none text-sm transition-all resize-none min-h-[140px] font-medium"
              placeholder={assistantMode === 'RESEARCH' ? "Inquire about research topics..." : "Paste text to refine..."}
              value={assistantInput}
              onChange={(e) => setAssistantInput(e.target.value)}
            />
            <button
              onClick={handleAssistantAction}
              disabled={isLoading || !assistantInput}
              className="absolute bottom-4 right-4 bg-slate-900 text-white p-4 rounded-2xl hover:scale-105 transition-all shadow-xl shadow-slate-200 disabled:opacity-50"
            >
              {isLoading ? (
                <div className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
              ) : (
                <ArrowRight className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};

export default App;
