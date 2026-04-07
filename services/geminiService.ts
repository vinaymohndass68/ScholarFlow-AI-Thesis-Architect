
import { GoogleGenAI, Type, GenerateContentResponse } from "@google/genai";
import { ResearchSource, AcademicLevel } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

/**
 * Robust handling for API errors with exponential backoff.
 * Retries on 429 (Rate Limit) and 5xx (Server) errors.
 */
const callWithRetry = async <T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> => {
  let lastError: any;
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (error: any) {
      lastError = error;
      // Extract status code from various possible error formats
      const status = error?.status || error?.code || (error?.message?.includes('429') ? 429 : 0);
      
      if (status === 429 || status >= 500) {
        const delay = Math.pow(2, i) * 2000 + Math.random() * 1000;
        console.warn(`API error (${status}). Retrying in ${Math.round(delay)}ms... (Attempt ${i + 1}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
};

export const generateThesisOutline = async (title: string, field: string, language: string, level: AcademicLevel) => {
  return callWithRetry(async () => {
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: `As an expert academic advisor, generate a comprehensive ${level}-level thesis outline titled "${title}" in the field of ${field}. The entire response must be in ${language}. Ensure the chapters follow standard scholarly progression (Introduction, Literature Review, Methodology, Analysis, etc.).`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            abstract: { type: Type.STRING },
            chapters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  sections: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                  }
                },
                required: ["title", "sections"]
              }
            }
          },
          required: ["abstract", "chapters"]
        }
      }
    });

    return JSON.parse(response.text || '{}');
  });
};

export const draftFullSection = async (
  thesisTitle: string, 
  thesisAbstract: string, 
  chapterTitle: string, 
  sectionTitle: string, 
  language: string, 
  level: AcademicLevel,
  previousContext?: string
) => {
  return callWithRetry(async () => {
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: `You are writing a ${level} thesis titled: "${thesisTitle}".
Abstract Context: ${thesisAbstract}
Current Chapter: ${chapterTitle}
Specific Section to Write: ${sectionTitle}

${previousContext ? `Context from previous sections: ${previousContext.substring(0, 1000)}` : ''}

Task: Write a comprehensive, high-quality, and formally structured academic draft for this section. It must be at least 600 words, use formal academic ${language}, and include theoretical frameworks, deep analysis, and logical transitions. Respond ONLY with the drafted text.`,
      config: {
        temperature: 0.7,
      }
    });

    return response.text;
  });
};

export const researchTopic = async (query: string, language: string, level: AcademicLevel) => {
  return callWithRetry(async () => {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: `As a ${level} research assistant, provide a scholarly summary regarding: "${query}". Respond in ${language}. Use professional terminology suitable for this academic level.`,
      config: {
        tools: [{ googleSearch: {} }]
      }
    });

    const sources: ResearchSource[] = response.candidates?.[0]?.groundingMetadata?.groundingChunks?.map((chunk: any) => ({
      title: chunk.web?.title || 'Academic Source',
      uri: chunk.web?.uri || '#',
    })) || [];

    return {
      text: response.text,
      sources
    };
  });
};

export const refineContent = async (content: string, instruction: string, language: string, level: AcademicLevel) => {
  return callWithRetry(async () => {
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: `Academic Context: ${level} Thesis\nLanguage: ${language}\nOriginal Content: "${content}"\n\nTask: ${instruction}\n\nDeliver the revised text strictly in ${language}.`,
    });

    return response.text;
  });
};
