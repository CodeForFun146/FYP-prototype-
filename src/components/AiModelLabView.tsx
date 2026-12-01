import React from 'react';
import { BarChart3, Cpu, Download, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { MlStatusResponse } from '../types';

export function AiModelLabView({
  onToast,
}: {
  onToast?: (type: 'ok' | 'err' | 'info', text: string) => void;
}) {
  const [status, setStatus] = React.useState<MlStatusResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [training, setTraining] = React.useState(false);
  const [sampleCount, setSampleCount] = React.useState(5000);
  const [includeRealLogs, setIncludeRealLogs] = React.useState(true);

  // Interactive Predictor State
  const [simInput, setSimInput] = React.useState({
    department: 'Cardiology',
    doctor_avg_consult_min: 11.5,
    patients_ahead: 6,
    current_consult_elapsed_min: 3.5,
    doctor_status: 'Available',
    hour_of_day: 11,
    day_of_week: 2,
  });
  const [simResult, setSimResult] = React.useState<{
    predicted_waiting_time_min: number;
    recommended_arrival_time: string;
    model_used: string;
    raw_estimates: {
      linear_regression: number;
      random_forest: number;
      gradient_boosting: number;
    };
  } | null>(null);

  const loadStatus = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<MlStatusResponse>('/api/ml/status');
      setStatus(data);
    } finally {
      setLoading(false);
    }
  }, []);

  const runPrediction = React.useCallback(async (input: typeof simInput) => {
    const res = await apiRequest<NonNullable<typeof simResult>>('/api/ml/predict', {
      method: 'POST',
      body: input,
    });
    setSimResult(res);
  }, []);

  React.useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  React.useEffect(() => {
    runPrediction(simInput);
  }, [simInput, runPrediction]);

  const handleRetrain = async () => {
    setTraining(true);
    try {
      const updated = await apiRequest<MlStatusResponse>('/api/ml/train', {
        method: 'POST',
        body: { sampleCount, includeRealLogs },
      });
      setStatus((prev) => ({
        ...updated,
        recentHospitalLogs: prev?.recentHospitalLogs,
      }));
      await runPrediction(simInput);
      onToast?.('ok', `Retrained 3 regression models on ${updated.datasetSize.toLocaleString()} OPD rows.`);
    } catch (err) {
      onToast?.('err', err instanceof Error ? err.message : 'Model retraining failed');
    } finally {
      setTraining(false);
    }
  };

  if (loading || !status) {
    return (
      <div className="space-y-4">
        <div className="h-32 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header & Training Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Module 3 · Regression Training & Inference Engine
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 mt-1 text-balance">
            AI Waiting-Time Model & Training Lab
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Trained on{' '}
            <span className="font-mono font-semibold text-slate-900">
              {status.datasetSize.toLocaleString()}
            </span>{' '}
            OPD records (including{' '}
            <span className="font-mono font-semibold text-slate-900">{status.realLogCount}</span>{' '}
            live hospital consultation logs) using an 80/20 train-test split.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <select
            value={sampleCount}
            onChange={(e) => setSampleCount(Number(e.target.value))}
            aria-label="Simulated sample count"
            className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg bg-white"
          >
            <option value={2000}>2,000 samples</option>
            <option value={5000}>5,000 samples</option>
            <option value={8000}>8,000 samples</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-3 py-2 bg-white border border-slate-200 rounded-lg">
            <input
              type="checkbox"
              checked={includeRealLogs}
              onChange={(e) => setIncludeRealLogs(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Include Hospital Logs</span>
          </label>

          <button
            type="button"
            onClick={handleRetrain}
            disabled={training}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${training ? 'animate-spin' : ''}`} />
            <span>{training ? 'Training 3 Models...' : 'Generate & Retrain Models'}</span>
          </button>

          <a
            href="/api/ml/dataset.csv"
            download="simulated_opd_data.csv"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </a>
        </div>
      </div>

      {/* Model Evaluation Comparison Table + Feature Importance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0F4C81]" />
              <h2 className="text-base font-semibold text-slate-900">
                Test-Set Regression Evaluation (20% Holdout)
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500">
              Active: {status.bestModelName}
            </span>
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-6 py-3">Algorithm</th>
                  <th className="text-right font-medium px-6 py-3">MAE (min)</th>
                  <th className="text-right font-medium px-6 py-3">RMSE (min)</th>
                  <th className="text-right font-medium px-6 py-3">R² Score</th>
                  <th className="text-right font-medium px-6 py-3">Train Time</th>
                  <th className="text-right font-medium px-6 py-3">Selection</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {status.metrics.map((m) => (
                  <tr key={m.name} className={m.isBest ? 'bg-slate-50/70' : ''}>
                    <td className="px-6 py-3.5 font-medium text-slate-900">{m.name}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-slate-800">
                      {m.mae.toFixed(2)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {m.rmse.toFixed(2)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                      {m.r2.toFixed(4)}
                    </td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums text-xs text-slate-500">
                      {m.trainTimeMs} ms
                    </td>
                    <td className="px-6 py-3.5 text-right text-xs font-semibold">
                      {m.isBest ? (
                        <span className="text-[#0F4C81]">Active in Production</span>
                      ) : (
                        <span className="text-slate-400">Benchmark</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {status.metrics.map((m) => (
              <div key={m.name} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{m.name}</span>
                  <span
                    className={`text-xs font-semibold ${
                      m.isBest ? 'text-[#0F4C81]' : 'text-slate-400'
                    }`}
                  >
                    {m.isBest ? 'Active' : 'Benchmark'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                  <div>
                    <div className="text-slate-500 font-sans">MAE</div>
                    <div className="font-semibold text-slate-900">{m.mae.toFixed(2)}m</div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-sans">RMSE</div>
                    <div className="font-semibold text-slate-900">{m.rmse.toFixed(2)}m</div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-sans">R²</div>
                    <div className="font-semibold text-emerald-700">{m.r2.toFixed(4)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Learned Feature Importance */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#0F4C81]" />
            <h2 className="text-base font-semibold text-slate-900">
              Learned Feature Importance
            </h2>
          </div>
          <div className="space-y-3">
            {status.featureImportances.map((fi) => (
              <div key={fi.feature} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 font-medium">{fi.feature}</span>
                  <span className="font-mono text-slate-900">{fi.importance.toFixed(1)}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0F4C81] rounded-full"
                    style={{ width: `${Math.min(100, Math.max(2, fi.importance))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Live Prediction Simulator */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#0F4C81]" />
          <h2 className="text-base font-semibold text-slate-900">
            Live Wait-Time Prediction Simulator
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Department</label>
              <select
                value={simInput.department}
                onChange={(e) => setSimInput({ ...simInput, department: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="Cardiology">Cardiology</option>
                <option value="Pediatrics">Pediatrics</option>
                <option value="Orthopedics">Orthopedics</option>
                <option value="General Medicine">General Medicine</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Doctor Status
              </label>
              <select
                value={simInput.doctor_status}
                onChange={(e) => setSimInput({ ...simInput, doctor_status: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="Available">Available</option>
                <option value="In Consultation">In Consultation</option>
                <option value="On break">On break</option>
                <option value="Away">Away</option>
                <option value="Offline">Offline</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Patients Ahead ({simInput.patients_ahead})
              </label>
              <input
                type="range"
                min={0}
                max={25}
                value={simInput.patients_ahead}
                onChange={(e) =>
                  setSimInput({ ...simInput, patients_ahead: Number(e.target.value) })
                }
                className="w-full mt-2 accent-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Doctor Avg Consult ({simInput.doctor_avg_consult_min} min)
              </label>
              <input
                type="range"
                min={5}
                max={20}
                step={0.5}
                value={simInput.doctor_avg_consult_min}
                onChange={(e) =>
                  setSimInput({ ...simInput, doctor_avg_consult_min: Number(e.target.value) })
                }
                className="w-full mt-2 accent-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Current Consult Elapsed ({simInput.current_consult_elapsed_min} min)
              </label>
              <input
                type="range"
                min={0}
                max={20}
                step={0.5}
                value={simInput.current_consult_elapsed_min}
                onChange={(e) =>
                  setSimInput({
                    ...simInput,
                    current_consult_elapsed_min: Number(e.target.value),
                  })
                }
                className="w-full mt-2 accent-[#0F4C81]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                OPD Hour ({simInput.hour_of_day}:00)
              </label>
              <input
                type="range"
                min={9}
                max={16}
                value={simInput.hour_of_day}
                onChange={(e) =>
                  setSimInput({ ...simInput, hour_of_day: Number(e.target.value) })
                }
                className="w-full mt-2 accent-[#0F4C81]"
              />
            </div>
          </div>

          {simResult && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <div className="text-xs text-slate-500">
                  Predicted Wait ({simResult.model_used})
                </div>
                <div className="text-4xl font-bold font-mono text-[#0F4C81] mt-1">
                  {simResult.predicted_waiting_time_min} min
                </div>
                <div className="text-xs text-slate-600 mt-1">
                  Recommended Arrival:{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {simResult.recommended_arrival_time}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">LinearRegression</span>
                  <span className="font-mono text-slate-800">
                    {simResult.raw_estimates.linear_regression} min
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">RandomForestRegressor</span>
                  <span className="font-mono text-slate-800">
                    {simResult.raw_estimates.random_forest} min
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">GradientBoostingRegressor</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {simResult.raw_estimates.gradient_boosting} min
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Simulated Dataset Preview */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Simulated OPD Dataset Sample (First 12 of {status.datasetSize.toLocaleString()} Rows)
          </h2>
          <span className="text-xs font-mono text-slate-500">
            Last Trained: {new Date(status.trainedAt).toLocaleTimeString()}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left font-medium px-5 py-2.5">Department</th>
                <th className="text-right font-medium px-5 py-2.5">Avg Consult</th>
                <th className="text-right font-medium px-5 py-2.5">Patients Ahead</th>
                <th className="text-right font-medium px-5 py-2.5">Elapsed</th>
                <th className="text-left font-medium px-5 py-2.5">Doctor Status</th>
                <th className="text-right font-medium px-5 py-2.5">Hour</th>
                <th className="text-right font-medium px-5 py-2.5">Actual Wait (Target)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {status.datasetPreview.slice(0, 12).map((row, idx) => (
                <tr key={idx}>
                  <td className="px-5 py-2.5 font-medium text-slate-800">{row.department}</td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-600">
                    {row.doctor_avg_consult_min}m
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-800">
                    {row.patients_ahead}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-600">
                    {row.current_consult_elapsed_min}m
                  </td>
                  <td className="px-5 py-2.5 text-slate-700">{row.doctor_status}</td>
                  <td className="px-5 py-2.5 text-right font-mono text-slate-600">
                    {row.hour_of_day}:00
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono font-semibold text-[#0F4C81]">
                    {row.waiting_time_minutes} min
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
