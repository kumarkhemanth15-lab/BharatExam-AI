const API_BASE = window.location.protocol === 'file:' ? 'http://127.0.0.1:3000' : '';

function getTodayIsoLocal() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysLocal(fromIso, toIso) {
  const a = new Date(`${fromIso}T00:00:00Z`);
  const b = new Date(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function enrichExamClient(exam, todayIso) {
  const start = exam.applicationStart;
  const end = exam.applicationEnd;
  const examDate = exam.examDate;

  let status = 'upcoming';
  let statusLabel = 'Upcoming Window';
  let daysInfo = '';

  if (start && end) {
    if (todayIso >= start && todayIso <= end) {
      status = 'open';
      const left = diffDaysLocal(todayIso, end);
      statusLabel = left === 0 ? 'Closes Today' : `Open (${left}d left)`;
      daysInfo = `${left} days remaining to apply`;
    } else if (todayIso < start) {
      const untilStart = diffDaysLocal(todayIso, start);
      status = untilStart <= 45 ? 'upcoming_soon' : 'upcoming';
      statusLabel = untilStart <= 45 ? `Opens in ${untilStart}d` : 'Upcoming Cycle';
      daysInfo = `Application starts in ${untilStart} days`;
    } else if (examDate && todayIso <= examDate) {
      status = 'exam_phase';
      statusLabel = 'Applications Closed · Exam Phase';
      const untilExam = diffDaysLocal(todayIso, examDate);
      daysInfo = untilExam === 0 ? 'Exam today' : `Exam in ${untilExam} days`;
    } else {
      status = 'next_cycle';
      statusLabel = 'Cycle Completed · Next Expected';
      daysInfo = 'Check official portal for next notification';
    }
  }

  return { ...exam, computedStatus: status, statusLabel, daysInfo };
}

const state = {
  exams: [],
  today: '',
  category: 'All',
  status: 'all',
  qualification: 'all',
  sort: 'status',
  query: '',
  view: 'cards',
  aiMatchedIds: [],
  filterAiOnly: false,
  ollama: {
    online: false,
    models: [],
    selectedModel: 'gemma3:1b'
  },
  activeExam: null
};

const els = {
  todayBadge: document.getElementById('todayBadge'),
  ollamaDot: document.getElementById('ollamaDot'),
  ollamaStatusText: document.getElementById('ollamaStatusText'),
  modelSelect: document.getElementById('modelSelect'),
  statTotal: document.getElementById('statTotal'),
  statOpen: document.getElementById('statOpen'),
  statUpcoming: document.getElementById('statUpcoming'),
  statModel: document.getElementById('statModel'),
  searchForm: document.getElementById('searchForm'),
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  aiSearchBtn: document.getElementById('aiSearchBtn'),
  categoryTabs: document.getElementById('categoryTabs'),
  statusFilter: document.getElementById('statusFilter'),
  qualFilter: document.getElementById('qualFilter'),
  sortSelect: document.getElementById('sortSelect'),
  resultsCount: document.getElementById('resultsCount'),
  cardsViewBtn: document.getElementById('cardsViewBtn'),
  tableViewBtn: document.getElementById('tableViewBtn'),
  examGrid: document.getElementById('examGrid'),
  examTableWrap: document.getElementById('examTableWrap'),
  examTableBody: document.getElementById('examTableBody'),
  emptyState: document.getElementById('emptyState'),
  resetFiltersBtn: document.getElementById('resetFiltersBtn'),
  askOllamaEmptyBtn: document.getElementById('askOllamaEmptyBtn'),
  aiInsightBanner: document.getElementById('aiInsightBanner'),
  aiInsightModel: document.getElementById('aiInsightModel'),
  aiInsightBody: document.getElementById('aiInsightBody'),
  aiFilterMatchBtn: document.getElementById('aiFilterMatchBtn'),
  closeAiBannerBtn: document.getElementById('closeAiBannerBtn'),
  examModal: document.getElementById('examModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  modalCategory: document.getElementById('modalCategory'),
  modalTitle: document.getElementById('modalTitle'),
  modalOrg: document.getElementById('modalOrg'),
  modalDatesStrip: document.getElementById('modalDatesStrip'),
  modalHighlights: document.getElementById('modalHighlights'),
  modalDetailsGrid: document.getElementById('modalDetailsGrid'),
  modalStages: document.getElementById('modalStages'),
  modalAccuracy: document.getElementById('modalAccuracy'),
  modalOfficialLink: document.getElementById('modalOfficialLink'),
  modalAiOutput: document.getElementById('modalAiOutput'),
  openAdvisorBtn: document.getElementById('openAdvisorBtn'),
  aiDrawer: document.getElementById('aiDrawer'),
  closeDrawerBtn: document.getElementById('closeDrawerBtn'),
  drawerModelLabel: document.getElementById('drawerModelLabel'),
  aiMessages: document.getElementById('aiMessages'),
  aiChatForm: document.getElementById('aiChatForm'),
  aiChatInput: document.getElementById('aiChatInput'),
  aiSendBtn: document.getElementById('aiSendBtn')
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const STATUS_ORDER = {
  open: 0,
  upcoming_soon: 1,
  upcoming: 2,
  exam_phase: 3,
  next_cycle: 4
};

function getFilteredExams() {
  const tokens = state.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const filtered = state.exams.filter((exam) => {
    if (state.filterAiOnly && state.aiMatchedIds.length > 0 && !state.aiMatchedIds.includes(exam.id)) {
      return false;
    }
    if (state.category !== 'All' && exam.category !== state.category) {
      return false;
    }
    if (state.status !== 'all') {
      if (state.status === 'upcoming' && !['upcoming', 'upcoming_soon'].includes(exam.computedStatus)) {
        return false;
      } else if (state.status !== 'upcoming' && exam.computedStatus !== state.status) {
        return false;
      }
    }
    if (state.qualification !== 'all' && exam.qualification !== state.qualification) {
      return false;
    }
    if (tokens.length > 0) {
      const haystack = [
        exam.name,
        exam.shortName,
        exam.conductingBody,
        exam.category,
        exam.level,
        exam.qualification,
        exam.qualificationDetail,
        exam.applicationWindowDisplay,
        exam.examDateDisplay,
        exam.statusLabel,
        exam.highlights,
        ...(exam.tags || [])
      ]
        .join(' ')
        .toLowerCase();

      if (!tokens.every((t) => haystack.includes(t))) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (state.sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    if (state.sort === 'deadline') {
      const da = a.applicationEnd || '9999-12-31';
      const db = b.applicationEnd || '9999-12-31';
      return da.localeCompare(db);
    }
    const sa = STATUS_ORDER[a.computedStatus] ?? 9;
    const sb = STATUS_ORDER[b.computedStatus] ?? 9;
    if (sa !== sb) return sa - sb;
    return (a.applicationStart || '').localeCompare(b.applicationStart || '');
  });

  return filtered;
}

function renderCategoryTabs() {
  const counts = { All: state.exams.length };
  for (const exam of state.exams) {
    counts[exam.category] = (counts[exam.category] || 0) + 1;
  }

  const orderedCats = [
    'All',
    'UPSC & Civil Services',
    'SSC',
    'Banking & Finance',
    'Railways',
    'Defence',
    'Teaching & Research',
    'Engineering & PSU',
    'State PSC'
  ].filter((c) => counts[c]);

  els.categoryTabs.innerHTML = orderedCats
    .map(
      (cat) => `
      <button
        type="button"
        class="cat-tab ${state.category === cat ? 'active' : ''}"
        data-category="${escapeHtml(cat)}"
        role="tab"
        aria-selected="${state.category === cat}"
      >
        ${escapeHtml(cat)} (${counts[cat]})
      </button>
    `
    )
    .join('');
}

function renderStats() {
  const openCount = state.exams.filter((e) => e.computedStatus === 'open').length;
  const upcomingCount = state.exams.filter((e) =>
    ['upcoming', 'upcoming_soon'].includes(e.computedStatus)
  ).length;

  els.statTotal.textContent = String(state.exams.length);
  els.statOpen.textContent = String(openCount);
  els.statUpcoming.textContent = String(upcomingCount);
}

function renderExams() {
  const list = getFilteredExams();
  els.resultsCount.textContent = `${list.length} exam${list.length === 1 ? '' : 's'} shown`;

  if (list.length === 0) {
    els.examGrid.innerHTML = '';
    els.examTableBody.innerHTML = '';
    els.examGrid.hidden = true;
    els.examTableWrap.hidden = true;
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;

  if (state.view === 'cards') {
    els.examGrid.hidden = false;
    els.examTableWrap.hidden = true;
    els.examGrid.innerHTML = list
      .map((exam) => {
        const isAiHit = state.aiMatchedIds.includes(exam.id);
        return `
        <article class="exam-card ${isAiHit ? 'ai-highlighted' : ''}">
          <div class="card-top">
            <span class="cat-badge">${escapeHtml(exam.category)}</span>
            <span class="status-badge status-${escapeHtml(exam.computedStatus)}">${escapeHtml(exam.statusLabel)}</span>
          </div>
          <div>
            <h3 class="card-title">${escapeHtml(exam.name)}</h3>
            <p class="card-org">${escapeHtml(exam.conductingBody)}</p>
          </div>
          <div class="dates-box">
            <div class="date-row">
              <span class="date-label">Application Dates</span>
              <span class="date-val">${escapeHtml(exam.applicationWindowDisplay)}</span>
            </div>
            <div class="date-row">
              <span class="date-label">Exam Date</span>
              <span class="date-val">${escapeHtml(exam.examDateDisplay)}</span>
            </div>
          </div>
          <div class="meta-pills">
            <span class="meta-pill">Qual: ${escapeHtml(exam.qualification)}</span>
            <span class="meta-pill">Age: ${escapeHtml(exam.ageLimit)}</span>
          </div>
          <p class="card-highlights">${escapeHtml(exam.highlights)}</p>
          <div class="card-actions">
            <div class="card-actions-left">
              <button type="button" class="btn btn-outline btn-xs" data-open-exam="${escapeHtml(exam.id)}">
                Details &amp; AI Guide
              </button>
            </div>
            <a class="portal-link" href="${escapeHtml(exam.officialUrl)}" target="_blank" rel="noopener noreferrer">
              Official Site &nearr;
            </a>
          </div>
        </article>`;
      })
      .join('');
  } else {
    els.examGrid.hidden = true;
    els.examTableWrap.hidden = false;
    els.examTableBody.innerHTML = list
      .map(
        (exam) => `
        <tr>
          <td>
            <strong>${escapeHtml(exam.shortName)}</strong><br />
            <span class="muted-small">${escapeHtml(exam.name)}</span>
          </td>
          <td>${escapeHtml(exam.category)}</td>
          <td>${escapeHtml(exam.qualification)}</td>
          <td><strong>${escapeHtml(exam.applicationWindowDisplay)}</strong></td>
          <td>${escapeHtml(exam.examDateDisplay)}</td>
          <td><span class="status-badge status-${escapeHtml(exam.computedStatus)}">${escapeHtml(exam.statusLabel)}</span></td>
          <td>
            <button type="button" class="btn btn-outline btn-xs" data-open-exam="${escapeHtml(exam.id)}">View</button>
          </td>
        </tr>
      `
      )
      .join('');
  }
}

function openExamModal(examId) {
  const exam = state.exams.find((e) => e.id === examId);
  if (!exam) return;
  state.activeExam = exam;

  els.modalCategory.textContent = `${exam.category} · ${exam.level}`;
  els.modalTitle.textContent = exam.name;
  els.modalOrg.textContent = exam.conductingBody;

  els.modalDatesStrip.innerHTML = `
    <div class="strip-box">
      <span class="strip-label">Application Window</span>
      <span class="strip-val">${escapeHtml(exam.applicationWindowDisplay)}</span>
    </div>
    <div class="strip-box">
      <span class="strip-label">Exam Schedule</span>
      <span class="strip-val">${escapeHtml(exam.examDateDisplay)}</span>
    </div>
    <div class="strip-box">
      <span class="strip-label">Current Status</span>
      <span class="strip-val">${escapeHtml(exam.statusLabel)}</span>
    </div>
  `;

  els.modalHighlights.textContent = exam.highlights;

  els.modalDetailsGrid.innerHTML = `
    <div class="detail-item">
      <strong>Minimum Qualification</strong>
      <span>${escapeHtml(exam.qualificationDetail || exam.qualification)}</span>
    </div>
    <div class="detail-item">
      <strong>Age Limit</strong>
      <span>${escapeHtml(exam.ageLimit)}</span>
    </div>
    <div class="detail-item">
      <strong>Application Fee</strong>
      <span>${escapeHtml(exam.applicationFee)}</span>
    </div>
    <div class="detail-item">
      <strong>Cycle &amp; Timeline Note</strong>
      <span>${escapeHtml(exam.daysInfo || exam.cycleLabel)}</span>
    </div>
  `;

  els.modalStages.innerHTML = (exam.stages || [])
    .map((s) => `<span class="stage-pill">${escapeHtml(s)}</span>`)
    .join('');

  els.modalAccuracy.textContent = `Schedule Source: ${exam.dateAccuracy}`;
  els.modalOfficialLink.href = exam.officialUrl;
  els.modalAiOutput.hidden = true;
  els.modalAiOutput.textContent = '';

  els.examModal.hidden = false;
  els.examModal.setAttribute('aria-hidden', 'false');
}

function closeExamModal() {
  els.examModal.hidden = true;
  els.examModal.setAttribute('aria-hidden', 'true');
  state.activeExam = null;
}

function openDrawer(prefill = '') {
  els.aiDrawer.hidden = false;
  els.aiDrawer.setAttribute('aria-hidden', 'false');
  if (prefill) {
    els.aiChatInput.value = prefill;
  }
  els.aiChatInput.focus();
}

function closeDrawer() {
  els.aiDrawer.hidden = true;
  els.aiDrawer.setAttribute('aria-hidden', 'true');
}

function appendChatMessage(role, text) {
  const div = document.createElement('div');
  div.className = `chat-msg ${role}`;
  div.textContent = text;
  els.aiMessages.appendChild(div);
  els.aiMessages.scrollTop = els.aiMessages.scrollHeight;
  return div;
}

async function askOllamaApi({ query, mode, examId }) {
  let resp;
  try {
    resp = await fetch(`${API_BASE}/api/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        mode,
        examId,
        model: state.ollama.selectedModel
      })
    });
  } catch {
    throw new Error(
      'Cannot reach local server for Ollama AI. Double-click "Start-Website.bat" (or run "node server.js") in your ai folder so AI Search can connect to Ollama.'
    );
  }
  const data = await resp.json();
  if (!resp.ok) {
    const hint = data.hint ? `\n\n${data.hint}` : '';
    throw new Error((data.error || 'Ollama request failed') + hint);
  }
  return data;
}

async function runAiSearch() {
  const q = els.searchInput.value.trim();
  if (!q) {
    els.searchInput.focus();
    return;
  }

  els.aiSearchBtn.disabled = true;
  els.aiSearchBtn.textContent = 'Thinking...';
  els.aiInsightBanner.hidden = false;
  els.aiInsightModel.textContent = `Searching with ${state.ollama.selectedModel}...`;
  els.aiInsightBody.textContent = 'Querying local Ollama model...';
  els.aiFilterMatchBtn.hidden = true;

  try {
    const result = await askOllamaApi({ query: q, mode: 'search' });
    state.aiMatchedIds = result.matchedExamIds || [];
    state.filterAiOnly = false;
    els.aiInsightModel.textContent = `Model: ${result.model}`;
    els.aiInsightBody.textContent = result.answer;

    if (state.aiMatchedIds.length > 0) {
      els.aiFilterMatchBtn.hidden = false;
      els.aiFilterMatchBtn.textContent = `Show Only AI Matches (${state.aiMatchedIds.length})`;
    }
    renderExams();
  } catch (err) {
    els.aiInsightModel.textContent = 'Ollama Unavailable';
    els.aiInsightBody.textContent = err.message;
  } finally {
    els.aiSearchBtn.disabled = false;
    els.aiSearchBtn.textContent = 'AI Search (Ollama)';
  }
}

async function checkOllamaStatus() {
  try {
    const resp = await fetch(`${API_BASE}/api/ollama/status`);
    const data = await resp.json();
    state.ollama.online = Boolean(data.online);
    state.ollama.models = data.models || [];
    state.ollama.selectedModel = data.defaultModel || 'gemma3:1b';

    if (state.ollama.online) {
      els.ollamaDot.className = 'status-dot online';
      els.ollamaStatusText.textContent = 'Ollama Online';
      els.statModel.textContent = state.ollama.selectedModel;
      els.drawerModelLabel.textContent = `Connected model: ${state.ollama.selectedModel}`;

      if (state.ollama.models.length > 0) {
        els.modelSelect.innerHTML = state.ollama.models
          .map(
            (m) =>
              `<option value="${escapeHtml(m)}" ${m === state.ollama.selectedModel ? 'selected' : ''}>${escapeHtml(m)}</option>`
          )
          .join('');
        els.modelSelect.hidden = false;
      }
    } else {
      els.ollamaDot.className = 'status-dot offline';
      els.ollamaStatusText.textContent = 'Ollama Offline';
      els.statModel.textContent = 'Offline (run ollama serve)';
      els.drawerModelLabel.textContent = 'Ollama offline — start with "ollama serve"';
      els.modelSelect.hidden = true;
    }
  } catch {
    els.ollamaDot.className = 'status-dot offline';
    els.ollamaStatusText.textContent = 'Start server for AI';
    els.statModel.textContent = 'Run Start-Website.bat';
    els.drawerModelLabel.textContent = 'Start server (Start-Website.bat or node server.js) for AI';
  }
}

async function loadExams() {
  try {
    const resp = await fetch(`${API_BASE}/api/exams`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    state.exams = data.exams || [];
    state.today = data.today || getTodayIsoLocal();
  } catch {
    if (Array.isArray(window.__EXAMS_DATA__)) {
      const todayIso = getTodayIsoLocal();
      state.today = todayIso;
      state.exams = window.__EXAMS_DATA__.map((e) => enrichExamClient(e, todayIso));
    } else {
      els.examGrid.innerHTML = '<p>Could not load exams catalog.</p>';
      return;
    }
  }

  els.todayBadge.textContent = `India Govt Exam Calendar · Updated ${state.today}`;
  renderStats();
  renderCategoryTabs();
  renderExams();
}

function resetAllFilters() {
  state.category = 'All';
  state.status = 'all';
  state.qualification = 'all';
  state.sort = 'status';
  state.query = '';
  state.filterAiOnly = false;
  state.aiMatchedIds = [];

  els.searchInput.value = '';
  els.clearSearchBtn.hidden = true;
  els.statusFilter.value = 'all';
  els.qualFilter.value = 'all';
  els.sortSelect.value = 'status';
  els.aiInsightBanner.hidden = true;

  renderCategoryTabs();
  renderExams();
}

function bindEvents() {
  els.searchInput.addEventListener('input', () => {
    state.query = els.searchInput.value;
    state.filterAiOnly = false;
    els.clearSearchBtn.hidden = state.query.length === 0;
    renderExams();
  });

  els.clearSearchBtn.addEventListener('click', () => {
    state.query = '';
    els.searchInput.value = '';
    els.clearSearchBtn.hidden = true;
    renderExams();
    els.searchInput.focus();
  });

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runAiSearch();
  });

  els.aiSearchBtn.addEventListener('click', runAiSearch);

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (chip.dataset.chipStatus) {
        state.status = chip.dataset.chipStatus;
        els.statusFilter.value = state.status;
      } else if (chip.dataset.chipQual) {
        state.qualification = chip.dataset.chipQual;
        els.qualFilter.value = state.qualification;
      } else if (chip.dataset.chipQuery) {
        state.query = chip.dataset.chipQuery;
        els.searchInput.value = state.query;
        els.clearSearchBtn.hidden = false;
      }
      state.filterAiOnly = false;
      renderExams();
    });
  });

  els.categoryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-tab');
    if (!btn) return;
    state.category = btn.dataset.category;
    renderCategoryTabs();
    renderExams();
  });

  els.statusFilter.addEventListener('change', () => {
    state.status = els.statusFilter.value;
    renderExams();
  });

  els.qualFilter.addEventListener('change', () => {
    state.qualification = els.qualFilter.value;
    renderExams();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    renderExams();
  });

  els.cardsViewBtn.addEventListener('click', () => {
    state.view = 'cards';
    els.cardsViewBtn.classList.add('active');
    els.tableViewBtn.classList.remove('active');
    renderExams();
  });

  els.tableViewBtn.addEventListener('click', () => {
    state.view = 'table';
    els.tableViewBtn.classList.add('active');
    els.cardsViewBtn.classList.remove('active');
    renderExams();
  });

  document.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-open-exam]');
    if (openBtn) {
      openExamModal(openBtn.dataset.openExam);
    }
  });

  els.closeModalBtn.addEventListener('click', closeExamModal);
  els.examModal.addEventListener('click', (e) => {
    if (e.target === els.examModal) closeExamModal();
  });

  document.querySelectorAll('[data-exam-prompt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state.activeExam) return;
      els.modalAiOutput.hidden = false;
      els.modalAiOutput.textContent = `Asking Ollama (${state.ollama.selectedModel})...`;
      try {
        const res = await askOllamaApi({
          query: btn.dataset.examPrompt,
          mode: 'exam_brief',
          examId: state.activeExam.id
        });
        els.modalAiOutput.textContent = res.answer;
      } catch (err) {
        els.modalAiOutput.textContent = err.message;
      }
    });
  });

  els.aiFilterMatchBtn.addEventListener('click', () => {
    state.filterAiOnly = !state.filterAiOnly;
    els.aiFilterMatchBtn.textContent = state.filterAiOnly
      ? 'Show All Filtered Exams'
      : `Show Only AI Matches (${state.aiMatchedIds.length})`;
    renderExams();
  });

  els.closeAiBannerBtn.addEventListener('click', () => {
    els.aiInsightBanner.hidden = true;
    state.filterAiOnly = false;
    state.aiMatchedIds = [];
    renderExams();
  });

  els.resetFiltersBtn.addEventListener('click', resetAllFilters);

  els.askOllamaEmptyBtn.addEventListener('click', () => {
    const q = els.searchInput.value.trim();
    openDrawer(
      q
        ? `Tell me about the Indian government exam "${q}", its eligibility, typical application dates, and official website.`
        : ''
    );
  });

  els.modelSelect.addEventListener('change', () => {
    state.ollama.selectedModel = els.modelSelect.value;
    els.statModel.textContent = state.ollama.selectedModel;
    els.drawerModelLabel.textContent = `Connected model: ${state.ollama.selectedModel}`;
  });

  els.openAdvisorBtn.addEventListener('click', () => openDrawer());
  els.closeDrawerBtn.addEventListener('click', closeDrawer);

  els.aiChatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = els.aiChatInput.value.trim();
    if (!q) return;

    appendChatMessage('user', q);
    els.aiChatInput.value = '';
    els.aiSendBtn.disabled = true;

    const thinkingNode = appendChatMessage(
      'assistant',
      `Thinking with ${state.ollama.selectedModel}...`
    );

    try {
      const res = await askOllamaApi({ query: q, mode: 'advisor' });
      thinkingNode.textContent = res.answer;
    } catch (err) {
      thinkingNode.textContent = `Error: ${err.message}`;
    } finally {
      els.aiSendBtn.disabled = false;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.examModal.hidden) closeExamModal();
      if (!els.aiDrawer.hidden) closeDrawer();
    }
  });
}

bindEvents();
loadExams();
checkOllamaStatus();
