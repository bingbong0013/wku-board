const KST_TZ = 'Asia/Seoul';

const state = {
  items: [],
  toastTimer: null,
};

const els = {
  addForm: document.getElementById('addForm'),
  titleInput: document.getElementById('titleInput'),
  urlInput: document.getElementById('urlInput'),
  dateInput: document.getElementById('dateInput'),
  timeInput: document.getElementById('timeInput'),
  submitBtn: document.getElementById('submitBtn'),
  formError: document.getElementById('formError'),
  loadingState: document.getElementById('loadingState'),
  emptyState: document.getElementById('emptyState'),
  activeList: document.getElementById('activeList'),
  doneDivider: document.getElementById('doneDivider'),
  dividerCount: document.getElementById('dividerCount'),
  doneList: document.getElementById('doneList'),
  activeCount: document.getElementById('activeCount'),
  doneCount: document.getElementById('doneCount'),
  editDialog: document.getElementById('editDialog'),
  editForm: document.getElementById('editForm'),
  editId: document.getElementById('editId'),
  editTitle: document.getElementById('editTitle'),
  editUrl: document.getElementById('editUrl'),
  editDate: document.getElementById('editDate'),
  editTime: document.getElementById('editTime'),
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

function setDefaultDateInput() {
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const p = getKstParts(nextWeek);
  els.dateInput.value = `${p.year}-${p.month}-${p.day}`;
  if (!els.timeInput.value) {
    els.timeInput.value = '23:59';
  }
}

function formatDeadlineDisplay(isoString) {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '-';
  const p = getKstParts(d);
  return `${p.year}.${p.month}.${p.day} ${p.hour}:${p.minute}`;
}

function buildDdayBadge(deadlineMs, nowMs, isExpired, isManual) {
  if (isExpired) {
    return { text: '마감됨', className: 'done' };
  }
  if (isManual) {
    return { text: '완료됨', className: 'done' };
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

function partitionAndSort(items, nowMs = Date.now()) {
  const active = [];
  const inactive = [];

  for (const item of items) {
    const deadlineMs = Date.parse(item.deadline);
    const isExpired = !Number.isNaN(deadlineMs) && deadlineMs <= nowMs;
    const isInactive = Boolean(item.completed) || isExpired;
    const entry = { item, deadlineMs: Number.isNaN(deadlineMs) ? 0 : deadlineMs, isExpired };

    if (isInactive) {
      inactive.push(entry);
    } else {
      active.push(entry);
    }
  }

  // Active: soonest deadline first (ascending)
  active.sort((a, b) => a.deadlineMs - b.deadlineMs || a.item.createdAt.localeCompare(b.item.createdAt));

  // Completed / Expired: most recent deadline first (descending)
  inactive.sort((a, b) => b.deadlineMs - a.deadlineMs || b.item.createdAt.localeCompare(a.item.createdAt));

  return { active, inactive };
}

function showToast(message) {
  clearTimeout(state.toastTimer);
  els.toast.textContent = message;
  els.toast.hidden = false;
  state.toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2400);
}

function createItemElement({ item, deadlineMs, isExpired }, nowMs) {
  const isManual = Boolean(item.completed);
  const isInactive = isManual || isExpired;
  const badge = buildDdayBadge(deadlineMs, nowMs, isExpired, isManual);

  const li = document.createElement('li');
  li.className = 'todo-item';
  if (isInactive) li.classList.add('is-inactive');
  if (isExpired) li.classList.add('is-expired');
  if (isManual) li.classList.add('is-manual');

  // Checkbox button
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

  for (const tag of Array.isArray(item.tags) ? item.tags : []) {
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
  deadlineText.textContent = formatDeadlineDisplay(item.deadline);

  deadlineWrap.append(badgeEl, deadlineText);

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
  li.append(checkBtn, mainDiv);

  return li;
}

function render() {
  els.loadingState.hidden = true;
  const nowMs = Date.now();
  const { active, inactive } = partitionAndSort(state.items, nowMs);

  els.activeCount.textContent = String(active.length);
  els.doneCount.textContent = String(inactive.length);
  els.dividerCount.textContent = String(inactive.length);

  const isEmpty = active.length === 0 && inactive.length === 0;
  els.emptyState.hidden = !isEmpty;

  els.activeList.innerHTML = '';
  for (const entry of active) {
    els.activeList.appendChild(createItemElement(entry, nowMs));
  }

  els.doneList.innerHTML = '';
  for (const entry of inactive) {
    els.doneList.appendChild(createItemElement(entry, nowMs));
  }

  els.doneDivider.hidden = inactive.length === 0;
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

async function handleAddSubmit(event) {
  event.preventDefault();
  els.formError.hidden = true;

  const title = els.titleInput.value.trim();
  const url = els.urlInput.value.trim();
  const date = els.dateInput.value;
  const time = els.timeInput.value || '23:59';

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
      body: JSON.stringify({ title, url, deadline, tags: selectedTags(els.tagRecommendationInput, els.tagGradeInput) }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '등록에 실패했습니다.');
    }
    state.items.push(data.item);
    els.titleInput.value = '';
    els.urlInput.value = '';
    els.tagRecommendationInput.checked = false;
    els.tagGradeInput.checked = false;
    render();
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
    const res = await fetch(`/api/items/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: nextCompleted }),
    });
    if (!res.ok) throw new Error('상태 변경에 실패했습니다.');
    const data = await res.json();
    const idx = state.items.findIndex((x) => x.id === item.id);
    if (idx !== -1) state.items[idx] = data.item;
    render();
  } catch (err) {
    item.completed = !nextCompleted;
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

function openEditModal(item) {
  els.editError.hidden = true;
  els.editId.value = item.id;
  els.editTitle.value = item.title;
  els.editUrl.value = item.url;
  const p = getKstParts(new Date(item.deadline));
  els.editDate.value = `${p.year}-${p.month}-${p.day}`;
  els.editTime.value = `${p.hour}:${p.minute}`;
  const tags = Array.isArray(item.tags) ? item.tags : [];
  els.editTagRecommendation.checked = tags.includes('추천서');
  els.editTagGrade.checked = tags.includes('학점');
  els.editDialog.showModal();
}

async function handleEditSubmit(event) {
  event.preventDefault();
  els.editError.hidden = true;

  const id = els.editId.value;
  const title = els.editTitle.value.trim();
  const url = els.editUrl.value.trim();
  const date = els.editDate.value;
  const time = els.editTime.value || '23:59';

  if (!title || !url || !date) {
    els.editError.textContent = '모든 항목을 입력해 주세요.';
    els.editError.hidden = false;
    return;
  }

  const deadline = `${date}T${time}:00+09:00`;

  try {
    const res = await fetch(`/api/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, url, deadline, tags: selectedTags(els.editTagRecommendation, els.editTagGrade) }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '수정에 실패했습니다.');
    }
    const idx = state.items.findIndex((x) => x.id === id);
    if (idx !== -1) state.items[idx] = data.item;
    els.editDialog.close();
    render();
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

els.editDialog.addEventListener('click', (e) => {
  if (e.target === els.editDialog) els.editDialog.close();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    fetchItems();
  }
});

// Re-evaluate deadlines every 30s so newly expired items move down automatically
setInterval(render, 30_000);

// Initialize
setDefaultDateInput();
fetchItems();
