const KST_TZ = 'Asia/Seoul';

const CATEGORIES = {
  contest: { label: '공모전', sections: ['active', 'done'] },
  scholarship: { label: '장학금', sections: ['active', 'done'] },
  survey: { label: '설문·추첨·퀴즈', sections: ['active', 'waiting', 'announced'] },
};
const SECTION_LABELS = {
  active: '진행중',
  waiting: '발표대기',
  announced: '발표완료',
  done: '완료',
};
const SURVEY_STATUS_LABELS = {
  active: '진행중',
  waiting: '발표대기',
  announced: '발표완료',
};

const state = {
  items: [],
  toastTimer: null,
  category: CATEGORIES[location.hash.slice(1)] ? location.hash.slice(1) : 'contest',
};

const els = {
  addForm: document.getElementById('addForm'),
  titleInput: document.getElementById('titleInput'),
  categoryInput: document.getElementById('categoryInput'),
  urlInput: document.getElementById('urlInput'),
  dateInput: document.getElementById('dateInput'),
  timeInput: document.getElementById('timeInput'),
  announcementField: document.getElementById('announcementField'),
  announcementInput: document.getElementById('announcementInput'),
  tagPicker: document.getElementById('tagPicker'),
  submitBtn: document.getElementById('submitBtn'),
  formError: document.getElementById('formError'),
  loadingState: document.getElementById('loadingState'),
  emptyState: document.getElementById('emptyState'),
  sections: document.getElementById('sections'),
  stats: document.getElementById('stats'),
  tabs: [...document.querySelectorAll('.category-tab')],
  editDialog: document.getElementById('editDialog'),
  editForm: document.getElementById('editForm'),
  editId: document.getElementById('editId'),
  editTitle: document.getElementById('editTitle'),
  editCategory: document.getElementById('editCategory'),
  editUrl: document.getElementById('editUrl'),
  editDate: document.getElementById('editDate'),
  editTime: document.getElementById('editTime'),
  editSurveyFields: document.getElementById('editSurveyFields'),
  editStatus: document.getElementById('editStatus'),
  editAnnouncement: document.getElementById('editAnnouncement'),
  editTagField: document.getElementById('editTagField'),
  editError: document.getElementById('editError'),
  closeDialogBtn: document.getElementById('closeDialogBtn'),
  cancelEditBtn: document.getElementById('cancelEditBtn'),
  toast: document.getElementById('toast'),
  tagRecommendationInput: document.getElementById('tagRecommendationInput'),
  tagGradeInput: document.getElementById('tagGradeInput'),
  editTagRecommendation: document.getElementById('editTagRecommendation'),
  editTagGrade: document.getElementById('editTagGrade'),
};

const TAG_CLASS = { '추천서': 'tag-recommendation', '학점': 'tag-grade' };

function selectedTags(recEl, gradeEl) {
  const tags = [];
  if (recEl.checked) tags.push('추천서');
  if (gradeEl.checked) tags.push('학점');
  return tags;
}

function getKstParts(date) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: KST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour,
    minute: parts.minute,
  };
}

