import fs from 'fs';
import os from 'os';
import path from 'path';

export interface OpdRecord {
  department: string;
  doctor_avg_consult_min: number;
  patients_ahead: number;
  current_consult_elapsed_min: number;
  doctor_status: string;
  hour_of_day: number;
  day_of_week: number;
  waiting_time_minutes: number;
  source?: 'simulated' | 'hospital_log';
}

export interface PredictionInput {
  department: string;
  doctor_avg_consult_min: number;
  patients_ahead: number;
  current_consult_elapsed_min: number;
  doctor_status: string;
  hour_of_day: number;
  day_of_week: number;
}

export interface ModelMetric {
  name: string;
  mae: number;
  rmse: number;
  r2: number;
  trainTimeMs: number;
  isBest: boolean;
}

export interface FeatureImportance {
  feature: string;
  importance: number;
}

interface TreeNode {
  featureIdx?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
  value?: number;
}

interface TrainedArtifact {
  trainedAt: string;
  datasetSize: number;
  realLogCount: number;
  bestModelName: string;
  metrics: ModelMetric[];
  featureImportances: FeatureImportance[];
  linearWeights: number[];
  forestTrees: TreeNode[];
  gbBasePred: number;
  gbLearningRate: number;
  gbTrees: TreeNode[];
  datasetPreview: OpdRecord[];
}

const BASE_DIR = import.meta.dirname ? path.resolve(import.meta.dirname, '..') : process.cwd();
const PRIMARY_MODEL_PATH = path.resolve(BASE_DIR, 'hospital-ml-model.json');
const TMP_MODEL_PATH = path.join(os.tmpdir(), 'hospital-ml-model.json');

function getReadableModelPath(): string | null {
  if (fs.existsSync(TMP_MODEL_PATH)) return TMP_MODEL_PATH;
  if (fs.existsSync(PRIMARY_MODEL_PATH)) return PRIMARY_MODEL_PATH;
  return null;
}

export function hasPretrainedModelArtifact(): boolean {
  return getReadableModelPath() !== null;
}

function writeModelArtifact(json: string): void {
  try {
    fs.writeFileSync(PRIMARY_MODEL_PATH, json);
  } catch {
    try {
      fs.writeFileSync(TMP_MODEL_PATH, json);
    } catch {
      // Keep in-memory cachedArtifact even if filesystem is strictly read-only
    }
  }
}

const DEPARTMENTS = ['General Medicine', 'Pediatrics', 'Orthopedics', 'Cardiology'];
const STATUSES = ['Available', 'On break', 'Away'];

const FEATURE_NAMES = [
  'dept_General_Medicine',
  'dept_Pediatrics',
  'dept_Orthopedics',
  'dept_Cardiology',
  'status_Available',
  'status_On_break',
  'status_Away',
  'doctor_avg_consult_min',
  'patients_ahead',
  'current_consult_elapsed_min',
  'hour_of_day',
  'day_of_week',
];

const HUMAN_FEATURE_GROUPS: Record<string, string> = {
  dept_General_Medicine: 'Department',
  dept_Pediatrics: 'Department',
  dept_Orthopedics: 'Department',
  dept_Cardiology: 'Department',
  status_Available: 'Doctor Status',
  status_On_break: 'Doctor Status',
  status_Away: 'Doctor Status',
  doctor_avg_consult_min: 'Doctor Avg Consult Duration',
  patients_ahead: 'Patients Ahead in Queue',
  current_consult_elapsed_min: 'Current Consult Elapsed',
  hour_of_day: 'OPD Hour of Day',
  day_of_week: 'Day of Week',
};

