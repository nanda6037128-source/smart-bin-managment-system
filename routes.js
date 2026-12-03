/**
 * routes.js
 * --------------------------------------------------------------------------
 * Implements collection route calculation, Nearest-Neighbor route optimization
 * on simulated municipal coordinates, SVG schematic map rendering, and optional
 * Leaflet.js OpenStreetMap rendering when online.
 */

const RoutePlanner = {
  KM_PER_GRID_UNIT: 0.12,
  leafletMapInstance: null,
  leafletLayerGroup: null,

  /** Euclidean distance in simulated km between two points with { x, y }. */
  distanceKm(a, b) {
    const dx = Number(a.x) - Number(b.x);
    const dy = Number(a.y) - Number(b.y);
    return Number((Math.hypot(dx, dy) * RoutePlanner.KM_PER_GRID_UNIT).toFixed(2));
  },

  /** Computes total round-trip distance for an ordered array of bin stops starting/ending at Depot. */
  computeRouteDistance(orderedBins, startPoint = DEPOT_LOCATION) {
    if (!orderedBins || orderedBins.length === 0) return 0;
    let total = 0;
    let prev = startPoint;
    orderedBins.forEach((bin) => {
      total += RoutePlanner.distanceKm(prev, bin);
      prev = bin;
    });
    total += RoutePlanner.distanceKm(prev, DEPOT_LOCATION);
    return Number(total.toFixed(2));
  },

  /**
   * Builds the Urgency Manifest Route (Report Baseline order):
   * Depot -> manifest bins (earliest overflow / critical fill first) -> Depot
   */
  buildManifestRoute(manifestBins, startPoint = DEPOT_LOCATION) {
    const distanceKm = RoutePlanner.computeRouteDistance(manifestBins, startPoint);
    const sequence = ['Depot', ...manifestBins.map((b) => b.binId), 'Depot'];
    return {
      mode: 'manifest',
      label: 'Initial Urgency Dispatch Manifest',
      stops: manifestBins,
      sequence,
      distanceKm,
      binCount: manifestBins.length
    };
  },

  /**
   * Nearest-Neighbor Route Optimization Algorithm:
   * Greedily selects the closest unvisited bin at each step from the truck/depot
   * starting point, then returns to the Depot.
   */
  optimizeNearestNeighbor(targetBins, startPoint = DEPOT_LOCATION, startLabel = 'Depot') {
    const unvisited = [...targetBins];
    const ordered = [];
    let current = startPoint;

    while (unvisited.length > 0) {
      let nearestIdx = 0;
      let nearestDist = Infinity;

      for (let i = 0; i < unvisited.length; i++) {
        const d = RoutePlanner.distanceKm(current, unvisited[i]);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }

      const [chosen] = unvisited.splice(nearestIdx, 1);
      ordered.push(chosen);
      current = chosen;
    }

    const distanceKm = RoutePlanner.computeRouteDistance(ordered, startPoint);
    const sequence = ordered.length > 0 ? [startLabel, ...ordered.map((b) => b.binId), 'Depot'] : ['Depot'];

    return {
      mode: 'optimized',
      label: 'Nearest-Neighbor Optimized Route',
      stops: ordered,
      sequence,
      distanceKm,
      binCount: ordered.length
    };
  },

  /**
   * Renders an interactive, crisp SVG Schematic City Map with street grid,
   * Depot, active Truck, all SmartBins, and route paths.
   */
  renderSchematicMap(container, { allBins, manifestRoute, optimizedRoute, activeTruck, displayMode = 'comparison' }) {
    if (!container) return;

    const width = 760;
    const height = 420;
    const padX = 48;
    const padY = 38;
    const mapX = (x) => padX + (x / 100) * (width - padX * 2);
    const mapY = (y) => padY + (y / 100) * (height - padY * 2);

    const buildPathPoints = (stops, startLoc) => {
      if (!stops || stops.length === 0) return '';
      const pts = [
        `${mapX(startLoc.x).toFixed(1)},${mapY(startLoc.y).toFixed(1)}`,
        ...stops.map((b) => `${mapX(b.x).toFixed(1)},${mapY(b.y).toFixed(1)}`),
        `${mapX(DEPOT_LOCATION.x).toFixed(1)},${mapY(DEPOT_LOCATION.y).toFixed(1)}`
      ];
      return pts.join(' ');
    };

    const showManifest = displayMode === 'comparison' || displayMode === 'manifest';
    const showOptimized = displayMode === 'comparison' || displayMode === 'optimized';

    // Grid lines
    let gridSvg = '';
    for (let g = 0; g <= 100; g += 10) {
      const gx = mapX(g).toFixed(1);
      const gy = mapY(g).toFixed(1);
      gridSvg += `<line x1="${gx}" y1="${padY}" x2="${gx}" y2="${height - padY}" stroke="#e2ebe5" stroke-width="${g % 20 === 0 ? 1.2 : 0.7}" />`;
      gridSvg += `<line x1="${padX}" y1="${gy}" x2="${width - padX}" y2="${gy}" stroke="#e2ebe5" stroke-width="${g % 20 === 0 ? 1.2 : 0.7}" />`;
    }

    const startPoint = activeTruck ? { x: activeTruck.x, y: activeTruck.y } : DEPOT_LOCATION;
    const manifestPoints = buildPathPoints(manifestRoute.stops, DEPOT_LOCATION);
    const optimizedPoints = buildPathPoints(optimizedRoute.stops, startPoint);

    // Stop badges for active primary displayed route
    const primaryStops = displayMode === 'manifest' ? manifestRoute.stops : optimizedRoute.stops;
    const stopIndexMap = new Map();
    primaryStops.forEach((b, idx) => stopIndexMap.set(b.binId, idx + 1));

    const binNodesSvg = allBins
      .map((bin) => {
        const cx = mapX(bin.x);
        const cy = mapY(bin.y);
        const band = bin.getProgressBand();
        const fillCol =
          band.key === 'dispatch' ? '#dc2626' : band.key === 'monitor' ? '#d97706' : '#16a34a';
        const stopNum = stopIndexMap.get(bin.binId);
        const isSelected = stopNum !== undefined;

        return `
          <g class="map-node" transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)})">
            ${isSelected ? `<circle r="19" fill="${fillCol}" opacity="0.16" />` : ''}
            <circle r="12" fill="#ffffff" stroke="${fillCol}" stroke-width="3" />
            <text y="3.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="#111827">${Math.round(bin.currentFill)}%</text>
            ${
              stopNum
                ? `<g transform="translate(11, -11)">
                     <circle r="8" fill="#0f3d2e" stroke="#ffffff" stroke-width="1.5" />
                     <text y="3" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">${stopNum}</text>
                   </g>`
                : ''
            }
            <rect x="-42" y="16" width="84" height="18" rx="4" fill="#ffffff" fill-opacity="0.92" stroke="#d1dbd5" stroke-width="0.8" />
            <text y="28" text-anchor="middle" font-size="9" font-weight="700" fill="#1f2937">${bin.binId} (${bin.zone.split(' ')[0]})</text>
            <title>${bin.binId} — ${bin.zone} | Fill: ${bin.currentFill}% | Status: ${bin.status}</title>
          </g>
        `;
      })
      .join('');

    const depotX = mapX(DEPOT_LOCATION.x);
    const depotY = mapY(DEPOT_LOCATION.y);
    const truckX = mapX(startPoint.x);
    const truckY = mapY(startPoint.y);

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="display:block; background:#f8fbf9;">
        <defs>
          <marker id="arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#16a34a" />
          </marker>
          <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
          </marker>
        </defs>

        <!-- Simulated Municipal Grid -->
        ${gridSvg}
        <rect x="${padX}" y="${padY}" width="${width - padX * 2}" height="${height - padY * 2}" fill="none" stroke="#c8d6cd" stroke-width="1.5" rx="8" />

        <!-- Route Polylines -->
        ${
          showManifest && manifestPoints
            ? `<polyline points="${manifestPoints}" fill="none" stroke="#f59e0b" stroke-width="2.5" stroke-dasharray="7 5" opacity="0.85" marker-mid="url(#arrow-amber)" />`
            : ''
        }
        ${
          showOptimized && optimizedPoints
            ? `<polyline points="${optimizedPoints}" fill="none" stroke="#16a34a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" marker-mid="url(#arrow-green)" />`
            : ''
        }

        <!-- Depot Marker -->
        <g transform="translate(${depotX.toFixed(1)}, ${depotY.toFixed(1)})">
          <rect x="-15" y="-15" width="30" height="30" rx="8" fill="#0f3d2e" stroke="#ffffff" stroke-width="2.5" />
          <text y="4" text-anchor="middle" font-size="11" font-weight="800" fill="#4ade80">D</text>
          <text y="28" text-anchor="middle" font-size="9.5" font-weight="700" fill="#0f3d2e">DEPOT</text>
        </g>

        <!-- Active Truck Marker (if offset from Depot) -->
        ${
          activeTruck && (Math.abs(startPoint.x - DEPOT_LOCATION.x) > 1 || Math.abs(startPoint.y - DEPOT_LOCATION.y) > 1)
            ? `<g transform="translate(${truckX.toFixed(1)}, ${truckY.toFixed(1)})">
                 <circle r="13" fill="#2563eb" stroke="#ffffff" stroke-width="2.5" />
                 <text y="3.5" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">TRK</text>
                 <text y="-17" text-anchor="middle" font-size="9" font-weight="700" fill="#1d4ed8">${activeTruck.truckId}</text>
               </g>`
            : ''
        }

        <!-- SmartBin Markers -->
        ${binNodesSvg}

        <!-- Legend Overlay -->
        <g transform="translate(${width - 245}, 10)">
          <rect width="235" height="24" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="#d1dbd5" />
          <line x1="10" y1="12" x2="28" y2="12" stroke="#16a34a" stroke-width="3" />
          <text x="33" y="15.5" font-size="9" font-weight="600" fill="#1f2937">Optimized</text>
          <line x1="94" y1="12" x2="112" y2="12" stroke="#f59e0b" stroke-width="2.5" stroke-dasharray="4 3" />
          <text x="117" y="15.5" font-size="9" font-weight="600" fill="#1f2937">Manifest</text>
          <circle cx="176" cy="12" r="4" fill="#dc2626" />
          <text x="184" y="15.5" font-size="9" font-weight="600" fill="#1f2937">Urgent</text>
        </g>
      </svg>
    `;
  },

  /**
   * Renders simulated municipal coordinates onto Leaflet + OpenStreetMap if online.
   * Gracefully notifies user if offline or Leaflet failed to load.
   */
  renderLeafletMap(container, { allBins, manifestRoute, optimizedRoute, activeTruck, displayMode = 'comparison' }) {
    if (!container) return false;
    if (typeof L === 'undefined') {
      container.innerHTML = `
        <div class="empty-state" style="padding: 60px 20px;">
          <p><strong>OpenStreetMap / Leaflet unavailable offline.</strong></p>
          <p>Switch to <strong>Schematic Grid</strong> for full offline interactive route visualization.</p>
        </div>
      `;
      return false;
    }

    if (!RoutePlanner.leafletMapInstance) {
      RoutePlanner.leafletMapInstance = L.map(container).setView([DEPOT_LOCATION.lat, DEPOT_LOCATION.lng + 0.03], 13);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors (Simulated Bin Coordinates)'
      }).addTo(RoutePlanner.leafletMapInstance);
      RoutePlanner.leafletLayerGroup = L.layerGroup().addTo(RoutePlanner.leafletMapInstance);
    }

    const layerGroup = RoutePlanner.leafletLayerGroup;
    layerGroup.clearLayers();

    // Depot marker
    L.circleMarker([DEPOT_LOCATION.lat, DEPOT_LOCATION.lng], {
      radius: 10,
      color: '#ffffff',
      weight: 2,
      fillColor: '#0f3d2e',
      fillOpacity: 1
    })
      .bindPopup(`<strong>${DEPOT_LOCATION.name}</strong><br/>Simulated Route Anchor`)
      .addTo(layerGroup);

    // Bin markers
    allBins.forEach((bin) => {
      const band = bin.getProgressBand();
      const color = band.key === 'dispatch' ? '#dc2626' : band.key === 'monitor' ? '#d97706' : '#16a34a';
      L.circleMarker([bin.lat, bin.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95
      })
        .bindPopup(`<strong>${bin.binId}</strong> (${bin.zone})<br/>Fill: ${bin.currentFill}%<br/>Status: ${bin.status}`)
        .addTo(layerGroup);
    });

    const startLoc = activeTruck ? { lat: activeTruck.lat, lng: activeTruck.lng } : DEPOT_LOCATION;

    if ((displayMode === 'comparison' || displayMode === 'manifest') && manifestRoute.stops.length > 0) {
      const coords = [
        [DEPOT_LOCATION.lat, DEPOT_LOCATION.lng],
        ...manifestRoute.stops.map((b) => [b.lat, b.lng]),
        [DEPOT_LOCATION.lat, DEPOT_LOCATION.lng]
      ];
      L.polyline(coords, { color: '#f59e0b', weight: 3, dashArray: '6, 6' }).addTo(layerGroup);
    }

    if ((displayMode === 'comparison' || displayMode === 'optimized') && optimizedRoute.stops.length > 0) {
      const coords = [
        [startLoc.lat, startLoc.lng],
        ...optimizedRoute.stops.map((b) => [b.lat, b.lng]),
        [DEPOT_LOCATION.lat, DEPOT_LOCATION.lng]
      ];
      L.polyline(coords, { color: '#16a34a', weight: 4 }).addTo(layerGroup);
    }

    setTimeout(() => {
      RoutePlanner.leafletMapInstance?.invalidateSize();
    }, 80);

    return true;
  }
};
