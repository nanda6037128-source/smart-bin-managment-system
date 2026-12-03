/**
 * data.js
 * --------------------------------------------------------------------------
 * Defines CollectionZone and CollectionTruck OOP models, initial demonstration
 * datasets aligned with the SmartBin project report, and browser LocalStorage
 * persistence helpers.
 */

const STORAGE_KEYS = {
  BINS: 'smartbin_bins_v1',
  TRUCKS: 'smartbin_trucks_v1',
  HISTORY: 'smartbin_history_v1',
  SETTINGS: 'smartbin_settings_v1',
  ZONES: 'smartbin_zones_v1'
};

const DEFAULT_SETTINGS = {
  dispatchThreshold: 80,
  overflowThresholdHours: 4,
  monitorThreshold: 60,
  defaultBinHeightCm: 100,
  autoSimulateMs: 0
};

/**
 * Simulated Municipal Collection Depot (anchor coordinate for routing).
 * Note: Coordinates are simulated grid units (0-100) and simulated map coords.
 */
const DEPOT_LOCATION = {
  id: 'DEPOT',
  name: 'Municipal Fleet Depot',
  x: 12,
  y: 50,
  lat: 17.4126,
  lng: 78.4420
};

/**
 * Represents a municipal waste collection zone with simulated spatial coordinates.
 */
class CollectionZone {
  constructor({ zoneId, name, x, y, lat, lng, priorityWeight = 1 }) {
    this.zoneId = zoneId;
    this.name = name;
    this.x = Number(x);
    this.y = Number(y);
    this.lat = Number(lat);
    this.lng = Number(lng);
    this.priorityWeight = Number(priorityWeight);
  }
}

/**
 * Represents a waste collection truck in the municipal fleet.
 */
class CollectionTruck {
  constructor({
    truckId,
    driverName,
    capacityKg = 4000,
    currentLoadKg = 0,
    availability = 'Available',
    assignedBins = [],
    routeStatus = 'Idle at Depot',
    x = DEPOT_LOCATION.x,
    y = DEPOT_LOCATION.y,
    lat = DEPOT_LOCATION.lat,
    lng = DEPOT_LOCATION.lng
  }) {
    this.truckId = truckId;
    this.driverName = driverName;
    this.capacityKg = Number(capacityKg);
    this.currentLoadKg = Number(currentLoadKg);
    this.availability = availability;
    this.assignedBins = Array.isArray(assignedBins) ? [...assignedBins] : [];
    this.routeStatus = routeStatus;
    this.x = Number(x);
    this.y = Number(y);
    this.lat = Number(lat);
    this.lng = Number(lng);
  }

  /** Returns load percentage (0-100). */
  getLoadPercentage() {
    if (this.capacityKg <= 0) return 0;
    return Math.min(100, Number(((this.currentLoadKg / this.capacityKg) * 100).toFixed(1)));
  }

  /** Checks whether truck is ready for dispatch and has capacity. */
  canAcceptLoad(additionalKg = 0) {
    return this.availability === 'Available' && this.currentLoadKg + additionalKg <= this.capacityKg;
  }

  /** Assigns a list of Bin IDs and transitions truck onto active route. */
  assignBins(binIds, estimatedAddedKg = 0) {
    this.assignedBins = [...new Set([...this.assignedBins, ...binIds])];
    this.currentLoadKg = Math.min(this.capacityKg, Math.round(this.currentLoadKg + estimatedAddedKg));
    this.availability = 'On Route';
    this.routeStatus = 'Dispatched';
  }

  /** Completes the collection route, empties load at depot, and returns to Available. */
  completeCollection() {
    const completedIds = [...this.assignedBins];
    this.assignedBins = [];
    this.currentLoadKg = 0;
    this.availability = 'Available';
    this.routeStatus = 'Idle at Depot';
    this.x = DEPOT_LOCATION.x;
    this.y = DEPOT_LOCATION.y;
    this.lat = DEPOT_LOCATION.lat;
    this.lng = DEPOT_LOCATION.lng;
    return completedIds;
  }

