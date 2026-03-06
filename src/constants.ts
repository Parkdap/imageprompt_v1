import { GoogleGenAI, Type, Modality, GenerateContentResponse } from "@google/genai";

export const NEGATIVE_PROMPT = "six fingers, extra fingers, deformed hands, mutated limbs, disfigured body, extra limbs, bad anatomy, distorted face, fused fingers";

export interface Scene {
  scene_id: number;
  narration_text: string;
  image_prompt: string;
  negative_prompt: string;
  status: 'pending' | 'generating' | 'completed' | 'failed';
  imageUrl?: string;
  error?: string;
}

export interface AnalysisResult {
  character_bible: string;
  scenes: { scene_id: number; narration_text: string; description: string }[];
}

export const ASPECT_RATIOS = [
  { label: "16:9 (가로형)", value: "16:9" },
  { label: "1:1 (정사각형)", value: "1:1" },
  { label: "9:16 (세로형)", value: "9:16" },
];

export const STYLES = [
  { label: "실사 (Photorealistic)", value: "Photorealistic, cinematic lighting, high detail, 8k" },
  { label: "3D 렌더링 (3D Render)", value: "3D Pixar style, Octane render, stylized, vibrant colors" },
  { label: "애니메이션 (Animation)", value: "Modern high-quality anime style, clean lines, expressive" },
];
