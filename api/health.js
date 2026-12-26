// Serverless liveness only; this endpoint does not probe sensors or the CV worker.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ status: 'error', message: 'Metode tidak didukung.' });
  }
  return res.status(200).json({
    status: 'online',
    scope: 'serverless_liveness',
    platform: 'Vercel Serverless',
    service: 'DrainWatch',
    version: '4.0.0',
    data_mode: 'demo',
    features: {
      weather: { endpoint: '/api/weather', status: 'configured', source: 'weather_model', checked: false },
      sensors: { endpoint: '/api/sensors', status: 'demo_only', source: 'simulated', checked: false },
      cv_worker: { status: 'external_backend_required', checked: false },
      browser_yolo: { status: 'client_model_download_required', checked: false },
      photo_analysis: { status: 'browser_workspace_available', checked: false },
      browser_iot: { status: 'requires_compatible_device_or_wss_broker', checked: false },
      iot_telemetry: { status: 'external_backend_required', checked: false },
      flood_prediction: { status: 'external_backend_required', checked: false }
    },
    timestamp: new Date().toISOString()
  });
}
