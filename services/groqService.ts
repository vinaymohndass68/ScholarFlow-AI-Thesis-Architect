import { ResearchSource, AcademicLevel } from "../types";

const API_BASE = "/api";

const post = async <T>(endpoint: string, body: Record<string, unknown>): Promise<T> => {
  let response: Response;

  try {
    response = await fetch(`${API_BASE}/${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      "Unable to connect to the ScholarFlow backend. Please ensure the backend server is running."
    );
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error || `Request failed with status ${response.status}`
    );
  }

  return data as T;
};

export const generateThesisOutline = async (
  title: string,
  field: string,
  language: string,
  level: AcademicLevel
) => {
  return post<{
    abstract: string;
    chapters: { title: string; sections: string[] }[];
  }>("outline", { title, field, language, level });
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
  const result = await post<{ text: string }>("draft", {
    thesisTitle,
    thesisAbstract,
    chapterTitle,
    sectionTitle,
    language,
    level,
    previousContext: previousContext || "",
  });

  return result.text;
};

export const researchTopic = async (
  query: string,
  language: string,
  level: AcademicLevel
) => {
  return post<{
    text: string;
    sources: ResearchSource[];
  }>("research", { query, language, level });
};

export const refineContent = async (
  content: string,
  instruction: string,
  language: string,
  level: AcademicLevel
) => {
  const result = await post<{ text: string }>("refine", {
    content,
    instruction,
    language,
    level,
  });

  return result.text;
};
