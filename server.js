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

// Categories: contest(공모전) / scholarship(장학금) / survey(설문 · 추첨 · 퀴즈)
// Survey items use a 3-state status instead of the completed checkbox:
// active(진행중) -> waiting(발표대기) -> announced(발표완료).
// A waiting item whose announcementDate (YYYY-MM-DD, KST) has passed is
// reported as announced automatically.
const CATEGORIES = ['contest', 'scholarship', 'survey'];
const SURVEY_STATUSES = ['active', 'waiting', 'announced'];

function inferCategory(title) {
  const t = typeof title === 'string' ? title : '';
  if (/^\s*\[(설문|퀴즈|추첨|투표)\]/.test(t)) return 'survey';
  if (/(장학금|장학생|학비지원)/.test(t) && !/(멘토|봉사단|기숙사|서포터즈)/.test(t)) {
    return 'scholarship';
  }
  if (/(설문조사|만족도\s*조사|만족도\s*설문|의견\s*수렴|수요조사|퀴즈|설문)/.test(t) && !/(공모전|공모|대회)/.test(t)) {
    return 'survey';
  }
  return 'contest';
}

function normalizeCategory(input, title) {
  if (input === undefined) return inferCategory(title);
  return CATEGORIES.includes(input) ? input : null;
}

function normalizeAnnouncementDate(input) {
  if (input === undefined || input === null || input === '') return null;
  if (typeof input !== 'string') return undefined; // invalid marker
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return undefined;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return undefined;
  }
  return trimmed;
}

function kstToday(nowMs = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

// Fill in category/status/announcementDate for legacy items that predate them.
// Legacy survey items that were completed or expired start as 발표대기.
function normalizeItem(item, nowMs = Date.now()) {
  const category = CATEGORIES.includes(item.category) ? item.category : inferCategory(item.title);
  const normalized = {
    ...item,
    category,
    tags: Array.isArray(item.tags) ? item.tags : [],
    completed: Boolean(item.completed),
  };
  if (category === 'survey') {
    const deadlineMs = Date.parse(item.deadline);
    const isExpired = !Number.isNaN(deadlineMs) && deadlineMs <= nowMs;
    normalized.status = SURVEY_STATUSES.includes(item.status)
      ? item.status
      : normalized.completed || isExpired
        ? 'waiting'
        : 'active';
    const announcementDate = normalizeAnnouncementDate(item.announcementDate);
    normalized.announcementDate = announcementDate === undefined ? null : announcementDate;
    normalized.completed = normalized.status !== 'active';
  } else {
    normalized.status = null;
    normalized.announcementDate = null;
  }
  return normalized;
}

function effectiveStatus(item, nowMs = Date.now()) {
  if (item.category !== 'survey') return null;
  if (
    item.status === 'waiting' &&
    item.announcementDate &&
    kstToday(nowMs) > item.announcementDate
  ) {
    return 'announced';
  }
  return item.status;
}

function presentItem(item, nowMs = Date.now()) {
  const normalized = normalizeItem(item, nowMs);
  return { ...normalized, status: effectiveStatus(normalized, nowMs) };
}

function normalizeTags(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) return null;
  const tags = [...new Set(input.filter((t) => ALLOWED_TAGS.includes(t)))];
  return tags.length === input.length ? tags : null;
}

