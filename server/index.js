import express from 'express';
import dotenv from 'dotenv';
import Groq from 'groq-sdk';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(express.json({ limit: '5mb' }));

const groq = process.env.GROQ_API_KEY
  ? new Groq({ apiKey: process.env.GROQ_API_KEY })
  : null;

const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

const validate = (fields, body) => {
  for (const field of fields) {
    if (typeof body[field] !== 'string' || !body[field].trim()) {
      return `Missing or invalid field: ${field}`;
    }
  }
  return null;
};

const requireGroq = (req, res, next) => {
  if (!groq) {
    return res.status(503).json({
      error: 'Groq API key is not configured on the backend.'
    });
  }
  next();
};

const chat = async (messages, options = {}) => {
  let lastError;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await groq.chat.completions.create({
        model: MODEL,
        messages,
        ...options
      });
    } catch (error) {
      lastError = error;
      const status = error?.status || 0;

      if (status !== 429 && status < 500) throw error;

      if (attempt < 2) {
        await new Promise(resolve =>
          setTimeout(resolve, 1500 * (2 ** attempt))
        );
      }
    }
  }

  throw lastError;
};

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ScholarFlow Groq Backend',
    keyConfigured: Boolean(groq),
    model: MODEL
  });
});

// 1. Generate thesis outline
app.post('/api/outline', requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['title', 'field', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { title, field, language, level } = req.body;

    const completion = await chat([
      {
        role: 'system',
        content: 'You are an expert academic thesis advisor. Return valid JSON only, with no Markdown fences.'
      },
      {
        role: 'user',
        content: `Generate a comprehensive ${level}-level thesis outline titled "${title}" in ${field}. Write everything in ${language}. Include a scholarly abstract and chapters with sections. Follow standard academic progression.

Return this exact JSON structure:
{
  "abstract": "string",
  "chapters": [
    {
      "title": "string",
      "sections": ["string"]
    }
  ]
}`
      }
    ], {
      temperature: 0.4,
      response_format: { type: 'json_object' }
    });

    const result = JSON.parse(
      completion.choices[0]?.message?.content || '{}'
    );

    if (!result.abstract || !Array.isArray(result.chapters)) {
      throw new Error('The AI returned an invalid thesis outline.');
    }

    res.json(result);
  } catch (error) {
    console.error('Outline error:', error);
    res.status(500).json({
      error: error.message || 'Failed to generate thesis outline.'
    });
  }
});

// 2. Draft thesis section
app.post('/api/draft', requireGroq, async (req, res) => {
  try {
    const error = validate(
      [
        'thesisTitle',
        'thesisAbstract',
        'chapterTitle',
        'sectionTitle',
        'language',
        'level'
      ],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const {
      thesisTitle,
      thesisAbstract,
      chapterTitle,
      sectionTitle,
      language,
      level,
      previousContext = ''
    } = req.body;

    const completion = await chat([
      {
        role: 'system',
        content: 'You are an expert academic writer. Produce original, coherent, critically analytical academic prose. Never invent citations, quotations, statistics, or references. Clearly identify claims requiring verification.'
      },
      {
        role: 'user',
        content: `Write a ${level}-level thesis section.

Thesis: ${thesisTitle}
Abstract: ${thesisAbstract}
Chapter: ${chapterTitle}
Section: ${sectionTitle}
Language: ${language}

Previous section context:
${String(previousContext).substring(0, 3000)}

Write a comprehensive academic draft of at least 600 words, with appropriate theoretical discussion, critical analysis and logical transitions. Respond only with the drafted text.`
      }
    ], {
      temperature: 0.7,
      max_completion_tokens: 6000
    });

    res.json({
      text: completion.choices[0]?.message?.content || ''
    });
  } catch (error) {
    console.error('Draft error:', error);
    res.status(500).json({
      error: error.message || 'Failed to draft thesis section.'
    });
  }
});

// 3. Research topic
app.post('/api/research', requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['query', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { query, language, level } = req.body;

    const completion = await chat([
      {
        role: 'system',
        content: 'You are a scholarly research assistant. Provide balanced academic summaries. Do not invent sources, URLs, authors, publication dates, or citations. Clearly distinguish established findings from uncertainty.'
      },
      {
        role: 'user',
        content: `Provide a scholarly research overview of: "${query}". Academic level: ${level}. Language: ${language}.

Cover key concepts, major debates, relevant theoretical perspectives, research gaps and possible directions for further study. Identify important claims that need verification.`
      }
    ], {
      temperature: 0.3,
      max_completion_tokens: 5000
    });

    res.json({
      text: completion.choices[0]?.message?.content || '',
      sources: []
    });
  } catch (error) {
    console.error('Research error:', error);
    res.status(500).json({
      error: error.message || 'Research request failed.'
    });
  }
});

// 4. Refine academic content
app.post('/api/refine', requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['content', 'instruction', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { content, instruction, language, level } = req.body;

    const completion = await chat([
      {
        role: 'system',
        content: 'You are an expert academic editor. Preserve the original meaning and factual claims. Improve scholarly clarity, coherence, grammar and academic tone. Do not fabricate citations or facts.'
      },
      {
        role: 'user',
        content: `Academic level: ${level}
Required language: ${language}

Original content:
${content}

Editing instructions:
${instruction}

Return only the revised academic text.`
      }
    ], {
      temperature: 0.4,
      max_completion_tokens: 6000
    });

    res.json({
      text: completion.choices[0]?.message?.content || ''
    });
  } catch (error) {
    console.error('Refine error:', error);
    res.status(500).json({
      error: error.message || 'Content refinement failed.'
    });
  }
});

app.use((err, req, res, next) => {
  console.error('Backend error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error.'
  });
});

app.listen(PORT, () => {
  console.log(`ScholarFlow backend running at http://localhost:${PORT}`);
  console.log(`Groq model: ${MODEL}`);
  console.log(`Groq API key configured: ${Boolean(groq)}`);
});
