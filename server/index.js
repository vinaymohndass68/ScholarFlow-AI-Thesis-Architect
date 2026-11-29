import express from 'express';
import dotenv from 'dotenv';
import Groq from 'groq-sdk';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(express.json({ limit: '5mb' }));

const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many AI requests. Please try again after 15 minutes.'
  }
});

const groq = process.env.GROQ_API_KEY
  ? new Groq({ apiKey: process.env.GROQ_API_KEY })
  : null;

const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const usageStats = {
  startedAt: new Date().toISOString(),
  calls: 0,
  successfulCalls: 0,
  failedCalls: 0,
  rateLimitErrors: 0,
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  lastRequestAt: null,
  lastError: null
};

const endpointStats = {
  outline: { calls: 0, successfulCalls: 0, failedCalls: 0, totalTokens: 0 },
  draft: { calls: 0, successfulCalls: 0, failedCalls: 0, totalTokens: 0 },
  research: { calls: 0, successfulCalls: 0, failedCalls: 0, totalTokens: 0 },
  refine: { calls: 0, successfulCalls: 0, failedCalls: 0, totalTokens: 0 }
};

const trackedChat = async (endpoint, messages, options = {}) => {
  const stats = endpointStats[endpoint];

  if (!stats) {
    throw new Error(`Unknown usage endpoint: ${endpoint}`);
  }

  stats.calls++;

  try {
    const completion = await chat(messages, options);

    stats.successfulCalls++;
    stats.totalTokens += completion.usage?.total_tokens || 0;

    return completion;
  } catch (error) {
    stats.failedCalls++;
    throw error;
  }
};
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
  usageStats.calls++;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const completion = await groq.chat.completions.create({
        model: MODEL,
        messages,
        ...options
      });

      const usage = completion.usage || {};

      usageStats.successfulCalls++;
      usageStats.promptTokens += usage.prompt_tokens || 0;
      usageStats.completionTokens += usage.completion_tokens || 0;
      usageStats.totalTokens += usage.total_tokens || 0;
      usageStats.lastRequestAt = new Date().toISOString();
      usageStats.lastError = null;

      return completion;

    } catch (error) {
      const status = error?.status || 0;

      usageStats.lastError = {
        status,
        message: error.message || 'Unknown Groq API error',
        retryAfter: error.headers?.get?.('retry-after') || null,
        timestamp: new Date().toISOString()
      };

      // Do not retry rate-limit or other client errors.
      if (status === 429) {
        usageStats.failedCalls++;
        usageStats.rateLimitErrors++;
        throw error;
      }

      if (status < 500) {
        usageStats.failedCalls++;
        throw error;
      }

      // Retry temporary server errors.
      if (attempt < 2) {
        await new Promise(resolve =>
          setTimeout(resolve, 1500 * (2 ** attempt))
        );
      } else {
        usageStats.failedCalls++;
        throw error;
      }
    }
  }
};

app.get('/api/usage', (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({
      error: 'Usage monitoring is unavailable in production.'
    });
  }

  res.json({
    service: 'ScholarFlow Groq Usage Monitor',
    model: MODEL,
	endpointBreakdown: endpointStats,
    ...usageStats,
    tokenBreakdown: {
      prompt: usageStats.promptTokens,
      completion: usageStats.completionTokens,
      total: usageStats.totalTokens
    },
    successRate: usageStats.calls > 0
      ? Number(
          (usageStats.successfulCalls / usageStats.calls * 100).toFixed(2)
        )
      : 0
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok'
  });
});

// 1. Generate thesis outline
app.post('/api/outline', aiLimiter, requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['title', 'field', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { title, field, language, level } = req.body;

    const completion = await trackedChat('outline', [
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
app.post('/api/draft', aiLimiter, requireGroq, async (req, res) => {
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

    const completion = await trackedChat('outline', [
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


// 3. Research topic with live web search and sources
app.post('/api/research', aiLimiter, requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['query', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { query, language, level } = req.body;

    const completion = await trackedChat('outline', [
      {
        role: 'system',
        content: `You are a scholarly research assistant with access to live web search.

Research the topic using credible and relevant sources, prioritising:
- Peer-reviewed academic publications
- University and research institution websites
- Government and international organisation reports
- Reputable journals and established publications

Provide balanced academic analysis. Do not invent sources, URLs, authors, publication dates, statistics, or citations.

Use numbered in-text citations such as [1], [2] for factual claims whenever supported by the retrieved sources. Clearly distinguish established findings from uncertainty.`
      },
      {
        role: 'user',
        content: `Research the following topic: "${query}".

Academic level: ${level}
Required language: ${language}

Provide a scholarly research overview covering:
1. Introduction and key concepts
2. Major theories and theoretical perspectives
3. Recent developments and findings
4. Major academic debates
5. Research gaps
6. Possible directions for further study

Use live web search to find relevant sources.`
      }
    ], {
      temperature: 0.3,
      max_completion_tokens: 5000,
      tools: [{ type: 'browser_search' }]
    });

    const message = completion.choices[0]?.message;
    const text = message?.content || '';

    // Collect sources returned by Groq's browser search
    const executedTools = message?.executed_tools || [];

    const rawSources = executedTools.flatMap(tool => [
      ...(tool.search_results?.results || []),
      ...(tool.browser_results || [])
    ]);

    // Validate URLs and remove duplicate sources
    const seenUrls = new Set();

    const sources = rawSources
      .filter(item => {
        if (!item.url) return false;

        try {
          const url = new URL(item.url);

          if (!['http:', 'https:'].includes(url.protocol)) {
            return false;
          }

          if (seenUrls.has(url.href)) return false;

          seenUrls.add(url.href);
          return true;
        } catch {
          return false;
        }
      })
      .map(item => ({
        title: item.title?.trim() || item.url,
        uri: item.url,
        snippet: (item.content || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 500)
      }));

    console.log(
      `Research completed. Sources found: ${sources.length}`
    );

    res.json({
      text,
      sources
    });
  } catch (error) {
    console.error('Research error:', error);
    res.status(500).json({
      error: error.message || 'Research request failed.'
    });
  }
});


// 4. Refine academic content
app.post('/api/refine', aiLimiter, requireGroq, async (req, res) => {
  try {
    const error = validate(
      ['content', 'instruction', 'language', 'level'],
      req.body
    );
    if (error) return res.status(400).json({ error });

    const { content, instruction, language, level } = req.body;

    const completion = await trackedChat('outline', [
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.resolve(__dirname, '..', 'dist');

app.use(express.static(distPath));

app.get(/.*/, (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return next();
  }

  res.sendFile(path.join(distPath, 'index.html'));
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