// Deterministic Mulberry32 PRNG for reproducible dataset generation & 80/20 splits
function createRng(seed: number) {
  let a = seed >>> 0;
  return function rand(): number {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalRand(rng: () => number, mean = 0, std = 1): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  return mean + std * z;
}

// Marsaglia-Tsang Gamma sampler (shape >= 1)
function gammaRand(rng: () => number, shape: number, scale: number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normalRand(rng, 0, 1);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
}

export function generateSimulatedDataset(nSamples = 5000, seed = 42): OpdRecord[] {
  const rng = createRng(seed);
  const deptProfiles: Record<string, [number, number]> = {
    'General Medicine': [7.5, 1.5],
    Pediatrics: [9.0, 1.8],
    Orthopedics: [11.0, 2.0],
    Cardiology: [12.5, 2.5],
  };

  const records: OpdRecord[] = [];
  for (let i = 0; i < nSamples; i++) {
    const department = DEPARTMENTS[Math.floor(rng() * DEPARTMENTS.length)];
    const [meanDur, stdDur] = deptProfiles[department];
    const doctor_avg_consult_min = Number(
      Math.min(20, Math.max(4.5, normalRand(rng, meanDur, stdDur))).toFixed(1)
    );
    const patients_ahead = Math.floor(rng() * 26); // 0..25
    const hour_of_day = 9 + Math.floor(rng() * 8); // 9..16
    const day_of_week = Math.floor(rng() * 6); // 0..5
    const current_consult_elapsed_min = Number(
      (rng() * doctor_avg_consult_min * 1.3).toFixed(1)
    );

    const pStatus = rng();
    const doctor_status = pStatus < 0.78 ? 'Available' : pStatus < 0.92 ? 'On break' : 'Away';

    const currentTotal = gammaRand(rng, 4.0, doctor_avg_consult_min / 4.0);
    const remainingCurrent = Math.max(1.0, currentTotal - current_consult_elapsed_min);

    let aheadWait = 0;
    for (let p = 0; p < patients_ahead; p++) {
      aheadWait += gammaRand(rng, 4.5, doctor_avg_consult_min / 4.5);
    }

    const peakMultiplier = hour_of_day >= 10 && hour_of_day <= 13 ? 1.12 : 1.0;
    const statusDelay =
      doctor_status === 'On break'
        ? 8 + rng() * 10
        : doctor_status === 'Away'
        ? 18 + rng() * 17
        : 0;
    const noise = normalRand(rng, 0, 2.0);

    const actualWait = Math.max(
      1.0,
      Number(((remainingCurrent + aheadWait) * peakMultiplier + statusDelay + noise).toFixed(1))
    );

    records.push({
      department,
      doctor_avg_consult_min,
      patients_ahead,
      current_consult_elapsed_min,
      doctor_status,
      hour_of_day,
      day_of_week,
      waiting_time_minutes: actualWait,
      source: 'simulated',
    });
  }
  return records;
}

function encodeFeatures(r: PredictionInput): number[] {
  const normalizedStatus =
    r.doctor_status === 'In Consultation'
      ? 'Available'
      : r.doctor_status === 'Offline'
      ? 'Away'
      : r.doctor_status;

  return [
    r.department === 'General Medicine' ? 1 : 0,
    r.department === 'Pediatrics' ? 1 : 0,
    r.department === 'Orthopedics' ? 1 : 0,
    r.department === 'Cardiology' ? 1 : 0,
    normalizedStatus === 'Available' ? 1 : 0,
    normalizedStatus === 'On break' ? 1 : 0,
    normalizedStatus === 'Away' ? 1 : 0,
    r.doctor_avg_consult_min,
    r.patients_ahead,
    r.current_consult_elapsed_min,
    r.hour_of_day,
    r.day_of_week,
  ];
}

// Ridge-regularized Ordinary Least Squares Multiple Linear Regression
function fitLinearRegression(X: number[][], y: number[]): number[] {
  const n = X.length;
  const d = X[0].length + 1; // +1 for intercept
  const XtX: number[][] = Array.from({ length: d }, () => Array(d).fill(0));
  const Xty: number[] = Array(d).fill(0);

  for (let i = 0; i < n; i++) {
    const row = [1, ...X[i]];
    const yi = y[i];
    for (let j = 0; j < d; j++) {
      Xty[j] += row[j] * yi;
      for (let k = j; k < d; k++) {
        XtX[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 0; j < d; j++) {
    for (let k = 0; k < j; k++) {
      XtX[j][k] = XtX[k][j];
    }
    if (j > 0) XtX[j][j] += 1e-2; // small ridge penalty for collinear one-hot columns
  }

  // Gauss-Jordan elimination
  const aug = XtX.map((r, i) => [...r, Xty[i]]);
  for (let col = 0; col < d; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < d; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivotRow][col])) pivotRow = r;
    }
    [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];
    const pivot = aug[col][col] || 1e-8;
    for (let k = col; k <= d; k++) aug[col][k] /= pivot;
    for (let r = 0; r < d; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let k = col; k <= d; k++) {
        aug[r][k] -= factor * aug[col][k];
      }
    }
  }
  return aug.map((r) => Number(r[d].toFixed(6)));
}