function kstToday() {
  const p = getKstParts(new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

function setDefaultAnnouncementInput() {
  // 발표 예정일 기본값: 마감일 7일 뒤 날짜를 미리 채워 둔다.
  const base = els.dateInput.value ? new Date(`${els.dateInput.value}T00:00:00+09:00`) : new Date();
  const p = getKstParts(new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000));
  els.announcementInput.value = `${p.year}-${p.month}-${p.day}`;
}

function setDefaultDateInput() {
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const p = getKstParts(nextWeek);
  els.dateInput.value = `${p.year}-${p.month}-${p.day}`;
  if (!els.timeInput.value) {
    els.timeInput.value = '23:59';
  }
  setDefaultAnnouncementInput();
}

function formatDeadlineDisplay(isoString) {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  const p = getKstParts(d);
  return `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}`;
}

function formatAnnouncementDisplay(dateString) {
  if (!dateString) return null;
  return dateString.replaceAll('-', '.');
}

// Effective survey status: a waiting item moves to 발표완료 once its
// announcement date has passed (KST). The server applies the same rule.
function effectiveStatus(item) {
  if (item.category !== 'survey') return null;
  if (item.status === 'waiting' && item.announcementDate && kstToday() > item.announcementDate) {
    return 'announced';
  }
  return item.status || 'active';
}

function sectionOf(item, nowMs = Date.now()) {
  if (item.category === 'survey') return effectiveStatus(item);
  const deadlineMs = Date.parse(item.deadline);
  const isExpired = !Number.isNaN(deadlineMs) && deadlineMs <= nowMs;
  return item.completed || isExpired ? 'done' : 'active';
}

function buildBadge(item, section, deadlineMs, nowMs) {
  const isExpired = !Number.isNaN(deadlineMs) && deadlineMs <= nowMs;

  if (item.category === 'survey') {
    if (section === 'announced') return { text: '발표완료', className: 'done' };
    if (section === 'waiting') {
      return item.announcementDate
        ? { text: `발표 ${formatAnnouncementDisplay(item.announcementDate)}`, className: 'waiting' }
        : { text: '발표일 미정', className: 'waiting' };
    }
    if (isExpired) return { text: '마감됨', className: 'done' };
  } else {
    if (isExpired) return { text: '마감됨', className: 'done' };
    if (item.completed) return { text: '완료됨', className: 'done' };
  }

  const diffMs = deadlineMs - nowMs;
  const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffHours <= 24) {
    if (diffHours <= 1) {
      const diffMins = Math.max(1, Math.ceil(diffMs / (1000 * 60)));
      return { text: `${diffMins}분 남음`, className: 'urgent' };
    }
    return { text: `${diffHours}시간 남음`, className: 'urgent' };
  }
  if (diffDays <= 3) {
    return { text: `D-${diffDays}`, className: 'soon' };
  }
  return { text: `D-${diffDays}`, className: '' };
}

function partitionAndSort(items, category, nowMs = Date.now()) {
  const sections = Object.fromEntries(CATEGORIES[category].sections.map((s) => [s, []]));

  for (const item of items) {
    if (item.category !== category) continue;
    const deadlineMs = Date.parse(item.deadline);
    const entry = { item, deadlineMs: Number.isNaN(deadlineMs) ? 0 : deadlineMs };
    sections[sectionOf(item, nowMs)].push(entry);
  }

  for (const [section, entries] of Object.entries(sections)) {
    if (section === 'active') {
      entries.sort((a, b) => a.deadlineMs - b.deadlineMs || a.item.createdAt.localeCompare(b.item.createdAt));
    } else if (section === 'waiting') {
      entries.sort((a, b) => {
        const aAnn = a.item.announcementDate || '9999-12-31';
        const bAnn = b.item.announcementDate || '9999-12-31';
        return aAnn.localeCompare(bAnn) || a.deadlineMs - b.deadlineMs;
      });
    } else {
      entries.sort((a, b) => b.deadlineMs - a.deadlineMs || b.item.createdAt.localeCompare(a.item.createdAt));
    }
  }

  return sections;
}

function showToast(message) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2400);
}

