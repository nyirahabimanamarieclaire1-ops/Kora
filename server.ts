import dotenv from 'dotenv';
dotenv.config();

import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const AI_MODEL = 'gemini-helium';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

// Minimal in-memory rate limiter for AI endpoints (per IP, 30 req / 5 min)
const rateBucket = new Map<string, { count: number; resetAt: number }>();
function rateLimitAi(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = rateBucket.get(key);
  if (!entry || now > entry.resetAt) {
    rateBucket.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return next();
  }
  if (entry.count >= 30) {
    return res.status(429).json({
      error: 'Too many AI requests. Please wait a minute and try again.',
    });
  }
  entry.count += 1;
  return next();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function handleAiError(res: Response, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
    return res.status(403).json({
      error: 'Gemini API key is invalid or unauthorized. Please check Settings > Secrets.',
    });
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return res.status(429).json({
      error: 'Gemini API quota reached. Please try again later or check your API plan.',
    });
  }
  console.error('Gemini API route error:', message);
  return res.status(502).json({
    error: 'Unable to complete the AI request right now. Please try again.',
  });
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  });
});

// 1. AI-Assisted Description, Hashtags & Accessibility Captions
const captionSchema = z.object({
  title: z.string().trim().min(2).max(140),
  notes: z.string().trim().max(1200).default(''),
  category: z.string().trim().min(1).max(40).default('General'),
  language: z.string().trim().min(2).max(20).default('English'),
  contentType: z.enum(['short', 'long', 'image', 'text']).default('short'),
});

app.post('/api/ai/caption-and-description', rateLimitAi, async (req: Request, res: Response) => {
  const parsed = captionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input details.', issues: parsed.error.flatten() });
  }
  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in server secrets yet.',
    });
  }

  try {
    const { title, notes, category, language, contentType } = parsed.data;
    const interaction = await ai.interactions.create({
      model: AI_MODEL,
      system_instruction:
        'You are a creator publishing assistant for a global social video and learning platform. Write concise, accurate, natural-sounding copy in the requested language. Do not invent factual statistics or claims that are not in the creator notes. Keep hashtags lowercase without spaces or # symbols.',
      input: `Create publishing metadata for a ${contentType} post.\nTitle: ${title}\nCategory: ${category}\nLanguage: ${language}\nCreator notes: ${notes || 'None provided.'}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            description: { type: 'string', description: 'Compelling 1-2 sentence post description.' },
            hashtags: {
              type: 'array',
              items: { type: 'string' },
              description: 'Up to 6 relevant lowercase hashtags without the # sign.',
            },
            captions: {
              type: 'array',
              items: { type: 'string' },
              description: '4 to 6 short timed caption lines like [00:00] Opening line.',
            },
          },
          required: ['description', 'hashtags', 'captions'],
        },
      },
    });

    const raw = interaction.output_text?.trim() || '{}';
    const data = JSON.parse(raw);
    return res.json({
      description: typeof data.description === 'string' ? data.description.slice(0, 1800) : '',
      hashtags: Array.isArray(data.hashtags)
        ? data.hashtags.map((t: unknown) => String(t).replace(/^#/, '').trim()).filter(Boolean).slice(0, 8)
        : [],
      captions: Array.isArray(data.captions)
        ? data.captions.map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 10)
        : [],
      aiNote: 'AI-generated draft — review before publishing.',
    });
  } catch (err) {
    return handleAiError(res, err);
  }
});

// 2. Multilingual Translation Assistance
const translateSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  targetLanguage: z.string().trim().min(2).max(40),
  sourceLanguage: z.string().trim().max(40).optional(),
});

app.post('/api/ai/translate', rateLimitAi, async (req: Request, res: Response) => {
  const parsed = translateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide text and a target language.' });
  }
  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not configured in server secrets yet.' });
  }

  try {
    const { text, targetLanguage, sourceLanguage } = parsed.data;
    const interaction = await ai.interactions.create({
      model: AI_MODEL,
      system_instruction:
        'You are a careful multilingual translator for a global social platform. Preserve tone, idioms, and meaning accurately. Return only the translation in JSON.',
      input: `Translate the following text${sourceLanguage ? ` from ${sourceLanguage}` : ''} into ${targetLanguage}.\n\nText:\n${text}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            translatedText: { type: 'string' },
            detectedLanguage: { type: 'string' },
          },
          required: ['translatedText', 'detectedLanguage'],
        },
      },
    });
    const data = JSON.parse(interaction.output_text?.trim() || '{}');
    return res.json({
      translatedText: typeof data.translatedText === 'string' ? data.translatedText : '',
      detectedLanguage: typeof data.detectedLanguage === 'string' ? data.detectedLanguage : 'Auto',
      aiNote: 'AI translation — verify nuance for sensitive or technical topics.',
    });
  } catch (err) {
    return handleAiError(res, err);
  }
});

