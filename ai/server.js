const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT) || 3000;
const OLLAMA_BASE = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');

const PUBLIC_DIR = path.join(__dirname, 'public');
const EXAMS_FILE = path.join(__dirname, 'data', 'exams.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function loadExams() {
  const raw = fs.readFileSync(EXAMS_FILE, 'utf8');
  return JSON.parse(raw);
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDays(fromIso, toIso) {
  const a = new Date(`${fromIso}T00:00:00Z`);
  const b = new Date(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function enrichExam(exam, todayIso) {
  const start = exam.applicationStart;
  const end = exam.applicationEnd;
  const examDate = exam.examDate;

  let status = 'upcoming';
  let statusLabel = 'Upcoming Window';
  let daysInfo = '';

  if (start && end) {
    if (todayIso >= start && todayIso <= end) {
      status = 'open';
      const left = diffDays(todayIso, end);
      statusLabel = left === 0 ? 'Closes Today' : `Open (${left}d left)`;
      daysInfo = `${left} days remaining to apply`;
    } else if (todayIso < start) {
      const untilStart = diffDays(todayIso, start);
      status = untilStart <= 45 ? 'upcoming_soon' : 'upcoming';
      statusLabel = untilStart <= 45 ? `Opens in ${untilStart}d` : 'Upcoming Cycle';
      daysInfo = `Application starts in ${untilStart} days`;
    } else if (examDate && todayIso <= examDate) {
      status = 'exam_phase';
      statusLabel = 'Applications Closed · Exam Phase';
      const untilExam = diffDays(todayIso, examDate);
      daysInfo = untilExam === 0 ? 'Exam today' : `Exam in ${untilExam} days`;
    } else {
      status = 'next_cycle';
      statusLabel = 'Cycle Completed · Next Expected';
      daysInfo = 'Check official portal for next notification';
    }
  }

  return {
    ...exam,
    computedStatus: status,
    statusLabel,
    daysInfo
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = 1024 * 256) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function requestOllama(endpointPath, method = 'GET', payload = null, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const target = new URL(endpointPath, OLLAMA_BASE);
    const body = payload ? JSON.stringify(payload) : null;

    const req = http.request(
      target,
      {
        method,
        headers: body
          ? {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body)
          }
          : {},
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`Ollama returned HTTP ${res.statusCode}: ${raw}`));
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('Invalid JSON response from Ollama'));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Ollama request timed out'));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function getOllamaStatus() {
  try {
    const data = await requestOllama('/api/tags', 'GET', null, 3500);
    const models = Array.isArray(data.models) ? data.models.map((m) => m.name) : [];
    const preferred =
      models.find((m) => m.startsWith('gemma3')) ||
      models.find((m) => m.includes('llama')) ||
      models[0] ||
      'gemma3:1b';
    return {
      online: true,
      url: OLLAMA_BASE,
      models,
      defaultModel: preferred
    };
  } catch (err) {
    return {
      online: false,
      url: OLLAMA_BASE,
      models: [],
      defaultModel: 'gemma3:1b',
      error: err.message
    };
  }
}

function extractMatchedExamIds(text, exams, fallbackExams = []) {
  const lower = (text || '').toLowerCase();
  const matched = [];
  for (const exam of exams) {
    const idHit = lower.includes(exam.id.toLowerCase());
    const shortLower = (exam.shortName || '').toLowerCase();
    const shortHit = shortLower && lower.includes(shortLower);
    // Also match core name without leading agency prefix (e.g. "NDA (I)" in "UPSC NDA (I)")
    const stripped = shortLower.replace(/^(upsc|ssc|ibps|sbi|rbi|rrb)\s+/i, '').trim();
    const strippedHit = stripped.length >= 4 && lower.includes(stripped);
    if (idHit || shortHit || strippedHit) {
      matched.push(exam.id);
    }
  }
  if (matched.length === 0 && fallbackExams.length > 0) {
    return fallbackExams.slice(0, 5).map((e) => e.id);
  }
  return Array.from(new Set(matched));
}

function selectRelevantExams(query, exams, limit = 10) {
  const tokens = (query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !['exam', 'exams', 'india', 'govt', 'government', 'in', 'for', 'the', 'and', 'open'].includes(t));

  const wantsOpen = /\b(open|now|current|active|december|dec)\b/i.test(query || '');

  const scored = exams.map((exam) => {
    const text = [
      exam.id,
      exam.name,
      exam.shortName,
      exam.category,
      exam.conductingBody,
      exam.qualification,
      exam.statusLabel,
      exam.applicationWindowDisplay,
      exam.examDateDisplay,
      ...(exam.tags || [])
    ]
      .join(' ')
      .toLowerCase();

    let score = 0;
    for (const tok of tokens) {
      if (text.includes(tok)) score += 3;
    }
    if (wantsOpen && exam.computedStatus === 'open') score += 5;
    else if (exam.computedStatus === 'open') score += 2;
    if (exam.computedStatus === 'upcoming_soon') score += 1;
    return { exam, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.exam);
}

function buildCompactCatalog(exams) {
  return exams
    .map(
      (e, idx) =>
        `${idx + 1}. ${e.shortName} [id: ${e.id}] | Category: ${e.category} | Qual: ${e.qualification} | Status: ${e.statusLabel} | Apply: ${e.applicationWindowDisplay} | Exam: ${e.examDateDisplay}`
    )
    .join('\n');
}

async function handleAiAsk(req, res) {
  let body;
  try {
    body = await readRequestBody(req);
  } catch (err) {
    return sendJson(res, 400, { error: err.message });
  }

  const query = String(body.query || '').trim();
  const mode = String(body.mode || 'advisor');
  const examId = body.examId ? String(body.examId) : null;

  if (!query && !examId) {
    return sendJson(res, 400, { error: 'Please enter a search query or question.' });
  }

  const status = await getOllamaStatus();
  if (!status.online) {
    return sendJson(res, 503, {
      error: 'Ollama is not running locally.',
      hint: 'Start Ollama in your terminal with "ollama serve" and ensure a model like "gemma3:1b" is installed.'
    });
  }

  const model = body.model && status.models.includes(body.model) ? body.model : status.defaultModel;
  const todayIso = getTodayIso();
  const exams = loadExams().map((e) => enrichExam(e, todayIso));

  let systemPrompt = '';
  let userPrompt = '';
  let relevantForFallback = [];

  if (mode === 'search') {
    relevantForFallback = selectRelevantExams(query, exams, 10);
    const catalog = buildCompactCatalog(relevantForFallback);
    systemPrompt =
      'You are BharatExam AI, an Indian Government Exams assistant. Today is ' +
      todayIso +
      '. Copy exact exam names, [id: ...], and application dates ONLY from the list below. Do not invent names or numbers.\n\nEXAMS:\n' +
      catalog;
    userPrompt = `User search: "${query}". List the best matching exams with their exact short name, [id: ...], qualification, and application dates in short bullet points.`;
  } else if (mode === 'exam_brief' && examId) {
    const targetExam = exams.find((e) => e.id === examId);
    if (!targetExam) {
      return sendJson(res, 404, { error: 'Exam not found' });
    }
    systemPrompt =
      'You are BharatExam AI, an Indian Government Exam mentor. Today is ' +
      todayIso +
      '. Give concise, practical guidance grounded in the exam details below.';
    userPrompt = `Exam: ${targetExam.name} (${targetExam.shortName})\nOrg: ${targetExam.conductingBody}\nQual: ${targetExam.qualificationDetail}\nAge: ${targetExam.ageLimit}\nApply: ${targetExam.applicationWindowDisplay}\nExam Date: ${targetExam.examDateDisplay}\nStages: ${(targetExam.stages || []).join(', ')}\n\nRequest: ${query || 'Give an eligibility summary, key dates checklist, and 4-week study plan.'
      }`;
  } else {
    relevantForFallback = selectRelevantExams(query, exams, 10);
    const catalog = buildCompactCatalog(relevantForFallback);
    systemPrompt =
      'You are BharatExam AI, an expert assistant for Indian Government Exams. Today is ' +
      todayIso +
      '. Answer concisely. Use exact dates from the list when referencing listed exams.\n\nEXAMS:\n' +
      catalog;
    userPrompt = query;
  }

  try {
    const ollamaResp = await requestOllama(
      '/api/chat',
      'POST',
      {
        model,
        stream: false,
        options: {
          temperature: 0.2,
          num_predict: 260
        },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      },
      120000
    );

    const answer = ollamaResp?.message?.content?.trim() || 'No response generated by Ollama.';
    const matchedExamIds = extractMatchedExamIds(answer, exams, relevantForFallback);

    return sendJson(res, 200, {
      model,
      answer,
      matchedExamIds
    });
  } catch (err) {
    return sendJson(res, 502, {
      error: `Failed to query Ollama (${model}): ${err.message}`
    });
  }
}

function serveStaticFile(reqPath, res) {
  let relativePath = reqPath === '/' ? '/index.html' : reqPath;
  relativePath = decodeURIComponent(relativePath).split('?')[0];
  const safePath = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/exams') {
    try {
      const todayIso = getTodayIso();
      const exams = loadExams().map((e) => enrichExam(e, todayIso));
      return sendJson(res, 200, {
        today: todayIso,
        total: exams.length,
        exams
      });
    } catch (err) {
      return sendJson(res, 500, { error: 'Failed to load exams dataset' });
    }
  }

  if (req.method === 'GET' && pathname === '/api/ollama/status') {
    const status = await getOllamaStatus();
    return sendJson(res, 200, status);
  }

  if (req.method === 'POST' && pathname === '/api/ai/ask') {
    return handleAiAsk(req, res);
  }

  if (req.method === 'GET') {
    return serveStaticFile(pathname, res);
  }

  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`BharatExam AI server running at http://127.0.0.1:${PORT}`);
  console.log(`Connected Ollama endpoint: ${OLLAMA_BASE}`);
});