  toJSON() {
    return {
      truckId: this.truckId,
      driverName: this.driverName,
      capacityKg: this.capacityKg,
      currentLoadKg: this.currentLoadKg,
      availability: this.availability,
      assignedBins: this.assignedBins,
      routeStatus: this.routeStatus,
      x: this.x,
      y: this.y,
      lat: this.lat,
      lng: this.lng
    };
  }
}

/**
 * Initial Municipal Zones for the 6 demonstration bins.
 */
function getInitialZones() {
  return [
    new CollectionZone({ zoneId: 'Z-01', name: 'Market Square', x: 76, y: 20, lat: 17.4410, lng: 78.4980, priorityWeight: 1.3 }),
    new CollectionZone({ zoneId: 'Z-02', name: 'Central Station', x: 28, y: 76, lat: 17.3920, lng: 78.4610, priorityWeight: 1.2 }),
    new CollectionZone({ zoneId: 'Z-03', name: 'Tech Park North', x: 54, y: 48, lat: 17.4250, lng: 78.4780, priorityWeight: 1.1 }),
    new CollectionZone({ zoneId: 'Z-04', name: 'City Hospital', x: 34, y: 24, lat: 17.4340, lng: 78.4580, priorityWeight: 1.4 }),
    new CollectionZone({ zoneId: 'Z-05', name: 'Greenwood Park', x: 88, y: 50, lat: 17.4160, lng: 78.5150, priorityWeight: 0.9 }),
    new CollectionZone({ zoneId: 'Z-06', name: 'University Gate', x: 78, y: 74, lat: 17.3950, lng: 78.5040, priorityWeight: 1.25 })
  ];
}

/**
 * Initial 6 Demonstration Bins exactly matching the SmartBin project report.
 * Keep these initial demonstration values consistent with the project report.
 */
function getInitialDemoBins() {
  return [
    {
      binId: 'BIN-101',
      zone: 'Market Square',
      heightCm: 100,
      previousFill: 81.5,
      currentFill: 92,
      elapsedHours: 2.0,
      fillRate: 5.25,
      timeToFull: 1.52,
      status: 'DISPATCH_NOW',
      echoDurationUs: 466.47,
      x: 76,
      y: 20,
      lat: 17.4410,
      lng: 78.4980,
      isReportBaseline: true
    },
    {
      binId: 'BIN-102',
      zone: 'Central Station',
      heightCm: 100,
      previousFill: 72,
      currentFill: 84,
      elapsedHours: 2.0,
      fillRate: 6.0,
      timeToFull: 2.67,
      status: 'DISPATCH_NOW',
      echoDurationUs: 932.94,
      x: 28,
      y: 76,
      lat: 17.3920,
      lng: 78.4610,
      isReportBaseline: true
    },
    {
      binId: 'BIN-103',
      zone: 'Tech Park North',
      heightCm: 120,
      previousFill: 52,
      currentFill: 68,
      elapsedHours: 2.0,
      fillRate: 8.0,
      timeToFull: 4.0,
      status: 'SCHEDULE_NEXT_SHIFT',
      echoDurationUs: 2239.07,
      x: 54,
      y: 48,
      lat: 17.4250,
      lng: 78.4780,
      isReportBaseline: true
    },
    {
      binId: 'BIN-104',
      zone: 'City Hospital',
      heightCm: 100,
      previousFill: 74,
      currentFill: 81,
      elapsedHours: 2.0,
      fillRate: 3.5,
      timeToFull: 5.43,
      status: 'DISPATCH_NOW',
      echoDurationUs: 1107.87,
      x: 34,
      y: 24,
      lat: 17.4340,
      lng: 78.4580,
      isReportBaseline: true
    },
    {
      binId: 'BIN-105',
      zone: 'Greenwood Park',
      heightCm: 100,
      previousFill: 37,
      currentFill: 42,
      elapsedHours: 2.0,
      fillRate: 2.5,
      timeToFull: 23.20,
      status: 'STANDBY',
      echoDurationUs: 3381.92,
      x: 88,
      y: 50,
      lat: 17.4160,
      lng: 78.5150,
      isReportBaseline: true
    },
    {
      binId: 'BIN-106',
      zone: 'University Gate',
      heightCm: 100,
      previousFill: 59,
      currentFill: 76,
      elapsedHours: 2.0,
      fillRate: 8.5,
      timeToFull: 2.82,
      status: 'DISPATCH_NOW',
      echoDurationUs: 1399.42,
      x: 78,
      y: 74,
      lat: 17.3950,
      lng: 78.5040,
      isReportBaseline: true
    }
  ];
}