function createItemElement({ item, deadlineMs }, section, nowMs) {
  const isInactive = section === 'done' || section === 'announced';
  const badge = buildBadge(item, section, deadlineMs, nowMs);

  const li = document.createElement('li');
  li.className = 'todo-item';
  if (isInactive) li.classList.add('is-inactive');
  if (section === 'waiting') li.classList.add('is-waiting');

  // Left control: checkbox for 공모전/장학금, status select for 설문·추첨·퀴즈
  if (item.category === 'survey') {
    const select = document.createElement('select');
    select.className = 'status-select';
    select.setAttribute('aria-label', `${item.title} 상태 이동`);
    select.title = '상태 이동';
    for (const [value, label] of Object.entries(SURVEY_STATUS_LABELS)) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    }
    select.value = section;
    select.addEventListener('change', () => changeStatus(item, select.value));
    li.appendChild(select);
  } else {
    const isExpired = deadlineMs <= nowMs;
    const isManual = Boolean(item.completed);
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'check-btn';
    checkBtn.setAttribute('role', 'checkbox');
    checkBtn.setAttribute('aria-checked', String(isInactive));
    if (isExpired && !isManual) {
      checkBtn.title = '마감 기한이 지나 자동으로 완료 처리되었습니다';
      checkBtn.setAttribute('aria-label', `${item.title} (마감됨)`);
      checkBtn.disabled = true;
    } else {
      checkBtn.title = isManual ? '완료 해제' : '완료 처리';
      checkBtn.setAttribute('aria-label', `${item.title} ${isManual ? '완료 해제' : '완료 처리'}`);
      checkBtn.addEventListener('click', () => toggleComplete(item));
    }
    checkBtn.innerHTML = `
      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3.5 8.2L6.6 11.3L12.5 4.8" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
    li.appendChild(checkBtn);
  }

  // Main content
  const mainDiv = document.createElement('div');
  mainDiv.className = 'todo-main';

  const link = document.createElement('a');
  link.className = 'todo-link';
  link.href = item.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = `${item.title}\n${item.url}`;

  const linkText = document.createElement('span');
  linkText.className = 'todo-link-text';
  linkText.textContent = item.title;
  link.appendChild(linkText);

  for (const tag of item.category === 'scholarship' && Array.isArray(item.tags) ? item.tags : []) {
    const pill = document.createElement('span');
    pill.className = `tag-pill ${TAG_CLASS[tag] || ''}`;
    pill.textContent = tag;
    pill.title = tag === '추천서' ? '추천서가 필요한 공고' : '학점 제한이 있는 공고';
    link.appendChild(pill);
  }
  link.insertAdjacentHTML(
    'beforeend',
    `<svg class="external-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.5 3.5H12.5V9.5M12.5 3.5L5 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`
  );

  const rightDiv = document.createElement('div');
  rightDiv.className = 'todo-right';

  const deadlineWrap = document.createElement('div');
  deadlineWrap.className = 'deadline-wrap';

  const badgeEl = document.createElement('span');
  badgeEl.className = `dday-badge${badge.className ? ` ${badge.className}` : ''}`;
  badgeEl.textContent = badge.text;

  const deadlineText = document.createElement('time');
  deadlineText.className = 'deadline-text';
  deadlineText.dateTime = item.deadline;
  deadlineText.textContent = `마감 ${formatDeadlineDisplay(item.deadline)}`;
  deadlineText.title = '마감 일시';

  deadlineWrap.append(badgeEl, deadlineText);

  if (item.category === 'survey' && item.announcementDate) {
    const announcementText = document.createElement('span');
    announcementText.className = 'announcement-text';
    announcementText.textContent = `발표 예정 ${formatAnnouncementDisplay(item.announcementDate)}`;
    deadlineWrap.appendChild(announcementText);
  }

  const actionsDiv = document.createElement('div');
  actionsDiv.className = 'row-actions';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'icon-btn';
  editBtn.title = '수정';
  editBtn.setAttribute('aria-label', `${item.title} 수정`);
  editBtn.innerHTML = `
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M13.5 3.5l3 3-9.5 9.5H4v-3l9.5-9.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    </svg>
  `;
  editBtn.addEventListener('click', () => openEditModal(item));

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'icon-btn danger';
  delBtn.title = '삭제';
  delBtn.setAttribute('aria-label', `${item.title} 삭제`);
  delBtn.innerHTML = `
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M4.5 6h11M8 6V4.5h4V6m-5.5 0l.6 9.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9L13.5 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `;
  delBtn.addEventListener('click', () => deleteItem(item));

  actionsDiv.append(editBtn, delBtn);
  rightDiv.append(deadlineWrap, actionsDiv);
  mainDiv.append(link, rightDiv);
  li.appendChild(mainDiv);

  return li;
}

function syncComposerCategory() {
  const isSurvey = els.categoryInput.value === 'survey';
  els.announcementField.hidden = !isSurvey;
  els.tagPicker.hidden = els.categoryInput.value !== 'scholarship';
}

function setCategory(category, { updateHash = true } = {}) {
  if (!CATEGORIES[category]) return;
  state.category = category;
  els.categoryInput.value = category;
  syncComposerCategory();
  if (updateHash && location.hash.slice(1) !== category) {
    history.replaceState(null, '', `#${category}`);
  }
  render();
}

