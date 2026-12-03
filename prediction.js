/**
 * prediction.js
 * --------------------------------------------------------------------------
 * Implements ultrasonic sensor conversion, linear fill-velocity prediction,
 * the SmartBin class, and FleetDispatchEngine class.
 *
 * Formulas from SmartBin Python implementation:
 *   emptyDistance  = (echoDuration * 0.0343) / 2
 *   fillPercentage = ((binHeight - emptyDistance) / binHeight) * 100
 *   fillRate       = (currentFill - previousFill) / elapsedHours
 *   timeToFull     = (100 - currentFill) / fillRate
 */

const SPEED_OF_SOUND_CM_PER_US = 0.0343;

/**
 * Pure prediction math helpers so both SmartBin and the formula sandbox reuse
 * the exact same computation logic.
 */
const PredictionMath = {
  calculateEmptyDistance(echoDurationUs, binHeightCm = 100) {
    const rawEmpty = (Number(echoDurationUs) * SPEED_OF_SOUND_CM_PER_US) / 2;
    return Math.max(0, Math.min(Number(binHeightCm), rawEmpty));
  },

  calculateFillPercentage(echoDurationUs, binHeightCm = 100) {
    const height = Math.max(1, Number(binHeightCm));
    const emptyDistance = PredictionMath.calculateEmptyDistance(echoDurationUs, height);
    const pct = ((height - emptyDistance) / height) * 100;
    return Number(Math.max(0, Math.min(100, pct)).toFixed(1));
  },

  calculateEchoFromFill(fillPct, binHeightCm = 100) {
    const clampedFill = Math.max(0, Math.min(100, Number(fillPct)));
    const emptyDistance = Number(binHeightCm) * (1 - clampedFill / 100);
    return Number(((emptyDistance * 2) / SPEED_OF_SOUND_CM_PER_US).toFixed(2));
  },

  calculateFillRate(currentFill, previousFill, elapsedHours = 2.0) {
    const dt = Number(elapsedHours);
    if (!Number.isFinite(dt) || dt <= 0) return 0;
    const rate = (Number(currentFill) - Number(previousFill)) / dt;
    // Clamp negative rates safely to 0 (e.g., right after partial shift or noise)
    return Number(Math.max(0, rate).toFixed(2));
  },

  calculateTimeToFull(currentFill, fillRate) {
    const remaining = Math.max(0, 100 - Number(currentFill));
    if (remaining <= 0) return 0;
    if (!Number.isFinite(fillRate) || fillRate <= 0) return Infinity;
    return Number((remaining / fillRate).toFixed(2));
  },

  determineDispatchStatus(currentFill, timeToFull, settings = DEFAULT_SETTINGS) {
    const dispatchPct = Number(settings.dispatchThreshold ?? 80);
    const overflowHrs = Number(settings.overflowThresholdHours ?? 4);
    const monitorPct = Number(settings.monitorThreshold ?? 60);

    if (currentFill >= dispatchPct || (Number.isFinite(timeToFull) && timeToFull <= overflowHrs)) {
      return 'DISPATCH_NOW';
    }
    if (currentFill >= monitorPct) {
      return 'SCHEDULE_NEXT_SHIFT';
    }
    return 'STANDBY';
  },

  formatTimeToFull(ttf) {
    if (ttf === null || ttf === undefined || !Number.isFinite(ttf) || ttf >= 999) {
      return 'Stable (∞)';
    }
    return `${Number(ttf).toFixed(2)} hrs`;
  }
};

/**
 * Represents a single IoT SmartBin node with ultrasonic & predictive state.
 */
class SmartBin {
  constructor(data, settings = DEFAULT_SETTINGS) {
    this.binId = data.binId;
    this.zone = data.zone;
    this.heightCm = Number(data.heightCm ?? settings.defaultBinHeightCm ?? 100);
    this.previousFill = Number(data.previousFill ?? 0);
    this.currentFill = Number(data.currentFill ?? 0);
    this.elapsedHours = Number(data.elapsedHours ?? 2.0);
    this.x = Number(data.x ?? 50);
    this.y = Number(data.y ?? 50);
    this.lat = Number(data.lat ?? 17.415);
    this.lng = Number(data.lng ?? 78.48);
    this.isReportBaseline = Boolean(data.isReportBaseline);

    this.echoDurationUs =
      data.echoDurationUs !== undefined
        ? Number(data.echoDurationUs)
        : PredictionMath.calculateEchoFromFill(this.currentFill, this.heightCm);

    if (this.isReportBaseline && data.fillRate !== undefined && data.timeToFull !== undefined && data.status) {
      // Preserve exact project report baseline numbers on initial launch
      this.fillRate = Number(data.fillRate);
      this.timeToFull = Number(data.timeToFull);
      this.status = data.status;
    } else {
      this.recalculate(settings);
    }
  }

