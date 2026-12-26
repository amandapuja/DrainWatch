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
    version: '6.1.0',
    data_mode: 'mixed_sources',
    features: {
      landing: { status: 'available', checked: false },
      local_profile: { status: 'browser_local_only', checked: false },
      alerts: { status: 'browser_workspace_available', checked: false },
      weather: { endpoint: '/api/weather', status: 'configured', source: 'weather_model', checked: false },
      public_gauge: { endpoint: '/api/public-gauge', status: 'configured', source: 'USGS Whiteoak Bayou (Texas, USA)', checked: false },
      mqtt_connection_test: { status: 'browser_public_transport_test', checked: false },
      sensors: { endpoint: '/api/sensors', status: 'external_connection_required', source: null, checked: false },
      cv_worker: { status: 'external_backend_required', checked: false },
      browser_yolo: { status: 'client_model_download_required', specialized_model: 'MIRA YOLO11n EXP-017', general_model: 'YOLOX-Tiny', checked: false },
      official_map: { status: 'configured', source: 'Badan Informasi Geospasial RBI 2019', checked: false },
      photo_analysis: { status: 'browser_workspace_available', checked: false },
      browser_iot: { status: 'requires_device_broker_or_private_backend', checked: false },
      iot_telemetry: { status: 'external_backend_required', checked: false },
      flood_prediction: { status: 'external_backend_required', checked: false }
    },
    timestamp: new Date().toISOString()
  });
}
