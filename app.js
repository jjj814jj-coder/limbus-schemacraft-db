(function () {
  'use strict';

  const DB = window.LIMBUS_DB;
  if (!DB || !Array.isArray(DB.identities)) {
    document.getElementById('cardsContainer').innerHTML =
      '<div class="empty-state"><p>データベースの読み込みに失敗しました (data/database.js)</p></div>';
    return;
  }

  // --- SVG Icons (No emoji dependency, crisp at any DPI) ---
  const KEYWORD_ICONS = {
    Combustion: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.5 2.2c.4 3.4-2.1 5.2-2.1 7.6 0 1.4 1 2.4 2.1 2.4 1.6 0 2.5-1.5 2.3-3.6 2.8 1.8 4.4 4.7 4.4 7.8 0 3.7-3.1 6.4-7.2 6.4S4.8 20.1 4.8 16.2c0-4.2 3.1-7.8 7.7-14z"/></svg>',
    Laceration: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5C9.5 6.8 5.5 11 5.5 15a6.5 6.5 0 0 0 13 0c0-4-4-8.2-6.5-12.5zm-1.8 14.3a2.8 2.8 0 0 1-1.9-2.8c0-1.1.7-2.4 1.5-3.6-.1 1.6.4 2.8 1.5 3.6.7.5 1.1 1.3.9 2.1-.3.8-1.2 1-2 .7z"/></svg>',
    Vibration:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 12h3l2.2-6.5 3.6 13 2.7-9 2 2.5H21"/></svg>',
    Burst:      '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 6.2L21 7l-4.5 4.8L20 18l-6.3-2.2L12 22l-1.7-6.2L4 18l3.5-6.2L3 7l6.6 1.2z"/></svg>',
    Sinking:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0"/><path d="M3 19.5c2-1.8 4-1.8 6 0s4 1.8 6 0 4-1.8 6 0"/><path d="M12 3v9m0 0l-3.2-3.2M12 12l3.2-3.2"/></svg>',
    Breath:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 9h11.5a2.5 2.5 0 1 0-2.5-2.5"/><path d="M3 13.5h15a2.5 2.5 0 1 1-2.5 2.5"/><path d="M3 18h8.5a2 2 0 1 1-2 2"/></svg>',
    Charge:     '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.5 2L5 13.5h6.2L9.8 22 19 10.2h-6.3L13.5 2z"/></svg>',
  };

  const ATK_ICONS = {
    SLASH:     '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5c-4.2 1.8-9.2 5.4-13 9.2-1.8 1.8-3.4 4-4.2 6.8 3.2-.6 6.2-2.2 8.7-4.7 3.8-3.8 6.8-7.4 8.5-11.3z"/></svg>',
    PENETRATE: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 12l-7.2-5.5v3.3H3v4.4h10.8v3.3L21 12z"/></svg>',
    HIT:       '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.3 5.2L20 5.5l-2.5 5.2L22 14l-5.7 1.3L17 21l-5-3.2L7 21l.7-5.7L2 14l4.5-3.3L4 5.5l5.7 1.7z"/></svg>',
  };

  const KW_META = new Map(DB.meta.keywords.map(k => [k.id, k]));
  const ATK_META = new Map(DB.meta.atkTypes.map(a => [a.id, a]));
  const SIN_META = DB.meta.sins;
  const ID_MAP = new Map(DB.identities.map(i => [i.id, i]));
  const SYN_MAP = new Map(DB.synergies.map(s => [s.id, s]));

  // --- Filter State ---
  const state = {
    search: '',
    keywords: new Set(),
    kwMode: 'OR',       // 'OR' | 'AND'
    atkTypes: new Set(),
    atkMode: 'OR',      // 'OR' | 'AND' | 'ONLY'
    costs: new Set(),   // multi-select cost 0..6 (always OR)
    sinners: new Set(), // multi-select sinnerId (always OR)
    sort: 'date_desc',
    groupBySinner: false,
  };

  // --- DOM Refs ---
  const elSearch = document.getElementById('searchInput');
  const elClearSearch = document.getElementById('clearSearchBtn');
  const elSort = document.getElementById('sortSelect');
  const elGroupToggle = document.getElementById('groupToggleBtn');
  const elReset = document.getElementById('resetBtn');
  const elKeywordFilters = document.getElementById('keywordFilters');
  const elAtkFilters = document.getElementById('atkFilters');
  const elCostFilters = document.getElementById('costFilters');
  const elClearCosts = document.getElementById('clearCostsBtn');
  const elSinnerFilters = document.getElementById('sinnerFilters');
  const elClearSinners = document.getElementById('clearSinnersBtn');
  const elResultCount = document.getElementById('resultCount');
  const elActiveSummary = document.getElementById('activeSummary');
  const elCardsContainer = document.getElementById('cardsContainer');
  const elModal = document.getElementById('detailModal');
  const elModalBody = document.getElementById('modalBody');
  const elModalClose = document.getElementById('modalCloseBtn');

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Build Filter Chips ---
  function initFilters() {
    // 1. Keywords (底下的屬性 / 體系)
    elKeywordFilters.innerHTML = DB.meta.keywords.map(k => `
      <button type="button" class="filter-chip" data-kw="${k.id}" style="--chip-color:${k.color}">
        ${KEYWORD_ICONS[k.id] || ''}
        <span>${k.jp}</span>
      </button>
    `).join('');

    elKeywordFilters.addEventListener('click', e => {
      const btn = e.target.closest('[data-kw]');
      if (!btn) return;
      const kw = btn.dataset.kw;
      if (state.keywords.has(kw)) state.keywords.delete(kw);
      else state.keywords.add(kw);
      btn.classList.toggle('active', state.keywords.has(kw));
      render();
    });

    // 2. Attack Types (斬撃 / 貫通 / 打撃)
    const atkColors = { SLASH: '#e8a848', PENETRATE: '#4fb0e8', HIT: '#e05858' };
    elAtkFilters.innerHTML = DB.meta.atkTypes.map(a => `
      <button type="button" class="filter-chip" data-atk="${a.id}" style="--chip-color:${atkColors[a.id]}">
        ${ATK_ICONS[a.id] || ''}
        <span>${a.jp}</span>
      </button>
    `).join('');

    elAtkFilters.addEventListener('click', e => {
      const btn = e.target.closest('[data-atk]');
      if (!btn) return;
      const atk = btn.dataset.atk;
      if (state.atkTypes.has(atk)) state.atkTypes.delete(atk);
      else state.atkTypes.add(atk);
      btn.classList.toggle('active', state.atkTypes.has(atk));
      render();
    });

    // 2.5. Cost (自走棋 コスト 0~6 複選)
    const costColors = {
      0: '#8a8680',
      1: '#68a684',
      2: '#36b59b',
      3: '#4a96e8',
      4: '#a864d8',
      5: '#e6a235',
      6: '#e8505b',
    };
    const costLevels = [...new Set(DB.identities.map(i => i.cost))].sort((a, b) => a - b);
    elCostFilters.innerHTML = costLevels.map(c => `
      <button type="button" class="filter-chip cost-chip" data-cost="${c}" style="--chip-color:${costColors[c] || '#d9a84e'}">
        <span>${c}</span>
      </button>
    `).join('');

    elCostFilters.addEventListener('click', e => {
      const btn = e.target.closest('[data-cost]');
      if (!btn) return;
      const c = Number(btn.dataset.cost);
      if (state.costs.has(c)) state.costs.delete(c);
      else state.costs.add(c);
      btn.classList.toggle('active', state.costs.has(c));
      render();
    });

    elClearCosts.addEventListener('click', () => {
      state.costs.clear();
      elCostFilters.querySelectorAll('.filter-chip').forEach(b => b.classList.remove('active'));
      render();
    });

    // 3. Sinners (人物 - 日文名複選)
    elSinnerFilters.innerHTML = DB.meta.sinners.map(s => `
      <button type="button" class="filter-chip sinner-chip" data-sinner="${s.id}" style="--chip-color:#d9a84e">
        <span class="sinner-num">${String(s.id).padStart(2, '0')}</span>
        <span>${escapeHtml(s.name)}</span>
      </button>
    `).join('');

    elSinnerFilters.addEventListener('click', e => {
      const btn = e.target.closest('[data-sinner]');
      if (!btn) return;
      const sid = Number(btn.dataset.sinner);
      if (state.sinners.has(sid)) state.sinners.delete(sid);
      else state.sinners.add(sid);
      btn.classList.toggle('active', state.sinners.has(sid));
      render();
    });

    // Mode switches
    document.getElementById('kwModeSwitch').addEventListener('click', e => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.kwMode = btn.dataset.mode;
      for (const b of btn.parentElement.querySelectorAll('button')) {
        b.classList.toggle('active', b === btn);
      }
      render();
    });

    document.getElementById('atkModeSwitch').addEventListener('click', e => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.atkMode = btn.dataset.mode;
      for (const b of btn.parentElement.querySelectorAll('button')) {
        b.classList.toggle('active', b === btn);
      }
      render();
    });

    // Search
    elSearch.addEventListener('input', () => {
      state.search = elSearch.value.trim();
      elClearSearch.classList.toggle('hidden', state.search.length === 0);
      render();
    });
    elClearSearch.addEventListener('click', () => {
      elSearch.value = '';
      state.search = '';
      elClearSearch.classList.add('hidden');
      render();
      elSearch.focus();
    });

    // Sort
    elSort.addEventListener('change', () => {
      state.sort = elSort.value;
      render();
    });

    // Group toggle
    elGroupToggle.addEventListener('click', () => {
      state.groupBySinner = !state.groupBySinner;
      elGroupToggle.classList.toggle('active', state.groupBySinner);
      render();
    });

    // Clear sinners only
    elClearSinners.addEventListener('click', () => {
      state.sinners.clear();
      elSinnerFilters.querySelectorAll('.filter-chip').forEach(b => b.classList.remove('active'));
      render();
    });

    // Reset all
    elReset.addEventListener('click', resetAll);

    // Modal close
    elModalClose.addEventListener('click', closeModal);
    elModal.addEventListener('click', e => {
      if (e.target === elModal) closeModal();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !elModal.classList.contains('hidden')) closeModal();
    });
  }

  function resetAll() {
    state.search = '';
    elSearch.value = '';
    elClearSearch.classList.add('hidden');
    state.keywords.clear();
    state.atkTypes.clear();
    state.costs.clear();
    state.sinners.clear();
    document.querySelectorAll('.filter-chip.active').forEach(b => b.classList.remove('active'));
    render();
  }

  // --- Filtering Logic ---
  function matchesFilters(item) {
    // 1. Sinner filter (multi-select OR)
    if (state.sinners.size > 0 && !state.sinners.has(item.sinnerId)) {
      return false;
    }

    // 1.5. Cost filter (multi-select OR)
    if (state.costs.size > 0 && !state.costs.has(item.cost)) {
      return false;
    }

    // 2. Status keyword filter (底下的屬性 / 體系)
    if (state.keywords.size > 0) {
      const selected = [...state.keywords];
      if (state.kwMode === 'AND') {
        if (!selected.every(k => item.keywords.includes(k))) return false;
      } else {
        if (!selected.some(k => item.keywords.includes(k))) return false;
      }
    }

    // 3. Attack type filter (斬撃 / 貫通 / 打撃)
    if (state.atkTypes.size > 0) {
      const selected = [...state.atkTypes];
      if (state.atkMode === 'AND') {
        if (!selected.every(a => item.atkTypes.includes(a))) return false;
      } else if (state.atkMode === 'ONLY') {
        // Every core skill attack type must be within the selected set
        if (item.atkTypes.length === 0 || !item.atkTypes.every(a => state.atkTypes.has(a))) return false;
      } else {
        if (!selected.some(a => item.atkTypes.includes(a))) return false;
      }
    }

    // 4. Text search (title, sinner, association, synergy, keywords)
    if (state.search) {
      const q = state.search.toLowerCase();
      const hay = [
        item.title,
        item.sinnerName,
        String(item.id),
        `cost ${item.cost}`,
        `コスト${item.cost}`,
        ...item.associations.map(a => a.name),
        ...item.synergies.map(s => s.name),
        ...item.keywords.map(k => (KW_META.get(k)?.jp || '') + ' ' + (KW_META.get(k)?.zh || '')),
      ].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  }

  function sortItems(list) {
    const arr = [...list];
    switch (state.sort) {
      case 'cost_desc':
        arr.sort((a, b) => (b.cost - a.cost) || (b.updatedDate - a.updatedDate) || (a.sinnerId - b.sinnerId));
        break;
      case 'cost_asc':
        arr.sort((a, b) => (a.cost - b.cost) || (a.sinnerId - b.sinnerId) || (b.updatedDate - a.updatedDate));
        break;
      case 'sinner_asc':
        arr.sort((a, b) => (a.sinnerId - b.sinnerId) || (b.cost - a.cost) || (b.updatedDate - a.updatedDate));
        break;
      case 'date_desc':
      default:
        arr.sort((a, b) => (b.updatedDate - a.updatedDate) || (b.id - a.id));
        break;
    }
    return arr;
  }

  // --- Card HTML ---
  function renderCard(item) {
    const rarityStr = '0'.repeat(item.rank || 1);
    const atkHtml = item.atkTypes.map(t => {
      const meta = ATK_META.get(t);
      const cnt = item.atkCounts[t] || 0;
      return `<span class="atk-pill atk-${t}" title="${meta.jp} (${cnt}/6)">${ATK_ICONS[t]}${cnt}</span>`;
    }).join('');

    const kwHtml = item.keywords.length > 0
      ? item.keywords.map(k => {
          const m = KW_META.get(k);
          return `<span class="kw-badge" style="--kw-color:${m.color}">${KEYWORD_ICONS[k]}${m.jp}</span>`;
        }).join('')
      : '<span class="kw-none">属性なし</span>';

    const synHtml = item.synergies.length > 0
      ? `<div class="card-synergy-preview" title="${escapeHtml(item.synergies.map(s => s.name).join(' / '))}">シナジー: ${escapeHtml(item.synergies.map(s => s.name).join('・'))}</div>`
      : '';

    const seasonCls = item.seasonCode === 'walpurgis' ? 'season-tag walpurgis' : 'season-tag';

    return `
      <article class="id-card" data-id="${item.id}">
        <div class="card-art-wrap">
          <img class="card-art" src="${escapeHtml(item.portrait)}" alt="${escapeHtml(item.sinnerName + ' ' + item.title)}" loading="lazy" />
          <div class="card-art-fade"></div>
          <span class="cost-badge cost-${item.cost}">COST ${item.cost}</span>
          <div class="atk-strip">${atkHtml}</div>
          <div class="card-art-footer">
            <span class="rarity-mark rarity-${item.rank}">${rarityStr}</span>
            <span class="${seasonCls}">${escapeHtml(item.seasonLabel)}</span>
          </div>
        </div>
        <div class="card-body">
          <div class="card-sinner">${escapeHtml(item.sinnerName)}</div>
          <div class="card-title">${escapeHtml(item.title)}</div>
          <div class="card-keywords">${kwHtml}</div>
          ${synHtml}
        </div>
      </article>
    `;
  }

  function renderSummary() {
    elClearSinners.classList.toggle('hidden', state.sinners.size === 0);
    elClearCosts.classList.toggle('hidden', state.costs.size === 0);
    const pills = [];
    if (state.keywords.size > 0) {
      const names = [...state.keywords].map(k => KW_META.get(k)?.jp || k).join(state.kwMode === 'AND' ? ' + ' : ' / ');
      pills.push(`属性(${state.kwMode}): ${names}`);
    }
    if (state.atkTypes.size > 0) {
      const label = state.atkMode === 'ONLY' ? '純' : state.atkMode;
      const names = [...state.atkTypes].map(a => ATK_META.get(a)?.jp || a).join(' / ');
      pills.push(`攻撃(${label}): ${names}`);
    }
    if (state.costs.size > 0) {
      const vals = [...state.costs].sort((a, b) => a - b).join(' / ');
      pills.push(`コスト: ${vals}`);
    }
    if (state.sinners.size > 0) {
      const names = DB.meta.sinners.filter(s => state.sinners.has(s.id)).map(s => s.name).join('・');
      pills.push(`人物(${state.sinners.size}名): ${names}`);
    }
    if (state.search) {
      pills.push(`検索: "${state.search}"`);
    }
    elActiveSummary.innerHTML = pills.map(p => `<span class="summary-pill">${escapeHtml(p)}</span>`).join('');
  }

  function render() {
    const filtered = sortItems(DB.identities.filter(matchesFilters));
    elResultCount.textContent = `${filtered.length} 件発見（全 ${DB.identities.length} 件）`;
    renderSummary();

    if (filtered.length === 0) {
      elCardsContainer.innerHTML = `
        <div class="empty-state">
          <p>条件に一致する人格が見つかりませんでした。</p>
          <button type="button" class="ctrl-btn ctrl-btn-reset" id="emptyResetBtn">フィルターをリセット</button>
        </div>
      `;
      document.getElementById('emptyResetBtn').addEventListener('click', resetAll);
      return;
    }

    if (state.groupBySinner) {
      const bySinner = new Map();
      for (const item of filtered) {
        if (!bySinner.has(item.sinnerId)) bySinner.set(item.sinnerId, []);
        bySinner.get(item.sinnerId).push(item);
      }
      const sections = [];
      for (const s of DB.meta.sinners) {
        const list = bySinner.get(s.id);
        if (!list || list.length === 0) continue;
        sections.push(`
          <section class="group-section">
            <div class="group-header">
              <span class="group-title">${String(s.id).padStart(2, '0')} ${escapeHtml(s.name)}</span>
              <span class="group-count">${list.length} 人格</span>
            </div>
            <div class="cards-grid">${list.map(renderCard).join('')}</div>
          </section>
        `);
      }
      elCardsContainer.innerHTML = sections.join('');
    } else {
      elCardsContainer.innerHTML = `<div class="cards-grid">${filtered.map(renderCard).join('')}</div>`;
    }
  }

  // --- Card Click -> Detail Modal ---
  elCardsContainer.addEventListener('click', e => {
    const card = e.target.closest('.id-card[data-id]');
    if (!card) return;
    openModal(Number(card.dataset.id));
  });

  function formatResist(v) {
    if (v == null) return '-';
    if (v <= 0.5) return `耐性 (${v}x)`;
    if (v >= 2) return `脆弱 (${v}x)`;
    return `普通 (${v}x)`;
  }

  function openModal(id) {
    const item = ID_MAP.get(id);
    if (!item) return;

    const kwHtml = item.keywords.length > 0
      ? item.keywords.map(k => {
          const m = KW_META.get(k);
          return `<span class="kw-badge" style="--kw-color:${m.color}">${KEYWORD_ICONS[k]}${m.jp}</span>`;
        }).join('')
      : '<span class="kw-none">属性なし</span>';

    const skillsHtml = [...item.skills, ...item.defenseSkills].map((sk, idx) => {
      const isDef = idx >= item.skills.length;
      const sinInfo = SIN_META[sk.sin] || { jp: '-', color: '#666' };
      const atkInfo = ATK_META.get(sk.atkType);
      const tierLabel = isDef ? `守備 (${sk.defType})` : `スキル${sk.tier || (idx + 1)} ×${sk.count}`;
      const powerText = sk.basePower != null
        ? `基礎 ${sk.basePower} / コイン ${sk.coinPower >= 0 ? '+' : ''}${sk.coinPower} ×${sk.coinCount}`
        : '';
      return `
        <div class="skill-item" style="--sin-color:${sinInfo.color}">
          <div class="skill-item-head">
            <span class="skill-tier">${escapeHtml(tierLabel)}</span>
            <span class="atk-pill ${sk.atkType ? 'atk-' + sk.atkType : ''}">
              ${atkInfo ? ATK_ICONS[sk.atkType] + atkInfo.jp : escapeHtml(sk.defType)}
            </span>
          </div>
          <div class="skill-name">${escapeHtml(sk.name || '—')}</div>
          <div class="skill-sub">
            <span>罪悪: ${escapeHtml(sinInfo.jp)}</span>
            ${powerText ? `<span>${escapeHtml(powerText)}</span>` : ''}
          </div>
        </div>
      `;
    }).join('');

    const synHtml = item.synergies.length > 0
      ? item.synergies.map(s => {
          const full = SYN_MAP.get(s.id);
          const members = (full?.members || []).map(mid => ID_MAP.get(mid)).filter(Boolean);
          return `
            <div class="synergy-card">
              <div class="synergy-card-head">
                <span class="synergy-name">${escapeHtml(s.name)}</span>
                <span class="group-count">${members.length} 名</span>
              </div>
              <div class="synergy-members">
                ${members.map(m => `
                  <button type="button" class="synergy-member-btn ${m.id === item.id ? 'is-current' : ''}" data-jump-id="${m.id}">
                    [C${m.cost}] ${escapeHtml(m.sinnerName)}・${escapeHtml(m.title)}
                  </button>
                `).join('')}
              </div>
            </div>
          `;
        }).join('')
      : '<div class="kw-none">該当するスキーマ構築シナジーはありません。</div>';

    const assocText = item.associations.map(a => a.name).join(' / ') || '—';

    elModalBody.innerHTML = `
      <div class="modal-hero">
        <div class="modal-portrait">
          <img src="${escapeHtml(item.portrait)}" alt="${escapeHtml(item.title)}" />
        </div>
        <div class="modal-meta">
          <div class="modal-meta-top">
            <span class="cost-badge cost-${item.cost}" style="position:static">COST ${item.cost}</span>
            <span class="rarity-mark rarity-${item.rank}" style="font-size:15px">${'0'.repeat(item.rank)}</span>
            <span class="season-tag ${item.seasonCode === 'walpurgis' ? 'walpurgis' : ''}">${escapeHtml(item.seasonLabel)}</span>
            <span class="modal-sinner">${escapeHtml(item.sinnerName)}</span>
          </div>
          <h2 class="modal-title">${escapeHtml(item.title)}</h2>
          <div class="card-keywords" style="margin-bottom:10px">${kwHtml}</div>
          <div class="modal-stat-grid">
            <div class="stat-box">
              <div class="stat-box-label">攻撃タイプ構成 (6枠)</div>
              <div class="stat-box-val">斬${item.atkCounts.SLASH} / 貫${item.atkCounts.PENETRATE} / 打${item.atkCounts.HIT}</div>
            </div>
            <div class="stat-box">
              <div class="stat-box-label">速度 (同期IV)</div>
              <div class="stat-box-val">${item.speed[0] ?? '-'} ～ ${item.speed[1] ?? '-'}</div>
            </div>
            <div class="stat-box">
              <div class="stat-box-label">耐性 (斬/貫/打)</div>
              <div class="stat-box-val">${formatResist(item.resist.SLASH)} / ${formatResist(item.resist.PENETRATE)} / ${formatResist(item.resist.HIT)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-box-label">所属</div>
              <div class="stat-box-val">${escapeHtml(assocText)}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-section">
        <h3>スキル構成（同期IV）</h3>
        <div class="skill-list">${skillsHtml}</div>
      </div>

      <div class="modal-section">
        <h3>スキーマ構築（自走棋）シナジー</h3>
        ${synHtml}
      </div>
    `;

    elModalBody.querySelectorAll('[data-jump-id]').forEach(btn => {
      btn.addEventListener('click', () => openModal(Number(btn.dataset.jumpId)));
    });

    elModal.classList.remove('hidden');
  }

  function closeModal() {
    elModal.classList.add('hidden');
  }

  initFilters();
  render();
})();