  /**
   * Recomputes fillRate, timeToFull, echoDurationUs, and dispatch status
   * using currentFill, previousFill, elapsedHours, and active settings.
   */
  recalculate(settings = DEFAULT_SETTINGS) {
    this.isReportBaseline = false;
    this.fillRate = PredictionMath.calculateFillRate(this.currentFill, this.previousFill, this.elapsedHours);
    this.timeToFull = PredictionMath.calculateTimeToFull(this.currentFill, this.fillRate);
    this.status = PredictionMath.determineDispatchStatus(this.currentFill, this.timeToFull, settings);
    this.echoDurationUs = PredictionMath.calculateEchoFromFill(this.currentFill, this.heightCm);
  }

  /**
   * Ingests a raw ultrasonic echo duration (microseconds) and updates predictions.
   */
  updateFromEchoUs(echoDurationUs, elapsedHours = 2.0, settings = DEFAULT_SETTINGS) {
    this.isReportBaseline = false;
    this.previousFill = this.currentFill;
    this.elapsedHours = elapsedHours > 0 ? Number(elapsedHours) : this.elapsedHours;
    this.echoDurationUs = Number(echoDurationUs);
    this.currentFill = PredictionMath.calculateFillPercentage(this.echoDurationUs, this.heightCm);
    this.fillRate = PredictionMath.calculateFillRate(this.currentFill, this.previousFill, this.elapsedHours);
    this.timeToFull = PredictionMath.calculateTimeToFull(this.currentFill, this.fillRate);
    this.status = PredictionMath.determineDispatchStatus(this.currentFill, this.timeToFull, settings);
  }

  /**
   * Empties the bin after truck collection (resets fill to near-empty baseline).
   */
  markCollected(settings = DEFAULT_SETTINGS) {
    this.isReportBaseline = false;
    this.previousFill = 0;
    this.currentFill = Number((4 + Math.random() * 4).toFixed(1)); // 4-8% residual
    this.elapsedHours = 2.0;
    this.fillRate = 0;
    this.timeToFull = Infinity;
    this.echoDurationUs = PredictionMath.calculateEchoFromFill(this.currentFill, this.heightCm);
    this.status = PredictionMath.determineDispatchStatus(this.currentFill, this.timeToFull, settings);
  }

  /** Returns visual progress band: 'normal' (0-50%), 'monitor' (50-79%), 'dispatch' (80-100%). */
  getProgressBand() {
    if (this.currentFill >= 80) return { key: 'dispatch', label: 'Dispatch' };
    if (this.currentFill >= 50) return { key: 'monitor', label: 'Monitor' };
    return { key: 'normal', label: 'Normal' };
  }

  /** Returns heap priority key (100 - fillLevel). */
  getHeapPriority() {
    return MinHeap.computePriority(this.currentFill);
  }

  toJSON() {
    return {
      binId: this.binId,
      zone: this.zone,
      heightCm: this.heightCm,
      previousFill: this.previousFill,
      currentFill: this.currentFill,
      elapsedHours: this.elapsedHours,
      fillRate: this.fillRate,
      timeToFull: this.timeToFull === Infinity ? null : this.timeToFull,
      status: this.status,
      echoDurationUs: this.echoDurationUs,
      x: this.x,
      y: this.y,
      lat: this.lat,
      lng: this.lng,
      isReportBaseline: this.isReportBaseline
    };
  }
}

/**
 * Coordinates SmartBins, MinHeap prioritization, predictive dispatch manifests,
 * sensor simulations, and fleet task assignments.
 */
class FleetDispatchEngine {
  constructor({ bins = [], trucks = [], zones = [], settings = DEFAULT_SETTINGS } = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.zones = zones.map((z) => (z instanceof CollectionZone ? z : new CollectionZone(z)));
    this.bins = bins.map((b) => (b instanceof SmartBin ? b : new SmartBin({
      ...b,
      timeToFull: b.timeToFull === null ? Infinity : b.timeToFull
    }, this.settings)));
    this.trucks = trucks.map((t) => (t instanceof CollectionTruck ? t : new CollectionTruck(t)));
    this.minHeap = new MinHeap();
    this.rebuildHeap();
  }