function sortItems(items, nowMs = Date.now()) {
  // Section rank: 진행중(0) -> 발표대기(1) -> 완료/발표완료(2)
  const rank = (item) => {
    if (item.category === 'survey') {
      const status = effectiveStatus(item, nowMs);
      return status === 'active' ? 0 : status === 'waiting' ? 1 : 2;
    }
    const deadlineMs = Date.parse(item.deadline);
    const isExpired = !Number.isNaN(deadlineMs) && deadlineMs <= nowMs;
    return item.completed || isExpired ? 2 : 0;
  };

  return [...items].sort((a, b) => {
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    const aMs = Date.parse(a.deadline) || 0;
    const bMs = Date.parse(b.deadline) || 0;
    // 진행중: soonest deadline first; 발표대기: soonest announcement first;
    // 완료/발표완료: most recent deadline first.
    if (rank(a) === 0) return aMs - bMs || a.createdAt.localeCompare(b.createdAt);
    if (rank(a) === 1) {
      const aAnn = a.announcementDate || '9999-12-31';
      const bAnn = b.announcementDate || '9999-12-31';
      return aAnn.localeCompare(bAnn) || aMs - bMs;
    }
    return bMs - aMs || b.createdAt.localeCompare(a.createdAt);
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/items', async (_req, res, next) => {
  try {
    const items = (await readItems()).map((item) => normalizeItem(item));
    res.json({
      items: sortItems(items).map((item) => presentItem(item)),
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
    const category = normalizeCategory(req.body?.category, title);
    const announcementDate = normalizeAnnouncementDate(req.body?.announcementDate);
    const status = req.body?.status;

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
    if (category === null) {
      return res.status(400).json({ error: '분류는 공모전, 장학금, 설문 · 추첨 · 퀴즈 중에서 선택해 주세요.' });
    }
    if (announcementDate === undefined) {
      return res.status(400).json({ error: '발표 예정일은 YYYY-MM-DD 형식으로 입력해 주세요.' });
    }
    if (status !== undefined && !SURVEY_STATUSES.includes(status)) {
      return res.status(400).json({ error: '상태는 진행중, 발표대기, 발표완료 중에서 선택해 주세요.' });
    }

    const newItem = await enqueue(async () => {
      const items = await readItems();
      const item = normalizeItem({
        id: crypto.randomUUID(),
        title,
        deadline,
        url,
        tags,
        category,
        status: category === 'survey' ? status || 'active' : null,
        announcementDate: category === 'survey' ? announcementDate : null,
        completed: false,
        createdAt: new Date().toISOString(),
      });
      items.push(item);
      await writeItems(items);
      return item;
    });

    res.status(201).json({ item: presentItem(newItem) });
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

    if (req.body?.category !== undefined) {
      if (!CATEGORIES.includes(req.body.category)) {
        return res.status(400).json({ error: '분류는 공모전, 장학금, 설문 · 추첨 · 퀴즈 중에서 선택해 주세요.' });
      }
      updates.category = req.body.category;
    }

    if (req.body?.status !== undefined) {
      if (!SURVEY_STATUSES.includes(req.body.status)) {
        return res.status(400).json({ error: '상태는 진행중, 발표대기, 발표완료 중에서 선택해 주세요.' });
      }
      updates.status = req.body.status;
    }

    if (req.body?.announcementDate !== undefined) {
      const announcementDate = normalizeAnnouncementDate(req.body.announcementDate);
      if (announcementDate === undefined) {
        return res.status(400).json({ error: '발표 예정일은 YYYY-MM-DD 형식으로 입력해 주세요.' });
      }
      updates.announcementDate = announcementDate;
    }

    const updatedItem = await enqueue(async () => {
      const items = await readItems();
      const idx = items.findIndex((x) => x.id === id);
      if (idx === -1) return null;
      const current = normalizeItem(items[idx]);
      const merged = { ...current, ...updates };
      // Legacy completed checkbox on a survey item maps onto the 3-state
      // status: checked -> 발표대기, unchecked -> 진행중.
      if (
        merged.category === 'survey' &&
        updates.completed !== undefined &&
        updates.status === undefined
      ) {
        merged.status = updates.completed ? 'waiting' : 'active';
      }
      // Moving into the survey category without an explicit status keeps
      // the completed/expired -> 발표대기 rule; leaving it drops the status.
      if (updates.category !== undefined && updates.category !== current.category) {
        if (merged.category === 'survey' && updates.status === undefined) {
          merged.status = null;
        }
        if (merged.category !== 'survey') {
          merged.status = null;
          merged.announcementDate = null;
          if (updates.completed === undefined) {
            merged.completed = current.category === 'survey' ? current.status !== 'active' : current.completed;
          }
        }
      }
      items[idx] = normalizeItem(merged);
      await writeItems(items);
      return items[idx];
    });

    if (!updatedItem) {
      return res.status(404).json({ error: '항목을 찾을 수 없습니다.' });
    }

    res.json({ item: presentItem(updatedItem) });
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
  .then(async () => {
    // One-time migration: persist inferred category/status/announcementDate
    // for legacy items so later deadline expiry does not reclassify them.
    const items = await readItems();
    const normalized = items.map((item) => normalizeItem(item));
    if (JSON.stringify(normalized) !== JSON.stringify(items)) {
      await writeItems(normalized);
      console.log(`Migrated ${normalized.length} items to category/status schema`);
    }
  })
  .then(() => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`wku-board server listening on http://0.0.0.0:${PORT} (DATA_DIR=${DATA_DIR})`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize data directory:', err);
    process.exit(1);
  });