function predictLinear(weights: number[], x: number[]): number {
  let sum = weights[0];
  for (let i = 0; i < x.length; i++) sum += weights[i + 1] * x[i];
  return sum;
}

// Fast histogram/percentile-threshold CART regression tree builder
function buildTree(
  X: number[][],
  y: number[],
  indices: number[],
  depth: number,
  maxDepth: number,
  minSamplesLeaf: number,
  featureSubset: number[],
  gains?: number[]
): TreeNode {
  let sum = 0;
  for (let i = 0; i < indices.length; i++) sum += y[indices[i]];
  const mean = sum / indices.length;

  if (depth >= maxDepth || indices.length < minSamplesLeaf * 2) {
    return { value: Number(mean.toFixed(4)) };
  }

  let bestFeature = -1;
  let bestThreshold = 0;
  let bestGain = 0;
  const totalSqErr = indices.reduce((acc, idx) => {
    const diff = y[idx] - mean;
    return acc + diff * diff;
  }, 0);

  for (const fIdx of featureSubset) {
    // Collect unique candidate thresholds (up to 16 quantile splits for speed)
    const vals = indices.map((idx) => X[idx][fIdx]).sort((a, b) => a - b);
    const minVal = vals[0];
    const maxVal = vals[vals.length - 1];
    if (maxVal - minVal < 1e-9) continue;

    const candidates: number[] = [];
    const steps = Math.min(16, vals.length - 1);
    for (let s = 1; s <= steps; s++) {
      const pos = Math.floor((s * (vals.length - 1)) / (steps + 1));
      const thr = vals[pos];
      if (candidates.length === 0 || thr > candidates[candidates.length - 1]) {
        candidates.push(thr);
      }
    }

    for (const thr of candidates) {
      let leftCount = 0;
      let leftSum = 0;
      let rightCount = 0;
      let rightSum = 0;
      for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        if (X[idx][fIdx] <= thr) {
          leftCount++;
          leftSum += y[idx];
        } else {
          rightCount++;
          rightSum += y[idx];
        }
      }
      if (leftCount < minSamplesLeaf || rightCount < minSamplesLeaf) continue;

      const betweenReduction =
        (leftSum * leftSum) / leftCount +
        (rightSum * rightSum) / rightCount -
        (sum * sum) / indices.length;

      if (betweenReduction > bestGain) {
        bestGain = betweenReduction;
        bestFeature = fIdx;
        bestThreshold = thr;
      }
    }
  }

  if (bestFeature === -1 || bestGain <= totalSqErr * 1e-5) {
    return { value: Number(mean.toFixed(4)) };
  }

  if (gains) gains[bestFeature] += bestGain;

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (X[idx][bestFeature] <= bestThreshold) leftIdx.push(idx);
    else rightIdx.push(idx);
  }

  return {
    featureIdx: bestFeature,
    threshold: Number(bestThreshold.toFixed(4)),
    left: buildTree(X, y, leftIdx, depth + 1, maxDepth, minSamplesLeaf, featureSubset, gains),
    right: buildTree(X, y, rightIdx, depth + 1, maxDepth, minSamplesLeaf, featureSubset, gains),
  };
}

function predictTree(node: TreeNode, x: number[]): number {
  let curr = node;
  while (curr.value === undefined) {
    if (x[curr.featureIdx!] <= curr.threshold!) {
      curr = curr.left!;
    } else {
      curr = curr.right!;
    }
  }
  return curr.value;
}

function evaluatePredictions(yTrue: number[], yPred: number[]) {
  const n = yTrue.length;
  let absErr = 0;
  let sqErr = 0;
  let sumTrue = 0;
  for (let i = 0; i < n; i++) {
    const err = yTrue[i] - yPred[i];
    absErr += Math.abs(err);
    sqErr += err * err;
    sumTrue += yTrue[i];
  }
  const meanTrue = sumTrue / n;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const d = yTrue[i] - meanTrue;
    ssTot += d * d;
  }
  const mae = Number((absErr / n).toFixed(2));
  const rmse = Number(Math.sqrt(sqErr / n).toFixed(2));
  const r2 = Number((1 - sqErr / Math.max(1e-9, ssTot)).toFixed(4));
  return { mae, rmse, r2 };
}

let cachedArtifact: TrainedArtifact | null = null;
let cachedDataset: OpdRecord[] = [];