function render() {
  els.loadingState.hidden = true;
  const nowMs = Date.now();
  const category = state.category;

  for (const tab of els.tabs) {
    const tabCategory = tab.dataset.category;
    const isCurrent = tabCategory === category;
    tab.classList.toggle('is-current', isCurrent);
    tab.setAttribute('aria-selected', String(isCurrent));
    const activeCount = state.items.filter(
      (item) => item.category === tabCategory && sectionOf(item, nowMs) === 'active'
    ).length;
    tab.querySelector('.tab-count').textContent = String(activeCount);
  }

  const sections = partitionAndSort(state.items, category, nowMs);
  const sectionNames = CATEGORIES[category].sections;

  els.stats.innerHTML = '';
  for (const section of sectionNames) {
    const pill = document.createElement('span');
    pill.className = `stat-pill${section === 'active' ? ' stat-active' : ''}`;
    pill.innerHTML = `${SECTION_LABELS[section]} <strong>${sections[section].length}</strong>`;
    els.stats.appendChild(pill);
  }

  const total = sectionNames.reduce((sum, s) => sum + sections[s].length, 0);
  els.emptyState.hidden = total !== 0;

  els.sections.innerHTML = '';
  for (const section of sectionNames) {
    const entries = sections[section];
    // 공모전/장학금 완료 섹션은 비어 있으면 숨기고, 설문 3단계는 구조가
    // 보이도록 비어 있어도 헤더를 유지한다.
    if (entries.length === 0 && category !== 'survey' && section !== 'active') continue;

    const divider = document.createElement('div');
    divider.className = 'section-divider';
    const label = document.createElement('span');
    label.textContent = SECTION_LABELS[section];
    const count = document.createElement('span');
    count.className = 'divider-count';
    count.textContent = String(entries.length);
    divider.append(label, count);
    els.sections.appendChild(divider);

    const list = document.createElement('ul');
    list.className = `todo-list${section === 'done' || section === 'announced' ? ' todo-list-done' : ''}`;
    list.setAttribute('aria-label', `${CATEGORIES[category].label} ${SECTION_LABELS[section]}`);
    for (const entry of entries) {
      list.appendChild(createItemElement(entry, section, nowMs));
    }
    els.sections.appendChild(list);
  }
}

async function fetchItems() {
  try {
    const res = await fetch('/api/items', { cache: 'no-store' });
    if (!res.ok) throw new Error('목록을 불러오지 못했습니다.');
    const data = await res.json();
    state.items = Array.isArray(data.items) ? data.items : [];
    render();
  } catch (err) {
    els.loadingState.textContent = '목록을 불러오는 중 오류가 발생했습니다. 새로고침해 주세요.';
    console.error(err);
  }
}

