/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import { 
  Play, 
  Image as ImageIcon, 
  Settings, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  Download, 
  RefreshCw,
  Key,
  ChevronRight,
  ChevronLeft,
  LayoutGrid,
  Type as TypeIcon,
  Maximize2,
  Edit3
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { 
  Scene, 
  AnalysisResult, 
  ASPECT_RATIOS, 
  STYLES, 
  NEGATIVE_PROMPT 
} from './constants';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

declare global {
  interface Window {
    aistudio: {
      hasSelectedApiKey: () => Promise<boolean>;
      openSelectKey: () => Promise<void>;
    };
  }
}

export default function App() {
  const [script, setScript] = useState('');
  const [workflowStep, setWorkflowStep] = useState<1 | 2 | 3>(1);
  const [secondsPerCut, setSecondsPerCut] = useState<number>(5);
  const [aspectRatio, setAspectRatio] = useState(ASPECT_RATIOS[0].value);
  const [style, setStyle] = useState(STYLES[0].value);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [selectedScene, setSelectedScene] = useState<Scene | null>(null);
  const [editingSceneId, setEditingSceneId] = useState<number | null>(null);
  const [tempPrompt, setTempPrompt] = useState("");

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    checkApiKey();
  }, []);

  const checkApiKey = async () => {
    const hasKey = await window.aistudio.hasSelectedApiKey();
    setHasApiKey(hasKey);
  };

  const handleOpenKeySelector = async () => {
    await window.aistudio.openSelectKey();
    setHasApiKey(true);
  };

  // Step 1 -> Step 2: Confirm Script and ask for seconds
  const confirmScript = () => {
    if (!script.trim()) return;
    setWorkflowStep(2);
  };

  // Step 2: Classify Script based on seconds (1 sec = 5 characters)
  // Refined to split based on sentence structure and context
  const classifyScript = () => {
    const charsPerCut = secondsPerCut * 5;
    const cleanScript = script.replace(/\s+/g, ' ').trim();
    const segments: string[] = [];
    
    let currentIndex = 0;
    while (currentIndex < cleanScript.length) {
      let nextIndex = currentIndex + charsPerCut;
      
      if (nextIndex >= cleanScript.length) {
        segments.push(cleanScript.substring(currentIndex).trim());
        break;
      }

      // 문맥상 의미가 종결되는 지점을 찾기 위한 윈도우 설정 (설정 글자 수의 +/- 30% 범위)
      const windowSize = Math.floor(charsPerCut * 0.3);
      const windowStart = Math.max(currentIndex + 10, nextIndex - windowSize);
      const windowEnd = Math.min(cleanScript.length, nextIndex + windowSize);
      const windowText = cleanScript.substring(windowStart, windowEnd);
      
      let splitPoint = -1;

      // 원칙 1: 종결 중심 (마침표, 물음표, 느낌표)
      const punctMatch = windowText.match(/[.?!]/);
      if (punctMatch && punctMatch.index !== undefined) {
        splitPoint = windowStart + punctMatch.index + 1;
      } 
      
      // 원칙 1-2: 종결 어미 (~다, ~요, ~죠, ~지) + 공백
      if (splitPoint === -1) {
        const endingMatch = windowText.match(/[다요죠지]\s/);
        if (endingMatch && endingMatch.index !== undefined) {
          splitPoint = windowStart + endingMatch.index + 1;
        }
      }

      // 원칙 2: 단어 보존 (가장 가까운 공백)
      if (splitPoint === -1) {
        const lastSpace = cleanScript.lastIndexOf(' ', nextIndex);
        const nextSpace = cleanScript.indexOf(' ', nextIndex);
        
        if (lastSpace > currentIndex && (nextIndex - lastSpace < 10)) {
          splitPoint = lastSpace;
        } else if (nextSpace !== -1 && (nextSpace - nextIndex < 10)) {
          splitPoint = nextSpace;
        } else {
          splitPoint = nextIndex;
        }
      }

      segments.push(cleanScript.substring(currentIndex, splitPoint).trim());
      currentIndex = splitPoint;
      
      // 다음 세그먼트 시작 시 공백 제거
      while (currentIndex < cleanScript.length && cleanScript[currentIndex] === ' ') {
        currentIndex++;
      }
    }

    const initialScenes: Scene[] = segments.filter(s => s.length > 0).map((text, index) => ({
      scene_id: index + 1,
      narration_text: text,
      image_prompt: '',
      negative_prompt: '2D, 3D, anime, deformed, text, letters, speech bubble',
      status: 'pending'
    }));

    setScenes(initialScenes);
    setWorkflowStep(3);
    setIsStopped(false);
  };

  // Step 3: Generate Prompts
  const generatePrompts = async () => {
    setIsAnalyzing(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite-preview",
        contents: `
          너는 우아한 시니어 패션 룩북 실사 이미지 전문 프롬프트 디렉터이다.
          분류된 대본 리스트를 바탕으로, 각 장면에 맞는 영문 프롬프트를 생성하라.

          [비주얼 가이드라인]
          - 모델: 60대 한국인 여성 (Elegant senior Korean woman), 윤여정/김희애 스타일의 우아함.
          - 스타일: 극사실주의 실사(Photorealistic), 8k resolution, highly detailed.
          - 배경: 아웃포커싱(Bokeh), 자연광 또는 시네마틱 조명, 유럽풍 거리 또는 고급 스튜디오.
          - 캐릭터 바이블: Detailed physical description of an elegant Korean lady in her 60s, silver-grey hair, refined features, sophisticated style. [CHARACTER_ID: ELEGANT_KOREAN_LADY_60]

          [프롬프트 템플릿 - 반드시 준수]
          "Photorealistic, 8k resolution, highly detailed, elegant middle-aged Korean woman, sophisticated fashion, natural makeup, cinematic lighting, depth of field; SCENE: [상세 영문 묘사 + no text/letters]"

          [입력 데이터 (대본 리스트)]
          ${scenes.map(s => `Scene ${s.scene_id}: ${s.narration_text}`).join('\n')}

          출력 형식은 반드시 JSON이어야 함:
          {
            "character_bible": "Detailed physical description of an elegant Korean lady in her 60s, silver-grey hair, refined features, sophisticated style.",
            "scenes": [
              { 
                "scene_id": 1, 
                "description": "Detailed English description for the SCENE part of the template" 
              }
            ]
          }
        `,
        config: {
          responseMimeType: "application/json",
        }
      });

      const result = JSON.parse(response.text || '{}') as { character_bible: string, scenes: { scene_id: number, description: string }[] };
      
      setScenes(prev => prev.map(s => {
        const found = result.scenes.find(rs => rs.scene_id === s.scene_id);
        if (found) {
          const fullPrompt = `Photorealistic, 8k resolution, highly detailed, elegant middle-aged Korean woman, sophisticated fashion, natural makeup, cinematic lighting, depth of field; SCENE: ${found.description} no text/letters`;
          return { ...s, image_prompt: fullPrompt };
        }
        return s;
      }));
      
      setAnalysisResult({
        character_bible: result.character_bible,
        scenes: scenes.map(s => ({ 
          scene_id: s.scene_id, 
          narration_text: s.narration_text, 
          description: result.scenes.find(rs => rs.scene_id === s.scene_id)?.description || '' 
        }))
      });
    } catch (error) {
      console.error("Prompt generation failed:", error);
      alert("프롬프트 생성에 실패했습니다.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const generateImages = async () => {
    if (!scenes.length) return;
    setIsGenerating(true);
    setIsStopped(false);
    abortControllerRef.current = new AbortController();

    const batchSize = 2; 
    const delayBetweenBatches = 3000;

    // Filter scenes that need generation (pending or failed)
    const pendingScenes = scenes.filter(s => s.status !== 'completed');
    
    for (let i = 0; i < pendingScenes.length; i += batchSize) {
      if (abortControllerRef.current?.signal.aborted) {
        setIsStopped(true);
        break;
      }

      const batch = pendingScenes.slice(i, i + batchSize);
      
      setScenes(prev => prev.map(s => 
        batch.some(b => b.scene_id === s.scene_id) ? { ...s, status: 'generating', error: undefined } : s
      ));

      const promises = batch.map(async (scene) => {
        try {
          const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
          const response = await ai.models.generateContent({
            model: 'gemini-3.1-flash-image-preview',
            contents: {
              parts: [{ text: scene.image_prompt }]
            },
            config: {
              imageConfig: {
                aspectRatio: aspectRatio as any,
                imageSize: "1K"
              }
            }
          });

          let imageUrl = '';
          for (const part of response.candidates?.[0]?.content?.parts || []) {
            if (part.inlineData) {
              imageUrl = `data:image/png;base64,${part.inlineData.data}`;
              break;
            }
          }

          if (imageUrl) {
            setScenes(prev => prev.map(s => 
              s.scene_id === scene.scene_id ? { ...s, status: 'completed', imageUrl } : s
            ));
          } else {
            throw new Error("No image data");
          }
        } catch (error: any) {
          console.error(`Scene ${scene.scene_id} failed:`, error);
          setScenes(prev => prev.map(s => 
            s.scene_id === scene.scene_id ? { ...s, status: 'failed', error: error.message } : s
          ));
        }
      });

      await Promise.all(promises);
      if (i + batchSize < pendingScenes.length && !abortControllerRef.current?.signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, delayBetweenBatches));
      }
    }

    setIsGenerating(false);
  };

  const stopGeneration = () => {
    abortControllerRef.current?.abort();
    setIsGenerating(false);
    setIsStopped(true);
  };

  const retryFailed = async () => {
    const failedScenes = scenes.filter(s => s.status === 'failed');
    if (!failedScenes.length) return;
    setIsGenerating(true);
    setIsStopped(false);
    setScenes(prev => prev.map(s => s.status === 'failed' ? { ...s, status: 'pending' } : s));
    generateImages();
  };

  const downloadImage = (url: string, id: number) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = `scene_${id}.png`;
    link.click();
  };

  const regenerateScene = async (sceneId: number, customPrompt?: string) => {
    const scene = scenes.find(s => s.scene_id === sceneId);
    if (!scene) return;

    const finalPrompt = customPrompt || scene.image_prompt;

    setScenes(prev => prev.map(s => 
      s.scene_id === sceneId ? { ...s, status: 'generating', error: undefined, image_prompt: finalPrompt } : s
    ));
    setEditingSceneId(null);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-image-preview',
        contents: {
          parts: [{ text: finalPrompt }]
        },
        config: {
          imageConfig: {
            aspectRatio: aspectRatio as any,
            imageSize: "1K"
          }
        }
      });

      let imageUrl = '';
      for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          imageUrl = `data:image/png;base64,${part.inlineData.data}`;
          break;
        }
      }

      if (imageUrl) {
        setScenes(prev => prev.map(s => 
          s.scene_id === sceneId ? { ...s, status: 'completed', imageUrl } : s
        ));
      } else {
        throw new Error("No image data");
      }
    } catch (error: any) {
      console.error(`Scene ${sceneId} regeneration failed:`, error);
      setScenes(prev => prev.map(s => 
        s.scene_id === sceneId ? { ...s, status: 'failed', error: error.message } : s
      ));
    }
  };

  const handleEditPrompt = (scene: Scene) => {
    setEditingSceneId(scene.scene_id);
    setTempPrompt(scene.image_prompt);
  };

  if (!hasApiKey) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] text-white flex flex-col items-center justify-center p-6 font-sans">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-[#141414] border border-white/10 rounded-3xl p-8 text-center space-y-6 shadow-2xl"
        >
          <div className="w-20 h-20 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto mb-4">
            <Key className="w-10 h-10 text-emerald-500" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight">60대 한국 여성 패션 디렉터 (대사-이미지 매칭)</h1>
          <p className="text-zinc-400 leading-relaxed">
            대본을 분석하여 영상 편집에 최적화된 대사와 이미지 쌍을 100장 이상 생성합니다.
          </p>
          <button
            onClick={handleOpenKeySelector}
            className="w-full py-4 bg-emerald-500 hover:bg-emerald-600 text-black font-bold rounded-2xl transition-all active:scale-95 flex items-center justify-center gap-2"
          >
            API 키 선택하기
          </button>
          <p className="text-xs text-zinc-500">
            유료 Google Cloud 프로젝트가 필요합니다. <a href="https://ai.google.dev/gemini-api/docs/billing" target="_blank" className="underline">자세히 알아보기</a>
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white font-sans selection:bg-emerald-500/30">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-[#050505]/80 backdrop-blur-xl border-bottom border-white/5 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <ImageIcon className="w-6 h-6 text-black" />
          </div>
          <div>
            <h1 className="text-lg font-bold leading-none">시니어 패션 룩북 디렉터</h1>
            <p className="text-[10px] text-emerald-500 uppercase tracking-widest font-bold mt-1">실사 이미지 프롬프트 전문 시스템</p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-white/5 rounded-full border border-white/10">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Step {workflowStep}/3</span>
          </div>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Sidebar: Workflow Controls */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="bg-[#111] border border-white/5 rounded-3xl p-6 space-y-6">
            {workflowStep === 1 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
                <div className="flex items-center gap-2 text-zinc-400">
                  <TypeIcon className="w-4 h-4" />
                  <h2 className="text-xs font-bold uppercase tracking-widest">1단계: 대본 입력</h2>
                </div>
                <textarea
                  value={script}
                  onChange={(e) => setScript(e.target.value)}
                  placeholder="패션 룩북 대본을 입력하세요..."
                  className="w-full h-64 bg-black/40 border border-white/10 rounded-2xl p-4 text-sm focus:ring-2 focus:ring-emerald-500/50 outline-none transition-all resize-none placeholder:text-zinc-700"
                />
                <button
                  onClick={confirmScript}
                  disabled={!script.trim()}
                  className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 disabled:opacity-50 transition-all active:scale-[0.98]"
                >
                  대본 확인
                </button>
              </motion.div>
            )}

            {workflowStep === 2 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
                <div className="flex items-center gap-2 text-zinc-400">
                  <Settings className="w-4 h-4" />
                  <h2 className="text-xs font-bold uppercase tracking-widest">2단계: 호흡 설정</h2>
                </div>
                <p className="text-sm text-zinc-400">대본을 확인했습니다. 한 컷당 몇 초 호흡으로 나눌까요?</p>
                <div className="space-y-2">
                  <div className="flex justify-between text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    <span>초(sec) 설정</span>
                    <span>{secondsPerCut}초 (1초당 5글자)</span>
                  </div>
                  <input 
                    type="range" 
                    min="1" 
                    max="20" 
                    value={secondsPerCut}
                    onChange={(e) => setSecondsPerCut(parseInt(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>
                <button
                  onClick={classifyScript}
                  className="w-full py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 transition-all active:scale-[0.98]"
                >
                  대본 분류 시작
                </button>
                <button
                  onClick={() => setWorkflowStep(1)}
                  className="w-full py-2 text-zinc-500 text-xs hover:text-white transition-colors"
                >
                  대본 수정하러 가기
                </button>
              </motion.div>
            )}

            {workflowStep === 3 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
                <div className="flex items-center gap-2 text-zinc-400">
                  <Play className="w-4 h-4" />
                  <h2 className="text-xs font-bold uppercase tracking-widest">3단계: 프롬프트 생성</h2>
                </div>
                <p className="text-sm text-zinc-400">분류된 리스트를 확인하고 프롬프트 생성을 시작하세요.</p>
                
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 ml-1">화면 비율</label>
                    <select 
                      value={aspectRatio}
                      onChange={(e) => setAspectRatio(e.target.value)}
                      className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs focus:ring-2 focus:ring-emerald-500/50 outline-none"
                    >
                      {ASPECT_RATIOS.map(ar => <option key={ar.value} value={ar.value}>{ar.label}</option>)}
                    </select>
                  </div>
                </div>

                <button
                  onClick={generatePrompts}
                  disabled={isAnalyzing}
                  className="w-full py-4 bg-emerald-500 text-black font-bold rounded-2xl hover:bg-emerald-400 disabled:opacity-50 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                >
                  {isAnalyzing ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImageIcon className="w-5 h-5" />}
                  {isAnalyzing ? "프롬프트 생성 중..." : "진행해 (프롬프트 생성)"}
                </button>

                <div className="flex gap-2">
                  <button
                    onClick={generateImages}
                    disabled={isGenerating || !scenes.some(s => s.image_prompt)}
                    className="flex-1 py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 disabled:opacity-50 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                  >
                    {isGenerating ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5 fill-current" />}
                    {isGenerating 
                      ? "이미지 생성 중..." 
                      : scenes.some(s => s.status === 'completed') 
                        ? "남은 장면 이어하기" 
                        : "전체 이미지 생성 시작"}
                  </button>
                  {isGenerating && (
                    <button
                      onClick={stopGeneration}
                      className="px-6 py-4 bg-red-500 text-white font-bold rounded-2xl hover:bg-red-600 transition-all active:scale-[0.98]"
                    >
                      중단
                    </button>
                  )}
                </div>

                {isStopped && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-center">
                    <p className="text-[10px] font-bold text-red-500">
                      사용자에 의해 중단됨 ({scenes.filter(s => s.status === 'completed').length}/{scenes.length} 완료)
                    </p>
                  </div>
                )}

                <button
                  onClick={() => setWorkflowStep(2)}
                  className="w-full py-2 text-zinc-500 text-xs hover:text-white transition-colors"
                >
                  호흡 설정 다시하기
                </button>
              </motion.div>
            )}
          </section>
        </aside>

        {/* Main Content: Display Area */}
        <section className="lg:col-span-8 space-y-6">
          {workflowStep === 1 && (
            <div className="h-[600px] border-2 border-dashed border-white/5 rounded-[40px] flex flex-col items-center justify-center text-zinc-600 space-y-4">
              <div className="w-20 h-20 bg-white/5 rounded-full flex items-center justify-center">
                <TypeIcon className="w-10 h-10 opacity-20" />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium">대본을 입력해주세요</p>
                <p className="text-xs opacity-50">입력된 대본을 바탕으로 룩북을 구성합니다</p>
              </div>
            </div>
          )}

          {workflowStep >= 2 && (
            <div className="space-y-6">
              <div className="bg-[#111] border border-white/5 rounded-3xl p-6">
                <div className="flex items-center justify-between mb-6">
                  <div className="flex items-center gap-2 text-zinc-400">
                    <LayoutGrid className="w-4 h-4" />
                    <h2 className="text-xs font-bold uppercase tracking-widest">대본 분류 리스트 ({scenes.length}개 장면)</h2>
                  </div>
                </div>
                
                <div className="space-y-2 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
                  {scenes.map((scene) => (
                    <div key={scene.scene_id} className="p-4 bg-black/20 border border-white/5 rounded-xl flex gap-4 items-start">
                      <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-1 rounded">#{scene.scene_id}</span>
                      <div className="flex-1">
                        <p className="text-xs text-zinc-300 leading-relaxed">{scene.narration_text}</p>
                        {scene.image_prompt && (
                          <div className="mt-3 pt-3 border-t border-white/5">
                            <p className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest mb-1">Generated Prompt</p>
                            <p className="text-[10px] text-emerald-500/70 italic leading-relaxed">{scene.image_prompt}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {scenes.some(s => s.status === 'completed' || s.status === 'generating' || s.status === 'failed') && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                  {scenes.filter(s => s.status !== 'pending').map((scene) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      key={scene.scene_id}
                      className="group flex flex-col space-y-4"
                    >
                      {/* Image Container */}
                      <div className="relative bg-[#111] border border-white/5 rounded-3xl overflow-hidden aspect-video shadow-2xl">
                        {scene.status === 'generating' ? (
                          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm z-30 space-y-3">
                            <Loader2 className="w-8 h-8 text-emerald-500 animate-spin" />
                            <p className="text-[10px] font-bold text-emerald-500 uppercase tracking-widest">장면 {scene.scene_id} 생성 중...</p>
                          </div>
                        ) : scene.status === 'failed' ? (
                          <div className="absolute inset-0 flex flex-col items-center justify-center bg-red-500/10 backdrop-blur-sm z-30 p-6 text-center space-y-3">
                            <AlertCircle className="w-8 h-8 text-red-500" />
                            <p className="text-[10px] font-bold text-red-500 uppercase tracking-widest">장면 {scene.scene_id} 생성 실패</p>
                            <div className="flex gap-2">
                              <button 
                                onClick={() => regenerateScene(scene.scene_id)}
                                className="px-4 py-2 bg-red-500 text-white text-[10px] font-bold rounded-lg hover:bg-red-600 transition-all"
                              >
                                다시 시도
                              </button>
                            </div>
                          </div>
                        ) : null}

                        {scene.imageUrl && (
                          <>
                            <img 
                              src={scene.imageUrl} 
                              alt={`장면 ${scene.scene_id}`}
                              className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                              referrerPolicy="no-referrer"
                            />
                            {/* Action Buttons Overlay (Subtle) */}
                            <div className="absolute top-4 right-4 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity z-20">
                              <button 
                                onClick={() => {
                                  setSelectedScene(scene);
                                  setTempPrompt(scene.image_prompt);
                                }}
                                className="p-2.5 bg-black/60 hover:bg-emerald-500 hover:text-black text-white rounded-full backdrop-blur-md transition-all border border-white/10"
                                title="상세보기 및 편집"
                              >
                                <Maximize2 className="w-4 h-4" />
                              </button>
                              <button 
                                onClick={() => downloadImage(scene.imageUrl!, scene.scene_id)}
                                className="p-2.5 bg-black/60 hover:bg-white hover:text-black text-white rounded-full backdrop-blur-md transition-all border border-white/10"
                                title="다운로드"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      {/* Narration Text (Below Image) */}
                      <div className="px-1">
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded">#{scene.scene_id}</span>
                          <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest">Narration</span>
                        </div>
                        <p className="text-sm text-zinc-300 leading-relaxed font-medium">
                          {scene.narration_text}
                        </p>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Modal: Scene Detail */}
      <AnimatePresence>
        {selectedScene && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-xl p-6 md:p-12 flex items-center justify-center"
            onClick={() => setSelectedScene(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="max-w-7xl w-full grid grid-cols-1 lg:grid-cols-3 gap-12"
              onClick={e => e.stopPropagation()}
            >
              <div className="lg:col-span-2 rounded-[40px] overflow-hidden bg-zinc-900 shadow-3xl border border-white/10 flex items-center justify-center">
                <img 
                  src={selectedScene.imageUrl} 
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="space-y-8 flex flex-col justify-center">
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="text-emerald-500 font-bold text-xs uppercase tracking-widest bg-emerald-500/10 px-3 py-1 rounded-full">장면 {selectedScene.scene_id}</span>
                    <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest">Visual Detail</span>
                  </div>
                  <h2 className="text-3xl font-bold tracking-tight">상세보기 및 편집</h2>
                </div>
                
                <div className="space-y-6">
                  <div className="space-y-2">
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 flex items-center gap-2">
                      <TypeIcon className="w-3 h-3" />
                      매칭 대사 (Narration)
                    </h3>
                    <p className="text-base text-white leading-relaxed font-medium">{selectedScene.narration_text}</p>
                  </div>

                  <div className="space-y-3">
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 flex items-center gap-2">
                      <Edit3 className="w-3 h-3" />
                      비주얼 프롬프트 (Prompt)
                    </h3>
                    <textarea
                      value={tempPrompt}
                      onChange={(e) => setTempPrompt(e.target.value)}
                      className="w-full h-48 bg-white/5 border border-white/10 rounded-2xl p-4 text-sm text-emerald-500/90 italic leading-relaxed focus:ring-2 focus:ring-emerald-500/30 outline-none resize-none transition-all"
                      placeholder="영문 프롬프트를 입력하세요..."
                    />
                    <button 
                      onClick={() => {
                        regenerateScene(selectedScene.scene_id, tempPrompt);
                        setSelectedScene(null);
                      }}
                      className="w-full py-4 bg-emerald-500 text-black font-black rounded-2xl hover:bg-emerald-400 transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
                    >
                      <RefreshCw className="w-5 h-5" />
                      변경사항 적용 및 재생성
                    </button>
                  </div>

                  <div className="pt-4 border-t border-white/5">
                    <h3 className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-2">네거티브 프롬프트</h3>
                    <p className="text-[11px] text-zinc-500 italic leading-relaxed">{selectedScene.negative_prompt}</p>
                  </div>
                </div>

                <div className="flex gap-4 pt-4">
                  <button 
                    onClick={() => downloadImage(selectedScene.imageUrl!, selectedScene.scene_id)}
                    className="flex-1 py-4 bg-white text-black font-bold rounded-2xl hover:bg-zinc-200 transition-all flex items-center justify-center gap-2"
                  >
                    <Download className="w-5 h-5" />
                    PNG 다운로드
                  </button>
                  <button 
                    onClick={() => setSelectedScene(null)}
                    className="px-8 py-4 bg-white/5 text-white font-bold rounded-2xl hover:bg-white/10 transition-all border border-white/5"
                  >
                    닫기
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