export function trainAndEvaluateModels(
  sampleCount = 5000,
  realLogs: OpdRecord[] = []
): TrainedArtifact {
  const simulated = generateSimulatedDataset(sampleCount, 42);
  const fullDataset = [...simulated, ...realLogs];
  cachedDataset = fullDataset;

  const rng = createRng(101);
  const allIndices = Array.from({ length: fullDataset.length }, (_, i) => i);
  for (let i = allIndices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [allIndices[i], allIndices[j]] = [allIndices[j], allIndices[i]];
  }

  const splitIdx = Math.floor(fullDataset.length * 0.8);
  const trainIdx = allIndices.slice(0, splitIdx);
  const testIdx = allIndices.slice(splitIdx);

  const X_all = fullDataset.map(encodeFeatures);
  const y_all = fullDataset.map((r) => r.waiting_time_minutes);

  const X_train = trainIdx.map((i) => X_all[i]);
  const y_train = trainIdx.map((i) => y_all[i]);
  const X_test = testIdx.map((i) => X_all[i]);
  const y_test = testIdx.map((i) => y_all[i]);

  // 1. Multiple Linear Regression
  const t0 = performance.now();
  const linearWeights = fitLinearRegression(X_train, y_train);
  const linearTrainMs = Math.round(performance.now() - t0);
  const linearPreds = X_test.map((x) => Math.max(1, predictLinear(linearWeights, x)));
  const linearMetrics = evaluatePredictions(y_test, linearPreds);

  // 2. Random Forest Regressor (22 trees, maxDepth 9, random feature subsampling)
  const t1 = performance.now();
  const forestTrees: TreeNode[] = [];
  const allFeatures = Array.from({ length: FEATURE_NAMES.length }, (_, i) => i);
  const nSubFeatures = Math.max(5, Math.floor(Math.sqrt(FEATURE_NAMES.length)) + 3);
  for (let t = 0; t < 22; t++) {
    const bootIdx: number[] = [];
    for (let i = 0; i < X_train.length; i++) {
      bootIdx.push(Math.floor(rng() * X_train.length));
    }
    const shuffledFeat = [...allFeatures].sort(() => rng() - 0.5).slice(0, nSubFeatures);
    forestTrees.push(buildTree(X_train, y_train, bootIdx, 0, 9, 8, shuffledFeat));
  }
  const forestTrainMs = Math.round(performance.now() - t1);
  const forestPreds = X_test.map((x) => {
    let sum = 0;
    for (const tree of forestTrees) sum += predictTree(tree, x);
    return Math.max(1, sum / forestTrees.length);
  });
  const forestMetrics = evaluatePredictions(y_test, forestPreds);

  // 3. Gradient Boosted Trees Regressor (55 trees, lr=0.08, maxDepth=4)
  const t2 = performance.now();
  const gbBasePred = y_train.reduce((a, b) => a + b, 0) / y_train.length;
  const gbLearningRate = 0.08;
  const gbTrees: TreeNode[] = [];
  const residuals = y_train.map((y) => y - gbBasePred);
  const trainRange = Array.from({ length: X_train.length }, (_, i) => i);
  const featureGains = Array(FEATURE_NAMES.length).fill(0);

  for (let m = 0; m < 55; m++) {
    const tree = buildTree(X_train, residuals, trainRange, 0, 4, 10, allFeatures, featureGains);
    gbTrees.push(tree);
    for (let i = 0; i < X_train.length; i++) {
      residuals[i] -= gbLearningRate * predictTree(tree, X_train[i]);
    }
  }
  const gbTrainMs = Math.round(performance.now() - t2);
  const gbPreds = X_test.map((x) => {
    let pred = gbBasePred;
    for (const tree of gbTrees) pred += gbLearningRate * predictTree(tree, x);
    return Math.max(1, pred);
  });
  const gbMetrics = evaluatePredictions(y_test, gbPreds);

  const rawMetrics = [
    { name: 'LinearRegression', ...linearMetrics, trainTimeMs: linearTrainMs },
    { name: 'RandomForestRegressor', ...forestMetrics, trainTimeMs: forestTrainMs },
    { name: 'GradientBoostingRegressor', ...gbMetrics, trainTimeMs: gbTrainMs },
  ];
  const minRmse = Math.min(...rawMetrics.map((m) => m.rmse));
  const metrics: ModelMetric[] = rawMetrics.map((m) => ({
    ...m,
    isBest: m.rmse === minRmse,
  }));
  const bestModelName = metrics.find((m) => m.isBest)?.name || 'GradientBoostingRegressor';

  // Aggregate feature importance by human-readable feature group
  const grouped: Record<string, number> = {};
  for (let i = 0; i < FEATURE_NAMES.length; i++) {
    const group = HUMAN_FEATURE_GROUPS[FEATURE_NAMES[i]];
    grouped[group] = (grouped[group] || 0) + featureGains[i];
  }
  const totalGain = Object.values(grouped).reduce((a, b) => a + b, 0) || 1;
  const featureImportances: FeatureImportance[] = Object.entries(grouped)
    .map(([feature, g]) => ({
      feature,
      importance: Number(((g / totalGain) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.importance - a.importance);

  const artifact: TrainedArtifact = {
    trainedAt: new Date().toISOString(),
    datasetSize: fullDataset.length,
    realLogCount: realLogs.length,
    bestModelName,
    metrics,
    featureImportances,
    linearWeights,
    forestTrees,
    gbBasePred: Number(gbBasePred.toFixed(4)),
    gbLearningRate,
    gbTrees,
    datasetPreview: fullDataset.slice(0, 60),
  };

  cachedArtifact = artifact;
  writeModelArtifact(JSON.stringify(artifact));
  return artifact;
}

export function ensureModelLoaded(realLogs: OpdRecord[] = []): TrainedArtifact {
  if (cachedArtifact) return cachedArtifact;
  const readablePath = getReadableModelPath();
  if (readablePath) {
    try {
      const parsed = JSON.parse(fs.readFileSync(readablePath, 'utf-8')) as TrainedArtifact;
      cachedArtifact = parsed;
      if (cachedDataset.length === 0) {
        cachedDataset = [...generateSimulatedDataset(parsed.datasetSize - parsed.realLogCount, 42), ...realLogs];
      }
      return parsed;
    } catch {
      // Fall through to retrain
    }
  }
  return trainAndEvaluateModels(5000, realLogs);
}

export function predictWaitingTime(input: PredictionInput): {
  predicted_waiting_time_min: number;
  recommended_arrival_time: string;
  model_used: string;
  raw_estimates: {
    linear_regression: number;
    random_forest: number;
    gradient_boosting: number;
  };
} {
  const artifact = ensureModelLoaded();
  const x = encodeFeatures(input);

  const lrPred = Math.max(1, Math.round(predictLinear(artifact.linearWeights, x)));
  const rfPred = Math.max(
    1,
    Math.round(
      artifact.forestTrees.reduce((sum, t) => sum + predictTree(t, x), 0) /
        artifact.forestTrees.length
    )
  );
  let gbRaw = artifact.gbBasePred;
  for (const t of artifact.gbTrees) {
    gbRaw += artifact.gbLearningRate * predictTree(t, x);
  }
  const gbPred = Math.max(1, Math.round(gbRaw));

  const bestPred =
    artifact.bestModelName === 'LinearRegression'
      ? lrPred
      : artifact.bestModelName === 'RandomForestRegressor'
      ? rfPred
      : gbPred;

  const bufferMin = 10;
  const arrivalOffset = Math.max(0, bestPred - bufferMin);
  const arrivalDate = new Date(Date.now() + arrivalOffset * 60000);
  const recommended_arrival_time = arrivalDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  return {
    predicted_waiting_time_min: bestPred,
    recommended_arrival_time,
    model_used: artifact.bestModelName,
    raw_estimates: {
      linear_regression: lrPred,
      random_forest: rfPred,
      gradient_boosting: gbPred,
    },
  };
}

export function getDatasetCsv(limit = 5000): string {
  if (cachedDataset.length === 0) {
    cachedDataset = generateSimulatedDataset(5000, 42);
  }
  const header =
    'department,doctor_avg_consult_min,patients_ahead,current_consult_elapsed_min,doctor_status,hour_of_day,day_of_week,waiting_time_minutes\n';
  const rows = cachedDataset
    .slice(0, limit)
    .map(
      (r) =>
        `${r.department},${r.doctor_avg_consult_min},${r.patients_ahead},${r.current_consult_elapsed_min},${r.doctor_status},${r.hour_of_day},${r.day_of_week},${r.waiting_time_minutes}`
    )
    .join('\n');
  return header + rows;
}
