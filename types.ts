
export type AcademicLevel = 'Undergraduate' | 'Masters' | 'PhD';

export interface Citation {
  id: string;
  title: string;
  url: string;
  author?: string;
  date?: string;
  addedAt: number;
}

export interface Footnote {
  id: string;
  index: number;
  content: string;
}

export interface Section {
  id: string;
  title: string;
  content: string;
  isCompleted: boolean;
  footnotes: Footnote[];
}

export interface Chapter {
  id: string;
  title: string;
  sections: Section[];
}

export interface Thesis {
  id: string;
  title: string;
  field: string;
  language: string;
  level: AcademicLevel;
  abstract: string;
  chapters: Chapter[];
  bibliography: Citation[];
  createdAt: number;
  lastModified: number;
}

export interface ResearchSource {
  title: string;
  uri: string;
  snippet?: string;
}

export type AssistantMode = 'RESEARCH' | 'OUTLINE' | 'CRITIQUE' | 'EXPAND' | 'BIBLIOGRAPHY' | 'FOOTNOTES';