// 3. AI-Powered Multilingual Search & Discovery
const searchSchema = z.object({
  query: z.string().trim().min(2).max(300),
  preferredLanguage: z.string().trim().max(30).default('English'),
  catalog: z
    .array(
      z.object({
        id: z.string().max(128),
        title: z.string().max(140),
        category: z.string().max(40),
        language: z.string().max(20),
        description: z.string().max(300),
      }),
    )
    .max(30),
});

app.post('/api/ai/search', rateLimitAi, async (req: Request, res: Response) => {
  const parsed = searchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid search query payload.' });
  }
  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not configured in server secrets yet.' });
  }

  try {
    const { query, preferredLanguage, catalog } = parsed.data;
    const interaction = await ai.interactions.create({
      model: AI_MODEL,
      system_instruction:
        'You are a multilingual discovery assistant. Given a user query and a list of available posts, rank the most relevant post IDs (even if written in different languages) and suggest 1 concise cross-topic exploration suggestion so users discover beyond their bubble. Do not invent post IDs that are not in the catalog. Mark insights clearly as discovery guidance, not verified factual claims.',
      input: `User query: "${query}"\nPreferred language: ${preferredLanguage}\nCatalog:\n${JSON.stringify(catalog)}`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            matchedIds: { type: 'array', items: { type: 'string' } },
            summary: { type: 'string', description: 'One concise sentence explaining why these match.' },
            exploreTopic: { type: 'string', description: 'One related topic to explore beyond existing interests.' },
          },
          required: ['matchedIds', 'summary', 'exploreTopic'],
        },
      },
    });
    const validIds = new Set(catalog.map((c) => c.id));
    const data = JSON.parse(interaction.output_text?.trim() || '{}');
    return res.json({
      matchedIds: Array.isArray(data.matchedIds)
        ? data.matchedIds.map(String).filter((id: string) => validIds.has(id))
        : [],
      summary: typeof data.summary === 'string' ? data.summary : '',
      exploreTopic: typeof data.exploreTopic === 'string' ? data.exploreTopic : '',
      aiNote: 'AI-assisted ranking — based on the current platform catalog.',
    });
  } catch (err) {
    return handleAiError(res, err);
  }
});

// 4. Creator Assistance & Script Coach
const coachSchema = z.object({
  topic: z.string().trim().min(3).max(200),
  goal: z.enum(['educate', 'entertain', 'storytell', 'community']).default('educate'),
  format: z.enum(['short', 'long']).default('short'),
  language: z.string().trim().max(30).default('English'),
});

app.post('/api/ai/creator-coach', rateLimitAi, async (req: Request, res: Response) => {
  const parsed = coachSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a valid video topic.' });
  }
  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({ error: 'GEMINI_API_KEY is not configured in server secrets yet.' });
  }

  try {
    const { topic, goal, format, language } = parsed.data;
    const interaction = await ai.interactions.create({
      model: AI_MODEL,
      system_instruction:
        'You are a pragmatic video producer helping independent creators craft clear, engaging content. Avoid hype and fabricated metrics. Output structured JSON in the requested language.',
      input: `Plan a ${format}-form video on "${topic}" with goal: ${goal}. Language: ${language}.`,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            hook: { type: 'string', description: 'Opening 3-second hook.' },
            outline: { type: 'array', items: { type: 'string' }, description: '3 to 5 clear structural beats.' },
            callToAction: { type: 'string', description: 'Authentic closing prompt for viewers.' },
            multilingualTip: { type: 'string', description: 'Short advice for reaching global audiences.' },
          },
          required: ['hook', 'outline', 'callToAction', 'multilingualTip'],
        },
      },
    });
    const data = JSON.parse(interaction.output_text?.trim() || '{}');
    return res.json({
      hook: typeof data.hook === 'string' ? data.hook : '',
      outline: Array.isArray(data.outline) ? data.outline.map(String).slice(0, 6) : [],
      callToAction: typeof data.callToAction === 'string' ? data.callToAction : '',
      multilingualTip: typeof data.multilingualTip === 'string' ? data.multilingualTip : '',
      aiNote: 'AI-suggested outline — adapt with your own perspective and verify facts before publishing.',
    });
  } catch (err) {
    return handleAiError(res, err);
  }
});

// Mount Vite in dev or serve static dist in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kora server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