  /** Rebuilds the Min-Heap directly from current SmartBins. */
  rebuildHeap() {
    this.minHeap.buildFromBins(this.bins);
  }

  /**
   * Generates the predictive dispatch manifest:
   * Includes all DISPATCH_NOW bins (currentFill >= dispatchThreshold OR timeToFull <= overflowThresholdHours),
   * sorted by earliest predicted overflow (smallest timeToFull first), with fill level tie-breaker.
   */
  getDispatchManifest() {
    const eligible = this.bins.filter(
      (bin) =>
        bin.status === 'DISPATCH_NOW' ||
        (!bin.isReportBaseline &&
          (bin.currentFill >= this.settings.dispatchThreshold ||
            (Number.isFinite(bin.timeToFull) && bin.timeToFull <= this.settings.overflowThresholdHours)))
    );

    return eligible.sort((a, b) => {
      const ttfA = Number.isFinite(a.timeToFull) ? a.timeToFull : 9999;
      const ttfB = Number.isFinite(b.timeToFull) ? b.timeToFull : 9999;
      if (ttfA !== ttfB) return ttfA - ttfB;
      return b.currentFill - a.currentFill;
    });
  }

  /**
   * Simulates realistic ultrasonic sensor updates across all bins.
   * Generates new echoDurationUs reflecting realistic waste accumulation.
   */
  simulateSensorUpdates(elapsedHours = 1.5) {
    this.bins.forEach((bin) => {
      // Realistic incremental waste fill depending on zone traffic + small variance
      const baseGrowth = bin.currentFill >= 95 ? 1.5 : 3 + Math.random() * 9;
      const targetFill = Math.min(99.5, Number((bin.currentFill + baseGrowth).toFixed(1)));
      const newEchoUs = PredictionMath.calculateEchoFromFill(targetFill, bin.heightCm);
      bin.updateFromEchoUs(newEchoUs, elapsedHours, this.settings);
    });
    this.rebuildHeap();
  }

  /**
   * Re-evaluates statuses across all bins when thresholds change in Settings.
   */
  applySettings(newSettings) {
    this.settings = { ...DEFAULT_SETTINGS, ...newSettings };
    this.bins.forEach((bin) => bin.recalculate(this.settings));
    this.rebuildHeap();
  }

  /**
   * Assigns urgent dispatch bins to available trucks respecting load capacity.
   * Returns summary of assignment actions.
   */
  assignDispatchTasksToAvailableTrucks() {
    const manifest = this.getDispatchManifest();
    if (manifest.length === 0) {
      return { assignedCount: 0, message: 'No bins currently require urgent dispatch.' };
    }

    const alreadyAssigned = new Set(this.trucks.flatMap((t) => t.assignedBins));
    const unassignedUrgent = manifest.filter((b) => !alreadyAssigned.has(b.binId));

    if (unassignedUrgent.length === 0) {
      return { assignedCount: 0, message: 'All urgent dispatch bins are already assigned to active trucks.' };
    }

    const availableTrucks = this.trucks.filter((t) => t.availability === 'Available');
    if (availableTrucks.length === 0) {
      return { assignedCount: 0, message: 'No available trucks at depot. Complete an active round or add a truck.' };
    }

    let assignedCount = 0;
    let truckIdx = 0;
    const assignedDetails = [];

    unassignedUrgent.forEach((bin) => {
      const estKg = Math.round(bin.currentFill * 4.5); // ~450kg max per bin
      let attempts = 0;
      while (attempts < availableTrucks.length) {
        const candidate = availableTrucks[truckIdx % availableTrucks.length];
        if (candidate.currentLoadKg + estKg <= candidate.capacityKg) {
          candidate.assignBins([bin.binId], estKg);
          assignedDetails.push(`${bin.binId} → ${candidate.truckId}`);
          assignedCount++;
          truckIdx++;
          break;
        }
        truckIdx++;
        attempts++;
      }
    });

    return {
      assignedCount,
      details: assignedDetails,
      message:
        assignedCount > 0
          ? `Assigned ${assignedCount} urgent bin(s): ${assignedDetails.join(', ')}`
          : 'Available trucks lacked remaining weight capacity for pending bins.'
    };
  }
}
