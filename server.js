import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'items.json');

const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Serialize file operations so concurrent writes never corrupt items.json
let writeQueue = Promise.resolve();

async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.writeFile(DATA_FILE, '[]\n', 'utf8');
  }
}

async function readItems() {
  await ensureDataFile();
  const raw = await fs.readFile(DATA_FILE, 'utf8');
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeItems(items) {
  await ensureDataFile();
  const tmpFile = `${DATA_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(items, null, 2) + '\n', 'utf8');
  await fs.rename(tmpFile, DATA_FILE);
}

function enqueue(fn) {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => {});
  return run;
}

function normalizeUrl(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const withProtocol = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeDeadline(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // If format is YYYY-MM-DDTHH:mm (no timezone), treat as KST (+09:00)
  const localMatch = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed);
  const isoCandidate = localMatch
    ? `${trimmed.length === 16 ? `${trimmed}:00` : trimmed}+09:00`
    : trimmed;

  const ms = Date.parse(isoCandidate);
  if (Number.isNaN(ms)) return null;

  return new Date(ms).toISOString();
}

const ALLOWED_TAGS = ['추천서', '학점'];

function normalizeTags(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) return null;
  const tags = [...new Set(input.filter((t) => ALLOWED_TAGS.includes(t)))];
  return tags.length === input.length ? tags : null;
}

function sortItems(items, nowMs = Date.now()) {
  const active = [];
  const inactive = [];

  for (const item of items) {
    const deadlineMs = Date.parse(item.deadline);
    const isExpired = Number.isNaN(deadlineMs) ? false : deadlineMs <= nowMs;
    if (item.completed || isExpired) {
      inactive.push({ item, deadlineMs: Number.isNaN(deadlineMs) ? 0 : deadlineMs });
    } else {
      active.push({ item, deadlineMs });
    }
  }

  // Active: soonest deadline first (ascending)
  active.sort((a, b) => a.deadlineMs - b.deadlineMs || a.item.createdAt.localeCompare(b.item.createdAt));

  // Completed / Expired: most recent deadline first (descending)
  inactive.sort((a, b) => b.deadlineMs - a.deadlineMs || b.item.createdAt.localeCompare(a.item.createdAt));

  return [...active.map((x) => x.item), ...inactive.map((x) => x.item)];
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/items', async (_req, res, next) => {
  try {
    const items = await readItems();
    res.json({
      items: sortItems(items).map((item) => ({ ...item, tags: Array.isArray(item.tags) ? item.tags : [] })),
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/items', async (req, res, next) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const deadline = normalizeDeadline(req.body?.deadline);
    const url = normalizeUrl(req.body?.url);
    const tags = normalizeTags(req.body?.tags);

    if (!title || title.length > 200) {
      return res.status(400).json({ error: '제목을 1~200자 이내로 입력해 주세요.' });
    }
    if (!deadline) {
      return res.status(400).json({ error: '올바른 마감 일자 및 시간을 입력해 주세요.' });
    }
    if (!url || url.length > 2000) {
      return res.status(400).json({ error: '올바른 원문 공고 링크(http/https)를 입력해 주세요.' });
    }
    if (tags === null) {
      return res.status(400).json({ error: '태그는 추천서, 학점 중에서만 선택할 수 있습니다.' });
    }

    const newItem = await enqueue(async () => {
      const items = await readItems();
      const item = {
        id: crypto.randomUUID(),
        title,
        deadline,
        url,
        tags,
        completed: false,
        createdAt: new Date().toISOString(),
      };
      items.push(item);
      await writeItems(items);
      return item;
    });

    res.status(201).json({ item: newItem });
  } catch (err) {
    next(err);
  }
});

app.patch('/api/items/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const updates = {};

    if (req.body?.title !== undefined) {
      const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
      if (!title || title.length > 200) {
        return res.status(400).json({ error: '제목을 1~200자 이내로 입력해 주세요.' });
      }
      updates.title = title;
    }

    if (req.body?.deadline !== undefined) {
      const deadline = normalizeDeadline(req.body.deadline);
      if (!deadline) {
        return res.status(400).json({ error: '올바른 마감 일자 및 시간을 입력해 주세요.' });
      }
      updates.deadline = deadline;
    }

    if (req.body?.url !== undefined) {
      const url = normalizeUrl(req.body.url);
      if (!url || url.length > 2000) {
        return res.status(400).json({ error: '올바른 원문 공고 링크(http/https)를 입력해 주세요.' });
      }
      updates.url = url;
    }

    if (req.body?.tags !== undefined) {
      const tags = normalizeTags(req.body.tags);
      if (tags === null) {
        return res.status(400).json({ error: '태그는 추천서, 학점 중에서만 선택할 수 있습니다.' });
      }
      updates.tags = tags;
    }

    if (req.body?.completed !== undefined) {
      if (typeof req.body.completed !== 'boolean') {
        return res.status(400).json({ error: 'completed 값은 boolean이어야 합니다.' });
      }
      updates.completed = req.body.completed;
    }

    const updatedItem = await enqueue(async () => {
      const items = await readItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) return null;
      items[idx] = { ...items[idx], ...updates };
      await writeItems(items);
      return items[idx];
    });

    if (!updatedItem) {
      return res.status(404).json({ error: '항목을 찾을 수 없습니다.' });
    }

    res.json({ item: updatedItem });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/items/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const deleted = await enqueue(async () => {
      const items = await readItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) return false;
      items.splice(idx, 1);
      await writeItems(items);
      return true;
    });

    if (!deleted) {
      return res.status(404).json({ error: '항목을 찾을 수 없습니다.' });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: '서버 오류가 발생했습니다.' });
});

ensureDataFile()
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`wku-board server listening on http://0.0.0.0:${PORT} (DATA_DIR=${DATA_DIR})`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize data directory:', err);
    process.exit(1);
  });
