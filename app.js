/**
 * app.js
 * --------------------------------------------------------------------------
 * Main UI controller for SmartBin — Smart Bin Fill-Level Monitoring & Dispatch System.
 * Coordinates FleetDispatchEngine, MinHeap, RoutePlanner, charts, modals,
 * LocalStorage persistence, and all 8 dashboard pages.
 */

(function () {
  'use strict';

  const PAGE_META = {
    dashboard: {
      title: 'Dashboard',
      subtitle: 'Real-time municipal fill-level telemetry, Min-Heap priority & fleet dispatch'
    },
    monitoring: {
      title: 'Bin Monitoring',
      subtitle: 'Searchable sensor telemetry table with fill progress bands and CRUD management'
    },
    'priority-queue': {
      title: 'Min-Heap Priority Queue',
      subtitle: 'True binary Min-Heap prioritization using priority = 100 - fillLevel'
    },
    prediction: {
      title: 'Overflow Prediction',
      subtitle: 'Ultrasonic headspace conversion, linear fill velocity & Time-to-Full forecasting'
    },
    trucks: {
      title: 'Truck Management',
      subtitle: 'Collection fleet capacity, availability, assigned stops & round completion'
    },
    routes: {
      title: 'Route Optimization',
      subtitle: 'Compare predicted urgency manifest vs Nearest-Neighbor simulated route optimization'
    },
    history: {
      title: 'Collection History',
      subtitle: 'Verified pickup logs, fleet throughput & historical fill-level statistics'
    },
    settings: {
      title: 'Settings',
      subtitle: 'Configure dispatch rules, prediction thresholds & demonstration data'
    }
  };

  const state = {
    activePage: 'dashboard',
    mapView: 'schematic',
    routeHighlightMode: 'comparison',
    selectedRouteTruckId: 'TRK-01',
    autoSimTimerId: null,
    engine: null,
    history: []
  };

  /* ========================================================================
     Initialization & Persistence
     ======================================================================== */

  function initApp() {
    const savedSettings = loadFromStorage(STORAGE_KEYS.SETTINGS, () => ({ ...DEFAULT_SETTINGS }));
    const savedZones = loadFromStorage(STORAGE_KEYS.ZONES, getInitialZones);
    const savedBins = loadFromStorage(STORAGE_KEYS.BINS, getInitialDemoBins);
    const savedTrucks = loadFromStorage(STORAGE_KEYS.TRUCKS, () =>
      getInitialTrucks().map((t) => t.toJSON())
    );
    state.history = loadFromStorage(STORAGE_KEYS.HISTORY, getInitialHistory);

    state.engine = new FleetDispatchEngine({
      bins: savedBins,
      trucks: savedTrucks,
      zones: savedZones,
      settings: savedSettings
    });

    bindEvents();
    setupAutoSimulation(state.engine.settings.autoSimulateMs);
    renderAll();
    updateUltrasonicSandbox();
  }

  function persistState() {
    saveToStorage(
      STORAGE_KEYS.BINS,
      state.engine.bins.map((b) => b.toJSON())
    );
    saveToStorage(
      STORAGE_KEYS.TRUCKS,
      state.engine.trucks.map((t) => t.toJSON())
    );
    saveToStorage(STORAGE_KEYS.HISTORY, state.history);
    saveToStorage(STORAGE_KEYS.SETTINGS, state.engine.settings);
    saveToStorage(STORAGE_KEYS.ZONES, state.engine.zones);
  }

  /* ========================================================================
     Toast & Helper Utilities
     ======================================================================== */

  function showToast(message, variant = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${variant}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatStatusBadge(status) {
    if (status === 'DISPATCH_NOW') {
      return '<span class="badge badge-danger">DISPATCH_NOW</span>';
    }
    if (status === 'SCHEDULE_NEXT_SHIFT') {
      return '<span class="badge badge-warning">SCHEDULE_NEXT_SHIFT</span>';
    }
    return '<span class="badge badge-success">STANDBY</span>';
  }

  function formatPredictedClockTime(ttfHours) {
    if (!Number.isFinite(ttfHours) || ttfHours >= 999) return 'No overflow risk';
    const target = new Date(Date.now() + ttfHours * 3600 * 1000);
    return target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function updateSidebarTimestamp() {
    const el = document.getElementById('sidebar-last-sync');
    if (el) {
      el.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    }
  }

  /* ========================================================================
     Navigation & Modals
     ======================================================================== */

  function switchPage(pageId) {
    if (!PAGE_META[pageId]) return;
    state.activePage = pageId;

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageId);
    });

    document.querySelectorAll('.page-view').forEach((section) => {
      section.classList.toggle('active', section.id === `page-${pageId}`);
    });

    document.getElementById('page-title').textContent = PAGE_META[pageId].title;
    document.getElementById('page-subtitle').textContent = PAGE_META[pageId].subtitle;

    closeMobileSidebar();

    // Refresh route map sizing when entering Routes tab
    if (pageId === 'routes') {
      renderRoutesPage();
    }
  }

  function openMobileSidebar() {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('sidebar-backdrop').classList.add('open');
  }

  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.remove('open');
  }

  function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
  }

  /* ========================================================================
     Master Render Cycle
     ======================================================================== */

  function renderAll() {
    const urgentCount = state.engine.bins.filter((b) => b.status === 'DISPATCH_NOW').length;
    const navBadge = document.getElementById('nav-badge-dispatch');
    if (navBadge) {
      navBadge.textContent = urgentCount;
      navBadge.style.display = urgentCount > 0 ? 'inline-block' : 'none';
    }

    updateSidebarTimestamp();
    renderDashboard();
    renderMonitoringPage();
    renderPriorityQueuePage();
    renderPredictionPage();
    renderTrucksPage();
    renderRoutesPage();
    renderHistoryPage();
    renderSettingsPage();
  }

  /* ========================================================================
     PAGE 1: DASHBOARD
     ======================================================================== */

  function renderDashboard() {
    const bins = state.engine.bins;
    const trucks = state.engine.trucks;
    const totalBins = bins.length;
    const urgentBins = bins.filter((b) => b.status === 'DISPATCH_NOW');
    const monitorBins = bins.filter((b) => b.status === 'SCHEDULE_NEXT_SHIFT');
    const activeTrucks = trucks.filter((t) => t.availability === 'On Route');
    const overflowAlerts = bins.filter(
      (b) =>
        b.status === 'DISPATCH_NOW' ||
        (!b.isReportBaseline &&
          Number.isFinite(b.timeToFull) &&
          b.timeToFull <= state.engine.settings.overflowThresholdHours)
    );
    const totalPickups = state.history.length;
    const estimatedTotalKg = state.history.reduce((sum, item) => sum + Math.round(item.fillAtPickup * 4.5), 0);

    const kpisEl = document.getElementById('dashboard-kpis');
    kpisEl.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Total Waste Bins</span>
          <span class="kpi-icon green"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2m2 0v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6"/></svg></span>
        </div>
        <div class="kpi-value">${totalBins}</div>
        <div class="kpi-meta">Active ultrasonic nodes</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Requiring Collection</span>
          <span class="kpi-icon red"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4M12 17h.01"/></svg></span>
        </div>
        <div class="kpi-value">${urgentBins.length}</div>
        <div class="kpi-meta">Status: DISPATCH_NOW</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Under Monitoring</span>
          <span class="kpi-icon amber"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
        </div>
        <div class="kpi-value">${monitorBins.length}</div>
        <div class="kpi-meta">Schedule next shift</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Active Trucks</span>
          <span class="kpi-icon blue"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 17h4V5H2v12h3m10 0h2l3-4v-3h-5v7Z"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg></span>
        </div>
        <div class="kpi-value">${activeTrucks.length} / ${trucks.length}</div>
        <div class="kpi-meta">${trucks.filter((t) => t.availability === 'Available').length} available at depot</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Overflow Alerts</span>
          <span class="kpi-icon red"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg></span>
        </div>
        <div class="kpi-value">${overflowAlerts.length}</div>
        <div class="kpi-meta">&le; ${state.engine.settings.overflowThresholdHours}h TTF or &ge; ${state.engine.settings.dispatchThreshold}% fill</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Total Waste Collected</span>
          <span class="kpi-icon green"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/></svg></span>
        </div>
        <div class="kpi-value">${estimatedTotalKg.toLocaleString()} kg</div>
        <div class="kpi-meta">${totalPickups} verified pickups</div>
      </div>
    `;

    renderFillOverviewChart(bins);
    renderCollectionActivityChart(state.history);

    // Recent Alerts
    const alertsBadge = document.getElementById('alerts-count-badge');
    alertsBadge.textContent = `${overflowAlerts.length} Active`;
    const alertsEl = document.getElementById('dashboard-alerts-list');
    if (overflowAlerts.length === 0) {
      alertsEl.innerHTML = '<div class="empty-state" style="padding:18px;">All bins are operating within safe capacity.</div>';
    } else {
      alertsEl.innerHTML = overflowAlerts
        .slice(0, 4)
        .map((bin) => {
          const isProactive = bin.currentFill < state.engine.settings.dispatchThreshold;
          return `
            <div class="stack-item">
              <div class="stack-item-main">
                <span class="stack-item-title">${escapeHtml(bin.binId)} &bull; ${escapeHtml(bin.zone)}</span>
                <span class="stack-item-sub">${
                  isProactive
                    ? `Proactive alert: ${bin.fillRate}%/hr predicts overflow in ${PredictionMath.formatTimeToFull(bin.timeToFull)}`
                    : `Critical fill at ${bin.currentFill}% (TTF: ${PredictionMath.formatTimeToFull(bin.timeToFull)})`
                }</span>
              </div>
              <span class="badge badge-danger">${bin.currentFill}%</span>
            </div>
          `;
        })
        .join('');
    }

    // Priority Bins (Min-Heap Top 4)
    const orderedHeap = state.engine.minHeap.getOrderedSnapshot().slice(0, 4);
    const priorityEl = document.getElementById('dashboard-priority-list');
    if (orderedHeap.length === 0) {
      priorityEl.innerHTML = '<div class="empty-state" style="padding:18px;">Min-Heap queue is empty.</div>';
    } else {
      priorityEl.innerHTML = orderedHeap
        .map(
          (node, idx) => `
          <div class="stack-item">
            <div class="stack-item-main">
              <span class="stack-item-title">#${idx + 1} ${escapeHtml(node.binId)} &mdash; ${escapeHtml(node.zone)}</span>
              <span class="stack-item-sub">Heap Priority: <code>${node.priority}</code> (100 - ${node.currentFill}%)</span>
            </div>
            ${formatStatusBadge(node.status)}
          </div>
        `
        )
        .join('');
    }

    // Truck Status Overview
    const trucksListEl = document.getElementById('dashboard-trucks-list');
    trucksListEl.innerHTML = trucks
      .slice(0, 4)
      .map(
        (t) => `
        <div class="stack-item">
          <div class="stack-item-main">
            <span class="stack-item-title">${escapeHtml(t.truckId)} &bull; ${escapeHtml(t.driverName)}</span>
            <span class="stack-item-sub">${escapeHtml(t.routeStatus)} &bull; Load ${t.currentLoadKg}/${t.capacityKg} kg (${t.getLoadPercentage()}%)</span>
          </div>
          <span class="badge ${t.availability === 'Available' ? 'badge-success' : t.availability === 'On Route' ? 'badge-info' : 'badge-warning'}">${escapeHtml(t.availability)}</span>
        </div>
      `
      )
      .join('');
  }

  function renderFillOverviewChart(bins) {
    const container = document.getElementById('chart-fill-overview');
    if (!container) return;
    if (bins.length === 0) {
      container.innerHTML = '<div class="empty-state">No bins available to plot.</div>';
      return;
    }

    const width = 640;
    const height = 260;
    const padL = 44;
    const padR = 18;
    const padT = 22;
    const padB = 46;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const step = plotW / bins.length;
    const barW = Math.min(44, step * 0.56);

    const dispatchY = padT + plotH * (1 - state.engine.settings.dispatchThreshold / 100);
    const monitorY = padT + plotH * (1 - state.engine.settings.monitorThreshold / 100);

    let yGrid = '';
    [0, 25, 50, 75, 100].forEach((val) => {
      const y = padT + plotH * (1 - val / 100);
      yGrid += `
        <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#e5ebe7" stroke-width="1" />
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="#6b7280">${val}%</text>
      `;
    });

    const barsSvg = bins
      .map((bin, i) => {
        const x = padL + step * i + (step - barW) / 2;
        const barH = (bin.currentFill / 100) * plotH;
        const y = padT + plotH - barH;
        const band = bin.getProgressBand();
        const color = band.key === 'dispatch' ? '#ef4444' : band.key === 'monitor' ? '#f59e0b' : '#16a34a';
        return `
          <g>
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="6" fill="${color}">
              <title>${bin.binId} (${bin.zone}): ${bin.currentFill}% | Status: ${bin.status}</title>
            </rect>
            <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#111827">${bin.currentFill}%</text>
            <text x="${(x + barW / 2).toFixed(1)}" y="${height - 22}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#374151">${escapeHtml(bin.binId)}</text>
            <text x="${(x + barW / 2).toFixed(1)}" y="${height - 9}" text-anchor="middle" font-size="9" fill="#6b7280">${escapeHtml(bin.zone.split(' ')[0])}</text>
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="260">
        ${yGrid}
        <line x1="${padL}" y1="${monitorY}" x2="${width - padR}" y2="${monitorY}" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="5 4" />
        <line x1="${padL}" y1="${dispatchY}" x2="${width - padR}" y2="${dispatchY}" stroke="#dc2626" stroke-width="1.4" stroke-dasharray="5 4" />
        <text x="${width - padR - 4}" y="${dispatchY - 5}" text-anchor="end" font-size="9.5" font-weight="700" fill="#dc2626">Dispatch (${state.engine.settings.dispatchThreshold}%)</text>
        ${barsSvg}
      </svg>
    `;
  }

  function renderCollectionActivityChart(history) {
    const container = document.getElementById('chart-collection-activity');
    if (!container) return;

    // Aggregate pickups by date (last 5 unique days)
    const grouped = new Map();
    history.forEach((item) => {
      const day = (item.timestamp || '').split(' ')[0] || 'Today';
      if (!grouped.has(day)) {
        grouped.set(day, { day, count: 0, totalFill: 0 });
      }
      const entry = grouped.get(day);
      entry.count += 1;
      entry.totalFill += Number(item.fillAtPickup || 0);
    });

    const series = Array.from(grouped.values()).reverse().slice(-6);
    if (series.length === 0) {
      container.innerHTML = '<div class="empty-state">No collection activity logged yet.</div>';
      return;
    }

    const width = 420;
    const height = 260;
    const padL = 36;
    const padR = 16;
    const padT = 26;
    const padB = 42;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxCount = Math.max(3, ...series.map((s) => s.count));
    const step = plotW / series.length;
    const barW = Math.min(36, step * 0.52);

    const bars = series
      .map((s, idx) => {
        const x = padL + step * idx + (step - barW) / 2;
        const h = (s.count / maxCount) * plotH;
        const y = padT + plotH - h;
        const avgFill = Math.round(s.totalFill / s.count);
        return `
          <g>
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="#16a34a" opacity="0.88">
              <title>${s.day}: ${s.count} pickups (Avg ${avgFill}% fill)</title>
            </rect>
            <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#14532d">${s.count}</text>
            <text x="${(x + barW / 2).toFixed(1)}" y="${height - 20}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#374151">${escapeHtml(s.day.slice(5))}</text>
            <text x="${(x + barW / 2).toFixed(1)}" y="${height - 7}" text-anchor="middle" font-size="8.5" fill="#6b7280">${avgFill}% avg</text>
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="260">
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#d1dbd5" stroke-width="1.5" />
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#d1dbd5" stroke-width="1.5" />
        <text x="${padL + 6}" y="${padT + 8}" font-size="9.5" fill="#6b7280">Pickups / Day</text>
        ${bars}
      </svg>
    `;
  }

  /* ========================================================================
     PAGE 2: BIN MONITORING
     ======================================================================== */

  function renderMonitoringPage() {
    const search = (document.getElementById('bin-search-input')?.value || '').trim().toLowerCase();
    const statusFilter = document.getElementById('bin-status-filter')?.value || 'ALL';
    const bandFilter = document.getElementById('bin-band-filter')?.value || 'ALL';

    const filtered = state.engine.bins.filter((bin) => {
      const matchesSearch =
        !search ||
        bin.binId.toLowerCase().includes(search) ||
        bin.zone.toLowerCase().includes(search);
      const matchesStatus = statusFilter === 'ALL' || bin.status === statusFilter;
      const band = bin.getProgressBand();
      const matchesBand =
        bandFilter === 'ALL' ||
        (bandFilter === 'DISPATCH' && band.key === 'dispatch') ||
        (bandFilter === 'MONITOR' && band.key === 'monitor') ||
        (bandFilter === 'NORMAL' && band.key === 'normal');
      return matchesSearch && matchesStatus && matchesBand;
    });

    const tbody = document.getElementById('monitoring-table-body');
    const emptyEl = document.getElementById('monitoring-empty-state');

    if (filtered.length === 0) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    tbody.innerHTML = filtered
      .map((bin) => {
        const band = bin.getProgressBand();
        return `
          <tr>
            <td class="mono">${escapeHtml(bin.binId)}</td>
            <td>${escapeHtml(bin.zone)}</td>
            <td>
              <div class="fill-progress-wrap">
                <div class="fill-progress-meta">
                  <span>${band.label}</span>
                  <span>${bin.currentFill}%</span>
                </div>
                <div class="progress-track">
                  <div class="progress-bar ${band.key}" style="width: ${Math.min(100, bin.currentFill)}%;"></div>
                </div>
              </div>
            </td>
            <td class="mono">${bin.previousFill}%</td>
            <td class="mono">${bin.currentFill}%</td>
            <td class="mono">${bin.fillRate}% / hr</td>
            <td class="mono">${PredictionMath.formatTimeToFull(bin.timeToFull)}</td>
            <td>${formatStatusBadge(bin.status)}</td>
            <td class="text-right">
              <div class="btn-group" style="justify-content:flex-end;">
                <button class="btn btn-secondary btn-xs" data-collect-bin="${escapeHtml(bin.binId)}" title="Mark Bin Collected">Collect</button>
                <button class="btn btn-secondary btn-xs" data-edit-bin="${escapeHtml(bin.binId)}">Edit</button>
                <button class="btn btn-danger-outline btn-xs" data-delete-bin="${escapeHtml(bin.binId)}">Delete</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function openAddBinModal() {
    document.getElementById('bin-modal-title').textContent = 'Add Smart Bin';
    document.getElementById('bin-edit-mode').value = 'add';
    const nextNum = 101 + state.engine.bins.length;
    const idInput = document.getElementById('bin-id-input');
    idInput.value = `BIN-${nextNum}`;
    idInput.disabled = false;
    document.getElementById('bin-zone-input').value = '';
    document.getElementById('bin-prev-fill-input').value = '35';
    document.getElementById('bin-curr-fill-input').value = '48';
    document.getElementById('bin-elapsed-input').value = '2';
    document.getElementById('bin-height-input').value = state.engine.settings.defaultBinHeightCm;
    document.getElementById('bin-x-input').value = Math.round(25 + Math.random() * 60);
    document.getElementById('bin-y-input').value = Math.round(20 + Math.random() * 60);
    openModal('bin-modal');
  }

  function openEditBinModal(binId) {
    const bin = state.engine.bins.find((b) => b.binId === binId);
    if (!bin) return;
    document.getElementById('bin-modal-title').textContent = `Edit ${bin.binId}`;
    document.getElementById('bin-edit-mode').value = 'edit';
    const idInput = document.getElementById('bin-id-input');
    idInput.value = bin.binId;
    idInput.disabled = true;
    document.getElementById('bin-zone-input').value = bin.zone;
    document.getElementById('bin-prev-fill-input').value = bin.previousFill;
    document.getElementById('bin-curr-fill-input').value = bin.currentFill;
    document.getElementById('bin-elapsed-input').value = bin.elapsedHours;
    document.getElementById('bin-height-input').value = bin.heightCm;
    document.getElementById('bin-x-input').value = bin.x;
    document.getElementById('bin-y-input').value = bin.y;
    openModal('bin-modal');
  }

  /* ========================================================================
     PAGE 3: MIN-HEAP PRIORITY QUEUE
     ======================================================================== */

  function renderPriorityQueuePage() {
    const heap = state.engine.minHeap;
    const heapNodes = heap.toArray();
    const topNode = heap.peek();
    const criticalCount = heapNodes.filter((n) => n.priority <= 20).length;

    document.getElementById('heap-stats-cards').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Heap Size</span></div>
        <div class="kpi-value">${heap.size()}</div>
        <div class="kpi-meta">Active nodes in binary heap</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Root Bin (peek)</span></div>
        <div class="kpi-value">${topNode ? escapeHtml(topNode.binId) : 'Empty'}</div>
        <div class="kpi-meta">${topNode ? escapeHtml(topNode.zone) : 'No bins queued'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Minimum Priority Key</span></div>
        <div class="kpi-value">${topNode ? topNode.priority : '--'}</div>
        <div class="kpi-meta">${topNode ? `100 - ${topNode.currentFill}% fill` : 'Insert a bin'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Critical Priority (&le; 20)</span></div>
        <div class="kpi-value">${criticalCount}</div>
        <div class="kpi-meta">Bins &ge; 80% capacity</div>
      </div>
    `;

    renderHeapTreeSvg(heapNodes);

    // Heap Array Table
    const tbody = document.getElementById('heap-table-body');
    if (heapNodes.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Min-Heap is empty. Click "Clear & Rebuild Queue" or insert a node.</td></tr>';
    } else {
      tbody.innerHTML = heapNodes
        .map((node, i) => {
          const parentIdx = i === 0 ? 'Root' : Math.floor((i - 1) / 2);
          const leftIdx = 2 * i + 1 < heapNodes.length ? 2 * i + 1 : '—';
          const rightIdx = 2 * i + 2 < heapNodes.length ? 2 * i + 2 : '—';
          return `
            <tr>
              <td class="mono">[${i}] ${i === 0 ? '<span class="badge badge-success">MIN ROOT</span>' : ''}</td>
              <td class="mono">${escapeHtml(node.binId)}</td>
              <td>${escapeHtml(node.zone)}</td>
              <td class="mono">${node.currentFill}%</td>
              <td class="mono"><strong>${node.priority}</strong></td>
              <td class="mono">P: ${parentIdx} | L: ${leftIdx} | R: ${rightIdx}</td>
              <td>${formatStatusBadge(node.status)}</td>
            </tr>
          `;
        })
        .join('');
    }

    // Operation Trace Log
    const logEl = document.getElementById('heap-operation-log');
    if (heap.operationLog.length === 0) {
      logEl.innerHTML = '<div class="log-entry">No heap operations logged yet.</div>';
    } else {
      logEl.innerHTML = heap.operationLog
        .map((line) => `<div class="log-entry">${escapeHtml(line)}</div>`)
        .join('');
    }
  }

  function renderHeapTreeSvg(nodes) {
    const container = document.getElementById('heap-tree-canvas');
    if (!container) return;
    if (nodes.length === 0) {
      container.innerHTML = '<div class="empty-state">Heap is empty. Use "Insert into Min-Heap" or "Clear & Rebuild Queue".</div>';
      return;
    }

    const levels = Math.floor(Math.log2(nodes.length)) + 1;
    const width = Math.max(680, Math.pow(2, levels - 1) * 145);
    const levelHeight = 92;
    const height = levels * levelHeight + 44;

    const coords = nodes.map((_, idx) => {
      const level = Math.floor(Math.log2(idx + 1));
      const posInLevel = idx - (Math.pow(2, level) - 1);
      const totalInLevel = Math.pow(2, level);
      const x = ((posInLevel + 0.5) / totalInLevel) * width;
      const y = 44 + level * levelHeight;
      return { x, y };
    });

    let edgesSvg = '';
    nodes.forEach((_, idx) => {
      if (idx === 0) return;
      const parentIdx = Math.floor((idx - 1) / 2);
      edgesSvg += `<line x1="${coords[parentIdx].x}" y1="${coords[parentIdx].y}" x2="${coords[idx].x}" y2="${coords[idx].y}" stroke="#94a3b8" stroke-width="2" />`;
    });

    const nodesSvg = nodes
      .map((node, idx) => {
        const { x, y } = coords[idx];
        const isRoot = idx === 0;
        const fillCol = isRoot ? '#16a34a' : node.priority <= 20 ? '#dc2626' : '#0f3d2e';
        return `
          <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})">
            <rect x="-54" y="-26" width="108" height="52" rx="12" fill="#ffffff" stroke="${fillCol}" stroke-width="${isRoot ? 3 : 2}" />
            <text y="-7" text-anchor="middle" font-size="11" font-weight="800" fill="#111827">${escapeHtml(node.binId)}</text>
            <text y="7" text-anchor="middle" font-size="9.5" font-weight="600" fill="#4b5563">Fill: ${node.currentFill}%</text>
            <text y="20" text-anchor="middle" font-size="9.5" font-weight="700" fill="${fillCol}">Key: ${node.priority}</text>
            <circle cx="-44" cy="-20" r="9" fill="${fillCol}" />
            <text x="-44" y="-17" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff">${idx}</text>
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="${Math.min(340, height)}" style="min-width:560px;">
        ${edgesSvg}
        ${nodesSvg}
      </svg>
    `;
  }

  /* ========================================================================
     PAGE 4: OVERFLOW PREDICTION
     ======================================================================== */

  function renderPredictionPage() {
    const sorted = [...state.engine.bins].sort((a, b) => {
      const tA = Number.isFinite(a.timeToFull) ? a.timeToFull : 9999;
      const tB = Number.isFinite(b.timeToFull) ? b.timeToFull : 9999;
      return tA - tB;
    });

    const tbody = document.getElementById('prediction-table-body');
    tbody.innerHTML = sorted
      .map(
        (bin) => `
        <tr>
          <td class="mono">${escapeHtml(bin.binId)}</td>
          <td>${escapeHtml(bin.zone)}</td>
          <td class="mono">${bin.echoDurationUs.toFixed(1)} &mu;s</td>
          <td class="mono">${bin.previousFill}% &rarr; <strong>${bin.currentFill}%</strong></td>
          <td class="mono">${bin.fillRate}% / hr</td>
          <td class="mono">${PredictionMath.formatTimeToFull(bin.timeToFull)} <span class="help-text">(${formatPredictedClockTime(bin.timeToFull)})</span></td>
          <td>${formatStatusBadge(bin.status)}</td>
        </tr>
      `
      )
      .join('');

    const proactiveBin = state.engine.bins.find(
      (b) => b.status === 'DISPATCH_NOW' && b.currentFill < state.engine.settings.dispatchThreshold
    );
    const insightBox = document.getElementById('predictive-insight-box');
    if (proactiveBin) {
      insightBox.innerHTML = `
        <strong>Predictive Insight:</strong> Even though <strong>${escapeHtml(proactiveBin.binId)}</strong> (${escapeHtml(proactiveBin.zone)}) is at <strong>${proactiveBin.currentFill}%</strong> fill—below the static ${state.engine.settings.dispatchThreshold}% threshold—its rapid accumulation velocity (<strong>${proactiveBin.fillRate}%/hr</strong>) predicts overflow in <strong>${PredictionMath.formatTimeToFull(proactiveBin.timeToFull)}</strong>, triggering proactive <code>DISPATCH_NOW</code>.
      `;
    } else {
      insightBox.innerHTML = `
        <strong>Predictive Status:</strong> All currently flagged dispatches have reached or exceeded the ${state.engine.settings.dispatchThreshold}% capacity threshold or ${state.engine.settings.overflowThresholdHours}h Time-to-Full window.
      `;
    }
  }

  function updateUltrasonicSandbox() {
    const echoUs = Number(document.getElementById('calc-echo-us')?.value || 0);
    const heightCm = Number(document.getElementById('calc-height-cm')?.value || 100);
    const prevFill = Number(document.getElementById('calc-prev-fill')?.value || 0);
    const elapsedHrs = Number(document.getElementById('calc-elapsed-hrs')?.value || 2);

    const emptyCm = PredictionMath.calculateEmptyDistance(echoUs, heightCm);
    const fillPct = PredictionMath.calculateFillPercentage(echoUs, heightCm);
    const rate = PredictionMath.calculateFillRate(fillPct, prevFill, elapsedHrs);
    const ttf = PredictionMath.calculateTimeToFull(fillPct, rate);
    const status = PredictionMath.determineDispatchStatus(fillPct, ttf, state.engine.settings);

    const outEl = document.getElementById('calc-sandbox-output');
    if (outEl) {
      outEl.innerHTML = `
        <div class="sandbox-metric"><span>Empty Space</span><strong>${emptyCm.toFixed(2)} cm</strong></div>
        <div class="sandbox-metric"><span>Computed Fill %</span><strong>${fillPct.toFixed(1)}%</strong></div>
        <div class="sandbox-metric"><span>Fill Velocity Rate</span><strong>${rate.toFixed(2)} %/hr</strong></div>
        <div class="sandbox-metric"><span>Time to Full</span><strong>${PredictionMath.formatTimeToFull(ttf)}</strong></div>
        <div class="sandbox-metric" style="grid-column: span 2;"><span>Evaluated Dispatch Status</span><div>${formatStatusBadge(status)}</div></div>
      `;
    }
  }

  /* ========================================================================
     PAGE 5: TRUCK MANAGEMENT
     ======================================================================== */

  function renderTrucksPage() {
    const trucks = state.engine.trucks;
    const tbody = document.getElementById('trucks-table-body');
    const emptyEl = document.getElementById('trucks-empty-state');

    if (trucks.length === 0) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    tbody.innerHTML = trucks
      .map((truck) => {
        const loadPct = truck.getLoadPercentage();
        const assignedBadges =
          truck.assignedBins.length > 0
            ? truck.assignedBins.map((id) => `<span class="badge badge-info">${escapeHtml(id)}</span>`).join(' ')
            : '<span class="help-text">None assigned</span>';
        const availBadgeClass =
          truck.availability === 'Available'
            ? 'badge-success'
            : truck.availability === 'On Route'
            ? 'badge-info'
            : 'badge-warning';

        return `
          <tr>
            <td class="mono">${escapeHtml(truck.truckId)}</td>
            <td><strong>${escapeHtml(truck.driverName)}</strong></td>
            <td class="mono">${truck.capacityKg.toLocaleString()} kg</td>
            <td>
              <div class="fill-progress-wrap" style="min-width:130px;">
                <div class="fill-progress-meta"><span>${truck.currentLoadKg.toLocaleString()} kg</span><span>${loadPct}%</span></div>
                <div class="progress-track">
                  <div class="progress-bar ${loadPct >= 80 ? 'dispatch' : loadPct >= 50 ? 'monitor' : 'normal'}" style="width:${loadPct}%;"></div>
                </div>
              </div>
            </td>
            <td><span class="badge ${availBadgeClass}">${escapeHtml(truck.availability)}</span></td>
            <td><div class="btn-group">${assignedBadges}</div></td>
            <td>${escapeHtml(truck.routeStatus)}</td>
            <td class="text-right">
              <div class="btn-group" style="justify-content:flex-end;">
                ${
                  truck.assignedBins.length > 0
                    ? `<button class="btn btn-primary btn-xs" data-complete-truck="${escapeHtml(truck.truckId)}">Complete Round</button>`
                    : ''
                }
                <button class="btn btn-secondary btn-xs" data-edit-truck="${escapeHtml(truck.truckId)}">Edit</button>
                <button class="btn btn-danger-outline btn-xs" data-delete-truck="${escapeHtml(truck.truckId)}">Remove</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function openAddTruckModal() {
    document.getElementById('truck-modal-title').textContent = 'Add Collection Truck';
    document.getElementById('truck-edit-mode').value = 'add';
    const idInput = document.getElementById('truck-id-input');
    idInput.value = `TRK-0${state.engine.trucks.length + 1}`;
    idInput.disabled = false;
    document.getElementById('truck-driver-input').value = '';
    document.getElementById('truck-capacity-input').value = '4000';
    document.getElementById('truck-load-input').value = '0';
    document.getElementById('truck-availability-input').value = 'Available';
    document.getElementById('truck-route-status-input').value = 'Idle at Depot';
    openModal('truck-modal');
  }

  function openEditTruckModal(truckId) {
    const truck = state.engine.trucks.find((t) => t.truckId === truckId);
    if (!truck) return;
    document.getElementById('truck-modal-title').textContent = `Edit ${truck.truckId}`;
    document.getElementById('truck-edit-mode').value = 'edit';
    const idInput = document.getElementById('truck-id-input');
    idInput.value = truck.truckId;
    idInput.disabled = true;
    document.getElementById('truck-driver-input').value = truck.driverName;
    document.getElementById('truck-capacity-input').value = truck.capacityKg;
    document.getElementById('truck-load-input').value = truck.currentLoadKg;
    document.getElementById('truck-availability-input').value = truck.availability;
    document.getElementById('truck-route-status-input').value = truck.routeStatus;
    openModal('truck-modal');
  }

  /* ========================================================================
     PAGE 6: ROUTE OPTIMIZATION
     ======================================================================== */

  function renderRoutesPage() {
    const truckSelect = document.getElementById('route-truck-select');
    if (truckSelect && state.engine.trucks.length > 0) {
      const currentVal = state.selectedRouteTruckId;
      truckSelect.innerHTML = state.engine.trucks
        .map((t) => `<option value="${escapeHtml(t.truckId)}">${escapeHtml(t.truckId)} — ${escapeHtml(t.driverName)} (${escapeHtml(t.availability)})</option>`)
        .join('');
      if (state.engine.trucks.some((t) => t.truckId === currentVal)) {
        truckSelect.value = currentVal;
      } else {
        state.selectedRouteTruckId = state.engine.trucks[0].truckId;
        truckSelect.value = state.selectedRouteTruckId;
      }
    }

    const activeTruck =
      state.engine.trucks.find((t) => t.truckId === state.selectedRouteTruckId) || state.engine.trucks[0] || null;
    const manifestBins = state.engine.getDispatchManifest();

    const manifestRoute = RoutePlanner.buildManifestRoute(manifestBins, DEPOT_LOCATION);
    const startPoint = activeTruck ? { x: activeTruck.x, y: activeTruck.y } : DEPOT_LOCATION;
    const isAtDepot =
      !activeTruck ||
      (Math.abs(startPoint.x - DEPOT_LOCATION.x) <= 1 && Math.abs(startPoint.y - DEPOT_LOCATION.y) <= 1);
    const startLabel = isAtDepot ? 'Depot' : `${activeTruck.truckId} (${activeTruck.x}, ${activeTruck.y})`;
    const optimizedRoute = RoutePlanner.optimizeNearestNeighbor(manifestBins, startPoint, startLabel);

    const schematicContainer = document.getElementById('schematic-map-container');
    const leafletContainer = document.getElementById('leaflet-map-container');

    if (state.mapView === 'schematic') {
      schematicContainer.classList.remove('hidden');
      leafletContainer.classList.add('hidden');
      RoutePlanner.renderSchematicMap(schematicContainer, {
        allBins: state.engine.bins,
        manifestRoute,
        optimizedRoute,
        activeTruck,
        displayMode: state.routeHighlightMode
      });
    } else {
      schematicContainer.classList.add('hidden');
      leafletContainer.classList.remove('hidden');
      RoutePlanner.renderLeafletMap(leafletContainer, {
        allBins: state.engine.bins,
        manifestRoute,
        optimizedRoute,
        activeTruck,
        displayMode: state.routeHighlightMode
      });
    }

    const distanceSaved = Number((manifestRoute.distanceKm - optimizedRoute.distanceKm).toFixed(2));
    const pctSaved =
      manifestRoute.distanceKm > 0 ? Math.max(0, Math.round((distanceSaved / manifestRoute.distanceKm) * 100)) : 0;

    const summaryEl = document.getElementById('route-summary-panel');
    summaryEl.innerHTML = `
      <div class="route-card">
        <h3>1. Urgency Dispatch Manifest (Predicted Overflow Order)</h3>
        <div class="route-sequence-chain">${manifestRoute.sequence.map(escapeHtml).join(' &rarr; ')}</div>
        <div class="route-metrics-row">
          <span class="route-metric-chip">Stops: <strong>${manifestRoute.binCount}</strong></span>
          <span class="route-metric-chip">Est. Distance: <strong>${manifestRoute.distanceKm} km</strong></span>
        </div>
      </div>

      <div class="route-card optimized">
        <h3>2. Nearest-Neighbor Optimized Route (Simulated Coords)</h3>
        <div class="route-sequence-chain">${optimizedRoute.sequence.map(escapeHtml).join(' &rarr; ')}</div>
        <div class="route-metrics-row">
          <span class="route-metric-chip">Stops: <strong>${optimizedRoute.binCount}</strong></span>
          <span class="route-metric-chip">Est. Distance: <strong>${optimizedRoute.distanceKm} km</strong></span>
          <span class="route-metric-chip">Savings: <strong>${distanceSaved > 0 ? `${distanceSaved} km (${pctSaved}%)` : '0 km'}</strong></span>
        </div>
      </div>

      <div class="route-card">
        <h3>Dispatch Anchor &amp; Truck Telemetry</h3>
        <div class="stack-item-sub" style="margin-bottom:8px;">
          <strong>Depot:</strong> ${escapeHtml(DEPOT_LOCATION.name)} (${DEPOT_LOCATION.x}, ${DEPOT_LOCATION.y})<br/>
          <strong>Selected Truck:</strong> ${activeTruck ? `${escapeHtml(activeTruck.truckId)} at (${activeTruck.x}, ${activeTruck.y}) &bull; ${escapeHtml(activeTruck.routeStatus)}` : 'None'}
        </div>
        <div class="stack-list">
          ${
            optimizedRoute.stops.length === 0
              ? '<div class="help-text">No bins currently require dispatch. Simulate sensor updates to trigger stops.</div>'
              : optimizedRoute.stops
                  .map(
                    (stop, i) => `
                <div class="stack-item" style="padding:7px 10px;">
                  <span class="stack-item-title">Stop ${i + 1}: ${escapeHtml(stop.binId)} (${escapeHtml(stop.zone)})</span>
                  <span class="badge badge-danger">${stop.currentFill}%</span>
                </div>
              `
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  /* ========================================================================
     PAGE 7: COLLECTION HISTORY
     ======================================================================== */

  function renderHistoryPage() {
    const search = (document.getElementById('history-search-input')?.value || '').trim().toLowerCase();
    const truckFilter = document.getElementById('history-truck-filter')?.value || 'ALL';
    const statusFilter = document.getElementById('history-status-filter')?.value || 'ALL';

    // Populate truck filter options dynamically
    const truckSelect = document.getElementById('history-truck-filter');
    if (truckSelect) {
      const uniqueTrucks = [...new Set([...state.engine.trucks.map((t) => t.truckId), ...state.history.map((h) => h.truckId)])];
      const prevVal = truckSelect.value;
      truckSelect.innerHTML =
        '<option value="ALL">All Trucks</option>' +
        uniqueTrucks.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('');
      if (uniqueTrucks.includes(prevVal)) truckSelect.value = prevVal;
    }

    const filtered = state.history.filter((rec) => {
      const matchesSearch =
        !search || rec.binId.toLowerCase().includes(search) || rec.zone.toLowerCase().includes(search);
      const matchesTruck = truckFilter === 'ALL' || rec.truckId === truckFilter;
      const matchesStatus = statusFilter === 'ALL' || rec.status === statusFilter;
      return matchesSearch && matchesTruck && matchesStatus;
    });

    // Summary stats
    const avgFill =
      state.history.length > 0
        ? (state.history.reduce((s, r) => s + Number(r.fillAtPickup), 0) / state.history.length).toFixed(1)
        : 0;
    const verifiedCount = state.history.filter((r) => r.status === 'Verified').length;

    const zoneCounts = {};
    state.history.forEach((r) => {
      zoneCounts[r.zone] = (zoneCounts[r.zone] || 0) + 1;
    });
    const topZone = Object.entries(zoneCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'N/A';

    document.getElementById('history-stats-cards').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Total Pickups</span></div>
        <div class="kpi-value">${state.history.length}</div>
        <div class="kpi-meta">Logged collection events</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Avg Fill at Pickup</span></div>
        <div class="kpi-value">${avgFill}%</div>
        <div class="kpi-meta">High-efficiency dispatch timing</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Verified Collections</span></div>
        <div class="kpi-value">${verifiedCount}</div>
        <div class="kpi-meta">Confirmed empty resets</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top"><span class="kpi-label">Highest Activity Zone</span></div>
        <div class="kpi-value" style="font-size:1.25rem;">${escapeHtml(topZone)}</div>
        <div class="kpi-meta">Most frequent collection stop</div>
      </div>
    `;

    const tbody = document.getElementById('history-table-body');
    const emptyEl = document.getElementById('history-empty-state');

    if (filtered.length === 0) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    tbody.innerHTML = filtered
      .map(
        (rec) => `
        <tr>
          <td class="mono">${escapeHtml(rec.timestamp)}</td>
          <td class="mono">${escapeHtml(rec.binId)}</td>
          <td>${escapeHtml(rec.zone)}</td>
          <td class="mono"><strong>${Number(rec.fillAtPickup).toFixed(1)}%</strong></td>
          <td class="mono">${escapeHtml(rec.truckId)}</td>
          <td><span class="badge ${rec.status === 'Verified' ? 'badge-success' : 'badge-info'}">${escapeHtml(rec.status)}</span></td>
        </tr>
      `
      )
      .join('');
  }

  /* ========================================================================
     PAGE 8: SETTINGS
     ======================================================================== */

  function renderSettingsPage() {
    const s = state.engine.settings;
    document.getElementById('setting-dispatch-threshold').value = s.dispatchThreshold;
    document.getElementById('setting-overflow-hours').value = s.overflowThresholdHours;
    document.getElementById('setting-monitor-threshold').value = s.monitorThreshold;
    document.getElementById('setting-bin-height').value = s.defaultBinHeightCm;
    document.getElementById('setting-auto-sim').value = String(s.autoSimulateMs || 0);
  }

  function setupAutoSimulation(intervalMs) {
    if (state.autoSimTimerId) {
      clearInterval(state.autoSimTimerId);
      state.autoSimTimerId = null;
    }
    const ms = Number(intervalMs);
    if (ms > 0) {
      state.autoSimTimerId = setInterval(() => {
        runSensorSimulation(false);
      }, ms);
    }
  }

  /* ========================================================================
     Actions: Sensor Simulation, Collection, Dispatch, Reset
     ======================================================================== */

  function runSensorSimulation(showFeedback = true) {
    state.engine.simulateSensorUpdates(1.5);
    persistState();
    renderAll();
    if (showFeedback) {
      showToast('Simulated ultrasonic sensor update applied & Min-Heap rebuilt.');
    }
  }

  function collectSingleBin(binId) {
    const bin = state.engine.bins.find((b) => b.binId === binId);
    if (!bin) return;
    const assignedTruck =
      state.engine.trucks.find((t) => t.assignedBins.includes(binId)) ||
      state.engine.trucks.find((t) => t.availability === 'On Route') ||
      state.engine.trucks[0];
    const truckId = assignedTruck ? assignedTruck.truckId : 'TRK-01';
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    state.history.unshift({
      id: `COL-${Date.now().toString().slice(-4)}`,
      timestamp: stamp,
      binId: bin.binId,
      zone: bin.zone,
      fillAtPickup: bin.currentFill,
      truckId,
      status: 'Verified'
    });

    bin.markCollected(state.engine.settings);
    // Remove from any truck's assignedBins and update route status if round cleared
    state.engine.trucks.forEach((t) => {
      if (t.assignedBins.includes(binId)) {
        t.assignedBins = t.assignedBins.filter((id) => id !== binId);
        if (t.assignedBins.length === 0 && t.availability === 'On Route') {
          t.completeCollection();
        }
      }
    });
    state.engine.rebuildHeap();
    persistState();
    renderAll();
    showToast(`${binId} collected by ${truckId} & reset to ${bin.currentFill}%. Logged to History.`);
  }

  function completeTruckRound(truckId) {
    const truck = state.engine.trucks.find((t) => t.truckId === truckId);
    if (!truck) return;
    const completedIds = truck.completeCollection();
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    completedIds.forEach((binId) => {
      const bin = state.engine.bins.find((b) => b.binId === binId);
      if (bin) {
        state.history.unshift({
          id: `COL-${Math.floor(100 + Math.random() * 900)}`,
          timestamp: stamp,
          binId: bin.binId,
          zone: bin.zone,
          fillAtPickup: bin.currentFill,
          truckId: truck.truckId,
          status: 'Verified'
        });
        bin.markCollected(state.engine.settings);
      }
    });

    state.engine.rebuildHeap();
    persistState();
    renderAll();
    showToast(`${truckId} completed round (${completedIds.length} bins emptied) and returned to Depot.`);
  }

  function handleQuickDispatch() {
    const result = state.engine.assignDispatchTasksToAvailableTrucks();
    persistState();
    renderAll();
    showToast(result.message, result.assignedCount > 0 ? 'success' : 'warning');
  }

  /* ========================================================================
     Event Bindings
     ======================================================================== */

  function bindEvents() {
    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchPage(btn.dataset.page));
    });
    document.querySelectorAll('[data-nav-jump]').forEach((btn) => {
      btn.addEventListener('click', () => switchPage(btn.dataset.navJump));
    });

    document.getElementById('open-sidebar-btn')?.addEventListener('click', openMobileSidebar);
    document.getElementById('close-sidebar-btn')?.addEventListener('click', closeMobileSidebar);
    document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

    // Global topbar actions
    document.getElementById('global-simulate-btn')?.addEventListener('click', () => runSensorSimulation(true));
    document.getElementById('monitoring-simulate-btn')?.addEventListener('click', () => runSensorSimulation(true));
    document.getElementById('prediction-simulate-btn')?.addEventListener('click', () => runSensorSimulation(true));
    document.getElementById('global-quick-dispatch-btn')?.addEventListener('click', handleQuickDispatch);

    // Bin Monitoring filters & actions
    document.getElementById('bin-search-input')?.addEventListener('input', renderMonitoringPage);
    document.getElementById('bin-status-filter')?.addEventListener('change', renderMonitoringPage);
    document.getElementById('bin-band-filter')?.addEventListener('change', renderMonitoringPage);
    document.getElementById('clear-bin-filters-btn')?.addEventListener('click', () => {
      document.getElementById('bin-search-input').value = '';
      document.getElementById('bin-status-filter').value = 'ALL';
      document.getElementById('bin-band-filter').value = 'ALL';
      renderMonitoringPage();
    });
    document.getElementById('add-bin-btn')?.addEventListener('click', openAddBinModal);

    // Delegated Bin Monitoring table clicks
    document.getElementById('monitoring-table-body')?.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-bin]');
      const delBtn = e.target.closest('[data-delete-bin]');
      const collectBtn = e.target.closest('[data-collect-bin]');

      if (editBtn) openEditBinModal(editBtn.dataset.editBin);
      if (collectBtn) collectSingleBin(collectBtn.dataset.collectBin);
      if (delBtn) {
        const id = delBtn.dataset.deleteBin;
        state.engine.bins = state.engine.bins.filter((b) => b.binId !== id);
        state.engine.trucks.forEach((t) => {
          t.assignedBins = t.assignedBins.filter((bid) => bid !== id);
        });
        state.engine.rebuildHeap();
        persistState();
        renderAll();
        showToast(`Deleted ${id} from monitoring.`, 'warning');
      }
    });

    // Bin Modal Form Submit
    document.getElementById('bin-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const mode = document.getElementById('bin-edit-mode').value;
      const binId = document.getElementById('bin-id-input').value.trim().toUpperCase();
      const zone = document.getElementById('bin-zone-input').value.trim();
      const previousFill = Number(document.getElementById('bin-prev-fill-input').value);
      const currentFill = Number(document.getElementById('bin-curr-fill-input').value);
      const elapsedHours = Number(document.getElementById('bin-elapsed-input').value);
      const heightCm = Number(document.getElementById('bin-height-input').value);
      const x = Number(document.getElementById('bin-x-input').value);
      const y = Number(document.getElementById('bin-y-input').value);

      if (mode === 'add') {
        if (state.engine.bins.some((b) => b.binId === binId)) {
          showToast(`Bin ID ${binId} already exists.`, 'error');
          return;
        }
        const newBin = new SmartBin(
          { binId, zone, previousFill, currentFill, elapsedHours, heightCm, x, y, lat: 17.4 + (y / 100) * 0.05, lng: 78.44 + (x / 100) * 0.08 },
          state.engine.settings
        );
        state.engine.bins.push(newBin);
        showToast(`Added ${binId} (${zone}) to monitoring.`);
      } else {
        const existing = state.engine.bins.find((b) => b.binId === binId);
        if (existing) {
          existing.zone = zone;
          existing.previousFill = previousFill;
          existing.currentFill = currentFill;
          existing.elapsedHours = elapsedHours;
          existing.heightCm = heightCm;
          existing.x = x;
          existing.y = y;
          existing.lat = 17.4 + (y / 100) * 0.05;
          existing.lng = 78.44 + (x / 100) * 0.08;
          existing.recalculate(state.engine.settings);
          showToast(`Updated ${binId} telemetry.`);
        }
      }

      state.engine.rebuildHeap();
      persistState();
      closeModal('bin-modal');
      renderAll();
    });

    // Min-Heap Operations
    document.getElementById('heap-insert-fill')?.addEventListener('input', (e) => {
      const p = MinHeap.computePriority(e.target.value);
      document.getElementById('heap-insert-priority-preview').textContent = p.toFixed(2);
    });

    document.getElementById('heap-insert-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const binId = document.getElementById('heap-insert-id').value.trim().toUpperCase();
      const zone = document.getElementById('heap-insert-zone').value.trim() || 'Civic Plaza';
      const fill = Number(document.getElementById('heap-insert-fill').value);
      const inserted = state.engine.minHeap.insert({ binId, zone, currentFill: fill });
      renderPriorityQueuePage();
      renderDashboard();
      showToast(`Inserted ${inserted.binId} into Min-Heap (priority ${inserted.priority}).`);
    });

    document.getElementById('heap-extract-btn')?.addEventListener('click', () => {
      const min = state.engine.minHeap.extractMin();
      if (!min) {
        showToast('Min-Heap is already empty.', 'warning');
        return;
      }
      renderPriorityQueuePage();
      renderDashboard();
      showToast(`Extracted minimum: ${min.binId} (fill ${min.currentFill}%, priority ${min.priority}).`);
    });

    document.getElementById('heap-rebuild-btn')?.addEventListener('click', () => {
      state.engine.rebuildHeap();
      renderPriorityQueuePage();
      renderDashboard();
      showToast('Min-Heap cleared and rebuilt from live SmartBin telemetry.');
    });

    // Overflow Prediction Sandbox inputs
    ['calc-echo-us', 'calc-height-cm', 'calc-prev-fill', 'calc-elapsed-hrs'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', updateUltrasonicSandbox);
    });

    // Truck Management actions
    document.getElementById('add-truck-btn')?.addEventListener('click', openAddTruckModal);
    document.getElementById('assign-tasks-btn')?.addEventListener('click', handleQuickDispatch);

    document.getElementById('trucks-table-body')?.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-truck]');
      const delBtn = e.target.closest('[data-delete-truck]');
      const completeBtn = e.target.closest('[data-complete-truck]');

      if (editBtn) openEditTruckModal(editBtn.dataset.editTruck);
      if (completeBtn) completeTruckRound(completeBtn.dataset.completeTruck);
      if (delBtn) {
        const id = delBtn.dataset.deleteTruck;
        state.engine.trucks = state.engine.trucks.filter((t) => t.truckId !== id);
        persistState();
        renderAll();
        showToast(`Removed truck ${id} from fleet.`, 'warning');
      }
    });

    document.getElementById('truck-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const mode = document.getElementById('truck-edit-mode').value;
      const truckId = document.getElementById('truck-id-input').value.trim().toUpperCase();
      const driverName = document.getElementById('truck-driver-input').value.trim();
      const capacityKg = Number(document.getElementById('truck-capacity-input').value);
      const currentLoadKg = Number(document.getElementById('truck-load-input').value);
      const availability = document.getElementById('truck-availability-input').value;
      const routeStatus = document.getElementById('truck-route-status-input').value;

      if (currentLoadKg > capacityKg) {
        showToast('Current load cannot exceed vehicle capacity.', 'error');
        return;
      }

      if (mode === 'add') {
        if (state.engine.trucks.some((t) => t.truckId === truckId)) {
          showToast(`Truck ID ${truckId} already exists.`, 'error');
          return;
        }
        state.engine.trucks.push(
          new CollectionTruck({ truckId, driverName, capacityKg, currentLoadKg, availability, routeStatus })
        );
        showToast(`Added truck ${truckId} (${driverName}).`);
      } else {
        const existing = state.engine.trucks.find((t) => t.truckId === truckId);
        if (existing) {
          existing.driverName = driverName;
          existing.capacityKg = capacityKg;
          existing.currentLoadKg = currentLoadKg;
          existing.availability = availability;
          existing.routeStatus = routeStatus;
          showToast(`Updated truck ${truckId}.`);
        }
      }

      persistState();
      closeModal('truck-modal');
      renderAll();
    });

    // Route Optimization controls
    document.getElementById('route-truck-select')?.addEventListener('change', (e) => {
      state.selectedRouteTruckId = e.target.value;
      renderRoutesPage();
    });

    document.getElementById('route-mode-select')?.addEventListener('change', (e) => {
      state.routeHighlightMode = e.target.value;
      renderRoutesPage();
    });

    document.getElementById('generate-route-btn')?.addEventListener('click', () => {
      state.routeHighlightMode = 'optimized';
      document.getElementById('route-mode-select').value = 'optimized';
      renderRoutesPage();
      showToast('Generated Nearest-Neighbor optimized collection route.');
    });

    document.getElementById('map-view-schematic')?.addEventListener('click', () => {
      state.mapView = 'schematic';
      document.getElementById('map-view-schematic').classList.add('active');
      document.getElementById('map-view-leaflet').classList.remove('active');
      renderRoutesPage();
    });

    document.getElementById('map-view-leaflet')?.addEventListener('click', () => {
      state.mapView = 'leaflet';
      document.getElementById('map-view-leaflet').classList.add('active');
      document.getElementById('map-view-schematic').classList.remove('active');
      renderRoutesPage();
    });

    // History Filters & CSV Export
    document.getElementById('history-search-input')?.addEventListener('input', renderHistoryPage);
    document.getElementById('history-truck-filter')?.addEventListener('change', renderHistoryPage);
    document.getElementById('history-status-filter')?.addEventListener('change', renderHistoryPage);
    document.getElementById('clear-history-filters-btn')?.addEventListener('click', () => {
      document.getElementById('history-search-input').value = '';
      document.getElementById('history-truck-filter').value = 'ALL';
      document.getElementById('history-status-filter').value = 'ALL';
      renderHistoryPage();
    });

    document.getElementById('export-history-btn')?.addEventListener('click', () => {
      if (state.history.length === 0) {
        showToast('No collection history records to export.', 'warning');
        return;
      }
      const headers = ['Date & Time', 'Bin ID', 'Zone', 'Fill % at Pickup', 'Assigned Truck', 'Status'];
      const rows = state.history.map((r) => [r.timestamp, r.binId, r.zone, r.fillAtPickup, r.truckId, r.status]);
      const csv = [headers, ...rows].map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'smartbin-collection-history.csv';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported collection history CSV.');
    });

    // Settings Form
    document.getElementById('settings-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const newSettings = {
        dispatchThreshold: Number(document.getElementById('setting-dispatch-threshold').value),
        overflowThresholdHours: Number(document.getElementById('setting-overflow-hours').value),
        monitorThreshold: Number(document.getElementById('setting-monitor-threshold').value),
        defaultBinHeightCm: Number(document.getElementById('setting-bin-height').value),
        autoSimulateMs: Number(document.getElementById('setting-auto-sim').value)
      };

      if (newSettings.monitorThreshold >= newSettings.dispatchThreshold) {
        showToast('Monitoring threshold must be lower than Dispatch threshold.', 'error');
        return;
      }

      state.engine.applySettings(newSettings);
      setupAutoSimulation(newSettings.autoSimulateMs);
      persistState();
      renderAll();
      showToast('Settings saved to LocalStorage & bin statuses recalculated.');
    });

    document.getElementById('setting-auto-sim')?.addEventListener('change', (e) => {
      const ms = Number(e.target.value);
      state.engine.settings.autoSimulateMs = ms;
      setupAutoSimulation(ms);
      persistState();
      showToast(ms > 0 ? `Auto-simulation enabled (${ms / 1000}s interval).` : 'Auto-simulation disabled.');
    });

    document.getElementById('reset-settings-btn')?.addEventListener('click', () => {
      state.engine.applySettings({ ...DEFAULT_SETTINGS });
      setupAutoSimulation(0);
      persistState();
      renderAll();
      showToast('Restored default threshold settings.');
    });

    document.getElementById('reset-demo-data-btn')?.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEYS.BINS);
      localStorage.removeItem(STORAGE_KEYS.TRUCKS);
      localStorage.removeItem(STORAGE_KEYS.HISTORY);
      localStorage.removeItem(STORAGE_KEYS.SETTINGS);
      localStorage.removeItem(STORAGE_KEYS.ZONES);

      state.history = getInitialHistory();
      state.engine = new FleetDispatchEngine({
        bins: getInitialDemoBins(),
        trucks: getInitialTrucks().map((t) => t.toJSON()),
        zones: getInitialZones(),
        settings: { ...DEFAULT_SETTINGS }
      });
      setupAutoSimulation(0);
      persistState();
      renderAll();
      showToast('Restored initial project report demonstration data.');
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.add('hidden');
      });
    });
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