async function patchItem(item, updates, errorMessage) {
  const res = await fetch(`/api/items/${encodeURIComponent(item.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || errorMessage);
  const idx = state.items.findIndex((x) => x.id === item.id);
  if (idx !== -1) state.items[idx] = data.item;
  return data.item;
}

async function handleAddSubmit(event) {
  event.preventDefault();
  els.formError.hidden = true;

  const title = els.titleInput.value.trim();
  const category = els.categoryInput.value;
  const url = els.urlInput.value.trim();
  const date = els.dateInput.value;
  const time = els.timeInput.value || '23:59';
  const announcementDate = category === 'survey' ? els.announcementInput.value || null : null;

  if (!title) {
    els.formError.textContent = '공고 제목을 입력해 주세요.';
    els.formError.hidden = false;
    els.titleInput.focus();
    return;
  }
  if (!url) {
    els.formError.textContent = '원문 공고 링크를 입력해 주세요.';
    els.formError.hidden = false;
    els.urlInput.focus();
    return;
  }
  if (!date) {
    els.formError.textContent = '마감 일자를 선택해 주세요.';
    els.formError.hidden = false;
    els.dateInput.focus();
    return;
  }

  const deadline = `${date}T${time}:00+09:00`;

  els.submitBtn.disabled = true;
  try {
    const res = await fetch('/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        category,
        url,
        deadline,
        announcementDate,
        tags: category === 'scholarship' ? selectedTags(els.tagRecommendationInput, els.tagGradeInput) : [],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '등록에 실패했습니다.');
    }
    state.items.push(data.item);
    els.titleInput.value = '';
    els.urlInput.value = '';
    setDefaultAnnouncementInput();
    els.tagRecommendationInput.checked = false;
    els.tagGradeInput.checked = false;
    setCategory(category);
    showToast('새 공고가 등록되었습니다.');
    els.titleInput.focus();
  } catch (err) {
    els.formError.textContent = err.message;
    els.formError.hidden = false;
  } finally {
    els.submitBtn.disabled = false;
  }
}

async function toggleComplete(item) {
  const nextCompleted = !item.completed;
  item.completed = nextCompleted;
  render();

  try {
    await patchItem(item, { completed: nextCompleted }, '상태 변경에 실패했습니다.');
    render();
  } catch (err) {
    item.completed = !nextCompleted;
    render();
    showToast(err.message);
  }
}

async function changeStatus(item, nextStatus) {
  const updates = { status: nextStatus };
  // 발표일이 이미 지나 자동 발표완료된 항목을 발표대기로 되돌리면
  // 발표 예정일을 지워야 다시 튕겨 나가지 않는다.
  if (nextStatus === 'waiting' && item.announcementDate && kstToday() > item.announcementDate) {
    updates.announcementDate = null;
  }
  try {
    await patchItem(item, updates, '상태 변경에 실패했습니다.');
    render();
    showToast(`${SURVEY_STATUS_LABELS[nextStatus]}(으)로 이동했습니다.`);
  } catch (err) {
    render();
    showToast(err.message);
  }
}

async function deleteItem(item) {
  if (!window.confirm(`"${item.title}" 항목을 삭제할까요?`)) return;

  try {
    const res = await fetch(`/api/items/${encodeURIComponent(item.id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('삭제에 실패했습니다.');
    state.items = state.items.filter((x) => x.id !== item.id);
    render();
    showToast('항목이 삭제되었습니다.');
  } catch (err) {
    showToast(err.message);
  }
}

function syncEditCategory() {
  const isSurvey = els.editCategory.value === 'survey';
  els.editSurveyFields.hidden = !isSurvey;
  els.editTagField.hidden = els.editCategory.value !== 'scholarship';
}

function openEditModal(item) {
  els.editError.hidden = true;
  els.editId.value = item.id;
  els.editTitle.value = item.title;
  els.editCategory.value = item.category || 'contest';
  els.editUrl.value = item.url;
  const p = getKstParts(new Date(item.deadline));
  els.editDate.value = `${p.year}-${p.month}-${p.day}`;
  els.editTime.value = `${p.hour}:${p.minute}`;
  els.editStatus.value = effectiveStatus(item) || 'active';
  els.editAnnouncement.value = item.announcementDate || '';
  const tags = Array.isArray(item.tags) ? item.tags : [];
  els.editTagRecommendation.checked = tags.includes('추천서');
  els.editTagGrade.checked = tags.includes('학점');
  syncEditCategory();
  els.editDialog.showModal();
}

async function handleEditSubmit(event) {
  event.preventDefault();
  els.editError.hidden = true;

  const id = els.editId.value;
  const title = els.editTitle.value.trim();
  const category = els.editCategory.value;
  const url = els.editUrl.value.trim();
  const date = els.editDate.value;
  const time = els.editTime.value || '23:59';

  if (!title || !url || !date) {
    els.editError.textContent = '모든 항목을 입력해 주세요.';
    els.editError.hidden = false;
    return;
  }

  const deadline = `${date}T${time}:00+09:00`;
  const updates = {
    title,
    category,
    url,
    deadline,
    tags: category === 'scholarship' ? selectedTags(els.editTagRecommendation, els.editTagGrade) : [],
  };
  if (category === 'survey') {
    updates.status = els.editStatus.value;
    updates.announcementDate = els.editAnnouncement.value || null;
  }

  try {
    const item = state.items.find((x) => x.id === id);
    await patchItem(item || { id }, updates, '수정에 실패했습니다.');
    els.editDialog.close();
    setCategory(category);
    showToast('공고가 수정되었습니다.');
  } catch (err) {
    els.editError.textContent = err.message;
    els.editError.hidden = false;
  }
}

// Event Listeners
els.addForm.addEventListener('submit', handleAddSubmit);
els.editForm.addEventListener('submit', handleEditSubmit);
els.closeDialogBtn.addEventListener('click', () => els.editDialog.close());
els.cancelEditBtn.addEventListener('click', () => els.editDialog.close());
els.categoryInput.addEventListener('change', syncComposerCategory);
els.editCategory.addEventListener('change', syncEditCategory);
for (const tab of els.tabs) {
  tab.addEventListener('click', () => setCategory(tab.dataset.category));
}
window.addEventListener('hashchange', () => {
  const category = location.hash.slice(1);
  if (CATEGORIES[category] && category !== state.category) setCategory(category, { updateHash: false });
});

els.editDialog.addEventListener('click', (e) => {
  if (e.target === els.editDialog) els.editDialog.close();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    fetchItems();
  }
});

// Re-evaluate deadlines/announcement dates every 30s so items move sections
// automatically when they expire or their announcement date passes.
setInterval(render, 30_000);

// Initialize
setDefaultDateInput();
els.categoryInput.value = state.category;
syncComposerCategory();
fetchItems();