/**
 * Initial Collection Fleet data.
 */
function getInitialTrucks() {
  return [
    new CollectionTruck({
      truckId: 'TRK-01',
      driverName: 'Rajesh Kumar',
      capacityKg: 4500,
      currentLoadKg: 1250,
      availability: 'On Route',
      assignedBins: ['BIN-101', 'BIN-102', 'BIN-106', 'BIN-104'],
      routeStatus: 'Dispatched',
      x: 24,
      y: 42,
      lat: 17.4190,
      lng: 78.4550
    }),
    new CollectionTruck({
      truckId: 'TRK-02',
      driverName: 'Anita Sharma',
      capacityKg: 4000,
      currentLoadKg: 0,
      availability: 'Available',
      assignedBins: [],
      routeStatus: 'Idle at Depot',
      x: DEPOT_LOCATION.x,
      y: DEPOT_LOCATION.y,
      lat: DEPOT_LOCATION.lat,
      lng: DEPOT_LOCATION.lng
    }),
    new CollectionTruck({
      truckId: 'TRK-03',
      driverName: 'Vikram Patel',
      capacityKg: 5000,
      currentLoadKg: 0,
      availability: 'Available',
      assignedBins: [],
      routeStatus: 'Idle at Depot',
      x: DEPOT_LOCATION.x,
      y: DEPOT_LOCATION.y,
      lat: DEPOT_LOCATION.lat,
      lng: DEPOT_LOCATION.lng
    })
  ];
}

/**
 * Initial Collection History logs so dashboard activity charts and history table
 * display realistic telemetry right on first launch.
 */
function getInitialHistory() {
  return [
    {
      id: 'COL-901',
      timestamp: '2026-12-03 08:15',
      binId: 'BIN-101',
      zone: 'Market Square',
      fillAtPickup: 91.0,
      truckId: 'TRK-01',
      status: 'Verified'
    },
    {
      id: 'COL-902',
      timestamp: '2026-12-03 07:42',
      binId: 'BIN-104',
      zone: 'City Hospital',
      fillAtPickup: 86.5,
      truckId: 'TRK-02',
      status: 'Verified'
    },
    {
      id: 'COL-903',
      timestamp: '2026-12-02 18:30',
      binId: 'BIN-102',
      zone: 'Central Station',
      fillAtPickup: 88.0,
      truckId: 'TRK-01',
      status: 'Completed'
    },
    {
      id: 'COL-904',
      timestamp: '2026-12-02 15:10',
      binId: 'BIN-106',
      zone: 'University Gate',
      fillAtPickup: 82.0,
      truckId: 'TRK-03',
      status: 'Verified'
    },
    {
      id: 'COL-905',
      timestamp: '2026-12-02 11:25',
      binId: 'BIN-103',
      zone: 'Tech Park North',
      fillAtPickup: 79.5,
      truckId: 'TRK-02',
      status: 'Completed'
    },
    {
      id: 'COL-906',
      timestamp: '2026-12-01 17:50',
      binId: 'BIN-101',
      zone: 'Market Square',
      fillAtPickup: 94.0,
      truckId: 'TRK-01',
      status: 'Verified'
    }
  ];
}

/** Safe LocalStorage reader with JSON parsing fallback. */
function loadFromStorage(key, fallbackFactory) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallbackFactory();
    const parsed = JSON.parse(raw);
    if (parsed === null || parsed === undefined) return fallbackFactory();
    return parsed;
  } catch (err) {
    console.warn(`[SmartBin Storage] Failed reading ${key}, using defaults.`, err);
    return fallbackFactory();
  }
}

/** Safe LocalStorage writer. */
function saveToStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.error(`[SmartBin Storage] Failed writing ${key}:`, err);
    return false;
  }
}
